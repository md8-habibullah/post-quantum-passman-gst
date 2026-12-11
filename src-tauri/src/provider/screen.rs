//! What a phone's screen holds, for autofill on Android (`ai-docs/AUTOFILL.md` §7). Pure functions: the Kotlin service
//! (`scripts/android/HexisAutofillService.kt`) only describes the boxes; which of them are filled, and for whom, is decided
//! here.
//!
//! The screen proves little. Any app may write any web address on its own boxes, and a browser may show boxes of several
//! websites at once. So: an address counts only from a trusted browser, only boxes with the same address as the tapped one
//! are touched, and whatever is unclear is "no".

use crate::autofill::{self, same_site};
use crate::passkey::{b64, origin};
use serde::Deserialize;
use std::sync::OnceLock;

/// Google's list of browsers that may name a page's origin (the one passkeys use).
const BROWSERS: &str = include_str!("../../../assets/passkey/privileged_apps.json");

// Android's `InputType` values.
const MASK_CLASS: u32 = 0x0f;
const MASK_VARIATION: u32 = 0x0ff0;
const CLASS_TEXT: u32 = 0x01;
const CLASS_NUMBER: u32 = 0x02;
const NUMBER_PASSWORD: u32 = 0x10;
const TEXT_EMAIL: u32 = 0x20;
const TEXT_PASSWORD: u32 = 0x80;
const TEXT_VISIBLE_PASSWORD: u32 = 0x90;
const TEXT_WEB_EMAIL: u32 = 0xd0;
const TEXT_WEB_PASSWORD: u32 = 0xe0;

#[derive(Debug, Default, Clone, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct Screen {
    /// The app whose window this is, as the system names it.
    pub package: String,
    /// SHA-256 of its one signing certificate, base64url. Absent when it cannot be read.
    pub cert_sha256: Option<String>,
    /// The visible text boxes, in the order they stand on the screen.
    pub fields: Vec<Field>,
}

#[derive(Debug, Default, Clone, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct Field {
    /// Android's autofill hints.
    pub hints: Vec<String>,
    pub input_type: u32,
    pub html_type: Option<String>,
    pub autocomplete: Option<String>,
    /// The HTML name and id, the view's resource name and its placeholder text.
    pub names: Vec<String>,
    /// The web addresses above this box, outermost first.
    pub web: Vec<Web>,
    /// The box the person tapped.
    pub focused: bool,
}

#[derive(Debug, Default, Clone, PartialEq, Eq, Deserialize)]
#[serde(default)]
pub struct Web {
    pub scheme: Option<String>,
    pub domain: String,
}

/// The boxes to fill, as positions in [`Screen::fields`].
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Boxes {
    pub username: Option<usize>,
    pub password: Option<usize>,
}

/// Who the boxes belong to.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Target {
    /// A web page in a trusted browser.
    Web { origin: String, host: String },
    /// Any other app: it gets only what a website says is its own.
    App {
        package: String,
        cert_sha256: [u8; 32],
    },
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum Role {
    Password,
    Username,
    Text,
    /// Never receives a saved value.
    Never,
}

fn has_token(value: Option<&str>, token: &str) -> bool {
    value.is_some_and(|v| {
        v.split_ascii_whitespace()
            .any(|t| t.eq_ignore_ascii_case(token))
    })
}

fn has_hint(field: &Field, names: &[&str]) -> bool {
    field
        .hints
        .iter()
        .any(|h| names.iter().any(|n| h.eq_ignore_ascii_case(n)))
}

fn marked_current(field: &Field) -> bool {
    has_token(field.autocomplete.as_deref(), "current-password")
}

fn role(field: &Field) -> Role {
    let auto = field.autocomplete.as_deref();
    let html = field.html_type.as_deref().map(str::to_ascii_lowercase);
    let html = html.as_deref();
    let words = field
        .names
        .iter()
        .map(|n| n.to_ascii_lowercase())
        .collect::<Vec<_>>()
        .join(" ");

    if has_token(auto, "new-password")
        || has_token(auto, "one-time-code")
        || has_hint(
            field,
            &[
                "newPassword",
                "newUsername",
                "smsOTPCode",
                "emailOTPCode",
                "2faAppOTPCode",
            ],
        )
        || field.hints.iter().any(|h| h.starts_with("creditCard"))
        || matches!(
            html,
            Some(
                "hidden"
                    | "checkbox"
                    | "radio"
                    | "submit"
                    | "button"
                    | "reset"
                    | "image"
                    | "file"
                    | "search"
            )
        )
        || words.contains("search")
    {
        return Role::Never;
    }
    if marked_current(field) || has_hint(field, &["password"]) || html == Some("password") {
        return Role::Password;
    }
    if has_token(auto, "username")
        || has_token(auto, "email")
        || has_hint(field, &["username", "emailAddress"])
        || html == Some("email")
    {
        return Role::Username;
    }

    let class = field.input_type & MASK_CLASS;
    let variation = field.input_type & MASK_VARIATION;
    let like_a_name = !words.contains("pass")
        && ["user", "email", "e-mail", "login", "account"]
            .iter()
            .any(|w| words.contains(w));
    if class == CLASS_TEXT && variation == TEXT_VISIBLE_PASSWORD && like_a_name {
        // some apps mark a plain name box "visible password" to quiet the keyboard's suggestions
        return Role::Username;
    }
    if (class == CLASS_TEXT
        && matches!(
            variation,
            TEXT_PASSWORD | TEXT_VISIBLE_PASSWORD | TEXT_WEB_PASSWORD
        ))
        || (class == CLASS_NUMBER && variation == NUMBER_PASSWORD)
    {
        return Role::Password;
    }
    if (class == CLASS_TEXT && matches!(variation, TEXT_EMAIL | TEXT_WEB_EMAIL)) || like_a_name {
        return Role::Username;
    }
    Role::Text
}

