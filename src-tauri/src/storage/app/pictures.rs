//! The pictures on screen: each account's own, and websites' icons beside logins.

use super::{relock, AppCore};
use crate::icons::{self, Fetched, IconFetcher};
use crate::storage::error::{Result, StorageError};
use crate::storage::files::write_atomic;
use crate::storage::profiles::{ProfileList, PICTURE_FILE};
use base64::engine::general_purpose::STANDARD as B64;
use base64::Engine;
use std::collections::BTreeMap;
use std::path::{Path, PathBuf};
use std::sync::Arc;

/// The most the window may send as a new picture (it makes it small first).
const MAX_UPLOAD_CHARS: usize = 1024 * 1024;
/// The local copy is a 128 px PNG; anything far larger is not ours.
const MAX_COPY_BYTES: u64 = 256 * 1024;
/// Websites asked in one call, all at the same time.
const SITES_AT_ONCE: usize = 8;

impl AppCore {
    /// The app installs the real downloader; without it no website is ever asked.
    pub fn set_icon_fetcher(&self, fetcher: Arc<dyn IconFetcher>) {
        *self.icons.write().unwrap_or_else(|p| p.into_inner()) = fetcher;
    }

    /// The local copy of an account's picture, beside its vault. The login screen shows it before anything is
    /// unlocked, so, like the account's name, it is not encrypted. The copy that is backed up is.
    fn picture_path(&self, id: &str) -> Option<PathBuf> {
        let reg = self.reg();
        let entry = reg.get(id)?;
        let folder = reg.profile_dir(entry).unwrap_or_else(|| self.dir.clone());
        Some(folder.join(PICTURE_FILE))
    }

    /// Fill in each account's picture. The open account's comes from its vault, so one chosen on another device and
    /// pulled from a backup shows up, and the local copy is brought in line. The others come from that copy.
    pub(super) fn add_pictures(&self, list: &mut ProfileList) {
        let open = self.active_session();
        for p in &mut list.profiles {
            let Some(path) = self.picture_path(&p.id) else {
                continue;
            };
            let from_vault = open
                .as_ref()
                .filter(|(id, _)| *id == p.id)
                .and_then(|(_, session)| session.picture().ok());
            let picture = match from_vault {
                Some(picture) => {
                    keep_copy(&path, picture.as_deref());
                    picture
                }
                None => read_copy(&path),
            };
            p.picture = picture.as_deref().map(icons::data_url);
        }
    }

    /// Choose, or take away, the open account's picture. Whatever is sent is decoded and made small here first.
    pub fn profile_set_picture(&self, image: Option<String>) -> Result<ProfileList> {
        let session = self.session()?;
        let unreadable = || {
            StorageError::invalid("That file is not a picture Hexis can read. Use a PNG or JPEG.")
        };
        let picture = match image {
            None => None,
            Some(text) => {
                if text.len() > MAX_UPLOAD_CHARS {
                    return Err(StorageError::invalid("That picture is too large."));
                }
                let bytes = B64.decode(text.trim()).map_err(|_| unreadable())?;
                let png = icons::clean_image(&bytes, icons::PICTURE_PX).ok_or_else(unreadable)?;
                Some(icons::to_base64(&png))
            }
        };
        session.set_picture(picture)?;
        self.profile_list()
    }

    /// The icons of these websites: what is kept, and what the sites answer now. A name that is not the website of an
    /// item in the open vault is ignored, so the window cannot use this to send a request wherever it likes.
    ///
    /// In the answer a text is an icon, `None` is "this site has none", and a missing name is "try again later".
    pub fn site_icons(&self, mut sites: Vec<String>) -> Result<BTreeMap<String, Option<String>>> {
        let session = self.session()?;
        if !relock(&self.device).site_icons {
            return Ok(BTreeMap::new());
        }
        sites.truncate(SITES_AT_ONCE);
        let found = session.icon_lookup(&sites)?;
        let fetcher = Arc::clone(&self.icons.read().unwrap_or_else(|p| p.into_inner()));
        // No lock is held while websites are asked: a slow one must not freeze the vault.
        let fetched: Vec<(String, Option<String>)> = std::thread::scope(|scope| {
            let asking: Vec<_> = found
                .missing
                .into_iter()
                .map(|site| {
                    let fetcher = &fetcher;
                    scope.spawn(move || match fetcher.fetch(&site) {
                        Fetched::Icon(png) => Some((site, Some(icons::to_base64(&png)))),
                        Fetched::NoIcon => Some((site, None)),
                        Fetched::Unreachable => None,
                    })
                })
                .collect();
            asking
                .into_iter()
                .filter_map(|t| t.join().ok().flatten())
                .collect()
        });
        if !fetched.is_empty() {
            session.keep_icons(&fetched)?;
        }
        Ok(found
            .kept
            .into_iter()
            .chain(fetched)
            .map(|(site, png)| (site, png.map(|p| icons::data_url(&p))))
            .collect())
    }
}

/// Make the local copy match the vault. A failure only means the login screen shows the initial instead.
fn keep_copy(path: &Path, picture: Option<&str>) {
    match picture.and_then(|p| B64.decode(p).ok()) {
        Some(png) => {
            if std::fs::read(path).ok().as_deref() != Some(png.as_slice()) {
                let _ = write_atomic(path, &png);
            }
        }
        None => {
            let _ = std::fs::remove_file(path);
        }
    }
}

fn read_copy(path: &Path) -> Option<String> {
    let meta = std::fs::symlink_metadata(path).ok()?;
    if !meta.is_file() || meta.len() > MAX_COPY_BYTES {
        return None;
    }
    let bytes = std::fs::read(path).ok()?;
    bytes
        .starts_with(b"\x89PNG")
        .then(|| icons::to_base64(&bytes))
}
