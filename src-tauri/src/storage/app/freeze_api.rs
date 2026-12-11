//! Freeze and unfreeze Settings (`storage/freeze.rs`, decision D71).

use super::{relock, AppCore};
use crate::storage::device::DeviceInfo;
use crate::storage::error::{Result, StorageError};
use crate::storage::freeze;
use crate::storage::session::Session;
use std::sync::Arc;

impl AppCore {
    /// Are Settings frozen on this device?
    pub fn settings_frozen(&self) -> bool {
        relock(&self.device).settings_frozen
    }

    /// The one check, run before every command (`before_command`): a command that changes a setting is refused while frozen.
    pub(super) fn refuse_if_frozen(&self, cmd: &str) -> Result<()> {
        if !freeze::is_protected(cmd) || !self.settings_frozen() {
            return Ok(());
        }
        // No account on the device (a copied `device.json`, a folder emptied by hand): nothing to protect and nobody who
        // could unfreeze it, so it starts fresh instead of refusing "Create a vault" for ever.
        let no_account = self.reg().entries().is_empty();
        if no_account {
            self.settings_forget_freeze();
            return Ok(());
        }
        Err(StorageError::Frozen)
    }

    /// The open account, which must be one of the person's own: the demo vault's password is public, so it can neither
    /// freeze nor unfreeze.
    fn own_open_session(&self) -> Result<Arc<Session>> {
        let (id, session) = self.active_session().ok_or(StorageError::Locked)?;
        if !session.status()?.unlocked {
            return Err(StorageError::Locked);
        }
        if relock(&self.device).demo_profile.as_deref() == Some(id.as_str()) {
            return Err(StorageError::invalid(
                "Open one of your own accounts first. The demo vault cannot freeze Settings.",
            ));
        }
        Ok(session)
    }

    /// Freeze Settings. One tap, no password: it only ever takes a power away. Freezing twice is fine.
    pub fn settings_freeze(&self) -> Result<DeviceInfo> {
        self.own_open_session()?;
        self.device_update(|d| d.settings_frozen = true)
    }

    /// Unfreeze Settings with the master password of the open account. A vault opened with the PIN is fine: the password is in the call.
    pub fn settings_unfreeze(&self, password: String) -> Result<DeviceInfo> {
        let session = self.own_open_session()?;
        session.confirm_password(password)?;
        self.device_update(|d| d.settings_frozen = false)
    }

    /// The erase starts the device over, so it does not stay frozen.
    pub(super) fn settings_forget_freeze(&self) {
        if self.settings_frozen() {
            let _ = self.device_update(|d| d.settings_frozen = false);
        }
    }
}
