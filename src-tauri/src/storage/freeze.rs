//! Freeze settings (`ai-docs/ARCHITECTURE.md` §5.3, decision D71): for people who want Hexis to stay the way it is.
//!
//! Frozen, everything already set up keeps working (the vault, its items, sync and backups, autofill, passkeys, the locks and
//! timers). What stops is changing it: the commands in [`PROTECTED`] answer `frozen` before they run, and the Settings screens
//! show a calm "frozen" page instead of their controls. One tap freezes; unfreezing takes the master password of an open account
//! of the person's own (never the demo vault, whose password is public), the same re-prompt the other sensitive changes use.
//!
//! It is one switch for the whole device (`device.json`, `settingsFrozen`), checked in one place, `AppCore::before_command`, which
//! every command passes through, so a command added later is not protected until its name is added here. A test keeps every name
//! in the list a real command.
//!
//! What it is not. It is not a second lock: the vault, its items and Lock, Log out and Switch account behave as always. It does not
//! stop the erase from the gate screen ("forgot the code"), which stays the way out. And it guards against someone using the app
//! while it is open, not against someone with the files: `device.json` is not secret.

/// The commands that change a setting, an account or a protection. Everything else (items, folders, history, trash, copy, the
/// generator, the item list's order and widths, Sync now, Lock, Log out, Switch account) is untouched by a freeze.
pub const PROTECTED: &[&str] = &[
    // the master password, the account PIN
    "vault_change_password",
    "account_pin_set",
    "account_pin_remove",
    // accounts: adding, renaming, the picture, removing, opening a vault file, restoring from a backup
    "profile_create",
    "profile_rename",
    "profile_set_picture",
    "profile_remove",
    "profile_import_file",
    "profile_restore_from_backup",
    // where backups go
    "backup_add",
    "backup_update",
    "backup_remove",
    "backup_set_master",
    // the settings of this device
    "device_set_time_zone",
    "device_set_time_check",
    "device_set_theme",
    "device_set_clipboard_clear",
    "device_set_open_in_search",
    "device_set_passkey_app_check",
    "device_set_site_icons",
    // browsers, the app's name and icon, the app lock and the lock timers, autofill and passkeys on a phone
    "bridge_set",
    "bridge_register",
    "bridge_unregister",
    "bridge_set_fill",
    "disguise_set",
    "gate_configure",
    "app_settings_set",
    "passkey_provider_set",
    "autofill_service_set",
];

/// Is this command refused while Settings are frozen?
pub fn is_protected(cmd: &str) -> bool {
    PROTECTED.contains(&cmd)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_list_has_no_duplicates_and_leaves_the_day_to_day_commands_alone() {
        let mut names = PROTECTED.to_vec();
        names.sort_unstable();
        let before = names.len();
        names.dedup();
        assert_eq!(names.len(), before, "a name is listed twice");
        for day_to_day in [
            "item_create",
            "item_update",
            "item_trash",
            "item_reveal",
            "folder_create",
            "vault_lock",
            "vault_lock_all",
            "profile_select",
            "profile_list",
            "vault_unlock",
            "vault_unlock_pin",
            "backup_run",
            "sync_flush",
            "gate_close",
            "gate_panic",
            "app_reset",
            "clipboard_copy",
            "settings_freeze",
            "settings_unfreeze",
            "device_set_list_sort",
            "device_set_pane_widths",
        ] {
            assert!(
                !is_protected(day_to_day),
                "{day_to_day} must keep working while frozen"
            );
        }
    }
}
