//! The clipboard, kept by the core.
//!
//! A copied secret carries the system's "do not keep this" mark, and the core takes it off the clipboard after the time the
//! person chose, when the app closes and when this device is erased. The page cannot do that: its timer dies with it.
//!
//! What this cannot do: a program that reads the clipboard while the secret is on it has it; a history tool that ignores the
//! mark keeps its copy; and nothing runs when the process is killed (on Linux the clipboard's content goes with the process).

use crate::storage::StorageError;
use std::sync::{Arc, Mutex, MutexGuard, RwLock};
use std::time::Duration;
use zeroize::Zeroizing;

/// The longest text that can be copied. A long note or private key is far below it.
pub const MAX_BYTES: usize = 1024 * 1024;

/// The system's clipboard. Tests and the end-to-end server put a stand-in here, so they never touch the real one.
pub trait SystemClipboard: Send + Sync {
    /// Put `text` on the clipboard. A `secret` is marked so that clipboard history leaves it out.
    fn put(&self, text: &str, secret: bool) -> Result<(), StorageError>;
    /// Empty the clipboard if it still holds `text`. Something the person copied since stays.
    fn clear_if_holds(&self, text: &str);
}

fn unusable() -> StorageError {
    StorageError::Storage("The clipboard could not be used.".into())
}

/// Until the app installs one, nothing can be copied.
struct NoClipboard;

impl SystemClipboard for NoClipboard {
    fn put(&self, _text: &str, _secret: bool) -> Result<(), StorageError> {
        Err(unusable())
    }
    fn clear_if_holds(&self, _text: &str) {}
}

fn lock<T>(m: &Mutex<T>) -> MutexGuard<'_, T> {
    m.lock().unwrap_or_else(|p| p.into_inner())
}

#[derive(Default)]
struct Pending {
    /// Counts the copies, so that the timer of an older one does nothing.
    turn: u64,
    /// The secret that is waiting to be taken off again.
    secret: Option<Zeroizing<String>>,
}

#[derive(Clone)]
pub struct Clipboard {
    system: Arc<RwLock<Arc<dyn SystemClipboard>>>,
    pending: Arc<Mutex<Pending>>,
}

impl Default for Clipboard {
    fn default() -> Self {
        Self {
            system: Arc::new(RwLock::new(Arc::new(NoClipboard))),
            pending: Arc::default(),
        }
    }
}

impl Clipboard {
    pub fn set_system(&self, system: Arc<dyn SystemClipboard>) {
        *self.system.write().unwrap_or_else(|p| p.into_inner()) = system;
    }

    fn system(&self) -> Arc<dyn SystemClipboard> {
        Arc::clone(&self.system.read().unwrap_or_else(|p| p.into_inner()))
    }

    /// Copy `text`. With `clear_after` it is a secret: marked, and taken off again after that long.
    pub fn copy(
        &self,
        text: Zeroizing<String>,
        clear_after: Option<Duration>,
    ) -> Result<(), StorageError> {
        if text.len() > MAX_BYTES {
            return Err(StorageError::Storage("That is too long to copy.".into()));
        }
        // Held until the new copy is recorded, so that an older timer cannot clear in between.
        let mut pending = lock(&self.pending);
        self.system().put(&text, clear_after.is_some())?;
        pending.turn += 1;
        pending.secret = clear_after.map(|_| text);
        if let Some(after) = clear_after {
            let (this, turn) = (self.clone(), pending.turn);
            std::thread::spawn(move || {
                std::thread::sleep(after);
                this.take_off(Some(turn));
            });
        }
        Ok(())
    }

    /// Take a secret that is still on the clipboard off it now: the app is closing or the device is being erased.
    pub fn wipe(&self) {
        self.take_off(None);
    }

    fn take_off(&self, only_turn: Option<u64>) {
        let mut pending = lock(&self.pending);
        if only_turn.is_some_and(|turn| turn != pending.turn) {
            return;
        }
        if let Some(secret) = pending.secret.take() {
            self.system().clear_if_holds(&secret);
        }
    }
}

