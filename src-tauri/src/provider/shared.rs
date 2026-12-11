//! One core per process on Android.
//!
//! The system may start this app's process only to answer a passkey request: then no window exists, and the provider opens
//! the core itself (`provider::jni`). When the person opens the app later in the same process, the window must use that same
//! core, or there would be two of them, two lock states and two copies of the same open vault. The window therefore asks for
//! the core here too (`commands::prepare_state`) and puts its own file dialogs and link opener on it.

use crate::storage::app::AppCore;
use crate::storage::error::StorageError;
use crate::storage::files::NoPicker;
use crate::storage::session::SessionConfig;
use std::path::Path;
use std::sync::{Arc, Mutex, OnceLock};

static CORE: OnceLock<Arc<AppCore>> = OnceLock::new();
static OPENING: Mutex<()> = Mutex::new(());

/// The process's core for the data folder `dir`: the one already open, or a new one that is kept for the next caller.
/// A second, different folder is an error (there is one data folder per app), never a second core.
pub fn get_or_open(dir: &Path) -> Result<Arc<AppCore>, StorageError> {
    let _serial = OPENING.lock().unwrap_or_else(|p| p.into_inner());
    if let Some(core) = CORE.get() {
        return if core.data_dir() == dir {
            Ok(Arc::clone(core))
        } else {
            Err(StorageError::Storage(
                "The app's data folder is not the one the passkey service uses.".into(),
            ))
        };
    }
    let core = Arc::new(AppCore::open(
        dir,
        SessionConfig::default(),
        Arc::new(NoPicker),
    )?);
    let _ = CORE.set(Arc::clone(&core));
    Ok(core)
}

/// The core for the Android services (autofill and passkeys). `android_data_dir` is `Context.getDataDir()`, and that is
/// also what Tauri's `app_data_dir` gives the window on Android: unlike on a computer, no folder named after the app is
/// added to it.
pub fn for_service(android_data_dir: &str) -> Result<Arc<AppCore>, StorageError> {
    get_or_open(Path::new(android_data_dir))
}

#[cfg(test)]
mod tests {
    use super::*;

    /// 0.5.0 and 1.0.0 added the app's name to the folder here: the services saw no vault, and the app crashed when it was
    /// opened in a process that one of them had started.
    #[test]
    fn the_services_and_the_window_use_one_core_in_one_folder() {
        let dir = tempfile::tempdir().unwrap();
        let service = for_service(dir.path().to_str().unwrap()).unwrap();
        let window = get_or_open(dir.path()).unwrap();
        assert!(Arc::ptr_eq(&service, &window));
        assert_eq!(window.data_dir(), dir.path());
    }
}
