//! Which passwords the report looks at (`crate::report`). A child module of `vault.rs`. The password rules (locked, the
//! PIN) are applied by the session before it runs.

use super::autofill::{slots, value_of};
use super::Vault;
use crate::report::{own_words, Candidate, ReportLogin};
use crate::storage::error::Result;
use zeroize::Zeroizing;

impl Vault {
    /// Every password of every login that is not archived or in the Trash, and how many logins were left out. With
    /// `flagged` false, the logins that ask for the master password are counted and not opened further: saying which
    /// other login shares their password would give theirs away.
    pub fn report_candidates(&self, flagged: bool) -> Result<(Vec<Candidate>, u32)> {
        let mut out = Vec::new();
        let mut skipped = 0;
        self.each_current_login(|summary, payload| {
            let addresses = payload.fields.get("url").map_or("", String::as_str);
            let sign_ins: Vec<(u32, &str)> = slots(payload)
                .into_iter()
                .filter_map(|slot| value_of(payload, "password", slot).map(|p| (slot, p)))
                .collect();
            if summary.reprompt && !flagged {
                skipped += u32::from(!sign_ins.is_empty());
                return;
            }
            for (slot, password) in sign_ins {
                let username = value_of(payload, "username", slot).map(str::to_string);
                out.push(Candidate {
                    words: own_words(&summary.title, username.as_deref(), addresses),
                    login: ReportLogin {
                        item_id: summary.id.clone(),
                        slot,
                        title: summary.title.clone(),
                        username,
                    },
                    password: Zeroizing::new(password.to_string()),
                });
            }
        })?;
        Ok((out, skipped))
    }
}
