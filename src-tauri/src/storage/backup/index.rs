//! A sealed, numbered list of the items a backup holds (`vault/meta/index.enc`), so that a backup that shows old data is
//! noticed (`ai-docs/STORAGE_AND_SYNC.md` §6a).
//!
//! * One per backup: item id -> highest version known to be there. Sealed with the vault's `meta` sub-key as the object
//!   `item-index`; the envelope's version is the list's number, a millisecond stamp that only goes up.
//! * Written after the items of a drain (outbox kind `targets`, ref `index`). Writing **merges**: what the list already
//!   says is kept, so one device never drops what another one listed. Only a permanent delete removes an entry.
//! * Read first by a pull, before the objects it speaks about ([`super::pull`]). A listed item that is missing or older,
//!   or a list with a lower number than one already seen, means the backup shows old data. Nothing local is changed by
//!   that; what this device still holds is queued to be uploaded again.
//! * A new device has nothing to compare the number with: it only notices objects that contradict the list.
//! * Builds without the list ignore the object.

use super::pull::{visit, VaultLink};
use super::remote::{keys, Condition, ObjectStore, RemoteError};
use super::replicator::{JobResult, RuntimeTarget, MSG_LOCAL};
use super::types::ConditionalWrites;
use crate::crypto::{envelope, now_millis, KeyPurpose};
use crate::storage::db::Store;
use crate::storage::error::Result;
use crate::storage::vault::Vault;
use serde::{Deserialize, Serialize};
use std::collections::BTreeMap;

/// The envelope id of the sealed list.
pub const INDEX_ID: &str = "item-index";
/// The outbox `ref` that tells a `targets` job to bring the list up to date.
pub const INDEX_REF: &str = "index";
/// Far more than the largest vault a restore accepts.
pub const MAX_INDEX_BYTES: u64 = 8 * 1024 * 1024;
/// Suffix of the `remote_objects` rows that remember what any list ever said about an item.
const LISTED: &str = "#listed";

/// Item id -> highest version.
pub type Items = BTreeMap<String, u64>;

#[derive(Debug, Default, Serialize, Deserialize)]
struct Document {
    items: Items,
}

/// What a list read from a backup turned out to be.
pub enum Opened {
    List {
        number: u64,
        items: Items,
    },
    /// It does not authenticate: never used, and replaced.
    Damaged,
    /// Genuine, but in a shape this build does not know (a newer app wrote it): left alone.
    Unreadable,
}

impl Vault {
    pub fn index_open(&self, bytes: &[u8]) -> Opened {
        let Ok(header) = envelope::peek_header(bytes) else {
            return Opened::Damaged;
        };
        if header.item_id != INDEX_ID || header.version == 0 {
            return Opened::Damaged;
        }
        let Ok(opened) =
            self.root
                .open_object(KeyPurpose::Meta, INDEX_ID, Some(header.version), bytes)
        else {
            return Opened::Damaged;
        };
        match serde_json::from_slice::<Document>(&opened.plaintext) {
            Ok(d) => Opened::List {
                number: header.version,
                items: d.items,
            },
            Err(_) => Opened::Unreadable,
        }
    }

    pub fn index_seal(&self, number: u64, items: Items) -> Result<Vec<u8>> {
        let json = serde_json::to_vec(&Document { items })?;
        Ok(self
            .root
            .seal_object(KeyPurpose::Meta, INDEX_ID, number, now_millis(), &json)?)
    }
}

fn raise(items: &mut Items, id: &str, version: u64) {
    let entry = items.entry(id.to_string()).or_insert(0);
    *entry = (*entry).max(version);
}

/// What the lists seen on this target have ever said, so that a list that is rolled back together with its objects is
/// still held against what it said before.
pub fn listed(db: &Store, target: &str) -> Result<Items> {
    let mut out = Items::new();
    for (key, version) in db.remote_objects_of(target)? {
        if let Some(id) = key.strip_suffix(LISTED).and_then(keys::parse_item) {
            raise(&mut out, id, version);
        }
    }
    Ok(out)
}

pub fn remember_listed(db: &Store, target: &str, items: &Items) -> Result<()> {
    let known = listed(db, target)?;
    // One transaction: the first list of a large vault is thousands of rows.
    let tx = db.conn.unchecked_transaction()?;
    for (id, version) in items {
        if known.get(id).is_none_or(|v| v < version) {
            let key = format!("{}{LISTED}", keys::item(id));
            db.set_remote_object(target, &key, None, *version)?;
        }
    }
    tx.commit()?;
    Ok(())
}

/// The last step of a drain: bring the target's list up to date.
pub(super) fn push(
    db: &Store,
    remote: &dyn ObjectStore,
    t: &RuntimeTarget,
    link: &dyn VaultLink,
) -> JobResult {
    // A second round only when another device wrote the list between the read and the write.
    for _ in 0..2 {
        let current = match remote.get(keys::INDEX, MAX_INDEX_BYTES) {
            Ok(c) => c,
            Err(e) => return JobResult::Transient(e),
        };
        let mut number = db
            .remote_object(&t.id, keys::INDEX)
            .ok()
            .flatten()
            .map_or(0, |(_, n)| n);
        let mut items = Items::new();
        if let Some(obj) = &current {
            match visit(link, |v| v.index_open(&obj.bytes)) {
                None => return JobResult::Later,
                Some(Opened::List {
                    number: n,
                    items: theirs,
                }) => {
                    number = number.max(n);
                    items = theirs;
                }
                Some(Opened::Damaged) => {}
                Some(Opened::Unreadable) => return JobResult::Obsolete,
            }
        }
        // What this device knows the target holds, and what it has seen listed there before.
        let Ok(rows) = db.remote_objects_of(&t.id) else {
            return JobResult::Fatal(MSG_LOCAL.to_string());
        };
        for (key, version) in rows {
            let plain = key.strip_suffix(LISTED).unwrap_or(&key);
            if let Some(id) = keys::parse_item(plain) {
                raise(&mut items, id, version);
            }
        }
        items.retain(|id, v| *v > 0 && !db.is_tombstoned(id).unwrap_or(false));
        let number = now_millis().max(number.saturating_add(1));
        let Some(Ok(sealed)) = visit(link, |v| v.index_seal(number, items.clone())) else {
            return JobResult::Later;
        };
        let strong = t.conditional == ConditionalWrites::Strong;
        let condition = match (&current, strong) {
            (None, true) => Condition::IfNoneMatch,
            (Some(obj), true) => obj.etag.clone().map_or(Condition::None, Condition::IfMatch),
            _ => Condition::None,
        };
        match remote.put(keys::INDEX, &sealed, &condition) {
            Ok(ok) => {
                let _ = db.set_remote_object(&t.id, keys::INDEX, ok.etag.as_deref(), number);
                let _ = remember_listed(db, &t.id, &items);
                return JobResult::Done;
            }
            Err(RemoteError::PreconditionFailed | RemoteError::NotFound) if strong => {}
            Err(e) => return JobResult::Transient(e),
        }
    }
    JobResult::Later
}
