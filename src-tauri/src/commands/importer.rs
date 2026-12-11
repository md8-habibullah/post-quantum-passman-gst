//! Tauri commands of the importer / exporter (slice Q4). Thin wrappers over `AppCore`: the
//! webview sends handles and options, never a path, and gets back only counts and titles.
//! Every command needs an unlocked vault and runs on the blocking pool (file reads, a KeePass
//! key derivation and the native dialogs all block).

use super::{run, AppState, CmdResult};
use crate::importer::{
    CsvInspect, ExportedPath, ImportOptions, ImportOutcome, ImportPick, ImportPreview, KeyfilePick,
};
use tauri::State;

/// The event that tells the page about a file dropped on the window.
#[cfg(desktop)]
const DROPPED: &str = "import-dropped";

/// What the page is told: the same handle and name as after the dialog, or why the file was refused.
#[cfg(desktop)]
#[derive(Clone, serde::Serialize)]
struct Dropped {
    pick: Option<ImportPick>,
    error: Option<String>,
}

/// A file dropped on the window (desktop). The path comes from the operating system and stays
/// here. While the app or the vault is locked, a drop does nothing. Reading the file runs on the
/// blocking pool, never on the event loop.
#[cfg(desktop)]
pub fn file_dropped(window: &tauri::Window, paths: &[std::path::PathBuf]) {
    use crate::storage::StorageError;
    use tauri::{Emitter, Manager};

    let Some(path) = paths.first().cloned() else {
        return;
    };
    let core = window.state::<AppState>().core();
    let window = window.clone();
    tauri::async_runtime::spawn_blocking(move || {
        let told = match core.import_dropped(path) {
            Ok(pick) => Dropped {
                pick: Some(pick),
                error: None,
            },
            Err(StorageError::Locked) => return,
            Err(e) => Dropped {
                pick: None,
                error: Some(e.to_string()),
            },
        };
        let _ = window.emit_to(window.label(), DROPPED, told);
    });
}

#[tauri::command]
pub async fn import_pick(state: State<'_, AppState>) -> CmdResult<Option<ImportPick>> {
    run(&state, |c| c.import_pick()).await
}

#[tauri::command]
pub async fn import_pick_keyfile(state: State<'_, AppState>) -> CmdResult<Option<KeyfilePick>> {
    run(&state, |c| c.import_pick_keyfile()).await
}

#[tauri::command]
pub async fn inspect_csv_headers(
    state: State<'_, AppState>,
    handle: String,
) -> CmdResult<CsvInspect> {
    run(&state, move |c| c.inspect_csv_headers(&handle)).await
}

#[tauri::command]
pub async fn import_preview(
    state: State<'_, AppState>,
    options: ImportOptions,
) -> CmdResult<ImportPreview> {
    run(&state, move |c| c.import_preview(options)).await
}

#[tauri::command]
pub async fn import_commit(
    state: State<'_, AppState>,
    options: ImportOptions,
) -> CmdResult<ImportOutcome> {
    run(&state, move |c| c.import_commit(options)).await
}

#[tauri::command]
pub async fn import_cancel(state: State<'_, AppState>, handle: String) -> CmdResult<()> {
    run(&state, move |c| c.import_cancel(&handle)).await
}

/// Writes a **plaintext** file; behind the master-password re-prompt.
#[tauri::command]
pub async fn export_plain(
    state: State<'_, AppState>,
    format: String,
    password: String,
) -> CmdResult<Option<ExportedPath>> {
    run(&state, move |c| c.export_plain(&format, password)).await
}

#[cfg(test)]
#[path = "importer_tests.rs"]
mod tests;
