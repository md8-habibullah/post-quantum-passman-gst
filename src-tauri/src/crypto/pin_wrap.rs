//! The vault key wrapped under an account PIN **and** a secret that stays in the device's own key store
//! (`ai-docs/ARCHITECTURE.md` §5.2, decision D70; amends D13 and D45).
//!
//! ```text
//! PIN ─NFKC─▶ Argon2id(salt) ─▶ pin_key ─┐
//!                                         ├─ HKDF-SHA512(salt = device_secret, info = profile ‖ binding) ─▶ KEK ─▶ seals the VaultRootKey
//! device secret (random, in the OS key store) ┘
//! ```
//!
//! A PIN is short, so on its own it would not protect anything: 10 000 four-digit PINs are tried in seconds. The wrap is
//! therefore useless without the device secret, and that lives in the system's key store (Android Keystore, the desktop's
//! Secret Service), never in a file Hexis writes and never in a backup. Someone who copies the app's files has the sealed
//! key and nothing to open it with. Someone who can also read the key store has to guess the PIN, and the file counts
//! the wrong tries and ends after five (`storage/pin_start.rs`).
//!
//! `binding` ties the wrap to one vault (a hash of its wrapped root key), so a file copied next to another vault, or a
//! vault that was replaced, never opens anything.

use super::envelope::{self, Expect, Header};
use super::error::{CryptoError, Result};
use super::kdf::{self, KdfParams, SALT_LEN};
use super::rng;
use super::secret::{MasterPassword, SecretKey32};
use super::vault_keys::VaultRootKey;
use hkdf::Hkdf;
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256, Sha512};
use zeroize::Zeroizing;

pub const PIN_WRAP_FORMAT: u32 = 1;
/// The sealed object's id inside its envelope (same scheme as `_vrk` and `_keyring`).
const PIN_WRAP_ID: &str = "_pinwrap";
const INFO_PREFIX: &[u8] = b"passman/v1\0pin-wrap\0";
/// Upper bound on the stored document, so a damaged or hostile file cannot make anything large.
const MAX_JSON_BYTES: usize = 4 * 1024;
const MAX_ENVELOPE_BYTES: usize = 512;

mod b64 {
    use base64::engine::general_purpose::STANDARD;
    use base64::Engine;
    use serde::{Deserialize, Deserializer, Serializer};

    pub fn serialize<S: Serializer>(bytes: &[u8], s: S) -> std::result::Result<S::Ok, S::Error> {
        s.serialize_str(&STANDARD.encode(bytes))
    }

    pub fn deserialize<'de, D: Deserializer<'de>>(d: D) -> std::result::Result<Vec<u8>, D::Error> {
        let text = String::deserialize(d)?;
        STANDARD
            .decode(text.as_bytes())
            .map_err(|_| serde::de::Error::custom("invalid base64"))
    }
}

/// The Argon2id cost the PIN key was made with, kept so a later change of the default never strands an old file.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct WrapKdf {
    #[serde(rename = "mCostKiB")]
    pub m_cost_kib: u32,
    #[serde(rename = "tCost")]
    pub t_cost: u32,
    #[serde(rename = "pCost")]
    pub p_cost: u32,
}

/// A sealed vault key. Safe to keep on disk **only** because opening it also takes the device secret.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct PinWrapped {
    pub format: u32,
    pub kdf: WrapKdf,
    #[serde(with = "b64")]
    pub salt: Vec<u8>,
    #[serde(with = "b64")]
    pub envelope: Vec<u8>,
}

/// What ties a wrap to one vault: a hash of that vault's wrapped root key (public data, never changes with the
/// master password).
pub fn binding_of(wrapped_root_envelope: &[u8]) -> [u8; 32] {
    let mut h = Sha256::new();
    h.update(b"passman/v1\0pin-binding\0");
    h.update(wrapped_root_envelope);
    h.finalize().into()
}

fn kek(
    pin: &MasterPassword,
    device_secret: &[u8; 32],
    salt: &[u8],
    params: &KdfParams,
    profile_id: &str,
    binding: &[u8; 32],
) -> Result<SecretKey32> {
    // Slow on purpose (Argon2id); no lock is held by the callers.
    let pin_key = kdf::derive_password_key(pin, salt, params)?;
    let mut info = Zeroizing::new(Vec::with_capacity(
        INFO_PREFIX.len() + profile_id.len() + 33,
    ));
    info.extend_from_slice(INFO_PREFIX);
    info.extend_from_slice(profile_id.as_bytes());
    info.push(0);
    info.extend_from_slice(binding);
    let hk = Hkdf::<Sha512>::new(Some(device_secret), pin_key.as_bytes());
    let mut out = SecretKey32::zeroed();
    hk.expand(&info, out.as_mut_bytes())
        .map_err(|_| CryptoError::Kdf)?;
    Ok(out)
}

