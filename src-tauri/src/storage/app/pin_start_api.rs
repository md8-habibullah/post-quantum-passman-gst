//! The PIN that opens an account from nothing (`ai-docs/ARCHITECTURE.md` §5.2, decision D70).
//!
//! Setting a PIN also seals the vault key under it and under a random secret kept in the device's own key store
//! (`devkey.rs`). On the next start the PIN screen asks for the PIN first; the key comes out only with both. The sealed
//! key and the count of wrong tries are one small file in the account's folder (`pin_start.rs`). Anything that goes wrong
//! here (no key store, a damaged file, the secret gone) leaves the PIN as it was before this existed: it works while
//! Hexis stays open, and the master password opens everything else.

use super::{relock, AppCore};
use crate::crypto::pin_wrap::{self, PinWrapped};
use crate::crypto::{now_millis, rng, CryptoError, MasterPassword};
use crate::gate::credential;
use crate::storage::devkey::DeviceKeystore;
use crate::storage::error::{Result, StorageError};
use crate::storage::pin_start::{self, PinStart, MAX_WRONG};
use crate::storage::profiles::ProfileInfo;
use crate::storage::session::Session;
use std::path::PathBuf;
use std::sync::atomic::Ordering;
use std::sync::Arc;
use std::time::{Duration, Instant};
use zeroize::Zeroizing;

/// How long a "the key store is there" answer is trusted. A "no" is asked again after this long, so a desktop whose
/// keyring starts a little after Hexis is not written off for the whole run.
const KEYSTORE_RECHECK: Duration = Duration::from_secs(30);

impl AppCore {
    /// Use the system's key store for the secret behind a PIN-wrapped vault key (the app installs the real one at
    /// start). Without one, no PIN opens Hexis from the files.
    pub fn set_keystore(&self, keystore: Arc<dyn DeviceKeystore>) {
        *self.keystore.write().unwrap_or_else(|p| p.into_inner()) = keystore;
        *relock(&self.keystore_seen) = None;
    }

    /// Switch the waits after the third and fourth wrong PIN on or off. On in the app; the test fixtures and the
    /// browser-test shim turn them off so that five wrong tries can be made in a row without waiting two and a half
    /// minutes. Never reachable from a command.
    pub fn set_pin_waits(&self, on: bool) {
        self.pin_waits_on.store(on, Ordering::SeqCst);
    }

    fn wait_ms(&self, failures: u8) -> u64 {
        if self.pin_waits_on.load(Ordering::SeqCst) {
            pin_start::wait_after(failures)
        } else {
            0
        }
    }

    fn keystore(&self) -> Arc<dyn DeviceKeystore> {
        Arc::clone(&self.keystore.read().unwrap_or_else(|p| p.into_inner()))
    }

    /// Can this device keep the secret? Cached, because the account list asks often and the system may be slow.
    pub(super) fn keystore_available(&self) -> bool {
        let mut seen = relock(&self.keystore_seen);
        if let Some((at, yes)) = *seen {
            if yes || at.elapsed() < KEYSTORE_RECHECK {
                return yes;
            }
        }
        let yes = self.keystore().available();
        *seen = Some((Instant::now(), yes));
        yes
    }

    fn profile_folder(&self, id: &str) -> Option<PathBuf> {
        let reg = self.reg();
        let entry = reg.get(id)?;
        reg.profile_dir(entry)
    }

    /// Does this account have a PIN-wrapped key on this device? (A file, no system call.)
    pub(super) fn pin_start_exists(&self, id: &str) -> bool {
        // one look at the registry, its lock let go before the file is asked about
        let folder = {
            let reg = self.reg();
            match reg.get(id) {
                Some(entry) if entry.pin.is_some() => reg.profile_dir(entry),
                _ => None,
            }
        };
        folder.is_some_and(|f| pin_start::exists(&f))
    }

    /// Set the flags the screens read: the PIN opens this account after a restart, and this device can do that.
    pub(super) fn decorate(&self, p: &mut ProfileInfo) {
        p.pin_start = self.pin_start_exists(&p.id);
    }

