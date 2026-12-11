//! A backup kept as plain files in a folder of this computer: a second disk, a USB stick, a network share or a folder that
//! another program keeps in step. The objects are the same sealed ones an S3 bucket gets, at the same keys.
//!
//! * The chosen folder has to exist. It is never created, so a drive that is not connected is an error instead of a copy
//!   on the system disk; only the folders below it are made.
//! * A write goes to a hidden temporary file first and is renamed over the target.
//! * A folder cannot make a write conditional, so the preconditions are ignored. The probe finds that out, and the
//!   replicator then reads before it writes, as for a service without conditional writes.
//! * Symbolic links are not listed or followed while listing.
//! * The ETag is a digest of the content.

use super::remote::{
    Condition, ListEntry, ListPage, Object, ObjectMeta, ObjectStore, PutOk, RemoteError,
};
use super::types::TargetConfig;
use crate::crypto::rng;
use sha2::{Digest, Sha256};
use std::fs::File;
use std::io::{ErrorKind, Read, Write};
use std::path::{Path, PathBuf};

/// Deeper than any key of a vault.
const MAX_DEPTH: usize = 8;
/// More files than this is not a vault.
const MAX_FILES: usize = 200_000;

pub struct FolderStore {
    root: PathBuf,
}

fn failed(e: &std::io::Error) -> RemoteError {
    match e.kind() {
        ErrorKind::PermissionDenied | ErrorKind::ReadOnlyFilesystem => RemoteError::FolderDenied,
        ErrorKind::StorageFull => RemoteError::NoSpace,
        _ => RemoteError::LocalIo,
    }
}

fn digest(mut from: impl Read) -> std::io::Result<String> {
    let mut hash = Sha256::new();
    let mut buf = vec![0u8; 64 * 1024];
    loop {
        match from.read(&mut buf)? {
            0 => break,
            n => hash.update(&buf[..n]),
        }
    }
    Ok(hash
        .finalize()
        .iter()
        .take(16)
        .map(|b| format!("{b:02x}"))
        .collect())
}

fn etag_of(path: &Path) -> Result<String, RemoteError> {
    File::open(path).and_then(digest).map_err(|e| failed(&e))
}

impl FolderStore {
    pub fn new(config: &TargetConfig) -> Result<Self, RemoteError> {
        let root = config.endpoint.as_deref().map(PathBuf::from);
        match root {
            Some(root) if root.is_absolute() => Ok(Self { root }),
            _ => Err(RemoteError::BadConfig),
        }
    }

    fn ready(&self) -> Result<(), RemoteError> {
        if self.root.is_dir() {
            Ok(())
        } else {
            Err(RemoteError::FolderMissing)
        }
    }

    /// Where a key lives. Keys are made by this app; anything that could leave the folder is refused all the same.
    fn path_of(&self, key: &str) -> Result<PathBuf, RemoteError> {
        let mut path = self.root.clone();
        for part in key.split('/') {
            if part.is_empty() || part == "." || part == ".." || part.contains(['\\', '\0']) {
                return Err(RemoteError::BadConfig);
            }
            path.push(part);
        }
        Ok(path)
    }

    /// `None` when there is no such file.
    fn existing(&self, key: &str) -> Result<Option<(PathBuf, u64)>, RemoteError> {
        self.ready()?;
        let path = self.path_of(key)?;
        match std::fs::metadata(&path) {
            Ok(m) if m.is_file() => Ok(Some((path, m.len()))),
            Ok(_) => Ok(None),
            Err(e) if matches!(e.kind(), ErrorKind::NotFound | ErrorKind::NotADirectory) => {
                Ok(None)
            }
            Err(e) => Err(failed(&e)),
        }
    }

    /// Write through a hidden temporary file beside the target, then rename it into place.
    fn store(
        &self,
        key: &str,
        write: impl FnOnce(&mut File) -> std::io::Result<()>,
    ) -> Result<PutOk, RemoteError> {
        self.ready()?;
        let path = self.path_of(key)?;
        let (Some(dir), Some(name)) = (path.parent(), path.file_name()) else {
            return Err(RemoteError::BadConfig);
        };
        std::fs::create_dir_all(dir).map_err(|e| failed(&e))?;
        let salt = rng::array::<6>().map_err(|_| RemoteError::LocalIo)?;
        let salt: String = salt.iter().map(|b| format!("{b:02x}")).collect();
        let tmp = dir.join(format!(".{}.{salt}.tmp", name.to_string_lossy()));
        let done = (|| {
            let mut file = File::create(&tmp)?;
            write(&mut file)?;
            file.sync_all()?;
            drop(file);
            std::fs::rename(&tmp, &path)
        })();
        if let Err(e) = done {
            let _ = std::fs::remove_file(&tmp);
            return Err(failed(&e));
        }
        // Not every file system lets a folder be synced; the rename is done either way.
        let _ = crate::storage::files::fsync_dir(dir);
        Ok(PutOk {
            etag: Some(etag_of(&path)?),
        })
    }

