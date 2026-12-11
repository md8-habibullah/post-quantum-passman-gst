//! Autofill on an unlocked session (`ai-docs/AUTOFILL.md`). A child module of `session.rs`.
//!
//! Releasing a password asks for what showing it in the app would ask: nothing extra for an ordinary login in a vault
//! opened with the master password; the master password for a login that asks for it and for every login while the
//! vault was opened with the PIN (`password_required`).

use super::Session;
use crate::autofill::{self, Page};
use crate::storage::error::{Result, StorageError};
use crate::storage::vault::autofill::{FillMatch, Filled};

fn page_of(origin: &str) -> Result<Page> {
    autofill::page(origin)
        .ok_or_else(|| StorageError::invalid("Hexis fills only on secure (https) pages."))
}

impl Session {
    /// The sign-ins saved for the page at `origin`.
    pub fn fill_matches(&self, origin: &str) -> Result<Vec<FillMatch>> {
        let page = page_of(origin)?;
        self.with_unlocked(|u| u.vault.fill_matches(&page))
    }

    /// The websites to ask about an Android app.
    pub fn fill_app_hosts(&self, package: &str, family: Option<&str>) -> Result<Vec<String>> {
        self.with_unlocked(|u| u.vault.fill_app_hosts(package, family))
    }

    /// The username and password of one of them.
    pub fn fill_values(
        &self,
        origin: &str,
        item_id: &str,
        slot: u32,
        password: Option<String>,
    ) -> Result<Filled> {
        let page = page_of(origin)?;
        self.gated_item(
            item_id,
            password,
            |u| u.vault.require_active(item_id),
            |u| u.vault.fill_values(item_id, slot, &page),
        )
    }
}