    /// Delete the sealed key and the device secret of one account.
    pub(super) fn pin_start_wipe(&self, id: &str) {
        if let Some(folder) = self.profile_folder(id) {
            pin_start::remove(&folder);
        }
        let _ = self.keystore().delete(id);
    }

    /// Delete them for every account ("Log out", and before the device is erased).
    pub(super) fn pin_start_wipe_all(&self) {
        // only accounts that have a PIN can have a secret in the key store; the others never cause a call to it
        let ids: Vec<String> = self
            .reg()
            .entries()
            .iter()
            .filter(|e| e.pin.is_some())
            .map(|e| e.id.clone())
            .collect();
        for id in ids {
            self.pin_start_wipe(&id);
        }
    }

    /// Seal the open vault's key under `pin` and a fresh device secret. `false` when that was not possible, which is
    /// not an error: the PIN is then the in-memory kind it always was.
    pub(super) fn pin_start_store(&self, id: &str, session: &Session, pin: &str) -> bool {
        let Some(folder) = self.profile_folder(id) else {
            return false;
        };
        let keystore = self.keystore();
        let fail = |keystore: &Arc<dyn DeviceKeystore>| {
            pin_start::remove(&folder);
            let _ = keystore.delete(id);
            false
        };
        if !self.keystore_available() {
            return fail(&keystore);
        }
        let (Ok(pin), Ok(secret)) = (MasterPassword::new(pin), rng::array::<32>()) else {
            return fail(&keystore);
        };
        let secret = Zeroizing::new(secret);
        let params = credential::gate_params(&self.cfg.kdf);
        let wrapped = session.with_root_key(|root, bundle| {
            pin_wrap::wrap(
                root,
                &pin,
                &secret,
                id,
                &pin_wrap::binding_of(&bundle.wrapped_root_key.envelope),
                &params,
            )
        });
        let Ok(Ok(wrapped)) = wrapped else {
            return fail(&keystore);
        };
        // The secret first: a file without its secret is only useless, a secret without a file only wasted.
        if keystore.put(id, &secret).is_err()
            || pin_start::write(&folder, &PinStart::fresh(wrapped)).is_err()
        {
            return fail(&keystore);
        }
        true
    }

    /// The PIN, typed on the lock screen of an account whose vault is **not** open in memory: the key is unsealed from
    /// the file and the device secret, and the vault opens limited. Every try is counted before it is checked.
    pub(super) fn unlock_cold(&self, id: &str, session: &Arc<Session>, pin: &str) -> Result<()> {
        let folder = self.profile_folder(id).ok_or(StorageError::Locked)?;
        // One try at a time, so two quick calls cannot both be counted as the same try.
        let _one_at_a_time = relock(&self.pin_tries);
        let mut file = match pin_start::read(&folder) {
            Ok(Some(f)) => f,
            Ok(None) => return Err(StorageError::Locked),
            Err(_) => {
                self.pin_start_wipe(id);
                return Err(StorageError::PinUnavailable);
            }
        };
        if file.failures >= MAX_WRONG {
            // a try that was started and never finished was the last one
            self.pin_start_wipe(id);
            return Err(StorageError::PinLocked);
        }
        let now = now_millis();
        if file.not_before > now {
            return Err(StorageError::PinWait {
                seconds: (file.not_before - now).div_ceil(1000),
                left: MAX_WRONG - file.failures,
            });
        }
        let secret = match self.keystore().get(id) {
            Ok(Some(s)) => s,
            Ok(None) => {
                // the key store was cleared: the file can never open again
                self.pin_start_wipe(id);
                return Err(StorageError::PinUnavailable);
            }
            Err(_) => return Err(StorageError::PinUnavailable),
        };
        let pin = MasterPassword::new(pin).map_err(StorageError::from)?;
        // Count the try first. Killing the app now does not give it back.
        file.failures += 1;
        file.not_before = 0;
        pin_start::write(&folder, &file)?;
        let wrap: PinWrapped = file.wrap.clone();
        let opened = session.unlock_with_wrap(|bundle| {
            let binding = pin_wrap::binding_of(&bundle.wrapped_root_key.envelope);
            pin_wrap::unwrap(&wrap, &pin, &secret, id, &binding).map_err(|e| match e {
                // every way of being wrong looks the same
                CryptoError::KeyMismatch => StorageError::WrongPin { left: 0 },
                other => other.into(),
            })
        });
        match opened {
            Ok(()) => {
                file.failures = 0;
                let _ = pin_start::write(&folder, &file);
                let _ = self.reg().touch(id);
                Ok(())
            }
            Err(StorageError::WrongPin { .. }) => {
                if file.failures >= MAX_WRONG {
                    self.pin_start_wipe(id);
                    return Err(StorageError::PinLocked);
                }
                let wait = self.wait_ms(file.failures);
                let left = MAX_WRONG - file.failures;
                if wait > 0 {
                    file.not_before = now_millis() + wait;
                    let _ = pin_start::write(&folder, &file);
                    return Err(StorageError::PinWait {
                        seconds: wait.div_ceil(1000),
                        left,
                    });
                }
                Err(StorageError::WrongPin { left })
            }
            Err(other) => {
                // the PIN was never tested (no vault file, a store error): not the person's fault, so no try is used
                file.failures = file.failures.saturating_sub(1);
                let _ = pin_start::write(&folder, &file);
                Err(other)
            }
        }
    }

