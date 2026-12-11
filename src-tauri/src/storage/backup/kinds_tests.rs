//! Backups in a folder and over WebDAV: the two stores on their own, then through the app with the real factory. The
//! WebDAV side runs against `scripts/mock_webdav.py`; if `python3` is not installed those tests print `SKIPPED`.

use super::folder::FolderStore;
use super::remote::{keys, Condition, ObjectStore, RealFactory, RemoteError};
use super::tests::{edit_password, fast, login, manual, PW};
use super::types::{
    BackupTargetInput, BackupTargetView, ConditionalWrites, HealthState, TargetConfig, TargetKind,
};
use super::webdav::DavStore;
use super::BackupRuntime;
use crate::storage::app::AppCore;
use crate::storage::files::TestPicker;
use std::io::{BufRead, BufReader, Read, Write};
use std::net::TcpStream;
use std::path::{Path, PathBuf};
use std::process::{Child, Command, Stdio};
use std::sync::mpsc;
use std::sync::Arc;
use std::time::Duration;

const USER: &str = "mock-user";
const DAV_PASSWORD: &str = "mock-app-password-0001";

struct Fx {
    data: tempfile::TempDir,
    app: AppCore,
    picker: Arc<TestPicker>,
}

impl Fx {
    fn new() -> Self {
        let data = tempfile::tempdir().unwrap();
        let picker = Arc::new(TestPicker::default());
        let app = open(data.path(), picker.clone());
        Self { data, app, picker }
    }

    /// Choose a folder the way a person does: through the system's dialog.
    fn pick(&self, folder: &Path) -> String {
        self.picker.queue_folder(folder.to_path_buf());
        self.app.backup_pick_folder().unwrap().expect("a folder")
    }

    fn run(&self) -> Vec<BackupTargetView> {
        self.app.backup_run(None).unwrap()
    }

    fn switch_to(&self, name: &str) {
        let list = self.app.profile_list().unwrap();
        let id = &list
            .profiles
            .iter()
            .find(|p| p.display_name == name)
            .unwrap()
            .id;
        self.app.profile_select(id).unwrap();
        self.app.unlock(PW.into()).unwrap();
    }

    fn password_of(&self, item: &str) -> String {
        self.app.item_reveal(item, Some(PW.into())).unwrap().fields["password"].clone()
    }
}

fn open(dir: &Path, picker: Arc<TestPicker>) -> AppCore {
    AppCore::open(dir, fast(), picker)
        .unwrap()
        .with_backup_runtime(BackupRuntime::new(Arc::new(RealFactory), manual()))
}

fn input(kind: TargetKind, name: &str, endpoint: &str) -> BackupTargetInput {
    BackupTargetInput {
        kind,
        name: name.into(),
        endpoint: Some(endpoint.into()),
        region: String::new(),
        bucket: String::new(),
        prefix: String::new(),
        access_key_id: String::new(),
        secret_access_key: String::new(),
        path_style: false,
        enabled: true,
        master: true,
        share_in_master: true,
    }
}

fn folder_input(name: &str, path: &str) -> BackupTargetInput {
    input(TargetKind::Folder, name, path)
}

fn code<T>(r: crate::storage::error::Result<T>) -> &'static str {
    match r {
        Ok(_) => "ok",
        Err(e) => e.code(),
    }
}

fn message<T>(r: crate::storage::error::Result<T>) -> String {
    match r {
        Ok(_) => "ok".into(),
        Err(e) => e.to_string(),
    }
}

/// Every key a store lists below `prefix`, page by page.
fn listed(store: &dyn ObjectStore, prefix: &str, page: usize) -> Vec<String> {
    let mut out = Vec::new();
    let mut token: Option<String> = None;
    loop {
        let got = store.list(prefix, token.as_deref(), page).unwrap();
        assert!(got.entries.len() <= page);
        out.extend(got.entries.into_iter().map(|e| e.key));
        match got.next_token {
            Some(next) => token = Some(next),
            None => return out,
        }
    }
}

