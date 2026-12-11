import type { DroppedFile, EditSession, ItemType } from "../backend";
import { createStore } from "./store";

/** What the item editor is currently doing. `new` starts with the type picker unless a type is given. */
export type EditorRequest =
  | { mode: "new"; type: ItemType | null; /** Field values to start with (the scanner passes a website or an authenticator export). */ prefill?: Record<string, string> }
  | { mode: "edit"; id: string; session: EditSession };

/** Where the lock screen should start when it next appears (set by "Add account" and the like). */
export type LockFlow = "create" | "import" | "restore";
export type LockIntent = LockFlow | "choose";

/** The pages of Settings. `null` is the list of categories (a phone) or the first page (a wide screen). */
export type SettingsPageId = "security" | "report" | "list" | "applock" | "autofill" | "passkeys" | "browsers" | "accounts" | "time" | "theme" | "appearance" | "data" | "help" | "about";

/** A folder dialog: put items in a folder, make one, rename one, or remove one. Opened from the list, the item menu and the item screen. */
export type FolderDialog =
  | { kind: "move"; ids: string[]; title: string; current: string | null }
  | { kind: "create"; parent: string | null }
  | { kind: "rename"; path: string }
  | { kind: "remove"; path: string };

/** The all-in-one scanner: opened by the camera button. `camera` starts the camera at once (phones); `choose` shows how to give it a picture or a text. */
export interface ScannerRequest {
  start: "camera" | "choose";
}

export interface UiState {
  editor: EditorRequest | null;
  scanner: ScannerRequest | null;
  folderDialog: FolderDialog | null;
  lockIntent: LockIntent | null;
  /** The keyboard shortcut overlay ("?"). */
  shortcutsOpen: boolean;
  settingsPage: SettingsPageId | null;
  /** Folders shown open in the folder tree. */
  openFolders: string[];
  /** The whole folder section of the sidebar is folded away. */
  foldersHidden: boolean;
  /** The accounts whose "not backed up yet" reminder was put away, until the app is next started. */
  backupReminderOff: string[];
  /** A file dropped on the window, waiting for the import screen to take it. */
  droppedFile: DroppedFile | null;
  /** The command palette (Ctrl+K). */
  paletteOpen: boolean;
  /** The group of item types in the sidebar is open. Folded at first, so the folders stay on screen. */
  typesOpen: boolean;
}

export const ui = createStore<UiState>({ editor: null, scanner: null, folderDialog: null, lockIntent: null, shortcutsOpen: false, settingsPage: null, openFolders: [], foldersHidden: false, typesOpen: false, paletteOpen: false, droppedFile: null, backupReminderOff: [] });

export const openFolderDialog = (folderDialog: FolderDialog) => ui.set((s) => ({ ...s, folderDialog }));
export const closeFolderDialog = () => ui.set((s) => ({ ...s, folderDialog: null }));

export const setFolderOpen = (path: string, open: boolean) => ui.set((s) => ({ ...s, openFolders: open ? [...new Set([...s.openFolders, path])] : s.openFolders.filter((p) => p !== path) }));
export const setFoldersHidden = (foldersHidden: boolean) => ui.set((s) => ({ ...s, foldersHidden }));
export const setDroppedFile = (droppedFile: DroppedFile | null) => ui.set((s) => ({ ...s, droppedFile }));
export const hideBackupReminder = (profileId: string) => ui.set((s) => ({ ...s, backupReminderOff: [...s.backupReminderOff, profileId] }));
export const setTypesOpen = (typesOpen: boolean) => ui.set((s) => ({ ...s, typesOpen }));
export const setPaletteOpen = (paletteOpen: boolean) => { if (ui.get().paletteOpen !== paletteOpen) ui.set((s) => ({ ...s, paletteOpen })); };

export const setShortcutsOpen = (shortcutsOpen: boolean) => ui.set((s) => ({ ...s, shortcutsOpen }));
export const setSettingsPage = (settingsPage: SettingsPageId | null) => ui.set((s) => ({ ...s, settingsPage }));

// A page that sends the person away to fix something asks to be there when they come back to Settings.
let keepPage = false;
export const keepSettingsPage = () => { keepPage = true; };
export const takeKeepSettingsPage = () => { const kept = keepPage; keepPage = false; return kept; };

export const setLockIntent = (lockIntent: LockIntent | null) => ui.set((s) => ({ ...s, lockIntent }));

export const openNewItem = (type: ItemType | null = null, prefill?: Record<string, string>) => ui.set((s) => ({ ...s, editor: { mode: "new", type, ...(prefill ? { prefill } : {}) } }));
export const openScanner = (start: ScannerRequest["start"] = "choose") => ui.set((s) => ({ ...s, scanner: { start } }));
export const closeScanner = () => ui.set((s) => ({ ...s, scanner: null }));
export const openEditor = (id: string, session: EditSession) => ui.set((s) => ({ ...s, editor: { mode: "edit", id, session } }));
export const closeEditor = () => ui.set((s) => ({ ...s, editor: null }));
