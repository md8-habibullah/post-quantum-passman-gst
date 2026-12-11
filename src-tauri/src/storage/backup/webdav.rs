//! A backup in a WebDAV folder (Nextcloud, ownCloud, Apache `mod_dav`, many NAS boxes). The objects are the same sealed
//! ones an S3 bucket gets, at the same keys, below the folder address the person gave.
//!
//! Safety rules, the same as for S3 (`s3.rs`):
//! * `https` only, except plain `http` to a loopback address;
//! * **no redirects are followed**: the user name and password go only to the host they were entered for;
//! * timeouts and size caps on every answer; error texts are fixed wording.
//!
//! WebDAV details:
//! * The address itself has to exist. Folders below it are made when a write finds them missing.
//! * `If-Match` and `If-None-Match` are sent; the probe finds out whether the server honours them.
//! * A weak ETag (`W/"…"`) is used without its `W/`, because `If-Match` never matches a weak one.
//! * Listing is `PROPFIND` with `Depth: 1`, folder by folder (many servers refuse `Depth: infinity`).

use super::remote::{
    Condition, ListEntry, ListPage, Object, ObjectMeta, ObjectStore, PutOk, RemoteError,
};
use super::s3::{etag_of, map_error, map_read_error, S3Limits, FILE_TRANSFER, MAX_FILE_OBJECT};
use super::types::{is_loopback, TargetConfig};
use base64::engine::general_purpose::STANDARD as B64;
use base64::Engine;
use quick_xml::events::Event;
use quick_xml::Reader;
use std::io::{Read, Write};
use std::path::Path;
use std::sync::Mutex;
use ureq::http::{Request, Response};
use ureq::{AsSendBody, Body};
use url::Url;
use zeroize::Zeroizing;

const MAX_LIST_BODY: u64 = 64 * 1024 * 1024;
const MAX_FILES: usize = 200_000;
/// Deeper than any key of a vault.
const MAX_DEPTH: usize = 8;
const PROPFIND: &str = "<?xml version=\"1.0\" encoding=\"utf-8\"?><d:propfind xmlns:d=\"DAV:\"><d:prop><d:resourcetype/><d:getetag/><d:getcontentlength/></d:prop></d:propfind>";

pub struct DavStore {
    agent: ureq::Agent,
    /// The folder address the person gave.
    base: Url,
    /// The parts of the folder below it (the target's prefix).
    prefix: Vec<String>,
    authorization: Zeroizing<String>,
    /// The listing being handed out page by page.
    listing: Mutex<Option<(String, Vec<ListEntry>)>>,
}

/// One answer of a `PROPFIND`.
#[derive(Debug, Default, PartialEq, Eq)]
struct Resource {
    href: String,
    collection: bool,
    size: u64,
    etag: Option<String>,
}

fn strong(etag: String) -> String {
    match etag.strip_prefix("W/") {
        Some(rest) => rest.to_string(),
        None => etag,
    }
}

fn dav_error(status: u16) -> RemoteError {
    match status {
        300..=399 => RemoteError::Redirect,
        401 => RemoteError::BadLogin,
        403 => RemoteError::FolderDenied,
        404 => RemoteError::NotFound,
        405 | 501 => RemoteError::NotWebDav,
        412 => RemoteError::PreconditionFailed,
        507 => RemoteError::NoSpace,
        408 | 409 | 423 | 429 | 500..=599 => RemoteError::Server(status),
        other => RemoteError::Rejected(other),
    }
}

fn named(e: &quick_xml::events::BytesStart<'_>) -> String {
    e.local_name().as_ref().to_string()
}

