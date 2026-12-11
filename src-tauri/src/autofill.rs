//! Which saved web addresses belong to a page (`ai-docs/AUTOFILL.md` §3). Pure functions, no vault.
//!
//! A mistake here hands a password to the wrong website, so everything unclear is "no": an address that two readers could
//! understand differently (a back slash, a `user@` part, letters outside ASCII) fits nothing.

use crate::bridge::wire::clean_origin;
use crate::passkey::origin::plain_host;

/// How well a saved address fits a page.
#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord)]
pub enum Fit {
    /// The same website: the same host (a leading `www.` aside) and port. Sorted first.
    Exact,
    /// Another address of the same site (the same registrable domain, or another port).
    SameSite,
}

/// The page a fill is asked for.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Page {
    https: bool,
    host: String,
    port: u16,
}

const fn default_port(https: bool) -> u16 {
    if https {
        443
    } else {
        80
    }
}

/// `host` or `host:port`, with a host that every reader reads the same way. The host comes back in lower case.
fn split_authority(authority: &str) -> Option<(String, Option<u16>)> {
    let (host, port) = match authority.split_once(':') {
        Some((h, p)) => {
            if p.is_empty() || !p.bytes().all(|b| b.is_ascii_digit()) {
                return None;
            }
            (h, Some(p.parse::<u16>().ok().filter(|n| *n != 0)?))
        }
        None => (authority, None),
    };
    let host = host.to_ascii_lowercase();
    let clean =
        plain_host(&host) && !host.starts_with('.') && !host.ends_with('.') && !host.contains("..");
    clean.then_some((host, port))
}

/// The page behind an origin as the browser gives it (`https://host[:port]`, or `http://localhost[:port]`).
pub fn page(origin: &str) -> Option<Page> {
    let origin = clean_origin(origin)?;
    let (scheme, authority) = origin.split_once("://")?;
    let https = scheme == "https";
    let (host, port) = split_authority(authority)?;
    Some(Page {
        https,
        host,
        port: port.unwrap_or(default_port(https)),
    })
}

/// `www.example.com` is `example.com`. Only where what is left is still somebody's own name: `www.github.io` is not the
/// shared name `github.io`.
fn without_www(host: &str) -> &str {
    match host.strip_prefix("www.") {
        Some(rest) if psl::domain(rest.as_bytes()).is_some() => rest,
        _ => host,
    }
}

/// An IP address (a browser reads any name whose last label is a number as one), this computer, or a name without a dot.
/// Such a host has no "site" above it: it fits only itself.
fn stands_alone(host: &str) -> bool {
    let last = host.rsplit('.').next().unwrap_or("");
    let number = !last.is_empty()
        && (last.bytes().all(|b| b.is_ascii_digit())
            || last
                .strip_prefix("0x")
                .is_some_and(|hex| hex.bytes().all(|b| b.is_ascii_hexdigit())));
    number || last == "localhost" || !host.contains('.')
}

/// The registrable domain by the Public Suffix List: `login.example.co.uk` is `example.co.uk`; `co.uk` has none.
fn registrable(host: &str) -> Option<&[u8]> {
    psl::domain(host.as_bytes()).map(|d| {
        let n = d.as_bytes().len();
        &host.as_bytes()[host.len() - n..]
    })
}

/// Are two hosts addresses of one site? A host without a "site" above it (a number, `localhost`) is only itself.
pub(crate) fn same_site(a: &str, b: &str) -> bool {
    if stands_alone(a) || stands_alone(b) {
        return a == b;
    }
    a == b || matches!((registrable(a), registrable(b)), (Some(x), Some(y)) if x == y)
}

/// The name a site is registered under (`login.example.co.uk` is `example.co.uk`). `None` for a number, a local name or a
/// name many sites share.
pub(crate) fn site_of(host: &str) -> Option<&str> {
    if stands_alone(host) {
        return None;
    }
    registrable(host).and_then(|b| std::str::from_utf8(b).ok())
}

/// The host of a saved line that is a web address, read as strictly as [`fit`] reads it.
pub(crate) fn saved_host(line: &str) -> Option<String> {
    let line = line.trim();
    let rest = match line.split_once("://") {
        Some((s, r)) if s.eq_ignore_ascii_case("https") || s.eq_ignore_ascii_case("http") => r,
        Some(_) => return None,
        None => line,
    };
    let authority = rest.split(['/', '?', '#']).next().unwrap_or("");
    if authority.contains(['@', '\\']) {
        return None;
    }
    split_authority(authority).map(|(host, _)| host)
}

/// How one saved line (an address as the person typed or imported it) fits the page. `None`: not at all.
pub fn fit(saved: &str, page: &Page) -> Option<Fit> {
    let saved = saved.trim();
    let (scheme, rest) = match saved.split_once("://") {
        Some((s, r)) => (Some(s.to_ascii_lowercase()), r),
        None => (None, saved),
    };
    let https = match scheme.as_deref() {
        None => None,
        Some("https") => Some(true),
        Some("http") => Some(false),
        // `androidapp://`, `ftp://` and the rest are not websites
        Some(_) => return None,
    };
    // what was saved for an encrypted page never goes to one that is not
    if https == Some(true) && !page.https {
        return None;
    }
    let authority = rest.split(['/', '?', '#']).next().unwrap_or("");
    // a browser reads `\` as `/`, and what stands before `@` is not the host: neither is guessed at
    if authority.contains(['@', '\\']) {
        return None;
    }
    let (host, port) = split_authority(authority)?;
    let same_port = page.port == port.unwrap_or(default_port(page.https));
    if stands_alone(&host) || stands_alone(&page.host) {
        return (host == page.host && same_port).then_some(Fit::Exact);
    }
    if without_www(&host) == without_www(&page.host) {
        return Some(if same_port { Fit::Exact } else { Fit::SameSite });
    }
    match (registrable(&host), registrable(&page.host)) {
        (Some(a), Some(b)) if a == b => Some(Fit::SameSite),
        _ => None,
    }
}