/// Linux, Windows and macOS.
#[cfg(desktop)]
#[derive(Default)]
pub struct DesktopClipboard(Mutex<Option<arboard::Clipboard>>);

#[cfg(desktop)]
impl DesktopClipboard {
    /// The connection is made at the first copy and then kept: on Linux the content lives only as long as it does.
    fn with<T>(
        &self,
        f: impl FnOnce(&mut arboard::Clipboard) -> Result<T, arboard::Error>,
    ) -> Result<T, arboard::Error> {
        let mut slot = lock(&self.0);
        let board = match slot.take() {
            Some(board) => board,
            None => arboard::Clipboard::new()?,
        };
        f(slot.insert(board))
    }
}

#[cfg(desktop)]
impl SystemClipboard for DesktopClipboard {
    fn put(&self, text: &str, secret: bool) -> Result<(), StorageError> {
        self.with(|board| {
            let set = board.set();
            let set = if secret {
                keep_out_of_history(set)
            } else {
                set
            };
            set.text(text)
        })
        .map_err(|_| unusable())
    }

    fn clear_if_holds(&self, text: &str) {
        let _ = self.with(|board| match board.get_text().map(Zeroizing::new) {
            Ok(now) if now.as_str() != text => Ok(()),
            // Empty, or no longer text: a picture or a file was copied since.
            Err(arboard::Error::ContentNotAvailable) => Ok(()),
            // Still ours, or it cannot be read: empty it.
            _ => board.clear(),
        });
    }
}

