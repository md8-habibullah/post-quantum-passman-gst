//! The password report over real IPC dispatch (`src/backend/tauri.ts`): what it lists, what it leaves out, and when it
//! wants the master password.

use super::*;

const PIN: &str = "4829-pin";
const SHARED: &str = "Zq7!vv-shared-Lm2x";

fn login(h: &Harness, title: &str, password: &str, reprompt: bool) -> String {
    let mut d = draft(title);
    d["fields"]["password"] = json!(password);
    d["reprompt"] = json!(reprompt);
    h.ok("item_create", json!({"draft": d}))["id"]
        .as_str()
        .unwrap()
        .to_string()
}

fn titles(entries: &Value) -> Vec<&str> {
    entries
        .as_array()
        .unwrap()
        .iter()
        .map(|e| e["title"].as_str().unwrap())
        .collect()
}

fn opened(h: &Harness) {
    h.ok(
        "profile_create",
        json!({"displayName": "Ana", "password": PW}),
    );
}

#[test]
fn weak_and_repeated_passwords_are_named_without_being_shown() {
    let h = harness();
    assert_eq!(h.err_code("password_report", json!({})), "locked");
    opened(&h);
    assert_eq!(
        h.ok("password_report", json!({})),
        json!({"checked": 0, "skipped": 0, "weak": [], "reused": []})
    );

    login(&h, "Alpha", SHARED, false);
    login(&h, "Beta", SHARED, false);
    login(&h, "Gamma", "password1", false);
    login(&h, "Delta", "kX9#mQ2vTz!8pLd4", false);
    // neither of these is in use
    let old = login(&h, "Archived", SHARED, false);
    h.ok("item_archive", json!({"id": old}));
    let gone = login(&h, "Deleted", "123456", false);
    h.ok("item_trash", json!({"id": gone}));

    let r = h.ok("password_report", json!({}));
    assert_eq!(r["checked"], 4);
    assert_eq!(titles(&r["weak"]), ["Gamma"]);
    assert_eq!(r["weak"][0]["reason"], "common");
    assert_eq!(r["weak"][0]["username"], "ana@example.com");
    assert_eq!(r["weak"][0]["slot"], 1);
    assert_eq!(r["reused"].as_array().unwrap().len(), 1);
    assert_eq!(titles(&r["reused"][0]), ["Alpha", "Beta"]);
    let text = r.to_string();
    assert!(
        !text.contains(SHARED) && !text.contains("password1"),
        "{text}"
    );

    h.ok("vault_lock", json!({}));
    assert_eq!(h.err_code("password_report", json!({})), "locked");
}

#[test]
fn a_login_that_asks_for_the_master_password_stays_out_until_it_is_given() {
    let h = harness();
    opened(&h);
    login(&h, "Forum", SHARED, false);
    login(&h, "Bank", SHARED, true);
    login(&h, "Safe", "123456", true);

    // without it: neither named, and nothing that says Forum shares the bank's password
    let r = h.ok("password_report", json!({}));
    assert_eq!((&r["checked"], &r["skipped"]), (&json!(1), &json!(2)));
    assert_eq!(r["reused"], json!([]));
    assert_eq!(r["weak"], json!([]));
    assert!(!r.to_string().contains("Bank"), "{r}");

    assert_eq!(
        h.err_code("password_report", json!({"password": "not it"})),
        "wrong_password"
    );
    let r = h.ok("password_report", json!({"password": PW}));
    assert_eq!((&r["checked"], &r["skipped"]), (&json!(3), &json!(0)));
    assert_eq!(titles(&r["weak"]), ["Safe"]);
    assert_eq!(titles(&r["reused"][0]), ["Bank", "Forum"]);
}

#[test]
fn a_vault_opened_with_the_pin_gives_no_report_without_the_master_password() {
    let h = harness();
    opened(&h);
    login(&h, "Alpha", SHARED, false);
    h.ok("account_pin_set", json!({"password": PW, "pin": PIN}));
    h.ok("vault_lock", json!({}));
    h.ok("vault_unlock_pin", json!({"pin": PIN}));

    assert_eq!(
        h.err_code("password_report", json!({})),
        "password_required"
    );
    assert_eq!(
        h.ok("password_report", json!({"password": PW}))["checked"],
        1
    );
    // giving it for the report does not open the rest of the vault
    assert_eq!(h.ok("vault_status", json!({}))["limited"], true);
}