/// What every store has to do, whatever it keeps its bytes in.
fn behaves_like_storage(store: &dyn ObjectStore) {
    assert!(store.get("vault/items/a.enc", 100).unwrap().is_none());
    assert!(store.head("vault/items/a.enc").unwrap().is_none());
    assert!(listed(store, "vault/", 10).is_empty());

    let first = store
        .put("vault/items/a.enc", b"one", &Condition::None)
        .unwrap();
    let got = store.get("vault/items/a.enc", 100).unwrap().unwrap();
    assert_eq!(got.bytes, b"one");
    assert_eq!(got.etag, first.etag, "the same content, the same ETag");
    let head = store.head("vault/items/a.enc").unwrap().unwrap();
    assert_eq!((head.size, head.etag), (3, got.etag.clone()));
    assert_eq!(
        store.get("vault/items/a.enc", 2).err(),
        Some(RemoteError::TooLarge)
    );

    let second = store
        .put("vault/items/a.enc", b"two!", &Condition::None)
        .unwrap();
    assert_ne!(second.etag, first.etag);

    for key in [
        "vault/items/b.enc",
        "vault/items/c.enc",
        "vault/meta/keybundle.json",
        "vault/versions/a/1.enc",
        "vault/versions/a/2.enc",
    ] {
        store.put(key, b"x", &Condition::None).unwrap();
    }
    let all = [
        "vault/items/a.enc",
        "vault/items/b.enc",
        "vault/items/c.enc",
        "vault/meta/keybundle.json",
        "vault/versions/a/1.enc",
        "vault/versions/a/2.enc",
    ];
    for page in [1, 2, 4, 100] {
        assert_eq!(listed(store, "vault/", page), all, "page size {page}");
    }
    assert_eq!(listed(store, "vault/items/", 100), &all[..3]);
    assert_eq!(listed(store, "vault/versions/a/", 1), &all[4..]);

    let source = tempfile::NamedTempFile::new().unwrap();
    std::fs::write(source.path(), vec![7u8; 200_000]).unwrap();
    store
        .put_file("vault/files/big.enc", source.path(), &Condition::None)
        .unwrap();
    let mut out = Vec::new();
    assert_eq!(
        store
            .get_to("vault/files/big.enc", &mut out, 300_000)
            .unwrap(),
        Some(200_000)
    );
    assert_eq!(out, vec![7u8; 200_000]);
    assert_eq!(
        store.get_to("vault/files/none.enc", &mut out, 10).unwrap(),
        None
    );

    store.delete("vault/items/b.enc").unwrap();
    store.delete("vault/items/b.enc").unwrap(); // already gone: fine
    assert!(store.head("vault/items/b.enc").unwrap().is_none());
}

// ------------------------------------------------------------------ a folder

fn folder_store(path: &Path) -> FolderStore {
    let cfg = TargetConfig::from_input(&folder_input("F", path.to_str().unwrap()), true).unwrap();
    FolderStore::new(&cfg).unwrap()
}

#[test]
fn a_folder_behaves_like_storage_and_stays_inside_itself() {
    let dir = tempfile::tempdir().unwrap();
    let store = folder_store(dir.path());
    behaves_like_storage(&store);

    // Not ours: temporary files, hidden files and links are never listed.
    let items = dir.path().join("vault/items");
    std::fs::write(items.join(".a.enc.123.tmp"), b"half").unwrap();
    #[cfg(unix)]
    {
        let outside = tempfile::tempdir().unwrap();
        std::fs::write(outside.path().join("z.enc"), b"z").unwrap();
        std::os::unix::fs::symlink(outside.path(), items.join("link")).unwrap();
        std::os::unix::fs::symlink(outside.path().join("z.enc"), items.join("z.enc")).unwrap();
        assert_eq!(
            listed(&store, "vault/items/", 100),
            ["vault/items/a.enc", "vault/items/c.enc"]
        );
    }
    for key in ["../escape", "vault/../../escape", "vault//x", "vault/./x"] {
        assert_eq!(
            store.put(key, b"no", &Condition::None).err(),
            Some(RemoteError::BadConfig),
            "{key}"
        );
    }
    let left: Vec<_> = std::fs::read_dir(&items)
        .unwrap()
        .map(|e| e.unwrap().file_name().into_string().unwrap())
        .filter(|n| n.ends_with(".tmp") && n != ".a.enc.123.tmp")
        .collect();
    assert!(left.is_empty(), "{left:?}");
}