#[cfg(all(desktop, target_os = "linux"))]
fn keep_out_of_history(set: arboard::Set<'_>) -> arboard::Set<'_> {
    use arboard::SetExtLinux;
    set.exclude_from_history()
}

#[cfg(all(desktop, windows))]
fn keep_out_of_history(set: arboard::Set<'_>) -> arboard::Set<'_> {
    use arboard::SetExtWindows;
    set.exclude_from_monitoring()
        .exclude_from_cloud()
        .exclude_from_history()
}

#[cfg(all(desktop, target_os = "macos"))]
fn keep_out_of_history(set: arboard::Set<'_>) -> arboard::Set<'_> {
    use arboard::SetExtApple;
    set.exclude_from_history()
}

#[cfg(all(desktop, not(any(target_os = "linux", windows, target_os = "macos"))))]
fn keep_out_of_history(set: arboard::Set<'_>) -> arboard::Set<'_> {
    set
}

/// Android (UNVERIFIED: written without a device). The Kotlin side is `scripts/android/ClipboardPlugin.kt`.
#[cfg(target_os = "android")]
pub mod android {
    use super::{unusable, SystemClipboard};
    use crate::storage::StorageError;
    use tauri::plugin::{Builder, PluginHandle, TauriPlugin};
    use tauri::{AppHandle, Manager, Runtime};

    pub struct Handle<R: Runtime>(PluginHandle<R>);

    pub fn init<R: Runtime>() -> TauriPlugin<R> {
        Builder::new("hexis-clipboard")
            .setup(|app, api| {
                let handle = api
                    .register_android_plugin("dev.habibullah.hexis.clipboard", "ClipboardPlugin")?;
                app.manage(Handle(handle));
                Ok(())
            })
            .build()
    }

    pub struct PhoneClipboard<R: Runtime>(pub AppHandle<R>);

    impl<R: Runtime> SystemClipboard for PhoneClipboard<R> {
        fn put(&self, text: &str, secret: bool) -> Result<(), StorageError> {
            self.0
                .state::<Handle<R>>()
                .0
                .run_mobile_plugin::<()>(
                    "put",
                    serde_json::json!({ "text": text, "secret": secret }),
                )
                .map_err(|_| unusable())
        }

        fn clear_if_holds(&self, text: &str) {
            let _ = self
                .0
                .state::<Handle<R>>()
                .0
                .run_mobile_plugin::<()>("clearIfHolds", serde_json::json!({ "text": text }));
        }
    }
}

#[cfg(test)]
pub(crate) mod tests {
    use super::*;
    use std::time::Instant;

    /// A clipboard in memory that remembers whether the last copy was marked.
    #[derive(Default)]
    pub(crate) struct Fake(pub Mutex<(String, bool)>);

    impl Fake {
        pub(crate) fn holds(&self) -> String {
            lock(&self.0).0.clone()
        }
        pub(crate) fn marked(&self) -> bool {
            lock(&self.0).1
        }
        /// The person copies something in another program.
        pub(crate) fn copy_elsewhere(&self, text: &str) {
            *lock(&self.0) = (text.into(), false);
        }
    }

    impl SystemClipboard for Fake {
        fn put(&self, text: &str, secret: bool) -> Result<(), StorageError> {
            *lock(&self.0) = (text.into(), secret);
            Ok(())
        }
        fn clear_if_holds(&self, text: &str) {
            let mut now = lock(&self.0);
            if now.0 == text {
                *now = (String::new(), false);
            }
        }
    }

    fn setup() -> (Clipboard, Arc<Fake>) {
        let (clipboard, fake) = (Clipboard::default(), Arc::new(Fake::default()));
        clipboard.set_system(fake.clone());
        (clipboard, fake)
    }

    fn text(s: &str) -> Zeroizing<String> {
        Zeroizing::new(s.into())
    }

    fn wait_until(what: impl Fn() -> bool) -> bool {
        let start = Instant::now();
        while !what() && start.elapsed() < Duration::from_secs(5) {
            std::thread::sleep(Duration::from_millis(5));
        }
        what()
    }

    const SOON: Option<Duration> = Some(Duration::from_millis(30));
    const LATE: Option<Duration> = Some(Duration::from_secs(600));

    #[test]
    fn a_secret_is_marked_and_taken_off_after_its_time() {
        let (clipboard, fake) = setup();
        clipboard.copy(text("hunter2"), SOON).unwrap();
        assert!(fake.marked());
        assert!(wait_until(|| fake.holds().is_empty()));
    }

    #[test]
    fn something_else_is_not_marked_and_stays() {
        let (clipboard, fake) = setup();
        clipboard.copy(text("ana@example.com"), None).unwrap();
        assert!(!fake.marked());
        clipboard.wipe();
        assert_eq!(fake.holds(), "ana@example.com");
    }

    #[test]
    fn closing_takes_a_waiting_secret_off_at_once() {
        let (clipboard, fake) = setup();
        clipboard.copy(text("hunter2"), LATE).unwrap();
        clipboard.wipe();
        assert_eq!(fake.holds(), "");
    }

    #[test]
    fn what_was_copied_elsewhere_since_is_left_alone() {
        let (clipboard, fake) = setup();
        clipboard.copy(text("hunter2"), LATE).unwrap();
        fake.copy_elsewhere("a shopping list");
        clipboard.wipe();
        assert_eq!(fake.holds(), "a shopping list");
    }

    #[test]
    fn the_timer_of_an_older_copy_does_not_clear_a_newer_one() {
        let (clipboard, fake) = setup();
        clipboard.copy(text("first"), SOON).unwrap();
        clipboard.copy(text("second"), LATE).unwrap();
        std::thread::sleep(Duration::from_millis(150));
        assert_eq!(fake.holds(), "second");
    }

    #[test]
    fn too_much_text_and_a_missing_clipboard_are_refused() {
        let (clipboard, fake) = setup();
        let huge = Zeroizing::new("x".repeat(MAX_BYTES + 1));
        assert!(clipboard.copy(huge, None).is_err());
        assert_eq!(fake.holds(), "");
        assert!(Clipboard::default().copy(text("a"), None).is_err());
    }
}