/// The best fit among the addresses of one login (one per line), with the host of the line that gave it.
pub fn best_fit(addresses: &str, page: &Page) -> Option<(Fit, String)> {
    crate::storage::model::urls_of(addresses)
        .filter_map(|line| {
            let fit = fit(line, page)?;
            Some((fit, crate::storage::model::host_of(line)?))
        })
        .min_by_key(|(fit, _)| *fit)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn of(saved: &str, origin: &str) -> Option<Fit> {
        fit(saved, &page(origin).expect(origin))
    }

    #[test]
    fn the_same_website_in_the_spellings_people_save() {
        for saved in [
            "example.com",
            "EXAMPLE.com",
            "https://example.com",
            "https://example.com/login?next=/a#b",
            "https://www.example.com/",
            "http://example.com", // saved years ago, the site is encrypted now
            "  https://example.com:443  ",
        ] {
            assert_eq!(
                of(saved, "https://example.com"),
                Some(Fit::Exact),
                "{saved}"
            );
            assert_eq!(
                of(saved, "https://www.example.com"),
                Some(Fit::Exact),
                "{saved}"
            );
        }
        assert_eq!(
            of("localhost:3000", "http://localhost:3000"),
            Some(Fit::Exact)
        );
        assert_eq!(of("http://localhost", "http://localhost"), Some(Fit::Exact));
        assert_eq!(of("192.168.1.1", "https://192.168.1.1"), Some(Fit::Exact));
    }

    #[test]
    fn another_address_of_the_same_site_is_told_apart() {
        for (saved, origin) in [
            ("example.com", "https://login.example.com"),
            ("https://accounts.example.com", "https://example.com"),
            ("a.example.co.uk", "https://b.example.co.uk"),
            ("example.com", "https://example.com:8443"),
            ("https://example.com:8443", "https://example.com"),
        ] {
            assert_eq!(
                of(saved, origin),
                Some(Fit::SameSite),
                "{saved} on {origin}"
            );
        }
    }

    #[test]
    fn look_alikes_and_shared_names_fit_nothing() {
        for (saved, origin) in [
            ("example.com", "https://notexample.com"),
            ("example.com", "https://example.com.evil.net"),
            ("example.com", "https://example.co"),
            ("example.com", "https://xn--exmple-cua.com"),
            ("example.co.uk", "https://other.co.uk"),
            ("alice.github.io", "https://mallory.github.io"),
            ("alice.github.io", "https://github.io"),
            ("github.io", "https://mallory.github.io"),
            ("www.github.io", "https://github.io"),
            ("a.appspot.com", "https://b.appspot.com"),
            ("com", "https://example.com"),
        ] {
            assert_eq!(of(saved, origin), None, "{saved} on {origin}");
        }
    }

    #[test]
    fn numbers_this_computer_and_single_names_fit_only_themselves() {
        for (saved, origin) in [
            // the Public Suffix List would call "1.1" the "domain" of both
            ("192.168.1.1", "https://10.0.1.1"),
            ("10.0.1.1", "https://192.168.1.1"),
            ("192.168.1.1", "https://192.168.1.1:8443"),
            ("localhost:3000", "http://localhost:4000"),
            ("localhost", "http://localhost:4000"),
            ("a.localhost", "https://b.localhost"),
            ("router", "https://switch"),
            ("1.2.0x10", "https://9.2.0x10"),
        ] {
            assert_eq!(of(saved, origin), None, "{saved} on {origin}");
        }
    }

    #[test]
    fn an_address_two_readers_could_read_differently_fits_nothing() {
        for saved in [
            "https://example.com@evil.net",
            "https://evil.net@example.com",
            "https://evil.net\\@example.com",
            "https://example.com\\.evil.net",
            "https://exa mple.com",
            "https://ex\u{e4}mple.com",
            "https://example.com.",
            "https://example..com",
            "https://.example.com",
            "https://example.com:",
            "https://example.com:0",
            "https://example.com:99999",
            "https://[::1]",
            "androidapp://com.example",
            "ftp://example.com",
            "javascript://example.com",
            "mailto:ana@example.com",
            "",
        ] {
            assert_eq!(of(saved, "https://example.com"), None, "{saved:?}");
        }
    }

    #[test]
    fn what_was_saved_for_an_encrypted_page_never_goes_to_a_plain_one() {
        assert_eq!(of("https://localhost:3000", "http://localhost:3000"), None);
        assert_eq!(
            of("localhost:3000", "http://localhost:3000"),
            Some(Fit::Exact)
        );
        assert_eq!(page("http://example.com"), None);
        assert_eq!(page("https://example.com/path"), None);
        assert_eq!(page("file:///etc/passwd"), None);
        assert_eq!(page("about:blank"), None);
        assert_eq!(page("null"), None);
    }

    #[test]
    fn the_best_of_several_saved_addresses_is_the_one_that_counts() {
        let p = page("https://shop.example.com").unwrap();
        assert_eq!(
            best_fit("https://example.com\nhttps://shop.example.com/x", &p),
            Some((Fit::Exact, "shop.example.com".to_string()))
        );
        assert_eq!(
            best_fit("androidapp://com.example\nexample.com", &p),
            Some((Fit::SameSite, "example.com".to_string()))
        );
        assert_eq!(best_fit("other.net\n\n", &p), None);
        assert_eq!(best_fit("", &p), None);
    }
}