#[test]
fn a_folder_that_is_not_there_is_never_made() {
    let dir = tempfile::tempdir().unwrap();
    let gone = dir.path().join("usb-stick");
    let store = folder_store(&gone);
    let missing = Some(RemoteError::FolderMissing);
    assert_eq!(
        store.put("vault/x", b"1", &Condition::None).err(),
        missing.clone()
    );
    assert_eq!(store.get("vault/x", 10).err(), missing.clone());
    assert_eq!(store.list("vault/", None, 10).err(), missing.clone());
    assert_eq!(store.delete("vault/x").err(), missing);
    assert!(!gone.exists());
}

#[test]
fn a_folder_backup_restores_into_a_new_vault_which_keeps_using_it() {
    let fx = Fx::new();
    let disk = tempfile::tempdir().unwrap();
    fx.app.profile_create("A", PW.into()).unwrap();
    let item = fx.app.item_create(login("Bank", "v1")).unwrap().id;
    let path = fx.pick(disk.path());

    let test = fx.app.backup_test(&folder_input("Disk", &path)).unwrap();
    assert!(test.ok, "{}", test.message);
    assert!(test.message.starts_with("The folder works."), "{test:?}");
    let added = fx.app.backup_add(folder_input("Disk", &path)).unwrap();
    assert_eq!(added.kind, TargetKind::Folder);
    assert!(!added.share_in_master, "a path is never shared");
    let views = fx.run();
    assert_eq!(
        (views[0].health.state, views[0].health.queued),
        (HealthState::Healthy, 0),
        "{views:?}"
    );
    for key in [keys::BUNDLE, keys::INDEX, &keys::item(&item)] {
        assert!(disk.path().join(key).is_file(), "{key}");
    }
    let sealed = std::fs::read(disk.path().join(keys::item(&item))).unwrap();
    assert!(!String::from_utf8_lossy(&sealed).contains("Bank"));

    // a second device (a second account here) restores from the same folder
    fx.app
        .profile_restore_from_backup("B", folder_input("Where from", &path))
        .unwrap();
    fx.app.unlock(PW.into()).unwrap();
    assert_eq!(fx.password_of(&item), "v1");
    let targets = fx.app.backup_list().unwrap();
    assert_eq!(targets.len(), 1, "{targets:?}");
    assert_eq!(
        (
            targets[0].name.as_str(),
            targets[0].kind,
            targets[0].master,
            targets[0].endpoint.as_deref()
        ),
        (
            "Backup folder",
            TargetKind::Folder,
            true,
            Some(path.as_str())
        )
    );

    // and changes travel both ways through it
    edit_password(&fx.app, &item, "from-B");
    let views = fx.run();
    assert_eq!(views[0].health.queued, 0, "{views:?}");
    fx.switch_to("A");
    fx.run();
    assert_eq!(fx.password_of(&item), "from-B");
    assert_eq!(fx.app.status().unwrap().remote_old, None);

    // unlocking B again adds nothing twice
    fx.switch_to("B");
    assert_eq!(fx.app.backup_list().unwrap().len(), 1);
}

#[test]
fn the_page_cannot_name_a_folder_of_its_own() {
    let fx = Fx::new();
    let disk = tempfile::tempdir().unwrap();
    let path = disk.path().to_str().unwrap().to_string();
    fx.app.profile_create("A", PW.into()).unwrap();

    let asked = folder_input("Disk", &path);
    assert_eq!(code(fx.app.backup_test(&asked)), "invalid_input");
    assert_eq!(
        code(fx.app.backup_add(folder_input("Disk", &path))),
        "invalid_input"
    );
    assert_eq!(
        code(
            fx.app
                .profile_restore_from_backup("B", folder_input("Disk", &path))
        ),
        "invalid_input"
    );
    assert!(std::fs::read_dir(disk.path()).unwrap().next().is_none());

    // a cancelled dialog allows nothing; the app's own data is no place for a backup
    assert_eq!(fx.app.backup_pick_folder().unwrap(), None);
    fx.picker.queue_folder(fx.data.path().join("vaults"));
    assert_eq!(code(fx.app.backup_pick_folder()), "invalid_input");

    let path = fx.pick(disk.path());
    let id = fx.app.backup_add(folder_input("Disk", &path)).unwrap().id;

    // after a restart the saved folder can still be edited, another one has to be chosen again
    let data = fx.data;
    drop(fx.app);
    let picker = Arc::new(TestPicker::default());
    let app = open(data.path(), picker.clone());
    let list = app.profile_list().unwrap();
    app.profile_select(&list.profiles[0].id).unwrap();
    app.unlock(PW.into()).unwrap();
    app.backup_update(&id, folder_input("Renamed", &path))
        .unwrap();
    let other = tempfile::tempdir().unwrap();
    let elsewhere = folder_input("Renamed", other.path().to_str().unwrap());
    assert_eq!(code(app.backup_update(&id, elsewhere)), "invalid_input");
}

