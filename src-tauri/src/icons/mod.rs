//! Pictures: a website's icon beside a login, an icon a person chose for an item, and their account's picture.
//!
//! All start as bytes nobody here vouches for. Nothing reaches the screen as it arrived: [`clean_image`] decodes it,
//! within limits, and writes it out again as a small PNG of our own. SVG is never accepted (it can carry scripts).
//!
//! Downloading is in [`web`]. The window itself never goes online (its content security policy forbids it).

mod web;

pub use web::WebIcons;

use base64::engine::general_purpose::STANDARD as B64;
use base64::Engine;
use image::{ImageFormat, ImageReader, Limits};
use std::io::Cursor;

/// The longest side of a website icon as it is kept.
pub const ICON_PX: u32 = 64;
/// The longest side of an item's own icon as it is kept. Sharp on a phone, and well inside a field's size limit.
pub const ITEM_ICON_PX: u32 = 96;
/// The longest side of an account picture as it is kept.
pub const PICTURE_PX: u32 = 128;

/// An image larger than this is not decoded: no icon needs it, and a small file can claim an enormous size.
const MAX_SOURCE_PX: u32 = 1024;
const MAX_DECODE_BYTES: u64 = 16 * 1024 * 1024;

/// What asking a website for its icon came to.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Fetched {
    /// Our own PNG, made from what the website sent.
    Icon(Vec<u8>),
    /// The website answered and has no icon we can use. Worth remembering.
    NoIcon,
    /// Offline, timed out or refused: ask again another time.
    Unreachable,
}

pub trait IconFetcher: Send + Sync {
    fn fetch(&self, host: &str) -> Fetched;
}

/// What a core has until the app gives it [`WebIcons`]: no request is ever made (tests and tools).
pub struct NoIcons;

impl IconFetcher for NoIcons {
    fn fetch(&self, _host: &str) -> Fetched {
        Fetched::Unreachable
    }
}

/// Names that mean "this machine" or "this network", and names that never resolve on the public internet.
const NOT_PUBLIC: [&str; 12] = [
    "local",
    "localhost",
    "internal",
    "intranet",
    "lan",
    "home",
    "corp",
    "arpa",
    "onion",
    "test",
    "invalid",
    "example",
];

/// A host name that can be a website on the public internet: two labels or more, a last label that is not a number in
/// disguise and is not reserved. An IP address is refused.
pub(crate) fn public_name(host: &str) -> bool {
    let plain = host.len() <= 253
        && host
            .bytes()
            .all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'-' || b == b'.')
        && host.split('.').all(|l| !l.is_empty() && l.len() <= 63);
    let mut labels = host.rsplit('.');
    let last = labels.next().unwrap_or("");
    plain
        && labels.next().is_some()
        && (last.starts_with("xn--") || last.bytes().all(|b| b.is_ascii_lowercase()))
        && !NOT_PUBLIC.contains(&last)
}

/// The website an item's address field points at, when it is one an icon can be asked from. With several addresses,
/// the first. `github.com/login`, `https://user@GitHub.com:8443/` → `github.com`.
pub fn site_of(urls: &str) -> Option<String> {
    let first = urls.lines().map(str::trim).find(|l| !l.is_empty())?;
    let parsed = if first.contains("://") {
        url::Url::parse(first)
    } else {
        url::Url::parse(&format!("https://{first}"))
    }
    .ok()?;
    if !matches!(parsed.scheme(), "http" | "https") {
        return None;
    }
    let host = match parsed.host()? {
        url::Host::Domain(d) => d.trim_end_matches('.').to_ascii_lowercase(),
        url::Host::Ipv4(_) | url::Host::Ipv6(_) => return None,
    };
    public_name(&host).then_some(host)
}

