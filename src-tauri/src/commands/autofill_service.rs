//! Settings > Autofill on an Android phone: is Hexis's autofill service on, and has the person chosen it
//! (`ai-docs/AUTOFILL.md` §7). The service itself is `scripts/android/HexisAutofillService.kt` with the rules in
//! `crate::provider::screen`. Everywhere but Android the answer is "not supported"; browsers on a Linux computer use
//! `commands::bridge` instead.

use super::{run, AppState, CmdResult};
#[cfg(not(target_os = "android"))]
use crate::storage::StorageError;
use serde::{Deserialize, Serialize};
use tauri::{Runtime, State};

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AutofillStatus {
    /// The phone has Android's autofill.
    pub supported: bool,
    /// The service is switched on in Hexis.
    pub enabled: bool,
    /// The person has chosen Hexis as the phone's autofill service.
    pub chosen: bool,
}

const NOT_ANDROID: AutofillStatus = AutofillStatus {
    supported: false,
    enabled: false,
    chosen: false,
};

#[cfg(target_os = "android")]
fn ask<R: Runtime>(
    app: &tauri::AppHandle<R>,
    command: &str,
    args: serde_json::Value,
) -> Result<AutofillStatus, crate::storage::StorageError> {
    match super::passkey_provider::android::run_command(app, command, args)? {
        Some(v) => serde_json::from_value(v).map_err(|_| {
            crate::storage::StorageError::Storage(
                "The phone did not accept that. Try again.".into(),
            )
        }),
        None => Ok(NOT_ANDROID),
    }
}

#[tauri::command]
pub async fn autofill_service_status<R: Runtime>(
    app: tauri::AppHandle<R>,
) -> CmdResult<AutofillStatus> {
    #[cfg(target_os = "android")]
    {
        ask(&app, "autofillStatus", serde_json::json!({}))
    }
    #[cfg(not(target_os = "android"))]
    {
        let _ = &app;
        Ok(NOT_ANDROID)
    }
}

/// Switch the service on or off. It changes who may be handed passwords from this vault, so it needs the vault open with
/// the master password, not only the PIN.
#[tauri::command]
pub async fn autofill_service_set<R: Runtime>(
    app: tauri::AppHandle<R>,
    state: State<'_, AppState>,
    on: bool,
) -> CmdResult<AutofillStatus> {
    run(&state, |c| c.require_full()).await?;
    #[cfg(target_os = "android")]
    {
        ask(&app, "setAutofillEnabled", serde_json::json!({ "on": on }))
    }
    #[cfg(not(target_os = "android"))]
    {
        let _ = (&app, on);
        Err(StorageError::Storage(
            "This switch is for an Android phone. On a computer, see Settings, Browsers.".into(),
        ))
    }
}

/// Open the system's screen for choosing the autofill service. An app cannot choose itself.
#[tauri::command]
pub async fn autofill_service_open_settings<R: Runtime>(app: tauri::AppHandle<R>) -> CmdResult<()> {
    #[cfg(target_os = "android")]
    {
        super::passkey_provider::android::run_command(
            &app,
            "openAutofillSettings",
            serde_json::json!({}),
        )
        .map(|_| ())
    }
    #[cfg(not(target_os = "android"))]
    {
        let _ = &app;
        Ok(())
    }
}