#[test]
fn a_drive_that_is_not_connected_is_said_and_caught_up_later() {
    let fx = Fx::new();
    let place = tempfile::tempdir().unwrap();
    let stick: PathBuf = place.path().join("stick");
    std::fs::create_dir(&stick).unwrap();
    fx.app.profile_create("A", PW.into()).unwrap();
    let path = fx.pick(&stick);
    fx.app.backup_add(folder_input("Stick", &path)).unwrap();
    fx.run();

    let away = place.path().join("unplugged");
    std::fs::rename(&stick, &away).unwrap();
    let item = fx.app.item_create(login("New", "pw")).unwrap().id;
    let views = fx.run();
    assert_ne!(views[0].health.state, HealthState::Healthy, "{views:?}");
    let said = views[0].health.last_error.clone().unwrap_or_default();
    assert!(said.starts_with("The folder was not found."), "{said}");
    assert!(!stick.exists(), "nothing is written in its place");

    std::fs::rename(&away, &stick).unwrap();
    let views = fx.run();
    assert_eq!(
        (views[0].health.state, views[0].health.queued),
        (HealthState::Healthy, 0),
        "{views:?}"
    );
    assert!(stick.join(keys::item(&item)).is_file());
}

#[test]
fn a_folder_is_not_in_the_list_of_targets_a_backup_carries() {
    let fx = Fx::new();
    let (one, two) = (tempfile::tempdir().unwrap(), tempfile::tempdir().unwrap());
    fx.app.profile_create("A", PW.into()).unwrap();
    let first = fx.pick(one.path());
    fx.app.backup_add(folder_input("One", &first)).unwrap();
    let second = fx.pick(two.path());
    let mut extra = folder_input("Two", &second);
    extra.master = false;
    fx.app.backup_add(extra).unwrap();
    fx.run();

    fx.app
        .profile_restore_from_backup("B", folder_input("From one", &first))
        .unwrap();
    fx.app.unlock(PW.into()).unwrap();
    let got: Vec<Option<String>> = fx
        .app
        .backup_list()
        .unwrap()
        .into_iter()
        .map(|t| t.endpoint)
        .collect();
    assert_eq!(got, [Some(first)], "only the folder it was restored from");
}

// ------------------------------------------------------------------ WebDAV

struct Mock {
    child: Child,
    port: u16,
}

impl Mock {
    /// `None` (after printing why) when the mock cannot be started here.
    fn start(extra: &[&str]) -> Option<Self> {
        if Command::new("python3").arg("--version").output().is_err() {
            println!("SKIPPED: python3 is not installed, so scripts/mock_webdav.py cannot run");
            return None;
        }
        let script = Path::new(env!("CARGO_MANIFEST_DIR")).join("../scripts/mock_webdav.py");
        let mut child = Command::new("python3")
            .arg("-I")
            .arg(&script)
            .args(["--port", "0", "--user", USER, "--password", DAV_PASSWORD])
            .args(extra)
            .stdout(Stdio::piped())
            .stderr(Stdio::null())
            .spawn()
            .expect("spawn python3");
        let stdout = child.stdout.take().expect("piped stdout");
        let (tx, rx) = mpsc::channel();
        std::thread::spawn(move || {
            let mut lines = BufReader::new(stdout).lines();
            if let Some(Ok(first)) = lines.next() {
                let _ = tx.send(first);
            }
            for _ in lines {}
        });
        let first = rx
            .recv_timeout(Duration::from_secs(15))
            .expect("mock did not start");
        let port = first
            .strip_prefix("MOCK_DAV_PORT=")
            .and_then(|p| p.parse().ok())
            .unwrap_or_else(|| panic!("unexpected first line {first:?}"));
        Some(Self { child, port })
    }

