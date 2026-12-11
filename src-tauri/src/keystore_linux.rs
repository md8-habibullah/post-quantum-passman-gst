//! The Linux key store behind an account PIN: the desktop's Secret Service (gnome-keyring, KWallet and the like) over D-Bus.
//!
//! One item per account, found by its attributes (`application=hexis`, `kind=pin-start`, `profile=<id>`), holding the 32-byte
//! device secret of `ai-docs/ARCHITECTURE.md` §5.2 (decision D70). The secret travels over an encrypted session. Nothing here
//! writes a file. Anything that goes wrong (no Secret Service on this desktop, the keyring locked and the prompt closed, an item
//! of the wrong size) answers [`StorageError::PinUnavailable`], and the PIN then falls back to what it was before D70.
//!
//! Each call makes its own connection: a PIN is set or typed rarely, and a connection that is not kept cannot go stale.

use crate::storage::devkey::{DeviceKeystore, DeviceSecret};
use crate::storage::error::{Result, StorageError};
use secret_service::blocking::SecretService;
use secret_service::EncryptionType;
use std::collections::HashMap;
use zeroize::Zeroizing;

pub struct SecretServiceKeystore;

const LABEL: &str = "Hexis: PIN key of one account";

fn attributes(id: &str) -> HashMap<&str, &str> {
    HashMap::from([
        ("application", "hexis"),
        ("kind", "pin-start"),
        ("profile", id),
    ])
}

/// Account ids are UUIDs made by the core. Anything else is refused before it reaches the system.
fn valid(id: &str) -> bool {
    !id.is_empty() && id.len() <= 64 && id.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'-')
}

fn gone<E>(_: E) -> StorageError {
    StorageError::PinUnavailable
}

fn connect() -> Result<SecretService<'static>> {
    SecretService::connect(EncryptionType::Dh).map_err(gone)
}

impl DeviceKeystore for SecretServiceKeystore {
    fn available(&self) -> bool {
        // Asks only whether there is a service and a default keyring. It never unlocks anything, so it never shows a prompt:
        // the account list asks this often.
        match connect() {
            Ok(ss) => ss.get_default_collection().is_ok(),
            Err(_) => false,
        }
    }

    fn put(&self, id: &str, secret: &[u8; 32]) -> Result<()> {
        if !valid(id) {
            return Err(StorageError::PinUnavailable);
        }
        let ss = connect()?;
        let keyring = ss.get_default_collection().map_err(gone)?;
        keyring.ensure_unlocked().map_err(gone)?;
        keyring
            .create_item(
                LABEL,
                attributes(id),
                secret,
                true,
                "application/octet-stream",
            )
            .map_err(gone)?;
        Ok(())
    }

    fn get(&self, id: &str) -> Result<Option<DeviceSecret>> {
        if !valid(id) {
            return Err(StorageError::PinUnavailable);
        }
        let ss = connect()?;
        let found = ss.search_items(attributes(id)).map_err(gone)?;
        let item = match (found.unlocked.first(), found.locked.first()) {
            (Some(item), _) => item,
            (None, Some(item)) => {
                item.unlock().map_err(gone)?;
                item
            }
            (None, None) => return Ok(None),
        };
        let bytes = Zeroizing::new(item.get_secret().map_err(gone)?);
        if bytes.len() != 32 {
            return Err(StorageError::PinUnavailable);
        }
        let mut out = Zeroizing::new([0u8; 32]);
        out.copy_from_slice(&bytes);
        Ok(Some(out))
    }

    fn delete(&self, id: &str) -> Result<()> {
        if !valid(id) {
            return Ok(());
        }
        // No service means nothing to delete.
        let Ok(ss) = connect() else {
            return Ok(());
        };
        let found = ss.search_items(attributes(id)).map_err(gone)?;
        for item in found.unlocked.iter().chain(found.locked.iter()) {
            item.delete().map_err(gone)?;
        }
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    /// Against the real Secret Service of the session this runs in, with an id no account has. Run by hand:
    /// `cargo test --lib keystore_linux -- --ignored`. It leaves nothing behind.
    #[test]
    #[ignore = "needs a Secret Service on the session bus"]
    fn a_secret_goes_in_comes_back_is_replaced_and_goes_away() {
        let store = SecretServiceKeystore;
        assert!(
            store.available(),
            "no Secret Service with a default keyring here"
        );
        let id = "00000000-test-hexis-keystore";
        store.delete(id).unwrap();
        assert!(store.get(id).unwrap().is_none());
        store.put(id, &[7u8; 32]).unwrap();
        assert_eq!(*store.get(id).unwrap().unwrap(), [7u8; 32]);
        store.put(id, &[9u8; 32]).unwrap();
        assert_eq!(
            *store.get(id).unwrap().unwrap(),
            [9u8; 32],
            "a second put replaces the first"
        );
        store.delete(id).unwrap();
        assert!(store.get(id).unwrap().is_none());
        store.delete(id).unwrap(); // deleting what is not there is not an error
    }

    #[test]
    fn an_id_that_is_not_an_account_id_is_refused_before_it_reaches_the_system() {
        let store = SecretServiceKeystore;
        for bad in ["", "a b", "x/../y", "id\0", &"a".repeat(65)] {
            assert!(matches!(
                store.put(bad, &[1; 32]),
                Err(StorageError::PinUnavailable)
            ));
            assert!(matches!(store.get(bad), Err(StorageError::PinUnavailable)));
        }
    }
}
