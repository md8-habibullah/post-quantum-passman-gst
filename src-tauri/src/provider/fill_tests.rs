//! Android autofill as the Kotlin side drives it: a described screen in, JSON out, against a real core.

use super::*;
use crate::crypto::KdfParams;
use crate::storage::files::NoPicker;
use crate::storage::session::{SessionConfig, EDIT_TOKEN_TTL};
use std::sync::Mutex;

const PW: &str = "correct horse battery staple";
const SECRET: &str = "s3cret-for-example";
const APP: &str = "com.example.android";
const CERT: [u8; 32] = [7u8; 32];

struct Fx {
    _dir: tempfile::TempDir,
    core: Arc<AppCore>,
    p: Provider,
    /// The websites that were asked about an app.
    asked: Arc<Mutex<Vec<String>>>,
    /// The websites that list the app.
    vouching: Arc<Mutex<Vec<String>>>,
}

fn fx() -> Fx {
    let dir = tempfile::tempdir().unwrap();
    let config = SessionConfig {
        kdf: KdfParams {
            m_cost_kib: 19_456,
            t_cost: 2,
            p_cost: 1,
        },
        edit_token_ttl: EDIT_TOKEN_TTL,
        purge_grace: std::time::Duration::ZERO,
    };
    let core = Arc::new(AppCore::open(dir.path(), config, Arc::new(NoPicker)).unwrap());
    core.profile_create("Ana", PW.into()).unwrap();
    let asked = Arc::new(Mutex::new(Vec::new()));
    let vouching = Arc::new(Mutex::new(Vec::<String>::new()));
    let (log, yes) = (Arc::clone(&asked), Arc::clone(&vouching));
    let p = Provider::new(Arc::clone(&core)).with_links(Box::new(move |site| {
        log.lock().unwrap().push(site.to_string());
        if !yes.lock().unwrap().iter().any(|s| s == site) {
            return Err(PasskeyError::invalid("no list there"));
        }
        let fp = CERT.map(|b| format!("{b:02X}")).join(":");
        Ok(format!(
            r#"[{{"relation":["delegate_permission/common.get_login_creds"],"target":{{"namespace":"android_app","package_name":"{APP}","sha256_cert_fingerprints":["{fp}"]}}}}]"#
        ))
    }));
    Fx {
        _dir: dir,
        core,
        p,
        asked,
        vouching,
    }
}

fn login(f: &Fx, title: &str, url: &str, password: &str, reprompt: bool) -> String {
    let draft = serde_json::from_value(json!({
        "type": "login",
        "title": title,
        "reprompt": reprompt,
        "fields": {"username": "ana@example.com", "password": password, "url": url},
    }))
    .unwrap();
    f.core.item_create(draft).unwrap().id
}

fn call(f: &Fx, op: &str, args: &Value) -> Value {
    serde_json::from_str(&f.p.call(op, &args.to_string())).unwrap()
}

fn ok(f: &Fx, op: &str, args: Value) -> Value {
    let out = call(f, op, &args);
    assert_eq!(out["ok"], true, "{op}: {out}");
    out["data"].clone()
}

fn code(f: &Fx, op: &str, args: Value) -> String {
    let out = call(f, op, &args);
    assert_eq!(out["ok"], false, "{op} should fail: {out}");
    assert!(
        !out.to_string().contains(SECRET),
        "a refusal carries nothing"
    );
    out["code"].as_str().unwrap().to_string()
}

fn name_box(web: &Value) -> Value {
    json!({"inputType": 33, "web": web, "focused": false})
}

fn password_box(web: &Value) -> Value {
    json!({"inputType": 129, "web": web, "focused": true})
}

fn chrome_on(domain: &str) -> Value {
    let list: Value =
        serde_json::from_str(include_str!("../../../assets/passkey/privileged_apps.json")).unwrap();
    let app = list["apps"]
        .as_array()
        .unwrap()
        .iter()
        .find(|a| a["info"]["package_name"] == "com.android.chrome")
        .unwrap();
    let hex = app["info"]["signatures"]
        .as_array()
        .unwrap()
        .iter()
        .find(|s| s["build"] == "release")
        .unwrap()["cert_fingerprint_sha256"]
        .as_str()
        .unwrap();
    let cert = origin::fingerprint_bytes(hex).unwrap();
    let web = json!([{"scheme": "https", "domain": domain}]);
    json!({"package": "com.android.chrome", "certSha256": b64::encode(&cert), "fields": [name_box(&web), password_box(&web)]})
}

fn the_app() -> Value {
    json!({"package": APP, "certSha256": b64::encode(&CERT), "fields": [name_box(&json!([])), password_box(&json!([]))]})
}