/// Seal `root` so that only this PIN **with** this device secret opens it again.
pub fn wrap(
    root: &VaultRootKey,
    pin: &MasterPassword,
    device_secret: &[u8; 32],
    profile_id: &str,
    binding: &[u8; 32],
    params: &KdfParams,
) -> Result<PinWrapped> {
    params.validate()?;
    let salt = rng::array::<SALT_LEN>()?;
    let key = kek(pin, device_secret, &salt, params, profile_id, binding)?;
    let sealed = envelope::seal(
        &key,
        &Header::new(PIN_WRAP_ID, 1, super::now_millis())?,
        root.secret().as_bytes(),
    )?;
    Ok(PinWrapped {
        format: PIN_WRAP_FORMAT,
        kdf: WrapKdf {
            m_cost_kib: params.m_cost_kib,
            t_cost: params.t_cost,
            p_cost: params.p_cost,
        },
        salt: salt.to_vec(),
        envelope: sealed,
    })
}

/// Open a wrap. `Err(KeyMismatch)` is the answer for a wrong PIN, a wrong device secret, another account or another
/// vault: they are deliberately not told apart.
pub fn unwrap(
    wrapped: &PinWrapped,
    pin: &MasterPassword,
    device_secret: &[u8; 32],
    profile_id: &str,
    binding: &[u8; 32],
) -> Result<VaultRootKey> {
    if wrapped.format != PIN_WRAP_FORMAT {
        return Err(CryptoError::Unsupported("PIN key format version"));
    }
    if wrapped.salt.len() != SALT_LEN || wrapped.envelope.len() > MAX_ENVELOPE_BYTES {
        return Err(CryptoError::MalformedBundle("PIN key lengths"));
    }
    let params = KdfParams {
        m_cost_kib: wrapped.kdf.m_cost_kib,
        t_cost: wrapped.kdf.t_cost,
        p_cost: wrapped.kdf.p_cost,
    };
    params.validate()?;
    let key = kek(
        pin,
        device_secret,
        &wrapped.salt,
        &params,
        profile_id,
        binding,
    )?;
    let opened = envelope::open(
        &key,
        &wrapped.envelope,
        &Expect {
            item_id: PIN_WRAP_ID,
            version: Some(1),
        },
    )
    .map_err(|_| CryptoError::KeyMismatch)?;
    let secret =
        SecretKey32::from_slice(&opened.plaintext).map_err(|_| CryptoError::KeyMismatch)?;
    Ok(VaultRootKey::from_secret(secret))
}

impl PinWrapped {
    pub fn to_json(&self) -> Result<String> {
        serde_json::to_string(self)
            .map_err(|_| CryptoError::MalformedBundle("serialization failed"))
    }

