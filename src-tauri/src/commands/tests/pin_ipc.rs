//! The account PIN over real IPC dispatch: the argument and result shapes `src/backend/tauri.ts` uses, the `limited`
//! vault that follows a PIN unlock, and the inactivity lock wiping a vault that waits behind a PIN.

use super::*;
use crate::storage::devkey::MemoryKeystore;
use std::time::Duration;
use tauri::Manager;

const PIN: &str = "4829-pin";

fn core(h: &Harness) -> Arc<AppCore> {
    h._app.state::<AppState>().inner().core()
}

fn pinned(h: &Harness) -> String {
    let info = h.ok(
        "profile_create",
        json!({"displayName": "Ana", "password": PW}),
    );
    h.ok("item_create", json!({"draft": draft("A login")}));
    let got = h.ok("account_pin_set", json!({"password": PW, "pin": PIN}));
    assert_eq!(got["hasPin"], true);
    info["id"].as_str().unwrap().to_string()
}

#[test]
fn the_pin_commands_work_over_ipc_with_the_shapes_the_front_end_sends() {
    let h = harness();
    pinned(&h);
    // a status without a PIN in play carries neither flag
    let st = h.ok("vault_status", json!({}));
    assert!(st.get("resumable").is_none() && st.get("limited").is_none());

    // the Lock button parks the vault: locked for every command, `resumable` for the lock screen
    h.ok("vault_lock", json!({}));
    let st = h.ok("vault_status", json!({}));
    assert_eq!(st["unlocked"], false);
    assert_eq!(st["resumable"], true);
    assert_eq!(st["profile"]["hasPin"], true);
    assert_eq!(st["profile"]["resumable"], true);
    assert_eq!(h.err_code("item_list", json!({})), "locked");
    assert_eq!(h.err_code("backup_list", json!({})), "locked");
    let list = h.ok("profile_list", json!({}));
    assert_eq!(list["profiles"][0]["resumable"], true);

    // a wrong PIN: its own code, and the message says how many tries are left (and never echoes the PIN)
    let e = h
        .call("vault_unlock_pin", json!({"pin": "9999-no"}))
        .unwrap_err();
    assert_eq!(e["code"], "wrong_pin");
    assert!(e["message"].as_str().unwrap().contains("Tries left: 4"));
    assert!(!e.to_string().contains("9999-no"));

    h.ok("vault_unlock_pin", json!({"pin": PIN}));
    let st = h.ok("vault_status", json!({}));
    assert_eq!(st["unlocked"], true);
    assert_eq!(st["limited"], true);
    assert!(st.get("resumable").is_none());
    let items = h.ok("item_list", json!({}));
    let id = items[0]["id"].as_str().unwrap().to_string();

    // limited: secrets and settings need the master password, enforced in the core
    assert_eq!(
        h.err_code("item_reveal", json!({"id": id, "password": null})),
        "password_required"
    );
    assert_eq!(
        h.err_code("item_begin_edit", json!({"id": id, "password": null})),
        "password_required"
    );
    assert_eq!(
        h.err_code("totp_now", json!({"id": id, "password": null})),
        "password_required"
    );
    assert_eq!(
        h.err_code("item_clone", json!({"id": id, "password": null})),
        "password_required"
    );
    // where the vault is copied to, and how the app locks itself, are protections
    assert_eq!(
        h.err_code("backup_add", json!({"input": target_args("Home", "bkt")})),
        "master_required"
    );
    assert_eq!(
        h.err_code("backup_remove", json!({"id": "nope"})),
        "master_required"
    );
    assert_eq!(
        h.err_code("backup_set_master", json!({"id": "nope"})),
        "master_required"
    );
    assert_eq!(
        h.err_code(
            "app_settings_set",
            json!({"input": {"lockAfterMinutes": 30, "lockAfterLeaveSeconds": 300}})
        ),
        "master_required"
    );
    // a secret is only ever shown with the master password in the call itself
    assert_eq!(
        h.err_code(
            "item_reveal",
            json!({"id": id, "password": "wrong password!"})
        ),
        "wrong_password"
    );
    assert!(
        h.ok("item_reveal", json!({"id": id, "password": PW}))["fields"]["password"].is_string()
    );

    // typing the master password lifts the limit for this open vault
    assert_eq!(
        h.err_code("vault_elevate", json!({"password": "wrong password!"})),
        "wrong_password"
    );
    assert_eq!(h.ok("vault_status", json!({}))["limited"], true);
    h.ok("vault_elevate", json!({"password": PW}));
    assert!(h.ok("vault_status", json!({})).get("limited").is_none());
    assert!(
        h.ok("item_reveal", json!({"id": id, "password": null}))["fields"]["password"].is_string()
    );
    h.ok(
        "app_settings_set",
        json!({"input": {"lockAfterMinutes": 30, "lockAfterLeaveSeconds": 300}}),
    );
}