fn parse_multistatus(xml: &str) -> Result<Vec<Resource>, RemoteError> {
    let mut reader = Reader::from_str(xml);
    let mut out = Vec::new();
    let mut current: Option<Resource> = None;
    let mut field: Option<String> = None;
    let mut text = String::new();
    loop {
        match reader.read_event().map_err(|_| RemoteError::Malformed)? {
            Event::Eof => break,
            // No server needs one, and it is how XML parsers get attacked.
            Event::DocType(_) => return Err(RemoteError::Malformed),
            Event::Start(e) => match named(&e).as_str() {
                "response" => current = Some(Resource::default()),
                "collection" => {
                    if let Some(r) = current.as_mut() {
                        r.collection = true;
                    }
                }
                name @ ("href" | "getetag" | "getcontentlength") => {
                    field = Some(name.to_string());
                    text.clear();
                }
                _ => {}
            },
            Event::Empty(e) => {
                if named(&e) == "collection" {
                    if let Some(r) = current.as_mut() {
                        r.collection = true;
                    }
                }
            }
            Event::Text(t) if field.is_some() => text.push_str(&t.xml10_content()),
            Event::CData(c) if field.is_some() => text.push_str(&c.xml10_content()),
            Event::GeneralRef(r) if field.is_some() => {
                let ch = match r.resolve_char_ref() {
                    Ok(Some(c)) => c,
                    _ => match &*r.xml10_content() {
                        "amp" => '&',
                        "lt" => '<',
                        "gt" => '>',
                        "quot" => '"',
                        "apos" => '\'',
                        _ => return Err(RemoteError::Malformed),
                    },
                };
                text.push(ch);
            }
            Event::End(e) => {
                let name = e.local_name().as_ref().to_string();
                if field.as_deref() == Some(name.as_str()) {
                    field = None;
                    if let Some(r) = current.as_mut() {
                        let value = text.trim();
                        match name.as_str() {
                            "href" if r.href.is_empty() => r.href = value.to_string(),
                            "getetag" if !value.is_empty() && value.len() <= 256 => {
                                r.etag = Some(strong(value.to_string()));
                            }
                            "getcontentlength" => r.size = value.parse().unwrap_or(r.size),
                            _ => {}
                        }
                    }
                } else if name == "response" {
                    if let Some(r) = current.take().filter(|r| !r.href.is_empty()) {
                        out.push(r);
                        if out.len() > MAX_FILES {
                            return Err(RemoteError::TooLarge);
                        }
                    }
                }
            }
            _ => {}
        }
    }
    Ok(out)
}

/// The decoded parts of a path, without empty ones.
fn parts(url: &Url) -> Vec<String> {
    url.path_segments()
        .map(|s| s.filter(|p| !p.is_empty()).map(percent_decode).collect())
        .unwrap_or_default()
}

fn percent_decode(s: &str) -> String {
    let bytes = s.as_bytes();
    let mut out = Vec::with_capacity(bytes.len());
    let mut i = 0;
    while i < bytes.len() {
        let hex = (bytes[i] == b'%')
            .then(|| s.get(i + 1..i + 3))
            .flatten()
            .and_then(|h| u8::from_str_radix(h, 16).ok());
        match hex {
            Some(b) => {
                out.push(b);
                i += 3;
            }
            None => {
                out.push(bytes[i]);
                i += 1;
            }
        }
    }
    String::from_utf8_lossy(&out).into_owned()
}

impl DavStore {
    pub fn new(config: &TargetConfig) -> Result<Self, RemoteError> {
        Self::with_limits(config, S3Limits::default())
    }

    pub fn with_limits(config: &TargetConfig, limits: S3Limits) -> Result<Self, RemoteError> {
        let base = config
            .endpoint
            .as_deref()
            .and_then(|e| Url::parse(e).ok())
            .ok_or(RemoteError::BadConfig)?;
        let loopback = is_loopback(&base);
        // Defence in depth: validation already refuses these, but this is the code that sends.
        let scheme_ok = base.scheme() == "https" || (base.scheme() == "http" && loopback);
        if !scheme_ok
            || base.cannot_be_a_base()
            || !base.username().is_empty()
            || base.password().is_some()
        {
            return Err(RemoteError::BadConfig);
        }
        let mut builder = ureq::Agent::config_builder()
            .max_redirects(0)
            .http_status_as_error(false)
            .allow_non_standard_methods(true)
            .https_only(!loopback)
            .timeout_resolve(Some(limits.connect))
            .timeout_connect(Some(limits.connect))
            .timeout_recv_response(Some(limits.response))
            .timeout_recv_body(Some(limits.body))
            .timeout_send_body(Some(limits.body))
            .timeout_global(Some(limits.global))
            .max_response_header_size(16 * 1024);
        if loopback {
            builder = builder.proxy(None);
        }
        let login = Zeroizing::new(format!(
            "{}:{}",
            config.access_key_id, config.secret_access_key
        ));
        Ok(Self {
            agent: ureq::Agent::new_with_config(builder.build()),
            base,
            prefix: config
                .prefix
                .split('/')
                .filter(|p| !p.is_empty())
                .map(str::to_string)
                .collect(),
            authorization: Zeroizing::new(format!("Basic {}", B64.encode(login.as_bytes()))),
            listing: Mutex::new(None),
        })
    }