    /// Parse and check the lengths; a document that is too large or not ours is refused.
    pub fn from_json(json: &str) -> Result<Self> {
        if json.len() > MAX_JSON_BYTES {
            return Err(CryptoError::MalformedBundle("document too large"));
        }
        let w: Self = serde_json::from_str(json)
            .map_err(|_| CryptoError::MalformedBundle("not a PIN key document"))?;
        if w.format != PIN_WRAP_FORMAT {
            return Err(CryptoError::Unsupported("PIN key format version"));
        }
        if w.salt.len() != SALT_LEN || w.envelope.len() > MAX_ENVELOPE_BYTES {
            return Err(CryptoError::MalformedBundle("PIN key lengths"));
        }
        Ok(w)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::crypto::vault_keys;

    fn fast() -> KdfParams {
        KdfParams {
            m_cost_kib: kdf::MIN_M_COST_KIB,
            t_cost: kdf::MIN_T_COST,
            p_cost: 1,
        }
    }

    fn pin(s: &str) -> MasterPassword {
        MasterPassword::new(s).unwrap()
    }

    fn root() -> VaultRootKey {
        VaultRootKey::from_secret(SecretKey32::from_slice(&[0x42; 32]).unwrap())
    }

    const SECRET: [u8; 32] = [9; 32];
    const BIND: [u8; 32] = [3; 32];

    #[test]
    fn the_right_pin_with_the_right_device_secret_gives_the_key_back() {
        let w = wrap(&root(), &pin("4821"), &SECRET, "profile-a", &BIND, &fast()).unwrap();
        let back = unwrap(&w, &pin("4821"), &SECRET, "profile-a", &BIND).unwrap();
        assert_eq!(back.secret().as_bytes(), &[0x42; 32]);
    }

    #[test]
    fn a_wrong_pin_a_wrong_device_secret_another_account_or_another_vault_open_nothing() {
        let w = wrap(&root(), &pin("4821"), &SECRET, "profile-a", &BIND, &fast()).unwrap();
        let err = |r: Result<VaultRootKey>| r.err().map(|e| matches!(e, CryptoError::KeyMismatch));
        assert_eq!(
            err(unwrap(&w, &pin("4822"), &SECRET, "profile-a", &BIND)),
            Some(true)
        );
        assert_eq!(
            err(unwrap(&w, &pin("4821"), &[8; 32], "profile-a", &BIND)),
            Some(true)
        );
        assert_eq!(
            err(unwrap(&w, &pin("4821"), &SECRET, "profile-b", &BIND)),
            Some(true)
        );
        assert_eq!(
            err(unwrap(&w, &pin("4821"), &SECRET, "profile-a", &[4; 32])),
            Some(true)
        );
    }

    #[test]
    fn the_pin_alone_is_not_enough_even_when_it_is_guessed_offline() {
        // Everything on disk is the document. Without the device secret every PIN fails, the right one included.
        let w = wrap(&root(), &pin("1234"), &SECRET, "p", &BIND, &fast()).unwrap();
        for guess in ["1234", "0000", "9999"] {
            assert!(unwrap(&w, &pin(guess), &[0; 32], "p", &BIND).is_err());
        }
    }

    #[test]
    fn a_changed_document_opens_nothing() {
        let w = wrap(&root(), &pin("4821"), &SECRET, "p", &BIND, &fast()).unwrap();
        let mut bad = w.clone();
        let last = bad.envelope.len() - 1;
        bad.envelope[last] ^= 1;
        assert!(unwrap(&bad, &pin("4821"), &SECRET, "p", &BIND).is_err());
        let mut salty = w.clone();
        salty.salt[0] ^= 1;
        assert!(unwrap(&salty, &pin("4821"), &SECRET, "p", &BIND).is_err());
    }

    #[test]
    fn two_wraps_of_one_key_differ_and_hold_no_plain_key() {
        let a = wrap(&root(), &pin("4821"), &SECRET, "p", &BIND, &fast()).unwrap();
        let b = wrap(&root(), &pin("4821"), &SECRET, "p", &BIND, &fast()).unwrap();
        assert_ne!(a.salt, b.salt);
        assert_ne!(a.envelope, b.envelope);
        let json = a.to_json().unwrap();
        assert!(!a.envelope.windows(32).any(|w| w == [0x42; 32]));
        assert!(!json.contains("4821"));
    }

    #[test]
    fn the_document_round_trips_and_refuses_junk() {
        let w = wrap(&root(), &pin("4821"), &SECRET, "p", &BIND, &fast()).unwrap();
        let again = PinWrapped::from_json(&w.to_json().unwrap()).unwrap();
        assert_eq!(w, again);
        assert!(PinWrapped::from_json("nonsense").is_err());
        assert!(PinWrapped::from_json(&"x".repeat(5000)).is_err());
        let mut other = w.clone();
        other.format = 2;
        assert!(PinWrapped::from_json(&other.to_json().unwrap()).is_err());
    }

    #[test]
    fn the_binding_follows_the_vault_and_not_the_master_password() {
        // A real vault: the wrapped root key is untouched by a password change, so the binding is too.
        let (bundle, _root) = vault_keys::create(&pin("a long master password"), &fast()).unwrap();
        let first = binding_of(&bundle.wrapped_root_key.envelope);
        let changed = vault_keys::change_password(
            &bundle,
            &pin("a long master password"),
            &pin("another long password"),
            &fast(),
        )
        .unwrap();
        assert_eq!(first, binding_of(&changed.wrapped_root_key.envelope));
        let (other, _) = vault_keys::create(&pin("a long master password"), &fast()).unwrap();
        assert_ne!(first, binding_of(&other.wrapped_root_key.envelope));
    }
}