#[test]
fn log_out_wipes_the_vault_behind_the_pin_and_the_pin_alone_opens_nothing_after_it() {
    let h = harness();
    pinned(&h);
    h.ok("vault_lock", json!({}));
    assert_eq!(h.ok("vault_status", json!({}))["resumable"], true);
    h.ok("vault_lock_all", json!({}));
    let st = h.ok("vault_status", json!({}));
    assert_eq!(st["unlocked"], false);
    assert!(
        st.get("resumable").is_none(),
        "nothing waits behind a PIN any more"
    );
    assert_eq!(
        h.err_code("vault_unlock_pin", json!({"pin": PIN})),
        "locked"
    );
    assert_eq!(
        h.err_code("vault_unlock", json!({"password": "wrong password!"})),
        "wrong_password"
    );
    h.ok("vault_unlock", json!({"password": PW}));
    assert!(h.ok("vault_status", json!({})).get("limited").is_none());
    assert_eq!(h.ok("item_list", json!({})).as_array().unwrap().len(), 1);
    // the saved account is still listed and keeps its PIN
    let list = h.ok("profile_list", json!({}));
    assert_eq!(list["profiles"][0]["hasPin"], true);
    assert!(list["profiles"][0].get("resumable").is_none());
}

#[test]
fn the_pin_never_reaches_a_file_and_pin_changes_need_the_master_password() {
    let h = harness();
    pinned(&h);
    assert_eq!(
        h.err_code(
            "account_pin_set",
            json!({"password": "wrong password!", "pin": "7777-new"})
        ),
        "wrong_password"
    );
    assert_eq!(
        h.err_code("account_pin_set", json!({"password": PW, "pin": "abc"})),
        "invalid_input"
    );
    assert_eq!(
        h.err_code("account_pin_remove", json!({"password": "wrong password!"})),
        "wrong_password"
    );
    for entry in walk(h.dir.path()) {
        let bytes = std::fs::read(&entry).unwrap();
        assert!(
            !bytes.windows(PIN.len()).any(|w| w == PIN.as_bytes()),
            "{entry:?} holds the PIN"
        );
    }
    let got = h.ok("account_pin_remove", json!({"password": PW}));
    assert!(got.get("hasPin").is_none());
    h.ok("vault_lock", json!({}));
    assert!(
        h.ok("vault_status", json!({})).get("resumable").is_none(),
        "without a PIN, Lock wipes"
    );
}

fn walk(root: &std::path::Path) -> Vec<std::path::PathBuf> {
    let mut out = Vec::new();
    let mut stack = vec![root.to_path_buf()];
    while let Some(dir) = stack.pop() {
        for e in std::fs::read_dir(&dir).unwrap().flatten() {
            let p = e.path();
            if p.is_dir() {
                stack.push(p);
            } else {
                out.push(p);
            }
        }
    }
    out
}

#[test]
fn the_inactivity_lock_wipes_a_vault_that_waits_behind_a_pin() {
    let h = harness();
    core(&h).gate().set_idle_unit(Duration::from_millis(400));
    h.ok(
        "profile_create",
        json!({"displayName": "Ana", "password": PW}),
    );
    h.ok("account_pin_set", json!({"password": PW, "pin": PIN}));
    h.ok(
        "app_settings_set",
        json!({"input": {"lockAfterMinutes": 1, "lockAfterLeaveSeconds": 300}}),
    );
    h.ok("vault_lock", json!({}));
    assert_eq!(h.ok("vault_status", json!({}))["resumable"], true);
    // polling does not count as activity: the timer that Lock started runs out and takes the parked vault with it
    let start = std::time::Instant::now();
    while h.ok("vault_status", json!({})).get("resumable").is_some() {
        assert!(
            start.elapsed() < Duration::from_secs(10),
            "the parked vault was never wiped"
        );
        std::thread::sleep(Duration::from_millis(20));
    }
    assert_eq!(
        h.err_code("vault_unlock_pin", json!({"pin": PIN})),
        "locked"
    );
    h.ok("vault_unlock", json!({"password": PW}));
}