    /// The address of `below` (parts under the given folder). A folder's address ends with a slash.
    fn address(&self, below: &[&str], folder: bool) -> Result<Url, RemoteError> {
        let mut url = self.base.clone();
        {
            let mut path = url
                .path_segments_mut()
                .map_err(|()| RemoteError::BadConfig)?;
            path.pop_if_empty();
            for part in below {
                if *part == "." || *part == ".." {
                    return Err(RemoteError::BadConfig);
                }
                path.push(part);
            }
            if folder {
                path.push("");
            }
        }
        Ok(url)
    }

    fn below<'a>(&'a self, key: &'a str) -> Vec<&'a str> {
        self.prefix
            .iter()
            .map(String::as_str)
            .chain(key.split('/').filter(|p| !p.is_empty()))
            .collect()
    }

    fn request<B>(
        &self,
        method: &str,
        url: &Url,
        headers: &[(&str, &str)],
        body: B,
    ) -> Result<Request<B>, RemoteError> {
        let mut req = Request::builder()
            .method(method)
            .uri(url.as_str())
            .header("authorization", self.authorization.as_str());
        for (name, value) in headers {
            req = req.header(*name, *value);
        }
        req.body(body).map_err(|_| RemoteError::BadConfig)
    }

    fn send<B: AsSendBody>(
        &self,
        method: &str,
        url: &Url,
        headers: &[(&str, &str)],
        body: B,
    ) -> Result<Response<Body>, RemoteError> {
        let req = self.request(method, url, headers, body)?;
        self.agent.run(req).map_err(map_error)
    }

    /// Make the folders a key sits in, from the top down.
    fn make_folders(&self, key: &str) -> Result<(), RemoteError> {
        let all = self.below(key);
        for depth in 1..all.len() {
            let url = self.address(&all[..depth], true)?;
            let status = self.send("MKCOL", &url, &[], ())?.status().as_u16();
            match status {
                // Made, or there already (405; some servers redirect to the folder instead).
                200..=299 | 405 | 301 => {}
                // Its parent is missing: at the first step that is the given address itself.
                409 => return Err(RemoteError::FolderMissing),
                other => return Err(dav_error(other)),
            }
        }
        Ok(())
    }

    fn write(
        &self,
        key: &str,
        cond: &Condition,
        mut once: impl FnMut(&Url, &[(&str, &str)]) -> Result<Response<Body>, RemoteError>,
    ) -> Result<PutOk, RemoteError> {
        let url = self.address(&self.below(key), false)?;
        let headers: Vec<(&str, &str)> = match cond {
            Condition::None => Vec::new(),
            Condition::IfNoneMatch => vec![("if-none-match", "*")],
            Condition::IfMatch(etag) => vec![("if-match", etag.as_str())],
        };
        let mut res = once(&url, &headers)?;
        if matches!(res.status().as_u16(), 404 | 409) {
            self.make_folders(key)?;
            res = once(&url, &headers)?;
        }
        let status = res.status().as_u16();
        if (200..300).contains(&status) {
            return Ok(PutOk {
                etag: etag_of(&res).map(strong),
            });
        }
        Err(match status {
            404 | 409 => RemoteError::FolderMissing,
            other => dav_error(other),
        })
    }

    /// The files and folders directly inside a folder. A folder that is not there is empty.
    fn children(&self, below: &[&str]) -> Result<Vec<(String, Resource)>, RemoteError> {
        let url = self.address(below, true)?;
        let headers = [("depth", "1"), ("content-type", "application/xml")];
        let mut res = self.send("PROPFIND", &url, &headers, PROPFIND.as_bytes())?;
        match res.status().as_u16() {
            404 => return Ok(Vec::new()),
            207 => {}
            200..=299 => return Err(RemoteError::NotWebDav),
            other => return Err(dav_error(other)),
        }
        let xml = res
            .body_mut()
            .with_config()
            .limit(MAX_LIST_BODY)
            .read_to_string()
            .map_err(map_error)?;
        let own = parts(&url);
        let mut out = Vec::new();
        for r in parse_multistatus(&xml)? {
            // An address in an answer may be a whole URL or only its path.
            let Ok(at) = url.join(&r.href) else { continue };
            let there = parts(&at);
            let Some((name, parent)) = there.split_last() else {
                continue;
            };
            if parent != own.as_slice() || name == "." || name == ".." || name.contains('/') {
                continue; // the folder itself, or something that is not directly inside it
            }
            out.push((name.clone(), r));
        }
        // The order of keys: a folder sorts as its name followed by a slash.
        out.sort_by_cached_key(|(name, r)| {
            if r.collection {
                format!("{name}/")
            } else {
                name.clone()
            }
        });
        Ok(out)
    }

