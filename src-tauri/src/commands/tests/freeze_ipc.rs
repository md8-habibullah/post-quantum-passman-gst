//! Freeze settings over real IPC dispatch (decision D71, `storage/freeze.rs`): the commands that change a setting answer
//! `frozen` before they run, everything else keeps working, and only the master password unfreezes.

use super::*;
use std::collections::BTreeSet;

fn account(h: &Harness) {
    h.ok(
        "profile_create",
        json!({"displayName": "Ana", "password": PW}),
    );
    h.ok("item_create", json!({"draft": draft("A login")}));
}

#[test]
fn freezing_refuses_every_protected_command_and_leaves_the_day_to_day_alone() {
    let h = harness();
    account(&h);
    assert_eq!(h.ok("device_get", json!({}))["settingsFrozen"], false);
    // not frozen: a protected command is judged on its own arguments, never as `frozen`
    for cmd in crate::storage::freeze::PROTECTED {
        let e = h.call(cmd, json!({})).err();
        assert_ne!(
            e.as_ref().map(|e| e["code"].clone()),
            Some(json!("frozen")),
            "{cmd}"
        );
    }

    let st = h.ok("settings_freeze", json!({}));
    assert_eq!(st["settingsFrozen"], true);
    assert_eq!(h.ok("device_get", json!({}))["settingsFrozen"], true);
    // every protected command is refused before it runs, whatever it was sent (the arguments are never looked at)
    for cmd in crate::storage::freeze::PROTECTED {
        let e = h.call(cmd, json!({})).expect_err(cmd);
        assert_eq!(e["code"], "frozen", "{cmd}: {e}");
        assert_eq!(
            e["message"], "Settings are frozen. Unfreeze them with your master password first.",
            "{cmd}"
        );
    }
    // a real change with real arguments is refused too, and nothing changed
    assert_eq!(
        h.err_code("device_set_clipboard_clear", json!({"seconds": 60})),
        "frozen"
    );
    assert_eq!(h.ok("device_get", json!({}))["clipboardClear"], 30);
    assert_eq!(
        h.err_code(
            "account_pin_set",
            json!({"password": PW, "pin": "4829-pin"})
        ),
        "frozen"
    );
    assert_eq!(
        h.err_code(
            "vault_change_password",
            json!({"oldPassword": PW, "newPassword": "another long password"})
        ),
        "frozen"
    );

    // what was set up keeps working, and so does everything people do all day
    h.ok("item_create", json!({"draft": draft("Another login")}));
    assert_eq!(h.ok("item_list", json!({})).as_array().unwrap().len(), 2);
    h.ok("device_set_list_sort", json!({"order": "title-asc"}));
    h.ok("app_settings_get", json!({}));
    h.ok("vault_lock", json!({}));
    h.ok("vault_unlock", json!({"password": PW}));
    assert_eq!(
        h.ok("device_get", json!({}))["settingsFrozen"],
        true,
        "a lock does not unfreeze"
    );
}

#[test]
fn only_the_master_password_unfreezes() {
    let h = harness();
    account(&h);
    h.ok("settings_freeze", json!({}));
    // freezing twice is fine
    h.ok("settings_freeze", json!({}));
    assert_eq!(
        h.err_code(
            "settings_unfreeze",
            json!({"password": "wrong wrong wrong"})
        ),
        "wrong_password"
    );
    // an empty password is not even tried (the same answer every other master-password check gives)
    assert_eq!(
        h.err_code("settings_unfreeze", json!({"password": ""})),
        "invalid_input"
    );
    assert_eq!(h.ok("device_get", json!({}))["settingsFrozen"], true);
    let st = h.ok("settings_unfreeze", json!({"password": PW}));
    assert_eq!(st["settingsFrozen"], false);
    h.ok("device_set_clipboard_clear", json!({"seconds": 60}));
    assert_eq!(h.ok("device_get", json!({}))["clipboardClear"], 60);
}

#[test]
fn a_locked_vault_can_neither_freeze_nor_unfreeze() {
    let h = harness();
    account(&h);
    h.ok("settings_freeze", json!({}));
    h.ok("vault_lock", json!({}));
    assert_eq!(
        h.err_code("settings_unfreeze", json!({"password": PW})),
        "locked"
    );
    assert_eq!(h.err_code("settings_freeze", json!({})), "locked");
}

#[test]
fn the_pin_opened_vault_freezes_with_one_tap_and_unfreezes_with_the_master_password() {
    let h = harness();
    account(&h);
    h.ok(
        "account_pin_set",
        json!({"password": PW, "pin": "4829-pin"}),
    );
    h.ok("vault_lock", json!({}));
    h.ok("vault_unlock_pin", json!({"pin": "4829-pin"}));
    assert_eq!(h.ok("vault_status", json!({}))["limited"], true);
    h.ok("settings_freeze", json!({}));
    assert_eq!(
        h.err_code("settings_unfreeze", json!({"password": "4829-pin"})),
        "wrong_password",
        "the PIN is not the master password"
    );
    h.ok("settings_unfreeze", json!({"password": PW}));
}

#[test]
fn the_demo_vault_cannot_freeze_because_its_password_is_public() {
    let h = harness();
    h.ok("demo_spawn", json!({}));
    assert_eq!(h.err_code("settings_freeze", json!({})), "invalid_input");
    assert_eq!(h.ok("device_get", json!({}))["settingsFrozen"], false);
}

#[test]
fn every_protected_name_is_a_real_command() {
    let registered: BTreeSet<String> = super::gate_ipc::registered_commands().into_iter().collect();
    for cmd in crate::storage::freeze::PROTECTED {
        assert!(
            registered.contains(*cmd),
            "{cmd} is not a registered command: a rename would switch its protection off silently"
        );
    }
    for cmd in ["settings_freeze", "settings_unfreeze"] {
        assert!(registered.contains(cmd), "{cmd}");
    }
}