fn titles(list: &Value) -> Vec<&str> {
    list["matches"]
        .as_array()
        .unwrap()
        .iter()
        .map(|m| m["title"].as_str().unwrap())
        .collect()
}

#[test]
fn looking_at_a_screen_reads_nothing_and_works_behind_the_app_lock() {
    let f = fx();
    login(&f, "Example", "https://example.com", SECRET, false);
    f.core.lock();
    let out = ok(
        &f,
        "autofillLook",
        json!({"screen": chrome_on("example.com")}),
    );
    assert_eq!(
        out,
        json!({"offer": true, "usernameField": 0, "passwordField": 1})
    );
    // a box that is not part of a sign-in
    let nothing = json!({"package": APP, "certSha256": b64::encode(&CERT), "fields": [{"inputType": 1, "focused": true}]});
    assert_eq!(
        ok(&f, "autofillLook", json!({"screen": nothing})),
        json!({"offer": false})
    );
    f.core.unlock(PW.into()).unwrap();
    f.core
        .gate_configure(
            serde_json::from_value(json!({"enabled": true, "mode": "pin", "credential": "24680", "masterPassword": PW}))
                .unwrap(),
        )
        .unwrap();
    f.core.gate_close();
    ok(
        &f,
        "autofillLook",
        json!({"screen": chrome_on("example.com")}),
    );
    for (op, args) in [
        ("autofillList", json!({"screen": chrome_on("example.com")})),
        (
            "autofillFill",
            json!({"screen": chrome_on("example.com"), "itemId": "x", "slot": 1}),
        ),
    ] {
        assert_eq!(code(&f, op, args), "app_locked", "{op}");
    }
}

#[test]
fn a_page_gets_its_own_logins_and_only_the_one_tapped() {
    let f = fx();
    let mine = login(&f, "Example", "https://example.com", SECRET, false);
    let other = login(&f, "Other", "https://other.net", "other-password", false);
    let screen = chrome_on("example.com");
    let list = ok(&f, "autofillList", json!({"screen": screen}));
    assert_eq!(
        (list["site"].as_str(), list["app"].as_bool()),
        (Some("example.com"), Some(false))
    );
    assert_eq!(titles(&list), ["Example"]);
    assert!(
        !list.to_string().contains(SECRET),
        "a list carries no password"
    );

    let filled = ok(
        &f,
        "autofillFill",
        json!({"screen": screen, "itemId": mine, "slot": 1}),
    );
    assert_eq!(
        filled,
        json!({"usernameField": 0, "passwordField": 1, "username": "ana@example.com", "password": SECRET})
    );
    // naming a login of another website gets nothing, whatever the sheet sends
    assert_eq!(
        code(
            &f,
            "autofillFill",
            json!({"screen": screen, "itemId": other, "slot": 1, "password": PW})
        ),
        "invalid_input"
    );
    assert!(
        f.asked.lock().unwrap().is_empty(),
        "a browser needs no website check"
    );
}

#[test]
fn only_what_has_a_box_leaves_the_core() {
    let f = fx();
    let id = login(&f, "Example", "https://example.com", SECRET, false);
    let mut screen = chrome_on("example.com");
    // the first step of a two-step sign-in: only the name box exists
    screen["fields"] = json!([{"inputType": 33, "focused": true, "web": [{"scheme": "https", "domain": "example.com"}]}]);
    let filled = ok(
        &f,
        "autofillFill",
        json!({"screen": screen, "itemId": id, "slot": 1}),
    );
    assert_eq!(filled["password"], Value::Null);
    assert_eq!(filled["username"], "ana@example.com");
    assert!(!filled.to_string().contains(SECRET));
}

#[test]
fn the_master_password_rules_are_the_apps_own() {
    let f = fx();
    let id = login(&f, "Example", "https://example.com", SECRET, true);
    let screen = chrome_on("example.com");
    let args =
        |password: Value| json!({"screen": screen, "itemId": id, "slot": 1, "password": password});
    assert_eq!(
        code(&f, "autofillFill", args(Value::Null)),
        "password_required"
    );
    assert_eq!(
        code(&f, "autofillFill", args(json!("wrong"))),
        "wrong_password"
    );
    assert_eq!(ok(&f, "autofillFill", args(json!(PW)))["password"], SECRET);
    f.core.lock();
    assert_eq!(
        code(&f, "autofillList", json!({"screen": screen})),
        "locked"
    );
    assert_eq!(code(&f, "autofillFill", args(Value::Null)), "locked");
}