    fn url(&self, path: &str) -> String {
        format!("http://127.0.0.1:{}{path}", self.port)
    }

    fn state(&self) -> serde_json::Value {
        let mut s = TcpStream::connect(("127.0.0.1", self.port)).unwrap();
        s.set_read_timeout(Some(Duration::from_secs(5))).unwrap();
        write!(
            s,
            "GET /__mock/state HTTP/1.1\r\nHost: 127.0.0.1\r\nConnection: close\r\n\r\n"
        )
        .unwrap();
        let mut raw = String::new();
        s.read_to_string(&mut raw).unwrap();
        serde_json::from_str(raw.split_once("\r\n\r\n").unwrap().1).unwrap()
    }

    fn names(&self, what: &str) -> Vec<String> {
        self.state()[what]
            .as_array()
            .unwrap()
            .iter()
            .map(|v| v.as_str().unwrap().to_string())
            .collect()
    }

    fn input(&self, name: &str) -> BackupTargetInput {
        let mut i = input(TargetKind::WebDav, name, &self.url("/dav/"));
        i.access_key_id = USER.into();
        i.secret_access_key = DAV_PASSWORD.into();
        i.prefix = "Apps/Hexis backup".into();
        i
    }

    fn store(&self) -> DavStore {
        DavStore::new(&TargetConfig::from_input(&self.input("M"), true).unwrap()).unwrap()
    }
}

impl Drop for Mock {
    fn drop(&mut self) {
        let _ = self.child.kill();
        let _ = self.child.wait();
    }
}

#[test]
fn webdav_behaves_like_storage_and_makes_the_folders_it_needs() {
    let Some(mock) = Mock::start(&[]) else { return };
    let store = mock.store();
    behaves_like_storage(&store);
    let folders = mock.names("folders");
    assert!(
        folders.contains(&"dav/Apps/Hexis backup/vault/items".to_string()),
        "{folders:?}"
    );

    // conditional writes reach the server
    let etag = store
        .put("vault/c", b"1", &Condition::IfNoneMatch)
        .unwrap()
        .etag
        .unwrap();
    assert_eq!(
        store.put("vault/c", b"2", &Condition::IfNoneMatch).err(),
        Some(RemoteError::PreconditionFailed)
    );
    store
        .put("vault/c", b"2", &Condition::IfMatch(etag.clone()))
        .unwrap();
    assert_eq!(
        store.put("vault/c", b"3", &Condition::IfMatch(etag)).err(),
        Some(RemoteError::PreconditionFailed)
    );
}

#[test]
fn a_webdav_backup_restores_into_a_new_vault() {
    let Some(mock) = Mock::start(&[]) else { return };
    let fx = Fx::new();
    fx.app.profile_create("A", PW.into()).unwrap();
    let item = fx.app.item_create(login("Bank", "v1")).unwrap().id;

    let test = fx.app.backup_test(&mock.input("Cloud")).unwrap();
    assert!(test.ok, "{}", test.message);
    assert_eq!(test.conditional_writes, ConditionalWrites::Strong);
    let added = fx.app.backup_add(mock.input("Cloud")).unwrap();
    assert_eq!((added.kind, added.has_secret), (TargetKind::WebDav, true));
    edit_password(&fx.app, &item, "v2");
    let views = fx.run();
    assert_eq!(
        (views[0].health.state, views[0].health.queued),
        (HealthState::Healthy, 0),
        "{views:?}"
    );
    let files = mock.names("files");
    let expected = format!("dav/Apps/Hexis backup/{}", keys::item(&item));
    assert!(files.contains(&expected), "{files:?}");
    assert!(!files.iter().any(|f| f.contains("probe")), "{files:?}");

    fx.app
        .profile_restore_from_backup("B", mock.input("Where from"))
        .unwrap();
    fx.app.unlock(PW.into()).unwrap();
    assert_eq!(fx.password_of(&item), "v2");
    let targets = fx.app.backup_list().unwrap();
    assert_eq!(
        (targets[0].name.as_str(), targets[0].kind),
        ("Cloud", TargetKind::WebDav),
        "the shared target came back"
    );
    assert_eq!(
        fx.app
            .backup_reveal_secret(&targets[0].id, PW.into())
            .unwrap(),
        DAV_PASSWORD
    );
}

