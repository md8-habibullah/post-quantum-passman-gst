//! Website icons and account pictures over real IPC dispatch. No test here touches the network.

use super::*;
use crate::icons::tests::png;
use crate::icons::{Fetched, IconFetcher};
use base64::engine::general_purpose::STANDARD as B64;
use base64::Engine;
use std::sync::Mutex;
use tauri::Manager;

/// Answers by name and remembers who was asked.
#[derive(Default)]
struct FakeWeb(Mutex<Vec<String>>);

impl FakeWeb {
    fn asked(&self) -> Vec<String> {
        let mut asked: Vec<String> = self.0.lock().unwrap().drain(..).collect();
        asked.sort();
        asked
    }
}

impl IconFetcher for FakeWeb {
    fn fetch(&self, host: &str) -> Fetched {
        self.0.lock().unwrap().push(host.into());
        match host {
            "github.com" => Fetched::Icon(png(16, 16)),
            "noicon.org" => Fetched::NoIcon,
            _ => Fetched::Unreachable,
        }
    }
}

fn login(title: &str, url: &str) -> Value {
    let mut d = draft(title);
    d["fields"]["url"] = json!(url);
    d
}

fn any_file_contains(folder: &std::path::Path, needle: &[u8]) -> bool {
    std::fs::read_dir(folder).unwrap().any(|entry| {
        let path = entry.unwrap().path();
        if path.is_dir() {
            any_file_contains(&path, needle)
        } else {
            std::fs::read(&path)
                .unwrap()
                .windows(needle.len())
                .any(|w| w == needle)
        }
    })
}

#[test]
fn icons_are_asked_only_for_the_vaults_own_websites_and_then_kept() {
    let h = harness();
    let web = Arc::new(FakeWeb::default());
    h._app
        .state::<AppState>()
        .core()
        .set_icon_fetcher(web.clone());
    h.ok(
        "profile_create",
        json!({"displayName": "Ana", "password": PW}),
    );
    for (title, url) in [
        ("GitHub", "https://github.com/login"),
        ("Bare", "noicon.org"),
        ("Away", "https://away.org"),
        ("Router", "http://192.168.0.1"),
    ] {
        h.ok("item_create", json!({"draft": login(title, url)}));
    }
    let items = h.ok("item_list", json!({}));
    let mut sites: Vec<&str> = items
        .as_array()
        .unwrap()
        .iter()
        .filter_map(|i| i["site"].as_str())
        .collect();
    sites.sort_unstable();
    assert_eq!(sites, ["away.org", "github.com", "noicon.org"]);

    let wanted = json!({"sites": ["github.com", "noicon.org", "away.org", "someone-else.org", "192.168.0.1"]});
    let first = h.ok("site_icons", wanted.clone());
    assert!(first["github.com"]
        .as_str()
        .unwrap()
        .starts_with("data:image/png;base64,"));
    assert_eq!(first["noicon.org"], Value::Null);
    assert!(
        first.get("away.org").is_none(),
        "no answer: try again later"
    );
    assert!(first.get("someone-else.org").is_none());
    assert_eq!(web.asked(), ["away.org", "github.com", "noicon.org"]);

    // what answered is kept; only the one that could not be reached is asked again
    let second = h.ok("site_icons", wanted.clone());
    assert_eq!(second["github.com"], first["github.com"]);
    assert_eq!(web.asked(), ["away.org"]);

    // which sites there are icons for is not readable on disk
    assert!(!any_file_contains(h.dir.path(), b"noicon.org"));

    // switched off: nothing is shown and nobody is asked
    h.ok("device_set_site_icons", json!({"on": false}));
    assert_eq!(h.ok("site_icons", wanted.clone()), json!({}));
    assert!(web.asked().is_empty());
    h.ok("device_set_site_icons", json!({"on": true}));

    h.ok("vault_lock", json!({}));
    assert_eq!(h.err_code("site_icons", wanted), "locked");
    assert!(web.asked().is_empty());
}

