//! The device's own key store: where the secret lives that makes a PIN-wrapped vault key useless to someone who only
//! has the files (`ai-docs/ARCHITECTURE.md` §5.2, decision D70).
//!
//! One random 32-byte secret per account. It is made by the core, handed to the key store and read back only when the
//! PIN is typed. It is never written to a file by Hexis and never part of a backup, a sync or an export. The real stores
//! are the Secret Service on a Linux desktop (`crate::keystore_linux`) and the Android Keystore on a phone
//! (`crate::keystore_android`); a device without one answers [`NoKeystore`] and the PIN then works only while Hexis stays
//! open, exactly as before.

use super::error::{Result, StorageError};
use std::collections::HashMap;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Mutex;
use zeroize::Zeroizing;

pub type DeviceSecret = Zeroizing<[u8; 32]>;

pub trait DeviceKeystore: Send + Sync {
    /// Is there a working system key store on this device right now? May talk to the system, so callers cache it.
    fn available(&self) -> bool;
    /// Keep `secret` for the account `id`, replacing an earlier one.
    fn put(&self, id: &str, secret: &[u8; 32]) -> Result<()>;
    /// The secret kept for `id`; `None` when there is none (never made, or the user cleared the store).
    fn get(&self, id: &str) -> Result<Option<DeviceSecret>>;
    /// Forget the secret of `id`. Not having one is not an error.
    fn delete(&self, id: &str) -> Result<()>;
}

/// The key store of a device that has none: nothing can be kept, so no PIN ever opens Hexis from the files.
pub struct NoKeystore;

impl DeviceKeystore for NoKeystore {
    fn available(&self) -> bool {
        false
    }
    fn put(&self, _: &str, _: &[u8; 32]) -> Result<()> {
        Err(unavailable())
    }
    fn get(&self, _: &str) -> Result<Option<DeviceSecret>> {
        Err(unavailable())
    }
    fn delete(&self, _: &str) -> Result<()> {
        Ok(())
    }
}

pub fn unavailable() -> StorageError {
    StorageError::PinUnavailable
}

/// A key store in memory: the secrets go when the process ends. For tests and for the development shim of the
/// browser tests (which keeps one on disk of its own); never installed in the app.
#[derive(Default)]
pub struct MemoryKeystore {
    secrets: Mutex<HashMap<String, [u8; 32]>>,
    broken: AtomicBool,
}

impl MemoryKeystore {
    pub fn new() -> Self {
        Self::default()
    }

    /// Pretend the system store stopped answering (locked, removed): every call fails until it is switched back.
    pub fn set_broken(&self, broken: bool) {
        self.broken.store(broken, Ordering::SeqCst);
    }

    /// How many secrets are kept (tests).
    pub fn len(&self) -> usize {
        self.secrets.lock().unwrap_or_else(|p| p.into_inner()).len()
    }

    pub fn is_empty(&self) -> bool {
        self.len() == 0
    }

    pub fn has(&self, id: &str) -> bool {
        self.secrets
            .lock()
            .unwrap_or_else(|p| p.into_inner())
            .contains_key(id)
    }
}

impl DeviceKeystore for MemoryKeystore {
    fn available(&self) -> bool {
        !self.broken.load(Ordering::SeqCst)
    }

    fn put(&self, id: &str, secret: &[u8; 32]) -> Result<()> {
        if !self.available() {
            return Err(unavailable());
        }
        self.secrets
            .lock()
            .unwrap_or_else(|p| p.into_inner())
            .insert(id.to_string(), *secret);
        Ok(())
    }

    fn get(&self, id: &str) -> Result<Option<DeviceSecret>> {
        if !self.available() {
            return Err(unavailable());
        }
        Ok(self
            .secrets
            .lock()
            .unwrap_or_else(|p| p.into_inner())
            .get(id)
            .map(|s| Zeroizing::new(*s)))
    }

    fn delete(&self, id: &str) -> Result<()> {
        self.secrets
            .lock()
            .unwrap_or_else(|p| p.into_inner())
            .remove(id);
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_secret_is_kept_replaced_and_forgotten() {
        let ks = MemoryKeystore::new();
        assert_eq!(ks.get("a").unwrap(), None);
        ks.put("a", &[1; 32]).unwrap();
        assert_eq!(*ks.get("a").unwrap().unwrap(), [1; 32]);
        ks.put("a", &[2; 32]).unwrap();
        assert_eq!(*ks.get("a").unwrap().unwrap(), [2; 32]);
        ks.delete("a").unwrap();
        ks.delete("a").unwrap();
        assert!(ks.get("a").unwrap().is_none());
    }

    #[test]
    fn a_device_without_a_key_store_keeps_nothing() {
        let ks = NoKeystore;
        assert!(!ks.available());
        assert_eq!(ks.put("a", &[1; 32]).unwrap_err().code(), "pin_unavailable");
        assert_eq!(ks.get("a").unwrap_err().code(), "pin_unavailable");
    }

    #[test]
    fn a_store_that_stops_answering_fails_loudly() {
        let ks = MemoryKeystore::new();
        ks.put("a", &[1; 32]).unwrap();
        ks.set_broken(true);
        assert!(!ks.available());
        assert!(ks.get("a").is_err());
        ks.set_broken(false);
        assert!(ks.get("a").unwrap().is_some());
    }
}
