//! The password report on an unlocked session. A child module of `session.rs`.
//!
//! Without the master password the report is refused while the vault is open on the PIN (`password_required`), and it
//! leaves out the logins that ask for the master password. With it, every login is looked at.

use super::Session;
use crate::report::{self, PasswordReport};
use crate::storage::error::{Result, StorageError};

impl Session {
    pub fn password_report(&self, password: Option<String>) -> Result<PasswordReport> {
        let (candidates, skipped) = match password {
            Some(password) => {
                self.gated(password, |_| Ok(()), |u| u.vault.report_candidates(true))?
            }
            None => self.with_unlocked(|u| {
                if u.limited {
                    return Err(StorageError::PasswordRequired);
                }
                u.vault.report_candidates(false)
            })?,
        };
        // the slow part, with the session's lock released
        Ok(report::build(candidates, skipped))
    }
}
