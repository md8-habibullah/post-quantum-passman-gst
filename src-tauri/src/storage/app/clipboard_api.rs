//! Copying, so that a secret does not outlive its time on the clipboard (`crate::clipboard`).

use super::AppCore;
use crate::clipboard::SystemClipboard;
use crate::storage::error::Result;
use std::sync::Arc;
use std::time::Duration;
use zeroize::Zeroizing;

impl AppCore {
    /// The app installs the system's clipboard; without it nothing can be copied.
    pub fn set_clipboard(&self, system: Arc<dyn SystemClipboard>) {
        self.clipboard.set_system(system);
    }

    /// `clipboard_copy`. A `secret` is marked and cleared after the time in this device's settings.
    pub fn clipboard_copy(&self, text: Zeroizing<String>, secret: bool) -> Result<()> {
        let after = secret.then(|| Duration::from_secs(self.device_get().clipboard_clear.into()));
        self.clipboard.copy(text, after)
    }

    /// The app is closing or the device is being erased: a secret still on the clipboard goes now.
    pub fn clipboard_wipe(&self) {
        self.clipboard.wipe();
    }
}