#[test]
fn an_account_picture_is_made_small_shown_on_the_login_screen_and_removed() {
    let h = harness();
    let id = h.ok(
        "profile_create",
        json!({"displayName": "Ana", "password": PW}),
    )["id"]
        .as_str()
        .unwrap()
        .to_string();
    let file = h
        .dir
        .path()
        .join("vaults")
        .join(&id)
        .join("account-picture.png");

    let list = h.ok(
        "profile_set_picture",
        json!({"image": B64.encode(png(600, 400))}),
    );
    let shown = list["profiles"][0]["picture"].as_str().unwrap().to_string();
    let bytes = B64
        .decode(shown.strip_prefix("data:image/png;base64,").unwrap())
        .unwrap();
    let kept = image::load_from_memory(&bytes).unwrap();
    assert_eq!((kept.width(), kept.height()), (128, 85));
    assert_eq!(std::fs::read(&file).unwrap(), bytes);

    // the login screen shows it before anything is unlocked, but nothing can change it there
    h.ok("vault_lock", json!({}));
    assert_eq!(
        h.ok("profile_list", json!({}))["profiles"][0]["picture"],
        shown.as_str()
    );
    assert_eq!(
        h.err_code("profile_set_picture", json!({"image": null})),
        "locked"
    );
    h.ok("vault_unlock", json!({"password": PW}));

    for bad in [
        B64.encode("<svg onload=alert(1)>"),
        "not base64 at all!".to_string(),
    ] {
        assert_eq!(
            h.err_code("profile_set_picture", json!({"image": bad})),
            "invalid_input"
        );
    }

    // the vault holds the real one: a lost copy comes back
    std::fs::remove_file(&file).unwrap();
    assert_eq!(
        h.ok("profile_list", json!({}))["profiles"][0]["picture"],
        shown.as_str()
    );
    assert!(file.exists());

    let list = h.ok("profile_set_picture", json!({"image": null}));
    assert!(list["profiles"][0].get("picture").is_none());
    assert!(!file.exists());
}

#[test]
fn an_account_picture_comes_back_from_the_backup() {
    // the first device
    let h = harness();
    h.ok(
        "profile_create",
        json!({"displayName": "Ana", "password": PW}),
    );
    let mut bucket = target_args("Home bucket", "pictures");
    bucket["master"] = json!(true);
    h.ok("backup_add", json!({"input": bucket}));
    let set = h.ok(
        "profile_set_picture",
        json!({"image": B64.encode(png(40, 40))}),
    );
    let shown = set["profiles"][0]["picture"].clone();
    assert!(shown.is_string());
    h.ok("backup_run", json!({}));

    // a second account restored from that bucket, as a new device would
    h.ok("vault_lock", json!({}));
    let restored = h.ok(
        "profile_restore_from_backup",
        json!({"displayName": "Ana again", "input": target_args("Home bucket", "pictures")}),
    );
    h.ok("profile_select", json!({"id": restored["id"]}));
    h.ok("vault_unlock", json!({"password": PW}));
    let list = h.ok("profile_list", json!({}));
    let again = list["profiles"]
        .as_array()
        .unwrap()
        .iter()
        .find(|p| p["id"] == restored["id"])
        .unwrap();
    assert_eq!(again["picture"], shown);
}

#[test]
fn an_items_own_icon_is_made_small_kept_sealed_and_comes_back_from_the_backup() {
    let h = harness();
    h.ok(
        "profile_create",
        json!({"displayName": "Ana", "password": PW}),
    );
    let mut bucket = target_args("Home bucket", "item-icons");
    bucket["master"] = json!(true);
    h.ok("backup_add", json!({"input": bucket}));

    // a router has no website icon to fetch: the case an upload is for
    let mut router = login("Router", "http://192.168.0.1");
    router["fields"]["icon"] = json!(B64.encode(png(300, 200)));
    let made = h.ok("item_create", json!({"draft": router}));
    let shown = made["icon"].as_str().unwrap().to_string();
    let text = shown.strip_prefix("data:image/png;base64,").unwrap();
    let kept = image::load_from_memory(&B64.decode(text).unwrap()).unwrap();
    assert_eq!((kept.width(), kept.height()), (96, 64));
    assert_eq!(h.ok("item_list", json!({}))[0]["icon"], shown.as_str());
    assert!(!any_file_contains(h.dir.path(), text.as_bytes()));

    let mut bad = login("Bad", "bad.org");
    bad["fields"]["icon"] = json!(B64.encode("<svg onload=alert(1)>"));
    assert_eq!(
        h.err_code("item_create", json!({"draft": bad})),
        "invalid_input"
    );

    h.ok("backup_run", json!({}));
    h.ok("vault_lock", json!({}));
    let restored = h.ok(
        "profile_restore_from_backup",
        json!({"displayName": "Ana again", "input": target_args("Home bucket", "item-icons")}),
    );
    h.ok("profile_select", json!({"id": restored["id"]}));
    h.ok("vault_unlock", json!({"password": PW}));
    assert_eq!(h.ok("item_list", json!({}))[0]["icon"], shown.as_str());
}