    /// Seconds left of the wait that follows too many wrong PINs on a vault waiting in memory (`None` when none).
    pub(super) fn parked_wait(&self, id: &str) -> Option<u64> {
        let mut waits = relock(&self.pin_waits);
        match waits.get(id) {
            Some(until) if *until > Instant::now() => Some(
                until
                    .saturating_duration_since(Instant::now())
                    .as_millis()
                    .div_ceil(1000) as u64,
            ),
            Some(_) => {
                waits.remove(id);
                None
            }
            None => None,
        }
    }

    /// After a wrong PIN on a vault waiting in memory: `failures` wrong tries so far.
    pub(super) fn parked_wait_start(&self, id: &str, failures: u8) -> Option<u64> {
        let wait = self.wait_ms(failures);
        if wait == 0 {
            return None;
        }
        relock(&self.pin_waits)
            .insert(id.to_string(), Instant::now() + Duration::from_millis(wait));
        Some(wait.div_ceil(1000))
    }

    pub(super) fn parked_wait_clear(&self, id: &str) {
        relock(&self.pin_waits).remove(id);
    }
}

impl AppCore {
    /// A wrong PIN on a vault that waits in memory also counts against its saved key, so the two ways in share one
    /// count: locking the app after two wrong tries does not give five more. The fifth wrong try wipes the saved key.
    pub(super) fn pin_start_wrong(&self, id: &str, wiped: bool) {
        let Some(folder) = self.profile_folder(id) else {
            return;
        };
        let _one_at_a_time = relock(&self.pin_tries);
        let Ok(Some(mut file)) = pin_start::read(&folder) else {
            return;
        };
        file.failures = file.failures.saturating_add(1);
        if wiped || file.failures >= MAX_WRONG {
            drop(_one_at_a_time);
            self.pin_start_wipe(id);
            return;
        }
        let wait = self.wait_ms(file.failures);
        file.not_before = if wait > 0 { now_millis() + wait } else { 0 };
        let _ = pin_start::write(&folder, &file);
    }

    /// The right PIN on a vault that waited in memory: the count of wrong tries starts again.
    pub(super) fn pin_start_right(&self, id: &str) {
        let Some(folder) = self.profile_folder(id) else {
            return;
        };
        let _one_at_a_time = relock(&self.pin_tries);
        if let Ok(Some(mut file)) = pin_start::read(&folder) {
            file.failures = 0;
            file.not_before = 0;
            let _ = pin_start::write(&folder, &file);
        }
    }
}
