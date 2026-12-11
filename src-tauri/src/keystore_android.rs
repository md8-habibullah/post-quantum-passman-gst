//! The Android Keystore behind an account PIN (UNVERIFIED: written without a device; the Kotlin side is
//! `scripts/android/KeystorePlugin.kt`, which has the reasons and the command list).
//!
//! The core keeps one random 32-byte secret per account here (`ai-docs/ARCHITECTURE.md` §5.2, decision D70). It travels to and
//! from the Kotlin plugin as base64 inside the app's own process; the plugin keeps it sealed under a Keystore key that never
//! leaves the phone. Any failure answers [`StorageError::PinUnavailable`], and the PIN then works as it did before D70.

use crate::storage::devkey::{DeviceKeystore, DeviceSecret};
use crate::storage::error::{Result, StorageError};
use base64::Engine as _;
use serde::Deserialize;
use tauri::plugin::{Builder, PluginHandle, TauriPlugin};
use tauri::{AppHandle, Manager, Runtime};
use zeroize::Zeroizing;

pub struct Handle<R: Runtime>(PluginHandle<R>);

/// The Tauri plugin that loads `KeystorePlugin.kt`.
pub fn init<R: Runtime>() -> TauriPlugin<R> {
    Builder::new("hexis-keystore")
        .setup(|app, api| {
            let handle =
                api.register_android_plugin("dev.habibullah.hexis.keystore", "KeystorePlugin")?;
            app.manage(Handle(handle));
            Ok(())
        })
        .build()
}

#[derive(Deserialize)]
struct Available {
    available: bool,
}

#[derive(Deserialize)]
struct Loaded {
    #[serde(default)]
    secret: Option<String>,
}

pub struct PhoneKeystore<R: Runtime>(pub AppHandle<R>);

fn gone<E>(_: E) -> StorageError {
    StorageError::PinUnavailable
}

impl<R: Runtime> PhoneKeystore<R> {
    /// One call to the Kotlin plugin. Any failure is "the key store cannot be used".
    fn call<T: serde::de::DeserializeOwned>(
        &self,
        command: &str,
        args: serde_json::Value,
    ) -> Result<T> {
        let state = self.0.state::<Handle<R>>();
        state.0.run_mobile_plugin::<T>(command, args).map_err(gone)
    }
}

impl<R: Runtime> DeviceKeystore for PhoneKeystore<R> {
    fn available(&self) -> bool {
        self.call::<Available>("available", serde_json::json!({}))
            .map(|a| a.available)
            .unwrap_or(false)
    }

    fn put(&self, id: &str, secret: &[u8; 32]) -> Result<()> {
        let encoded = Zeroizing::new(base64::engine::general_purpose::STANDARD.encode(secret));
        self.call::<()>(
            "store",
            serde_json::json!({ "id": id, "secret": encoded.as_str() }),
        )
    }

    fn get(&self, id: &str) -> Result<Option<DeviceSecret>> {
        let loaded = self.call::<Loaded>("load", serde_json::json!({ "id": id }))?;
        let Some(text) = loaded.secret else {
            return Ok(None);
        };
        let text = Zeroizing::new(text);
        let bytes = Zeroizing::new(
            base64::engine::general_purpose::STANDARD
                .decode(text.as_bytes())
                .map_err(gone)?,
        );
        if bytes.len() != 32 {
            return Err(StorageError::PinUnavailable);
        }
        let mut out = Zeroizing::new([0u8; 32]);
        out.copy_from_slice(&bytes);
        Ok(Some(out))
    }

    fn delete(&self, id: &str) -> Result<()> {
        self.call::<()>("remove", serde_json::json!({ "id": id }))
    }
}
