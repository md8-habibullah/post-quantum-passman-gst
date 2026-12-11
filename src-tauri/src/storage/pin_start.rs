//! The PIN-wrapped vault key on disk, and the rate limit that goes with it (`ai-docs/ARCHITECTURE.md` §5.2, D70).
//!
//! One small file per account, **inside that account's own folder** (`vaults/<id>/pin-start.json`), so every path that
//! deletes the account or erases the device deletes it too. It is device-local by construction: backups, sync and
//! exports carry vault objects and never this folder's other files. It holds the sealed key (`crypto::pin_wrap`; useless
//! without the device secret in the system key store) and the count of wrong tries.
//!
//! The count is written **before** a PIN is checked, so killing the app in the middle of a try does not give it back.
//! Wrong tries 1 and 2 cost nothing, the 3rd waits 30 seconds, the 4th two minutes, and the 5th wipes the file and the
//! device secret: only the master password opens the vault from then on.

use super::error::{Result, StorageError};
use super::files;
use crate::crypto::pin_wrap::PinWrapped;
use serde::{Deserialize, Serialize};
use std::path::{Path, PathBuf};

pub const PIN_START_FILE: &str = "pin-start.json";
/// Wrong PINs in a row before the key is wiped (the same number as for a vault waiting behind its PIN).
pub const MAX_WRONG: u8 = super::quick::MAX_WRONG_PINS;
const MAX_FILE_BYTES: u64 = 8 * 1024;

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct PinStart {
    pub wrap: PinWrapped,
    /// Wrong PINs in a row, including a try that has been started and not finished.
    #[serde(default)]
    pub failures: u8,
    /// No try is taken before this time (milliseconds since 1970, UTC); 0 when there is no wait.
    #[serde(default, rename = "notBefore")]
    pub not_before: u64,
}

impl PinStart {
    pub fn fresh(wrap: PinWrapped) -> Self {
        Self {
            wrap,
            failures: 0,
            not_before: 0,
        }
    }
}

/// How long to wait after the `failures`-th wrong PIN in a row, in milliseconds.
pub const fn wait_after(failures: u8) -> u64 {
    match failures {
        0..=2 => 0,
        3 => 30_000,
        _ => 120_000,
    }
}

pub fn path(folder: &Path) -> PathBuf {
    folder.join(PIN_START_FILE)
}

pub fn exists(folder: &Path) -> bool {
    std::fs::symlink_metadata(path(folder)).is_ok_and(|m| m.file_type().is_file())
}

/// The stored key and its count. `Ok(None)` when there is none; a file that cannot be read is `Err` so the caller wipes
/// it (a damaged file must never be a way past the count).
pub fn read(folder: &Path) -> Result<Option<PinStart>> {
    let p = path(folder);
    let meta = match std::fs::symlink_metadata(&p) {
        Ok(m) => m,
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(None),
        Err(e) => return Err(e.into()),
    };
    if !meta.file_type().is_file() || meta.len() > MAX_FILE_BYTES {
        return Err(damaged());
    }
    let text = std::fs::read_to_string(&p).map_err(|_| damaged())?;
    let file: PinStart = serde_json::from_str(&text).map_err(|_| damaged())?;
    // lengths and format are checked by the same parser the wrap uses
    PinWrapped::from_json(&file.wrap.to_json().map_err(|_| damaged())?).map_err(|_| damaged())?;
    Ok(Some(file))
}

pub fn write(folder: &Path, file: &PinStart) -> Result<()> {
    let json = serde_json::to_vec(file).map_err(|_| damaged())?;
    files::write_atomic(&path(folder), &json)?;
    Ok(())
}

/// Delete the file (and a half-written temp file). Not having one is fine.
pub fn remove(folder: &Path) {
    for name in [PIN_START_FILE, "pin-start.json.tmp"] {
        let _ = std::fs::remove_file(folder.join(name));
    }
}

fn damaged() -> StorageError {
    StorageError::PinUnavailable
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::crypto::kdf::{MIN_M_COST_KIB, MIN_T_COST};
    use crate::crypto::pin_wrap;
    use crate::crypto::{KdfParams, MasterPassword, SecretKey32, VaultRootKey};

    fn sample() -> PinStart {
        let root = VaultRootKey::from_secret(SecretKey32::from_slice(&[5; 32]).unwrap());
        let params = KdfParams {
            m_cost_kib: MIN_M_COST_KIB,
            t_cost: MIN_T_COST,
            p_cost: 1,
        };
        PinStart::fresh(
            pin_wrap::wrap(
                &root,
                &MasterPassword::new("4821").unwrap(),
                &[1; 32],
                "p",
                &[2; 32],
                &params,
            )
            .unwrap(),
        )
    }

    #[test]
    fn the_wait_grows_and_the_fifth_wrong_try_is_the_end() {
        assert_eq!([0u8, 1, 2].map(wait_after), [0, 0, 0]);
        assert_eq!(wait_after(3), 30_000);
        assert_eq!(wait_after(4), 120_000);
        assert_eq!(MAX_WRONG, 5);
    }

    #[test]
    fn the_file_round_trips_and_is_removed() {
        let dir = tempfile::tempdir().unwrap();
        assert!(!exists(dir.path()));
        assert_eq!(read(dir.path()).unwrap(), None);
        let mut f = sample();
        f.failures = 2;
        f.not_before = 99;
        write(dir.path(), &f).unwrap();
        assert!(exists(dir.path()));
        assert_eq!(read(dir.path()).unwrap(), Some(f));
        remove(dir.path());
        assert!(!exists(dir.path()));
        assert_eq!(read(dir.path()).unwrap(), None);
    }

    #[test]
    fn a_damaged_or_huge_file_is_an_error_not_a_free_pass() {
        let dir = tempfile::tempdir().unwrap();
        std::fs::write(path(dir.path()), "not json").unwrap();
        assert!(read(dir.path()).is_err());
        std::fs::write(path(dir.path()), vec![b'x'; 20_000]).unwrap();
        assert!(read(dir.path()).is_err());
    }
}