    /// Every file below `dir` whose key starts with `prefix`, with its size.
    fn walk(
        dir: &Path,
        key: &str,
        prefix: &str,
        depth: usize,
        out: &mut Vec<(String, PathBuf, u64)>,
    ) -> Result<(), RemoteError> {
        let entries = match std::fs::read_dir(dir) {
            Ok(e) => e,
            Err(e) if matches!(e.kind(), ErrorKind::NotFound | ErrorKind::NotADirectory) => {
                return Ok(())
            }
            Err(e) => return Err(failed(&e)),
        };
        for entry in entries {
            let entry = entry.map_err(|e| failed(&e))?;
            let Ok(name) = entry.file_name().into_string() else {
                continue;
            };
            // Hidden files are this app's temporary files or another program's.
            if name.starts_with('.') {
                continue;
            }
            let kind = entry.file_type().map_err(|e| failed(&e))?;
            let key = format!("{key}{name}");
            if kind.is_dir() && depth < MAX_DEPTH {
                Self::walk(&entry.path(), &format!("{key}/"), prefix, depth + 1, out)?;
            } else if kind.is_file() && key.starts_with(prefix) {
                let size = entry.metadata().map_err(|e| failed(&e))?.len();
                out.push((key, entry.path(), size));
                if out.len() > MAX_FILES {
                    return Err(RemoteError::TooLarge);
                }
            }
        }
        Ok(())
    }
}

impl ObjectStore for FolderStore {
    fn put(&self, key: &str, body: &[u8], _cond: &Condition) -> Result<PutOk, RemoteError> {
        self.store(key, |file| file.write_all(body))
    }

    fn put_file(&self, key: &str, path: &Path, _cond: &Condition) -> Result<PutOk, RemoteError> {
        let mut from = File::open(path).map_err(|_| RemoteError::LocalIo)?;
        self.store(key, |file| std::io::copy(&mut from, file).map(|_| ()))
    }

    fn get(&self, key: &str, max_bytes: u64) -> Result<Option<Object>, RemoteError> {
        let Some((path, size)) = self.existing(key)? else {
            return Ok(None);
        };
        if size > max_bytes {
            return Err(RemoteError::TooLarge);
        }
        let bytes = std::fs::read(&path).map_err(|e| failed(&e))?;
        let etag = digest(bytes.as_slice()).map_err(|e| failed(&e))?;
        Ok(Some(Object {
            bytes,
            etag: Some(etag),
        }))
    }

    fn get_to(
        &self,
        key: &str,
        dest: &mut dyn Write,
        max_bytes: u64,
    ) -> Result<Option<u64>, RemoteError> {
        let Some((path, size)) = self.existing(key)? else {
            return Ok(None);
        };
        if size > max_bytes {
            return Err(RemoteError::TooLarge);
        }
        let file = File::open(&path).map_err(|e| failed(&e))?;
        std::io::copy(&mut file.take(max_bytes), dest)
            .map(Some)
            .map_err(|_| RemoteError::LocalIo)
    }

    fn head(&self, key: &str) -> Result<Option<ObjectMeta>, RemoteError> {
        match self.existing(key)? {
            None => Ok(None),
            Some((path, size)) => Ok(Some(ObjectMeta {
                size,
                etag: Some(etag_of(&path)?),
            })),
        }
    }

    fn delete(&self, key: &str) -> Result<(), RemoteError> {
        self.ready()?;
        match std::fs::remove_file(self.path_of(key)?) {
            Ok(()) => Ok(()),
            Err(e) if matches!(e.kind(), ErrorKind::NotFound | ErrorKind::NotADirectory) => Ok(()),
            Err(e) => Err(failed(&e)),
        }
    }

    fn list(
        &self,
        prefix: &str,
        token: Option<&str>,
        max_keys: usize,
    ) -> Result<ListPage, RemoteError> {
        self.ready()?;
        // Start at the deepest folder the prefix names.
        let folder = prefix.rfind('/').map_or("", |i| &prefix[..i]);
        let (dir, key) = if folder.is_empty() {
            (self.root.clone(), String::new())
        } else {
            (self.path_of(folder)?, format!("{folder}/"))
        };
        let mut found = Vec::new();
        Self::walk(&dir, &key, prefix, 0, &mut found)?;
        found.sort_by(|a, b| a.0.cmp(&b.0));
        let mut rest = found
            .into_iter()
            .filter(|(k, _, _)| token.is_none_or(|t| k.as_str() > t));
        let mut entries = Vec::new();
        // Digests are made only for the page that is handed out.
        for (key, path, size) in rest.by_ref().take(max_keys.max(1)) {
            entries.push(ListEntry {
                key,
                size,
                etag: Some(etag_of(&path)?),
            });
        }
        let next_token = rest
            .next()
            .and_then(|_| entries.last().map(|e| e.key.clone()));
        Ok(ListPage {
            entries,
            next_token,
        })
    }
}
