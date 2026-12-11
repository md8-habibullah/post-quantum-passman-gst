//! Asking a website for its own icon.
//!
//! The rules, because the address comes from whatever a person saved or imported:
//! * only `https`, only the normal port, only a name that can be a public website;
//! * every address the name resolves to must be on the public internet, so an icon request can never be used to
//!   knock on this machine or on something in the local network. (With a system proxy the proxy resolves the name.);
//! * redirects are followed one at a time, each checked again;
//! * small, quick and anonymous: 512 KiB, 6 seconds, no cookies, no referrer, a User-Agent that does not name Hexis;
//! * the answer is only used if it decodes as an image ([`super::clean_image`]).
//!
//! The website is asked directly. No icon service sits in between, so nobody is handed the list of sites in a vault.

use super::{clean_image, public_name, Fetched, IconFetcher, ICON_PX};
use std::net::{IpAddr, Ipv4Addr, Ipv6Addr};
use std::time::Duration;
use ureq::config::Config;
use ureq::http::Uri;
use ureq::unversioned::resolver::{DefaultResolver, ResolvedSocketAddrs, Resolver};
use ureq::unversioned::transport::{DefaultConnector, NextTimeout};
use ureq::Agent;
use url::Url;

const MAX_BYTES: u64 = 512 * 1024;
const MAX_HOPS: usize = 4;
const TIMEOUT: Duration = Duration::from_secs(6);

/// The real thing. The app installs it; tests and tools keep [`super::NoIcons`].
pub struct WebIcons;

impl IconFetcher for WebIcons {
    fn fetch(&self, host: &str) -> Fetched {
        let agent = agent();
        let mut answered = false;
        for address in candidates(host) {
            match download(&agent, &address) {
                Ok(Some(bytes)) => match clean_image(&bytes, ICON_PX) {
                    Some(png) => return Fetched::Icon(png),
                    None => answered = true,
                },
                Ok(None) => answered = true,
                Err(Away) => {
                    // The site itself cannot be reached: its other addresses will not do better.
                    if !answered {
                        break;
                    }
                }
            }
        }
        if answered {
            Fetched::NoIcon
        } else {
            Fetched::Unreachable
        }
    }
}

/// Where an icon usually is: on the host itself, then on the main domain it belongs to.
fn candidates(host: &str) -> Vec<String> {
    let mut out = vec![
        format!("https://{host}/favicon.ico"),
        format!("https://{host}/apple-touch-icon.png"),
    ];
    if let Some(domain) = psl::domain_str(host) {
        if domain != host {
            out.push(format!("https://{domain}/favicon.ico"));
        }
        let www = format!("www.{domain}");
        if www != host {
            out.push(format!("https://{www}/favicon.ico"));
        }
    }
    out
}

/// A request that got no usable answer at all.
struct Away;

/// An address that may be asked, checked again after every redirect.
fn allowed(address: &Url) -> bool {
    address.scheme() == "https"
        && address.username().is_empty()
        && address.password().is_none()
        && address.port().is_none()
        && matches!(address.host(), Some(url::Host::Domain(d)) if public_name(d))
}

/// `Ok(None)`: the website answered, but not with a file.
fn download(agent: &Agent, start: &str) -> Result<Option<Vec<u8>>, Away> {
    let mut address = Url::parse(start).map_err(|_| Away)?;
    for _ in 0..=MAX_HOPS {
        if !allowed(&address) {
            return Ok(None);
        }
        let mut res = agent
            .get(address.as_str())
            .header("Accept", "image/*")
            .call()
            .map_err(|_| Away)?;
        match res.status().as_u16() {
            200 => {
                return Ok(res
                    .body_mut()
                    .with_config()
                    .limit(MAX_BYTES)
                    .read_to_vec()
                    .ok())
            }
            301 | 302 | 303 | 307 | 308 => {
                let next = res
                    .headers()
                    .get("location")
                    .and_then(|v| v.to_str().ok())
                    .and_then(|to| address.join(to).ok());
                match next {
                    Some(next) => address = next,
                    None => return Ok(None),
                }
            }
            429 | 500..=599 => return Err(Away),
            _ => return Ok(None),
        }
    }
    Ok(None)
}

fn agent() -> Agent {
    let config = Agent::config_builder()
        .max_redirects(0)
        .http_status_as_error(false)
        .https_only(true)
        .timeout_global(Some(TIMEOUT))
        .max_response_header_size(16 * 1024)
        .user_agent("Mozilla/5.0")
        .build();
    if config.proxy().is_some() {
        // A proxy from the environment does the name lookup itself (and may live on this machine).
        Agent::new_with_config(config)
    } else {
        Agent::with_parts(config, DefaultConnector::default(), PublicOnly::default())
    }
}