    /// Collect the files below `folder` (a key ending in `/`, or empty) that start with `prefix`, in key order,
    /// stopping once there are more than `enough`.
    fn walk(
        &self,
        folder: &str,
        prefix: &str,
        enough: usize,
        depth: usize,
        out: &mut Vec<ListEntry>,
    ) -> Result<(), RemoteError> {
        for (name, r) in self.children(&self.below(folder))? {
            if out.len() > enough {
                break;
            }
            if r.collection {
                let inner = format!("{folder}{name}/");
                let wanted = inner.starts_with(prefix) || prefix.starts_with(&inner);
                if wanted && depth < MAX_DEPTH {
                    self.walk(&inner, prefix, enough, depth + 1, out)?;
                }
            } else {
                let key = format!("{folder}{name}");
                if key.starts_with(prefix) {
                    out.push(ListEntry {
                        key,
                        size: r.size,
                        etag: r.etag,
                    });
                    if out.len() > MAX_FILES {
                        return Err(RemoteError::TooLarge);
                    }
                }
            }
        }
        Ok(())
    }

    fn fetch(&self, key: &str, long: bool) -> Result<Option<Response<Body>>, RemoteError> {
        let url = self.address(&self.below(key), false)?;
        let mut req = self.request("GET", &url, &[], ())?;
        if long {
            req = self
                .agent
                .configure_request(req)
                .timeout_global(Some(FILE_TRANSFER))
                .timeout_recv_body(Some(FILE_TRANSFER))
                .build();
        }
        let res = self.agent.run(req).map_err(map_error)?;
        match res.status().as_u16() {
            404 => Ok(None),
            200..=299 => Ok(Some(res)),
            other => Err(dav_error(other)),
        }
    }
}

impl ObjectStore for DavStore {
    fn put(&self, key: &str, body: &[u8], cond: &Condition) -> Result<PutOk, RemoteError> {
        self.write(key, cond, |url, headers| {
            self.send("PUT", url, headers, body)
        })
    }

    fn put_file(&self, key: &str, path: &Path, cond: &Condition) -> Result<PutOk, RemoteError> {
        let len = std::fs::metadata(path)
            .map_err(|_| RemoteError::LocalIo)?
            .len();
        if len > MAX_FILE_OBJECT {
            return Err(RemoteError::TooLarge);
        }
        self.write(key, cond, |url, headers| {
            let file = std::fs::File::open(path).map_err(|_| RemoteError::LocalIo)?;
            let req = self.request("PUT", url, headers, &file)?;
            let req = self
                .agent
                .configure_request(req)
                .timeout_global(Some(FILE_TRANSFER))
                .timeout_send_body(Some(FILE_TRANSFER))
                .timeout_recv_response(Some(FILE_TRANSFER))
                .build();
            self.agent.run(req).map_err(map_error)
        })
    }

    fn get(&self, key: &str, max_bytes: u64) -> Result<Option<Object>, RemoteError> {
        let Some(mut res) = self.fetch(key, false)? else {
            return Ok(None);
        };
        if res.body().content_length().is_some_and(|n| n > max_bytes) {
            return Err(RemoteError::TooLarge);
        }
        let etag = etag_of(&res).map(strong);
        let bytes = res
            .body_mut()
            .with_config()
            .limit(max_bytes)
            .read_to_vec()
            .map_err(map_error)?;
        Ok(Some(Object { bytes, etag }))
    }