/// A device with a key store: the PIN also opens the account after everything in memory is gone (decision D70).
fn with_key_store(h: &Harness) -> Arc<MemoryKeystore> {
    let keys = Arc::new(MemoryKeystore::new());
    core(h).set_keystore(keys.clone());
    keys
}

#[test]
fn a_pin_with_a_key_store_opens_a_closed_account_and_the_third_wrong_one_makes_it_wait() {
    let h = harness();
    let keys = with_key_store(&h);
    let id = pinned(&h);
    let list = h.ok("profile_list", json!({}));
    assert_eq!(list["pinStartSupported"], true);
    assert_eq!(list["profiles"][0]["pinStart"], true);
    assert!(
        keys.has(&id),
        "the device secret is in the key store, not in a file"
    );

    // the idle timer or the app lock: nothing is left in memory, yet the PIN is offered and opens the account
    core(&h).lock();
    let st = h.ok("vault_status", json!({}));
    assert_eq!(st["unlocked"], false);
    assert_eq!(st["resumable"], true);
    assert_eq!(st["profile"]["pinStart"], true);
    assert_eq!(h.err_code("item_list", json!({})), "locked");
    h.ok("vault_unlock_pin", json!({"pin": PIN}));
    let st = h.ok("vault_status", json!({}));
    assert_eq!(
        (st["unlocked"].clone(), st["limited"].clone()),
        (json!(true), json!(true))
    );
    assert_eq!(h.ok("item_list", json!({})).as_array().unwrap().len(), 1);
    assert_eq!(
        h.err_code(
            "item_reveal",
            json!({"id": h.ok("item_list", json!({}))[0]["id"], "password": null})
        ),
        "password_required"
    );

    // wrong tries: 1 and 2 are plain, the 3rd says how long to wait and how many tries are left
    core(&h).lock();
    for left in [4, 3] {
        let e = h
            .call("vault_unlock_pin", json!({"pin": "9999-no"}))
            .unwrap_err();
        assert_eq!(e["code"], "wrong_pin");
        assert!(e["message"]
            .as_str()
            .unwrap()
            .contains(&format!("Tries left: {left}")));
    }
    let e = h
        .call("vault_unlock_pin", json!({"pin": "9999-no"}))
        .unwrap_err();
    assert_eq!(e["code"], "pin_wait");
    let text = e["message"].as_str().unwrap();
    assert!(
        text.contains("Wait 30 seconds") && text.contains("Tries left: 2"),
        "{text}"
    );
    assert!(!e.to_string().contains("9999-no"));
    // during the wait even the right PIN is refused, and the refusal costs nothing
    let e = h.call("vault_unlock_pin", json!({"pin": PIN})).unwrap_err();
    assert_eq!(e["code"], "pin_wait");
    assert_eq!(h.ok("vault_status", json!({}))["resumable"], true);
}

#[test]
fn log_out_deletes_the_saved_key_and_the_device_secret_but_lock_does_not() {
    let h = harness();
    let keys = with_key_store(&h);
    let id = pinned(&h);
    h.ok("vault_lock", json!({}));
    core(&h).lock();
    assert!(keys.has(&id), "closing the vault keeps the saved key");
    h.ok("vault_unlock_pin", json!({"pin": PIN}));
    h.ok("vault_lock_all", json!({}));
    assert!(keys.is_empty(), "Log out deletes the device secret");
    let st = h.ok("vault_status", json!({}));
    assert!(st.get("resumable").is_none());
    assert_eq!(
        h.err_code("vault_unlock_pin", json!({"pin": PIN})),
        "locked"
    );
    let list = h.ok("profile_list", json!({}));
    assert_eq!(
        list["profiles"][0]["hasPin"], true,
        "the PIN itself stays set"
    );
    assert!(list["profiles"][0].get("pinStart").is_none());
    // the master password still opens it, and setting the PIN again turns the saved key back on
    h.ok("vault_unlock", json!({"password": PW}));
    h.ok("account_pin_set", json!({"password": PW, "pin": PIN}));
    assert!(keys.has(&id));
}

#[test]
fn a_device_without_a_key_store_reports_it_and_keeps_the_old_behaviour() {
    let h = harness();
    pinned(&h);
    let list = h.ok("profile_list", json!({}));
    assert!(list.get("pinStartSupported").is_none());
    assert!(list["profiles"][0].get("pinStart").is_none());
    core(&h).lock();
    let st = h.ok("vault_status", json!({}));
    assert!(
        st.get("resumable").is_none(),
        "after the app closed only the master password opens it"
    );
}