/// The system's name lookup, refusing any name that leads somewhere private. Checking here, on the very addresses the
/// connection will use, leaves no gap for a name that answers differently the second time.
#[derive(Debug, Default)]
struct PublicOnly(DefaultResolver);

impl Resolver for PublicOnly {
    fn resolve(
        &self,
        uri: &Uri,
        config: &Config,
        timeout: NextTimeout,
    ) -> Result<ResolvedSocketAddrs, ureq::Error> {
        let found = self.0.resolve(uri, config, timeout)?;
        if found.iter().any(|a| !is_public(a.ip())) {
            return Err(ureq::Error::HostNotFound);
        }
        Ok(found)
    }
}

fn is_public(ip: IpAddr) -> bool {
    match ip {
        IpAddr::V4(v4) => public_v4(v4),
        IpAddr::V6(v6) => public_v6(v6),
    }
}

fn public_v4(ip: Ipv4Addr) -> bool {
    let [a, b, c, _] = ip.octets();
    !(ip.is_private()
        || ip.is_loopback()
        || ip.is_link_local()
        || ip.is_documentation()
        || ip.is_multicast()
        || a == 0
        // shared by carriers (100.64.0.0/10)
        || (a == 100 && (64..128).contains(&b))
        // protocol assignments and benchmarking
        || (a == 192 && b == 0 && c == 0)
        || (a == 198 && (b == 18 || b == 19))
        // reserved, including the broadcast address
        || a >= 240)
}

fn public_v6(ip: Ipv6Addr) -> bool {
    if let Some(v4) = ip.to_ipv4_mapped() {
        return public_v4(v4);
    }
    let s = ip.segments();
    // An IPv6-only mobile network reaches IPv4 sites through this prefix: judge the address inside it.
    if s[..6] == [0x64, 0xff9b, 0, 0, 0, 0] {
        let o = ip.octets();
        return public_v4(Ipv4Addr::new(o[12], o[13], o[14], o[15]));
    }
    // Global unicast only, without documentation, Teredo and 6to4 (the last two can hide a private IPv4 address).
    (s[0] & 0xe000) == 0x2000
        && !(s[0] == 0x2001 && (s[1] == 0x0db8 || s[1] == 0))
        && s[0] != 0x2002
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_addresses_on_the_public_internet_are_reached() {
        for ok in [
            "140.82.112.3",
            "1.1.1.1",
            "2606:4700:4700::1111",
            "64:ff9b::8c52:7003",
        ] {
            assert!(is_public(ok.parse().unwrap()), "{ok}");
        }
        for bad in [
            "127.0.0.1",
            "10.0.0.1",
            "172.16.5.4",
            "192.168.1.1",
            "169.254.169.254",
            "100.64.0.1",
            "0.0.0.0",
            "255.255.255.255",
            "224.0.0.1",
            "198.18.0.1",
            "::1",
            "::",
            "fe80::1",
            "fd00::1",
            "::ffff:127.0.0.1",
            "::ffff:192.168.1.1",
            "64:ff9b::7f00:1",
            "2002:7f00:1::",
            "2001:db8::1",
        ] {
            assert!(!is_public(bad.parse().unwrap()), "{bad}");
        }
    }

    #[test]
    fn a_redirect_cannot_leave_the_public_web() {
        for ok in [
            "https://github.com/favicon.ico",
            "https://cdn.example.org/i.png",
        ] {
            assert!(allowed(&Url::parse(ok).unwrap()), "{ok}");
        }
        for bad in [
            "http://github.com/favicon.ico",
            "https://127.0.0.1/favicon.ico",
            "https://[::1]/favicon.ico",
            "https://router.lan/favicon.ico",
            "https://user:pw@github.com/favicon.ico",
            "https://github.com:8443/favicon.ico",
            "file:///etc/passwd",
        ] {
            assert!(!allowed(&Url::parse(bad).unwrap()), "{bad}");
        }
    }

    #[test]
    fn the_main_domain_is_tried_after_the_host() {
        assert_eq!(
            candidates("login.github.com"),
            [
                "https://login.github.com/favicon.ico",
                "https://login.github.com/apple-touch-icon.png",
                "https://github.com/favicon.ico",
                "https://www.github.com/favicon.ico",
            ]
        );
    }

    /// Needs the internet, so it is run by hand: `cargo test --lib real_sites -- --ignored --nocapture`.
    #[test]
    #[ignore = "uses the network"]
    fn real_sites_give_icons() {
        for host in [
            "github.com",
            "google.com",
            "cloudflare.com",
            "wikipedia.org",
        ] {
            match WebIcons.fetch(host) {
                Fetched::Icon(png) => println!("{host}: {} bytes", png.len()),
                other => panic!("{host}: {other:?}"),
            }
        }
    }
}