#[test]
fn an_app_gets_a_login_only_when_the_website_lists_it() {
    let f = fx();
    let id = login(&f, "Example", "https://example.com", SECRET, false);
    login(&f, "Bank", "https://bank.net", "bank-password", false);
    let screen = the_app();
    let fill = json!({"screen": screen, "itemId": id, "slot": 1, "host": "example.com"});

    // the website says nothing
    let list = ok(&f, "autofillList", json!({"screen": screen}));
    assert_eq!(titles(&list), [] as [&str; 0]);
    assert_eq!(code(&f, "autofillFill", fill.clone()), "invalid_input");
    // only the site the app's name points to was asked, never the others in the vault
    assert!(f.asked.lock().unwrap().iter().all(|s| s == "example.com"));

    f.vouching.lock().unwrap().push("example.com".into());
    let list = ok(&f, "autofillList", json!({"screen": screen}));
    assert_eq!(titles(&list), ["Example"]);
    assert_eq!(list["matches"][0]["host"], "example.com");
    assert_eq!(ok(&f, "autofillFill", fill.clone())["password"], SECRET);

    // a website that was not offered cannot be named at the end
    for host in [json!("bank.net"), json!("evil.net"), Value::Null] {
        let mut args = fill.clone();
        args["host"] = host;
        assert_eq!(call(&f, "autofillFill", &args)["ok"], false, "{args}");
    }
    // another app (same name, another certificate) is not the listed one
    let mut forged = fill.clone();
    forged["screen"]["certSha256"] = json!(b64::encode(&[8u8; 32]));
    assert_eq!(code(&f, "autofillFill", forged), "invalid_input");
    // the website takes the app off its list between the list and the tap
    f.vouching.lock().unwrap().clear();
    assert_eq!(code(&f, "autofillFill", fill), "invalid_input");
}

#[test]
fn a_login_that_names_the_app_chooses_whom_to_ask_and_nothing_more() {
    let f = fx();
    let id = login(
        &f,
        "Elsewhere",
        &format!("https://login.elsewhere.org\nandroidapp://{APP}"),
        SECRET,
        false,
    );
    let screen = the_app();
    // the line alone gives nothing
    let list = ok(&f, "autofillList", json!({"screen": screen}));
    assert_eq!(titles(&list), [] as [&str; 0]);
    assert_eq!(
        *f.asked.lock().unwrap(),
        ["login.elsewhere.org", "elsewhere.org"],
        "the saved host, then the name it is registered under"
    );
    // the website's own word does
    f.vouching.lock().unwrap().push("elsewhere.org".into());
    let list = ok(&f, "autofillList", json!({"screen": screen}));
    assert_eq!(titles(&list), ["Elsewhere"]);
    let filled = ok(
        &f,
        "autofillFill",
        json!({"screen": screen, "itemId": id, "slot": 1, "host": "login.elsewhere.org"}),
    );
    assert_eq!(filled["password"], SECRET);
}

#[test]
fn with_the_website_check_off_apps_get_nothing_and_no_request_is_made() {
    let f = fx();
    let id = login(&f, "Example", "https://example.com", SECRET, false);
    f.vouching.lock().unwrap().push("example.com".into());
    f.core.device_set_passkey_app_check(false).unwrap();
    for (op, args) in [
        ("autofillList", json!({"screen": the_app()})),
        (
            "autofillFill",
            json!({"screen": the_app(), "itemId": id, "slot": 1, "host": "example.com"}),
        ),
    ] {
        assert_eq!(code(&f, op, args), "app_check_off", "{op}");
    }
    assert!(f.asked.lock().unwrap().is_empty());
    // a browser is not affected
    let list = ok(
        &f,
        "autofillList",
        json!({"screen": chrome_on("example.com")}),
    );
    assert_eq!(titles(&list), ["Example"]);
}

#[test]
fn a_screen_that_may_get_nothing_is_refused_at_every_step() {
    let f = fx();
    let id = login(&f, "Example", "https://example.com", SECRET, false);
    let mut http = chrome_on("example.com");
    for field in http["fields"].as_array_mut().unwrap() {
        field["web"][0]["scheme"] = json!("http");
    }
    assert_eq!(
        ok(&f, "autofillLook", json!({"screen": http})),
        json!({"offer": false})
    );
    assert_eq!(
        code(&f, "autofillList", json!({"screen": http})),
        "invalid_input"
    );
    assert_eq!(
        code(
            &f,
            "autofillFill",
            json!({"screen": http, "itemId": id, "slot": 1})
        ),
        "invalid_input"
    );
    assert_eq!(
        code(&f, "autofillFill", json!({"screen": 1})),
        "bad_request"
    );
}
