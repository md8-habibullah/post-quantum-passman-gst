//! Website icons, kept with the vault so they are there offline and are not asked for again.
//!
//! Which sites a vault holds icons for says what accounts a person has, so they are sealed like everything else:
//! up to 32 small sealed documents in the `meta` table (a site always lands in the same one). They are this device's
//! cache: never uploaded to a backup, and one that cannot be opened is simply fetched again.

use super::backup::dbops;
use super::error::Result;
use super::vault::Vault;
use crate::crypto::{now_millis, KeyPurpose};
use base64::engine::general_purpose::STANDARD as B64;
use base64::Engine;
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::collections::BTreeMap;
use zeroize::Zeroizing;

const PARTS: u8 = 32;
/// A site that had no icon is asked again after a week.
const ASK_AGAIN_MS: u64 = 7 * 24 * 60 * 60 * 1000;

/// One sealed document: site name to what it answered.
type Part = BTreeMap<String, Kept>;

#[derive(Serialize, Deserialize)]
struct Kept {
    /// A PNG as base64; absent when the site had none.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    png: Option<String>,
    at: u64,
}

fn part_of(site: &str) -> String {
    format!("icons-{}", Sha256::digest(site.as_bytes())[0] % PARTS)
}

/// What is kept for the sites asked about, and which of them still have to be asked.
pub(crate) struct IconLookup {
    pub kept: BTreeMap<String, Option<String>>,
    pub missing: Vec<String>,
}

impl Vault {
    fn icon_part(&self, name: &str) -> Part {
        self.store
            .meta(name)
            .ok()
            .flatten()
            .and_then(|text| B64.decode(text).ok())
            .and_then(|blob| {
                self.root
                    .open_object(KeyPurpose::Meta, name, None, &blob)
                    .ok()
            })
            .and_then(|o| serde_json::from_slice(&o.plaintext).ok())
            .unwrap_or_default()
    }

    /// Only the websites of this vault's own items are looked at; any other name is dropped.
    pub(crate) fn icon_lookup(&self, sites: &[String]) -> IconLookup {
        let now = now_millis();
        let mut out = IconLookup {
            kept: BTreeMap::new(),
            missing: Vec::new(),
        };
        for site in self.known_sites(sites) {
            match self.icon_part(&part_of(&site)).remove(&site) {
                Some(Kept { png: Some(png), .. }) => {
                    out.kept.insert(site, Some(png));
                }
                Some(Kept { png: None, at }) if now.saturating_sub(at) < ASK_AGAIN_MS => {
                    out.kept.insert(site, None);
                }
                _ => out.missing.push(site),
            }
        }
        out
    }

    pub(crate) fn keep_icons(&mut self, found: &[(String, Option<String>)]) -> Result<()> {
        let now = now_millis();
        let mut parts: BTreeMap<String, Part> = BTreeMap::new();
        for (site, png) in found {
            let name = part_of(site);
            let part = parts
                .entry(name.clone())
                .or_insert_with(|| self.icon_part(&name));
            part.insert(
                site.clone(),
                Kept {
                    png: png.clone(),
                    at: now,
                },
            );
        }
        for (name, part) in parts {
            let json = Zeroizing::new(serde_json::to_vec(&part)?);
            let blob = self
                .root
                .seal_object(KeyPurpose::Meta, &name, now, now, &json)?;
            self.store
                .in_tx(|c| dbops::set_meta(c, &name, &B64.encode(&blob)))?;
        }
        Ok(())
    }
}