/// Decode a raster image and write it again as a PNG no larger than `max_px` on a side. `None` for anything else.
pub fn clean_image(bytes: &[u8], max_px: u32) -> Option<Vec<u8>> {
    let mut reader = ImageReader::new(Cursor::new(bytes))
        .with_guessed_format()
        .ok()?;
    if !matches!(
        reader.format()?,
        ImageFormat::Png
            | ImageFormat::Ico
            | ImageFormat::Jpeg
            | ImageFormat::Gif
            | ImageFormat::WebP
            | ImageFormat::Bmp
    ) {
        return None;
    }
    let mut limits = Limits::default();
    limits.max_image_width = Some(MAX_SOURCE_PX);
    limits.max_image_height = Some(MAX_SOURCE_PX);
    limits.max_alloc = Some(MAX_DECODE_BYTES);
    reader.limits(limits);
    let mut picture = reader.decode().ok()?;
    if picture.width() > max_px || picture.height() > max_px {
        picture = picture.thumbnail(max_px, max_px);
    }
    let mut out = Cursor::new(Vec::new());
    picture
        .to_rgba8()
        .write_to(&mut out, ImageFormat::Png)
        .ok()?;
    Some(out.into_inner())
}

/// The form the window can show: `data:image/png;base64,...` from base64 text.
pub fn data_url(png_base64: &str) -> String {
    format!("data:image/png;base64,{png_base64}")
}

/// A picture chosen for an item (base64), as the item keeps it: a small PNG of our own. `None` if it is not a picture.
pub fn item_icon(base64: &str) -> Option<String> {
    let bytes = B64.decode(base64.trim()).ok()?;
    clean_image(&bytes, ITEM_ICON_PX).map(|png| to_base64(&png))
}

/// A PNG as base64 text, which is how it is stored.
pub fn to_base64(png: &[u8]) -> String {
    B64.encode(png)
}

#[cfg(test)]
pub(crate) mod tests {
    use super::*;

    /// A real PNG of the given size, for tests here and in `storage`.
    pub(crate) fn png(w: u32, h: u32) -> Vec<u8> {
        let mut out = Cursor::new(Vec::new());
        image::RgbaImage::from_pixel(w, h, image::Rgba([40, 90, 200, 255]))
            .write_to(&mut out, ImageFormat::Png)
            .unwrap();
        out.into_inner()
    }

    fn size_of(bytes: &[u8]) -> (u32, u32) {
        let i = image::load_from_memory(bytes).unwrap();
        (i.width(), i.height())
    }

    #[test]
    fn the_site_of_an_address_is_its_public_host_name() {
        for (given, wanted) in [
            ("https://github.com/login", "github.com"),
            ("GitHub.com", "github.com"),
            (
                "http://user:pw@www.Example.org:8443/a?b#c",
                "www.example.org",
            ),
            ("  https://a.co.uk.  ", "a.co.uk"),
            ("https://first.org\nhttps://second.org", "first.org"),
            ("https://bücher.de", "xn--bcher-kva.de"),
        ] {
            assert_eq!(site_of(given).as_deref(), Some(wanted), "{given}");
        }
    }

    #[test]
    fn nothing_on_this_machine_or_network_is_a_site() {
        for bad in [
            "",
            "localhost",
            "http://localhost:3000",
            "http://127.0.0.1",
            "https://192.168.0.1/admin",
            "https://[::1]/",
            "https://2130706433/",
            "https://0x7f.1/",
            "https://router",
            "https://nas.local",
            "https://printer.lan",
            "https://db.internal",
            "https://thing.home.arpa",
            "https://abcdefgh.onion",
            "https://shop.example",
            "androidapp://com.example.app",
            "file:///etc/passwd",
            "ssh://github.com",
        ] {
            assert_eq!(site_of(bad), None, "{bad}");
        }
    }

    #[test]
    fn a_picture_is_written_out_again_and_made_small() {
        let big = clean_image(&png(300, 200), ICON_PX).unwrap();
        assert_eq!(size_of(&big), (64, 43));
        let small = clean_image(&png(16, 16), ICON_PX).unwrap();
        assert_eq!(size_of(&small), (16, 16), "a small icon is not blown up");
    }

    #[test]
    fn what_is_not_a_plain_image_is_refused() {
        let svg = br#"<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>"#;
        for bad in [
            &svg[..],
            b"<!doctype html><title>Not found</title>",
            b"",
            b"\x89PNG\r\n\x1a\nnot really",
        ] {
            assert_eq!(clean_image(bad, ICON_PX), None);
        }
        assert_eq!(
            clean_image(&png(MAX_SOURCE_PX + 1, 1), ICON_PX),
            None,
            "too large to be an icon"
        );
    }
}