/// The web address a box is part of: the innermost one above it.
fn home(field: &Field) -> Option<String> {
    field.web.last().map(|w| w.domain.to_ascii_lowercase())
}

/// Which boxes a fill would go into. `None`: nothing here is safe to fill, or the tapped box is not part of a sign-in.
pub fn boxes(fields: &[Field]) -> Option<Boxes> {
    let tapped = fields.iter().position(|f| f.focused)?;
    let address = home(&fields[tapped]);
    // only boxes of the same address as the tapped one exist from here on
    let here: Vec<(usize, Role)> = fields
        .iter()
        .enumerate()
        .filter(|(_, f)| home(f) == address)
        .map(|(i, f)| (i, role(f)))
        .collect();

    let passwords: Vec<usize> = here
        .iter()
        .filter(|(_, r)| *r == Role::Password)
        .map(|(i, _)| *i)
        .collect();
    let current = passwords
        .iter()
        .copied()
        .find(|&i| marked_current(&fields[i]));
    // two password boxes and no "current password" mark: a sign-up or change form
    if passwords.len() > 1 && current.is_none() {
        return None;
    }
    let password = current.or_else(|| passwords.first().copied());

    let username = match password {
        Some(p) => {
            let before: Vec<&(usize, Role)> = here
                .iter()
                .filter(|(i, r)| *i < p && matches!(r, Role::Username | Role::Text))
                .collect();
            before
                .iter()
                .rev()
                .find(|(_, r)| *r == Role::Username)
                .or(before.last())
                .map(|(i, _)| *i)
        }
        // the first step of a two-step sign-in: only a box that says it is for the name
        None => here
            .iter()
            .any(|&(i, r)| i == tapped && r == Role::Username)
            .then_some(tapped),
    };

    (password == Some(tapped) || username == Some(tapped)).then_some(Boxes { username, password })
}

fn browser_certs() -> &'static [(String, [u8; 32])] {
    static LIST: OnceLock<Vec<(String, [u8; 32])>> = OnceLock::new();
    LIST.get_or_init(|| {
        let list: serde_json::Value =
            serde_json::from_str(BROWSERS).expect("the browser list is JSON");
        let mut out = Vec::new();
        for app in list["apps"].as_array().into_iter().flatten() {
            let Some(package) = app["info"]["package_name"].as_str() else {
                continue;
            };
            for signature in app["info"]["signatures"].as_array().into_iter().flatten() {
                // test builds of a browser are not trusted to say where a password goes
                if signature["build"].as_str() != Some("release") {
                    continue;
                }
                if let Some(cert) = signature["cert_fingerprint_sha256"]
                    .as_str()
                    .and_then(origin::fingerprint_bytes)
                {
                    out.push((package.to_string(), cert));
                }
            }
        }
        out
    })
}

/// A trusted browser: the package and the certificate it is signed with are both on the list.
pub fn is_browser(package: &str, cert_sha256: &[u8; 32]) -> bool {
    browser_certs()
        .iter()
        .any(|(p, c)| p == package && c == cert_sha256)
}

fn plain_package(package: &str) -> bool {
    package.contains('.')
        && package.split('.').all(|label| {
            !label.is_empty()
                && label
                    .bytes()
                    .all(|b| b.is_ascii_alphanumeric() || b == b'_')
        })
}

fn web_target(chain: &[Web]) -> Option<Target> {
    let host = chain.last()?.domain.to_ascii_lowercase();
    // nothing on a page that is not encrypted, wherever in the chain
    if chain.iter().any(|w| {
        w.scheme
            .as_deref()
            .is_some_and(|s| !s.is_empty() && !s.eq_ignore_ascii_case("https"))
    }) {
        return None;
    }
    // Chrome writes the word "null" for a sandboxed frame; a frame of another site than its page gets nothing
    if host == "null"
        || chain
            .iter()
            .any(|w| !same_site(&w.domain.to_ascii_lowercase(), &host))
    {
        return None;
    }
    let origin = format!("https://{host}");
    autofill::page(&origin)?;
    Some(Target::Web { origin, host })
}

fn target(screen: &Screen) -> Option<Target> {
    let tapped = screen.fields.iter().find(|f| f.focused)?;
    if !plain_package(&screen.package) {
        return None;
    }
    let cert: [u8; 32] = b64::decode(screen.cert_sha256.as_deref()?)
        .ok()?
        .try_into()
        .ok()?;
    if is_browser(&screen.package, &cert) {
        // a browser's own boxes (the address bar) have no web address and get nothing
        web_target(&tapped.web)
    } else {
        Some(Target::App {
            package: screen.package.clone(),
            cert_sha256: cert,
        })
    }
}

/// The boxes to fill and who they belong to, or `None` when nothing may be offered.
pub fn read(screen: &Screen) -> Option<(Boxes, Target)> {
    Some((boxes(&screen.fields)?, target(screen)?))
}

/// The website an app's package name points to (`com.example.android` → `example.com`). It only chooses which website to
/// ASK about the app; the website's own list decides.
pub fn family_domain(package: &str) -> Option<String> {
    let reversed = package
        .split('.')
        .rev()
        .collect::<Vec<_>>()
        .join(".")
        .to_ascii_lowercase();
    autofill::site_of(&reversed)
        .filter(|site| origin::plain_host(site))
        .map(str::to_string)
}

#[cfg(test)]
mod tests;