    fn get_to(
        &self,
        key: &str,
        dest: &mut dyn Write,
        max_bytes: u64,
    ) -> Result<Option<u64>, RemoteError> {
        let Some(mut res) = self.fetch(key, true)? else {
            return Ok(None);
        };
        if res.body().content_length().is_some_and(|n| n > max_bytes) {
            return Err(RemoteError::TooLarge);
        }
        let mut reader = res.body_mut().with_config().limit(max_bytes).reader();
        let mut buf = vec![0u8; 64 * 1024];
        let mut total = 0u64;
        loop {
            let n = match reader.read(&mut buf) {
                Ok(0) => break,
                Ok(n) => n,
                Err(e) => return Err(map_read_error(e)),
            };
            dest.write_all(&buf[..n])
                .map_err(|_| RemoteError::LocalIo)?;
            total += n as u64;
        }
        Ok(Some(total))
    }

    fn head(&self, key: &str) -> Result<Option<ObjectMeta>, RemoteError> {
        let url = self.address(&self.below(key), false)?;
        let res = self.send("HEAD", &url, &[], ())?;
        match res.status().as_u16() {
            404 => Ok(None),
            200..=299 => Ok(Some(ObjectMeta {
                size: res
                    .headers()
                    .get("content-length")
                    .and_then(|v| v.to_str().ok())
                    .and_then(|v| v.parse().ok())
                    .unwrap_or(0),
                etag: etag_of(&res).map(strong),
            })),
            other => Err(dav_error(other)),
        }
    }

    fn delete(&self, key: &str) -> Result<(), RemoteError> {
        let url = self.address(&self.below(key), false)?;
        match self.send("DELETE", &url, &[], ())?.status().as_u16() {
            200..=299 | 404 => Ok(()),
            other => Err(dav_error(other)),
        }
    }

    fn list(
        &self,
        prefix: &str,
        token: Option<&str>,
        max_keys: usize,
    ) -> Result<ListPage, RemoteError> {
        let max = max_keys.max(1);
        let folder = prefix.rfind('/').map_or("", |i| &prefix[..=i]);
        let mut cache = self.listing.lock().unwrap_or_else(|p| p.into_inner());
        let found = match (token, cache.as_ref()) {
            (Some(_), Some((at, found))) if at == prefix => found.clone(),
            _ => {
                let mut found = Vec::new();
                // The first page stops early; only a caller that asks for the next one pays for the whole walk.
                let enough = if token.is_none() { max } else { MAX_FILES };
                self.walk(folder, prefix, enough, 0, &mut found)?;
                found
            }
        };
        let mut rest = found
            .iter()
            .filter(|e| token.is_none_or(|t| e.key.as_str() > t));
        let entries: Vec<ListEntry> = rest.by_ref().take(max).cloned().collect();
        let more = rest.next().is_some();
        let next_token = more
            .then(|| entries.last().map(|e| e.key.clone()))
            .flatten();
        // Only a complete walk can serve later pages.
        *cache = (more && token.is_some()).then(|| (prefix.to_string(), found));
        Ok(ListPage {
            entries,
            next_token,
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn answers_in_the_shapes_servers_use_are_read() {
        let xml = r#"<?xml version="1.0"?>
<D:multistatus xmlns:D="DAV:" xmlns:lp1="DAV:">
  <D:response><D:href>/dav/vault/items/</D:href><D:propstat><D:prop>
    <D:resourcetype><D:collection/></D:resourcetype></D:prop></D:propstat></D:response>
  <D:response><D:href>/dav/vault/items/a%20b&amp;c.enc</D:href><D:propstat><D:prop>
    <lp1:resourcetype/><lp1:getetag>W/"12-ab"</lp1:getetag><lp1:getcontentlength>18</lp1:getcontentlength>
    </D:prop></D:propstat></D:response>
</D:multistatus>"#;
        let got = parse_multistatus(xml).unwrap();
        assert_eq!(got.len(), 2);
        assert!(got[0].collection);
        assert_eq!(
            got[1],
            Resource {
                href: "/dav/vault/items/a%20b&c.enc".into(),
                collection: false,
                size: 18,
                etag: Some("\"12-ab\"".into()),
            }
        );
        assert_eq!(percent_decode("a%20b%2"), "a b%2");
    }

    #[test]
    fn a_document_type_is_refused() {
        let xml = r#"<!DOCTYPE d [<!ENTITY x "y">]><d:multistatus xmlns:d="DAV:"/>"#;
        assert_eq!(parse_multistatus(xml), Err(RemoteError::Malformed));
    }
}
