//! What the vault does for autofill (`ai-docs/AUTOFILL.md`): which logins belong to a page, and the username and
//! password of one of them. A child module of `vault.rs`, like `vault_passkey.rs`. The password rules (locked, "ask
//! again" logins, the PIN) are applied by the session before any of it runs.

use super::{IndexEntry, Vault};
use crate::autofill::{best_fit, saved_host, site_of, Fit, Page};
use crate::storage::error::{Result, StorageError};
use crate::storage::model::{instance_key, parse_key, urls_of, ItemPayload, ItemSummary, ItemType};
use serde::Serialize;
use zeroize::Zeroizing;

/// How many sign-ins one list offers.
pub const MAX_FILL_MATCHES: usize = 50;

/// How many websites are asked about one app (each is a request over the network).
pub const MAX_APP_HOSTS: usize = 4;

/// One sign-in that belongs to the page. Nothing here is secret: the list shows the same words.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FillMatch {
    pub item_id: String,
    /// Which of the login's sign-ins (1 is the first).
    pub slot: u32,
    pub title: String,
    pub username: Option<String>,
    /// The host of the saved address that fits the page best.
    pub saved_for: String,
    /// The saved address is the page's own, not only the same site's.
    pub exact: bool,
    pub has_password: bool,
    pub reprompt: bool,
}

/// What goes into the page. Wiped when dropped.
pub struct Filled {
    pub username: Option<Zeroizing<String>>,
    pub password: Option<Zeroizing<String>>,
}

/// `Debug` says which parts are there and never what they are.
impl std::fmt::Debug for Filled {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        write!(
            f,
            "Filled(username: {}, password: {})",
            self.username.is_some(),
            self.password.is_some()
        )
    }
}

pub(super) fn value_of<'a>(payload: &'a ItemPayload, base: &str, slot: u32) -> Option<&'a str> {
    payload
        .fields
        .get(&instance_key(base, slot))
        .map(String::as_str)
        .filter(|v| !v.is_empty())
}

/// `androidapp://com.example.app`, as an Android password manager saves the app a login belongs to.
fn names_app(line: &str, package: &str) -> bool {
    line.split_once("://").is_some_and(|(scheme, rest)| {
        scheme.eq_ignore_ascii_case("androidapp") && rest.trim_end_matches('/') == package
    })
}

/// The numbers of the sign-ins that hold a username or a password.
pub(super) fn slots(payload: &ItemPayload) -> Vec<u32> {
    let mut out: Vec<u32> = payload
        .fields
        .iter()
        .filter(|(_, v)| !v.is_empty())
        .filter_map(|(k, _)| parse_key(k))
        .filter(|(base, _)| matches!(*base, "username" | "password"))
        .map(|(_, n)| n)
        .collect();
    out.sort_unstable();
    out.dedup();
    out
}

impl Vault {
    /// Every login that is in use: what autofill and the password report look at. Archived and deleted logins are left
    /// out, and a damaged one is skipped (the vault reports it elsewhere).
    pub(super) fn each_current_login(
        &self,
        mut found: impl FnMut(&ItemSummary, &ItemPayload),
    ) -> Result<()> {
        for row in self.store.all_item_rows()? {
            let Some(IndexEntry::Active(summary)) = self.index.get(&row.id) else {
                continue;
            };
            if summary.archived || summary.item_type != ItemType::Login {
                continue;
            }
            let Ok(payload) = self.open_row(&row) else {
                continue;
            };
            found(summary, &payload);
        }
        Ok(())
    }

    /// The websites to ask about an app: those of logins that name the app, then those of logins on the site its package
    /// name points to. This only chooses whom to ask; the website's own list decides (`provider::screen`).
    pub fn fill_app_hosts(&self, package: &str, family: Option<&str>) -> Result<Vec<String>> {
        let mut named = Vec::new();
        let mut related = Vec::new();
        self.each_current_login(|_, payload| {
            let addresses = payload.fields.get("url").map_or("", String::as_str);
            let linked = urls_of(addresses).any(|line| names_app(line, package));
            for host in urls_of(addresses).filter_map(saved_host) {
                if linked {
                    named.push(host);
                } else if family.is_some() && site_of(&host) == family {
                    related.push(host);
                }
            }
        })?;
        named.sort();
        related.sort();
        let mut out: Vec<String> = Vec::new();
        for host in named.into_iter().chain(related) {
            if !out.contains(&host) {
                out.push(host);
            }
        }
        out.truncate(MAX_APP_HOSTS);
        Ok(out)
    }

    /// The sign-ins that belong to the page: the page's own first, then by name.
    pub fn fill_matches(&self, page: &Page) -> Result<Vec<FillMatch>> {
        let mut out = Vec::new();
        self.each_current_login(|summary, payload| {
            let addresses = payload.fields.get("url").map_or("", String::as_str);
            let Some((fit, saved_for)) = best_fit(addresses, page) else {
                return;
            };
            for slot in slots(payload) {
                out.push(FillMatch {
                    item_id: summary.id.clone(),
                    slot,
                    title: summary.title.clone(),
                    username: value_of(payload, "username", slot).map(str::to_string),
                    saved_for: saved_for.clone(),
                    exact: fit == Fit::Exact,
                    has_password: value_of(payload, "password", slot).is_some(),
                    reprompt: summary.reprompt,
                });
            }
        })?;
        out.sort_by_cached_key(|m| (!m.exact, m.title.to_lowercase(), m.item_id.clone(), m.slot));
        out.truncate(MAX_FILL_MATCHES);
        Ok(out)
    }

    /// The username and password of one sign-in, only if its login belongs to the page. The list made the same check;
    /// it is made again here so that nothing but this rule decides what a page gets.
    pub fn fill_values(&self, id: &str, slot: u32, page: &Page) -> Result<Filled> {
        self.require_active(id)?;
        let (payload, _) = self.load_latest(id)?;
        let addresses = payload.fields.get("url").map_or("", String::as_str);
        let archived = matches!(self.entry(id)?, IndexEntry::Active(s) if s.archived);
        if payload.item_type != ItemType::Login || archived || best_fit(addresses, page).is_none() {
            return Err(StorageError::invalid(
                "That login is not saved for this website.",
            ));
        }
        let take = |base: &str| value_of(&payload, base, slot).map(|v| Zeroizing::new(v.into()));
        let filled = Filled {
            username: take("username"),
            password: take("password"),
        };
        if filled.username.is_none() && filled.password.is_none() {
            return Err(StorageError::invalid("That sign-in is empty."));
        }
        Ok(filled)
    }
}