#[test]
fn a_server_that_weakens_etags_or_ignores_conditions_still_backs_up() {
    for (flags, expected) in [
        (&["--weak-etags"][..], ConditionalWrites::Strong),
        (&["--ignore-conditions"][..], ConditionalWrites::Weak),
    ] {
        let Some(mock) = Mock::start(flags) else {
            return;
        };
        let fx = Fx::new();
        fx.app.profile_create("A", PW.into()).unwrap();
        let item = fx.app.item_create(login("Bank", "v1")).unwrap().id;
        let test = fx.app.backup_test(&mock.input("Cloud")).unwrap();
        assert_eq!(test.conditional_writes, expected, "{flags:?} {test:?}");
        fx.app.backup_add(mock.input("Cloud")).unwrap();
        fx.run();
        edit_password(&fx.app, &item, "v2");
        let views = fx.run();
        assert_eq!(
            (views[0].health.state, views[0].health.queued),
            (HealthState::Healthy, 0),
            "{flags:?} {views:?}"
        );
    }
}

#[test]
fn webdav_failures_are_said_plainly_and_no_redirect_is_followed() {
    let Some(mock) = Mock::start(&[]) else { return };
    let fx = Fx::new();
    let said = |change: &dyn Fn(&mut BackupTargetInput)| {
        let mut i = mock.input("Cloud");
        change(&mut i);
        let r = fx.app.backup_test(&i).unwrap();
        assert!(!r.ok, "{r:?}");
        assert!(!r.message.contains(DAV_PASSWORD), "{r:?}");
        r.message
    };
    let wrong = said(&|i| i.secret_access_key = "not-the-password".into());
    assert!(wrong.starts_with("The server did not accept"), "{wrong}");
    let gone = said(&|i| i.endpoint = Some(mock.url("/dav/no/such/folder/")));
    assert!(gone.starts_with("The folder was not found."), "{gone}");
    let plain = said(&|i| i.endpoint = Some(mock.url("/plain/")));
    assert!(plain.starts_with("That address does not answer"), "{plain}");
    said(&|i| i.endpoint = Some(mock.url("/moved/")));
    assert_eq!(mock.state()["landed"], 0, "the redirect was not followed");
}

#[test]
fn a_saved_webdav_password_is_not_sent_to_another_server() {
    let Some(mock) = Mock::start(&[]) else { return };
    let fx = Fx::new();
    fx.app.profile_create("A", PW.into()).unwrap();
    let id = fx.app.backup_add(mock.input("Cloud")).unwrap().id;

    let edit = |change: &dyn Fn(&mut BackupTargetInput)| {
        let mut i = mock.input("Cloud");
        i.secret_access_key = String::new();
        change(&mut i);
        message(fx.app.backup_update(&id, i))
    };
    // the same server: another folder or user name keeps the password
    assert_eq!(edit(&|i| i.prefix = "elsewhere".into()), "ok");
    assert_eq!(edit(&|i| i.endpoint = Some(mock.url("/dav/"))), "ok");
    for url in [
        "https://dav.example.com/dav/".to_string(),
        format!("http://localhost:{}/dav/", mock.port),
    ] {
        let got = edit(&|i| i.endpoint = Some(url.clone()));
        assert!(got.contains("Enter the password again"), "{url}: {got}");
    }
    // nor does it turn into an S3 secret
    let got = edit(&|i| {
        i.kind = TargetKind::S3;
        i.endpoint = None;
        i.region = "us-east-1".into();
        i.bucket = "some-bucket".into();
    });
    assert!(got.contains("Enter the password again"), "{got}");
}
