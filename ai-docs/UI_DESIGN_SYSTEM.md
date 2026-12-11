# UI_DESIGN_SYSTEM — "Strongroom"

Visual and interaction system for the Hexis UI (`src/`). Dark and light (§2 and §10; the person chooses, or the device decides). Written before the components; the code in `src/styles/` and `src/components/` implements exactly this. Backend boundary: `IPC_CONTRACT.md`.

## 1. Direction

Hexis is opened for about ten seconds at a time, usually to copy one value, and the person must feel sure nothing leaks. The look is a **strongroom**: a neutral grey ground with a little light in it, rounded panels that float softly on it, a single blue "key" accent (a palette in the style of Bitwarden, 2026-12-11; the first accent was gold). (The first version used frosted glass and a lattice; the Q5 pass in §9 removed both. Flat panes with hard dividing lines followed, and read as mechanical; the soft depth in §2 replaced them.) References for quality (not for look-alikes): 1Password, Proton Pass, Apple Keychain.

Calibration notes (what we deliberately avoided): aurora/violet gradient glows, one identical rounded card per field, all-caps eyebrow labels, monospace for ordinary labels, `A · B · C` meta strings, arrows appended to buttons, emoji as icons.

The one memorable element is the **unlock moment** (§6). The signature detail is the **key button beside keycaps**: it is the one filled blue surface on a screen, and every keyboard shortcut is written as a small keycap.

## 2. Tokens

Defined once in `src/styles/tokens.css`; Tailwind utilities are generated from them (`bg-pane`, `text-mist`, `rounded-lg` ...).

### Colour (contrast measured against the real surfaces, WCAG 2.x)

There are two complete palettes, dark and light (D37); this table is the dark one. The light palette is below it.

| Token | Hex | Role | Contrast on pane / raised / hover |
|-------|-----|------|-----------------------------------|
| `marine` | `#121418` | window ground | – |
| `pane` | `#1C1F26` | panels, cards | – |
| `raised` | `#242832` | raised rows | – |
| `hover` | `#1E2D4A` | hover / selected (soft blue) | – |
| `edge` | `#6B7586` | the border of anything you type into | 3.5 on pane |
| `frost` | `#F3F4F6` | primary text | 15.0 / 13.4 / 12.5 |
| `mist`, `fog` | `#9CA3AF` | secondary text and hints | 6.5 / 5.8 / 5.4 |
| `accent` | `#4C8DFF` | the key button fill | label `on-accent` `#0B1220`: 5.8 |
| `accent-hi` / `accent-lo` | `#6BA0FF` / `#3F7EF0` | hover / pressed | – |
| `accent-ink` | `#7FB0FF` | the accent as text, focus ring, selection edge, dots | 7.5 / 6.7 / 6.2 |
| `accent-ink-hi` | `#A8C9FF` | the same, on an accent wash | 9.8 / 8.7 / 8.1 |
| `verdigris` | `#4ADE80` | secure/healthy state, fresh TOTP window | 9.5 / 8.5 / 7.9 |
| `ember` | `#F87171` | danger text, low TOTP time | 6.0 / 5.3 / 5.0 |
| `danger` | `#C62F2F` | destructive button fill (white text 5.5) | – |

**Light palette** (`:root[data-theme="light"]`, and `prefers-color-scheme: light` when no theme is chosen):

| Token | Hex | Role | Contrast on pane / raised / hover |
|-------|-----|------|-----------------------------------|
| `marine` | `#F5F7FA` | window ground | – |
| `pane` | `#FFFFFF` | panels, cards | – |
| `raised` | `#F0F3F7` | raised rows | – |
| `hover` | `#E6EFFD` | hover / selected | – |
| `edge` | `#7F8A99` | the border of anything you type into | 3.5 on pane |
| `frost` | `#111827` | primary text | 17.7 / 15.9 / 15.3 |
| `mist`, `fog` | `#4B5563` | secondary text and hints | 7.6 / 6.8 / 6.5 |
| `accent` | `#175DDC` | the key button fill | label `on-accent` `#FFFFFF`: 5.8 |
| `accent-ink` | `#0F49B4` | the accent as text, focus ring, selection edge, dots | 8.0 / 7.2 / 6.9 |
| `verdigris` | `#0B6B3A` | secure/healthy state | 6.6 / 5.9 / 5.7 |
| `ember` | `#B42318` | danger text | 6.6 / 5.9 / 5.7 |
| `danger` | `#B42318` | destructive button fill (white text 6.6) | – |

The accent has two roles: `accent` is the fill of the key button, `accent-ink` is the same blue used as text, a line or a dot, a shade stronger so it stays readable on a highlighted row. `edge` is not a hairline: a hairline only divides, `edge` says "you can type here" (at least 3:1). In dark mode the label on the blue button is dark, because white on that blue reaches only 3.2. Hairlines are a pale blue tint on dark and the ink at 14% and 24% on light, and shadows are small and neutral (`--shadow-e1` … `e4`, plain variables with hand-written `shadow-e1`/`shadow-e2` utilities, because Tailwind would inline a theme shadow and make it unthemeable). The avatar hues, the ring track, selection, scrollbar, the key's disabled look and the pale "frosted" secret pill are variables too. The logo's gradient (an existing brand asset) is the same in both. `<meta name="color-scheme" content="light dark">` and `color-scheme` on the root keep form controls and scrollbars in step.

Surfaces (`surface` utility, was `glass`): a solid fill from the marine ramp, a hairline `rgba(190, 230, 240, 0.10)` and a soft shadow (`--shadow-card`). No `backdrop-filter` and no lattice. Text on a surface is always `frost`/`mist`.

Soft depth (all themed in `tokens.css`):

* **Ground** (`--ground`): a diagonal grey fade with a faint blue light at the top left. It is the only background gradient that carries colour.
* **Panels** (`float-panel`): the sidebar or rail, and the item list. Radius 22, a see-through fill that is lighter at the top (`--panel-hi` to `--panel-bg`), a bright edge (`--panel-edge`) and `--shadow-panel`. The detail pane and the full-width pages have no panel: they sit open on the ground, and their cards float on it.
* **Soft edges:** a scrolling list fades out at the bottom (`fade-bottom`), the filter chips at both sides (`fade-sides`), and a sticky date heading melts into its panel (`list-heading`) instead of cutting across it.
* **Key button:** blue lit from above, with a one-pixel shadow. While it cannot be pressed it is plain grey, not a faded blue.
* **Scrollbars:** a thin rounded thumb with no arrow buttons (mouse screens; a phone keeps its own).

Colour is never the only signal: states also change shape, icon or text (e.g. TOTP low time also shortens the arc and pulses the digits once).

### Type

Five sizes, plus one for the number inside a badge (`--text-*` in `tokens.css`). Nothing else sets a text size.

| Class | Size | Used for |
|-------|------|----------|
| `text-title` | 24 | page and item titles (Fraunces) |
| `text-heading` | 17 | headings, empty states, sheet titles |
| (none) | 15 (14.5 on a wide screen) | rows, values, buttons |
| `text-small` | 13 | second lines, hints, meta |
| `text-code` | 30 | one-time-code digits (IBM Plex Mono) |
| `text-badge` | 11 | the count on a badge, nothing else |

Sentence case everywhere. Line length stays under 70 characters (detail column max `34rem` of text). Fonts are bundled locally (`@fontsource*`), never fetched (CSP `font-src 'self'`).

### Space, radius, elevation

* Icons: 16 px (`size-4`) inside buttons and rows, 20 px (`size-5`) in the side bar and for top-bar buttons. Larger drawings appear only in empty states.
* Space: 4 px base, steps 4 · 8 · 12 · 16 · 20 · 24 · 32 · 48. Touch targets on `(pointer: coarse)` are at least 48 × 48 px; desktop controls are 32–36 px.
* Radius is tiered by hierarchy, not uniform: **8** (inputs, buttons, chips) · **14** (rows, grouped panels) · **22** (sheets, lock card, glass shells) · full (avatars, FAB, rings).
* Elevation is a surface step plus a soft neutral shadow: cards least, panels more, sheets and menus most. Pressed controls sink 1 px.

### Motion

Tokens (revised in Q5): `--dur-fast 80ms`, `--dur 120ms`, `--dur-slow 180ms`, one easing `cubic-bezier(.2,.8,.2,1)` (`src/lib/motion.ts` exports `EASE`, `DUR` and `tween` for Motion). No springs. `MotionConfig reducedMotion="user"` plus a CSS `prefers-reduced-motion` override: transitions collapse to opacity, rings update without easing.

## 3. Platform adaptation

One codebase, three layouts chosen by viewport width (`useLayout`), plus input-aware sizing (`pointer: coarse`):

| Layout | Width | Structure |
|--------|-------|-----------|
| Wide (Linux desktop) | ≥ 1100 px | Sidebar 232 · List 344 · Detail (flex), 10 px apart. The sidebar is open unless the person has closed it. Editor slides in from the right as a glass drawer. Keyboard: `/` focuses search, `Ctrl K` opens *Find anything* (§15), arrows move in the list, `Esc` closes drawers. |
| Medium | 720–1099 px | Icon rail 64 · List 320 · Detail. The rail is the closed sidebar. Opened at 900 px or more it takes a column (208) and the list and detail share the rest; below 900 px it floats over them and closes when a place is chosen, on `Esc` or on a click outside. |
| Compact (Android) | < 720 px | One column. Bottom navigation (Vault · Codes · Generator; Settings, Help and About are in the account menu, and Trash, Archive, Import, Export and Backup are reached from the type chips and the Settings page), a thumb-reach FAB above it that creates the type of the current filter, detail as a full page that slides in, add/edit/re-prompt as drag-to-dismiss **bottom sheets** with a handle. Respects `env(safe-area-inset-*)`. Android back closes sheet → detail → list (History API). |

**Resizable panes** (`shell/PaneHandle.tsx`, `lib/panes.ts`): on the wide and medium layouts the edge after the open sidebar (184 to 340) and after the list (256 to 560) can be dragged; the item being read always keeps 300. Hard to move by accident: a click does nothing (4 px of travel first), a finger must hold the edge for 300 ms (a swipe across it is ignored), `Esc` cancels, double click restores the usual width, arrow keys work when the edge has focus, and Settings > Vault list has *Reset*. The widths are kept by the core (`sidebarWidth`, `listWidth`). The browser preview, which has no core, keeps its view choices in `localStorage` (layout and order only).

**Open or closed sidebar** (`shell/useSidebar.ts`): a button at its top does both (*Collapse sidebar*, *Expand sidebar*). The choice is kept by the core in `device.json` (`sidebarOpen`), because the web view stores nothing, and applies to both desktop layouts. Type filters appear as chips above the list whenever the sidebar is not open beside it.

Lock screens: an **account picker** when several accounts exist (one tile per account, most recently used first), then that account's master password (all platforms); Quick PIN pad and biometric button are built but **shown only when `VaultStatus.capabilities` says they work** (false until Phase 3), so the UI never offers an unlock path the core cannot honour. In `npm run dev` in a browser the preview backend enables them so the designs can be reviewed.

Native follow-ups that need Rust/Android work and are not part of this UI pass: `FLAG_SECURE` on sensitive screens, BiometricPrompt, window-blur lock (Phase 3).

## 4. Screens and components

* **Lock** — glass card on the lattice. First run offers *Create a new vault*, *Open a vault file* and *Restore from a backup*. With accounts it shows the picker, then the chosen account's avatar and password field. Create: unique account name (live check), master password + confirm, live strength meter (honest "no recovery" notice), all on one screen with the name already filled in ("My vault"), then the unlock moment. Backing up is not asked on the way in: see §15.
* **Accounts** — one local vault per account, each with its own master password. Names are unique per device (case, spacing and width-insensitive). The sidebar chip (avatar on rail/compact) opens the account sheet: switch (locks first), add, lock now. Settings → Accounts renames and deletes from each row's ••• menu (delete needs that account's password plus its name or `CONFIRM`).
* **Vault** — sidebar groups: All items and a folding *Types* group (Logins, Notes, Identities, Cards, SSH keys, Media, Files; folded, it still shows the type you are in) · Codes, Favorites, Archive, Trash · the folders · Generator, Settings. Backup is not a row: it is reached from Settings and from the status card at the foot. Import and Export are reached from Settings → Backup and files (Settings stays lit while one is open). Rows are 32 px so that every entry fits an 800 px high window. Counts per entry, a real backup-status chip ("Local only", "Backed up 3 min ago", "Backup needs attention"), list (search, one flat list in the chosen order, selection edge in the accent that glides between rows), detail.
* **Nothing chosen** (`shell/Overview.tsx`) — the detail pane says "Choose an item", then lists up to five favorites, each with one copy button (a login's password, otherwise the type's first quick copy; the re-prompt rules are those of the item menu), then the backup state, which opens Backup.
* **Item menu** (Bitwarden-style) — right-click, long-press (480 ms) or the "more" button: View, Edit, Clone, Archive/Unarchive, Move to trash, Launch (only when the item has a web address; opens the system browser, never the webview), and quick copies per type (Login: username, password; Card: number, security code; Identity: email, phone; SSH key: public key, private key). Secrets in quick copies and Clone go through the re-prompt. Desktop: popover with arrow-key navigation. Compact: bottom sheet.
* **Item types** — Login, Card, Identity, SSH key, Secure note, Media, each with its own field set (`paragraph` fields render as mono text; secret fields are masked until revealed). Archived items leave every list and Codes, and live only under Archive (banner with Unarchive on the detail).
* **Detail** — Fraunces title, avatar tile (monogram on a hue derived from the title), one grouped panel of fields separated by hairlines. Each secret is a frosted pill; **Reveal** is password-gated, auto-hides after 20 s with a shrinking ring; **Copy** works inside the reveal window. Web addresses offer "Open in your browser". TOTP: live ring + grouped digits + seconds; the setup key never reaches the UI. Below: Attachments (the files, then one quiet row with the size limit and *Add files*; not a key button, which belongs to the screen's main action) and a collapsible **Version history**.
* **Editor** — type picker (7 types), fields per type, password generator for login passwords and SSH passphrases only, custom fields, tags, favourite. The one-time-code field accepts anything: an `otpauth://` link, a bare key (any case, spaces, dashes, `secret=` prefix), a web link carrying `?secret=`, a Google Authenticator `otpauth-migration://` export (split into one item per account on a Code-only item), or a QR image (file, paste, or drop). On Android there is also **Scan QR code**, in-app, asking for the camera permission. The field says what it recognised ("GitHub, 6 digits, every 30 s") and the Rust core still validates on save.
* **Codes** — every item with a one-time code: logins that have one *and* Code-only items, with an "In a login" / "Code only" badge, live rings, search when there are many, "Add code". Pressing a tile copies its code (a copy icon beside the digits says so); the arrow at its right opens the item.
* **Generator / Import / Export** — full pages. Generator: the same generator as the editor, standalone; both start from the last settings the person chose (length 8 to 64 on the slider, character types), kept in the vault and synced (D31, `IPC_CONTRACT.md` §12). Import: Bitwarden JSON or a Chrome/Firefox/1Password CSV, with a preview, a list of skipped rows and warnings; items are sealed one by one and the parsed plaintext is dropped afterwards. Export: an **encrypted** Hexis vault file saved through a native dialog behind the re-prompt. There is no plaintext export, by design.
* **Backup** — multiple S3 or S3-compatible targets (Amazon S3, Cloudflare R2, Backblaze B2, other). Each row shows a health dot and state, queue, last success and error, and a ••• menu (`ui/MoreMenu.tsx`) holding Back up now, Edit, Make master, Copy secret key (re-prompt) and Remove. Only a failing backup also has a button on its row, *Try again*. Two checkboxes in the form: **Also keep these credentials in the master backup** and **Use this as the master backup**. Credentials are stored sealed in the local vault database, so they survive every lock and are never asked for again.
* **Re-prompt** — one promise-based component for every gated action: states the reason, shows progress while Argon2id runs, shakes once and keeps the sheet open on a wrong password.
* **Trash** — rows show only the title and "Deleted <time>". The detail states that the item must be restored to open it. **Delete forever** is two steps: warning, then master password plus typing the item name or `CONFIRM`. Nothing auto-expires and the copy says so.
* **Settings** — Accounts, clipboard clear (15 / 30 / 60 s, default 30), change master password, "Backup and files" links (Backup, Import, Export), lock now, about (suite from `crypto_suite_info`). Lock timers and quick unlock are added when their backends exist.
* **Feedback** — toasts with Undo for trash and archive; a copy toast with a ring that counts down to clipboard clearing; per-filter empty states that say what to do next.
* **App lock gate (Stage 1)** — optional, set up in Settings → App lock. Full-screen card with one decoy: an arithmetic exercise (`(48 + 27) − 19 = ?`, Fraunces, tabular figures) above an answer box and the credential entry of the chosen mode: **PIN** keypad, **password** field (`inputMode="text"`), or the **numbered 3×3 grid** (a tap types the digit; dragging across two or more numbers draws an accent line and sends the sequence on release). Digits stay readable for the first three characters (they might be a maths answer) and are masked from the fourth. "Correct!" / "Incorrect, try again" are quiet one-liners; a wrong passcode of four or more characters shows a red banner with the exact attempts left (16 in all). After the 3rd, 6th, 9th, 12th and 15th wrong attempt the keypad refuses passcodes for a while and a panel counts the time down (1.5 min, 5 min, 45 min, 8 h, 3 days; "Nothing you type as a passcode is checked until then"). Before the last attempt a red "Last attempt" panel says a wrong passcode erases everything, and sending it asks "Send your last attempt?" with the number of digits typed. Biometric button only when the platform offers it. The reset is deliberately discreet: a small "?" mark and a long-press on the equation open a **three-step** confirmation (three different warnings; the last one shows a long sum and an answer field, and only a right answer enables the single "Erase everything" to work; a wrong answer erases nothing, says so and shows a new sum). The optional panic mark is a 10 px dot at the lower right that needs a 1.2 s hold or a double tap. A panic credential, a panic mark or the 16th failure ends on the first-run screen with no banner, toast or animation. The gate card never shows the app name or the Hexis mark.
* **App icon and name** — Settings → App icon and name: the 11 presets as a radio grid of tiles (the original first), a lower-case switch, and a custom-name field. The chosen name and icon replace "Hexis" and the keyhole inside the app (sidebar, lock screens, window title). `assets/disguise/presets.json` is the source of the ids, names and tile colours; the icons are generated by `scripts/gen_disguise_icons.py`.
* **Files** — sidebar entry and Settings link: list of encrypted files; pressing a row previews it, and Save a copy, Rename and Delete (re-prompt) are in its ••• menu; add up to 50 MB each. Item attachments use the same list inside the item detail, with the add row below it. Preview sheet: images in an `<img>` from a blob URL, text in a mono block (first 2 MB), PDFs drawn page by page on canvases with pdf.js (loaded only when a PDF is opened). Bytes exist in the webview only while a preview is open.
* **Import and export** — Import is a guided page: choose a file (the core opens the dialog and names the format from the content), confirm or correct the format, give a KeePass password and optional key file, match columns for an unknown CSV; the review (counts, warnings, names, one line for how duplicates are handled) appears by itself when nothing more is needed; import, then a reminder to delete the unencrypted source. Export offers the encrypted vault file and, behind a danger re-prompt and a plain warning, a readable Bitwarden JSON or CSV.
* **QR scanning (mobile)** — the barcode-scanner plugin renders the camera *behind* a transparent webview (`windowed: true`); `ScanOverlay` and the `html[data-scanning]` rules in `base.css` hide everything else and draw the frame, a hint and Cancel. Images are decoded with jsQR on every platform. **Not yet verified on a device** (no Android SDK on the build machine).

## 5. Security-driven UX rules

1. The webview is untrusted for secrets: it holds a secret only inside an open reveal/edit window, and clears it afterwards (state reset, not just hidden).
2. Re-prompt for edit, reveal, history secrets, restore-from-history, permanent delete, Clone, copying a secret from the item menu, copying a backup secret key, exporting a vault file and deleting an account. Create, archive/unarchive, trash and restore-from-trash are not gated.
3. Trash is restricted in Rust; the UI additionally never offers actions that would fail.
4. Clipboard: every copy goes through the core (`clipboard_copy`, D63). A secret (a password, a one-time code, a hidden field, a card number, a backup key, a generated password) is marked so that clipboard history leaves it out, and is cleared after the configured time and when the app closes; the toast says so. Non-secret values (username, url) are not marked or cleared. The page never touches the clipboard itself.
5. No telemetry and no inline scripts. Fonts and icons are bundled. The webview makes no network requests at all; the only traffic leaving the machine is the Rust core talking to the S3 endpoints the user configured and, unless the person switches them off, the three-site time check (`ARCHITECTURE.md` D27) and website icons (D58). Web addresses are opened by the core in the system browser, never inside the webview.
6. Honest status: the sidebar says "Local only" until a backup target exists, then reports real health and the time of the last successful upload; unavailable features are absent or explained, never faked.

## 6. The unlock moment (the single orchestrated animation)

On success: the Hexis mark closes its two layers (the glass cyan layer of the crossbar slides up into the silver one, 240 ms) and grows 5 %, the card scales to 0.97 and fades (200 ms), then the three panes rise 10 px into place with a 40 ms stagger. Failures shake the card horizontally (±6 px, 2 cycles). Nothing else animates on its own except live rings (TOTP, reveal timer, clipboard countdown).

## 7. Accessibility

Visible focus ring (2 px accent with 2 px offset) on every interactive element; dialogs are `role="dialog" aria-modal`, trap focus, close on `Esc`, restore focus; lists are `role="listbox"` with arrow-key support; rings expose text alternatives (`role="timer"`, "17 seconds left"); toasts use `aria-live="polite"`; hit areas ≥ 48 px on touch; colour never the sole signal; reduced motion respected.

## 8. Code layout

```
src/
  main.tsx, App.tsx          providers, phase switch (boot → welcome/picker/locked → ready)
  styles/                    tokens.css (design tokens), base.css (ground, lattice, utilities, scan-mode rules)
  backend/                   types.ts (contract), tauri.ts (invoke), mock.ts (DEV preview), http.ts (DEV e2e), index.ts
  state/                     store.ts, app.ts (phases, accounts, items, gate), backup.ts, brand.ts, activity.ts, ui.ts, dev.ts (DEV deep links)
  lib/                       format, password, totp ring math, otp.ts (every setup-key shape), scan.ts (QR), clipboard, layout hook, import parsers
  components/ui/             Button, Inputs, Sheet, ActionMenu, MoreMenu, Toasts, Avatar, ItemAvatar, PictureButton, Ring
  components/lock/           LockScreen (chooser, picker, unlock), CreateFlow, JoinFlows (open file, restore), NameField, PinPad
  components/shell/          Shell, CommandPalette, Overview, Navigation (Sidebar, Rail, BottomNav, Fab), FolderTree, PaneHandle, useSidebar, nav.ts, AccountMenu, ProfileMenu, FilterChips, Page (AppBar, Page, DetailFrame)
  components/items/          ListPane, ItemRow, ItemMenu, ItemDetail, ItemEditor, TotpInput, CodesView, actions.ts, typeMeta.ts, FieldRows, VersionHistory, PasswordGenerator
  components/gate/           GateScreen, GridPad, ResetFlow
  components/files/          FilesView, FileList, FilePreview
  components/tools/          GeneratorView, ImportView, ExportView
  components/backup/         BackupView, TargetForm
  components/settings/       SettingsView, Accounts, AppLock, Disguise
  components/trash/          TrashPane (list, detail, purge flow)
  components/reprompt/       Reprompt (promise API)
  components/scan/           ScanOverlay
```

`src/backend/index.ts` picks the Tauri backend when `isTauri()` is true. The **preview backend** (in-memory, fake password check, real TOTP maths) is loaded only in development outside Tauri, behind `import.meta.env.DEV`, so it is not part of production bundles. It exists to iterate on the design in a normal browser and to drive screenshots; it is **not secure** and says so.

Dev-only deep links for screenshots (preview backend only): `?vault=unlocked|locked|picker`, `&account=<name>`, `&filter=<any filter>`, `&open=<n>` (nth item), `&sheet=edit|new|reprompt`, `&type=<item type>` (with `sheet=new`), `?vault=gate&gate=pin|password|grid[&panic=1]` (the gate; preview credentials 24680, abcd, 12589), `&disguise=<preset id>[&lower=1]`. Motion animations do not finish under a short headless virtual-time budget; use a budget of about 20 s when a sheet or timeline must be fully open in a screenshot. `?e2e=<port>` (DEV only) points the UI at the loopback HTTP shim around the real Rust core, so the whole app can be driven in headless Chromium against real cryptography and real files; it is compiled out of production builds.

## 9. CSP

`style-src 'self'` blocks `<style>` blocks and HTML `style=""` attributes, not styles set through the CSSOM. React's `style` prop and Motion animate via CSSOM. Verified so far in the real WebKitGTK window: the first-run screen (bundled fonts, lattice, glass, the SVG ring) renders correctly under the strict CSP. Not yet verified there: running Motion transitions (sheets, layout animations, the unlock moment); that is part of the manual smoke test in `CHANGELOG_AND_STATE.md`. Never add inline `<script>`/`<style>` tags or `dangerouslySetInnerHTML`.

## 9. The Q5 pass (2026-11-24): shortcuts, layered settings, zone page, demo vault, less "AI" look

**Direction (written with the `unslop` method).** Product: a private, local-first, post-quantum password vault. Character: quiet, exact, a little austere. World: a strongroom, a brass key, a ledger. Moments: the unlock, and the demo vault's list. Signature: the brass key beside keycaps. **Removed:** glass blur, the lattice, brass glow and gradients, the pulse, bevel highlights, brass-tinted fills, exclamation marks and decorative icons. **Not changed:** the logo's gradient (an existing brand asset).

**Motion.** Every transition is 80, 120 or 180 ms on one easing. The pattern lock (`GridPad`) does not animate at all: no fade, no dimming while a code is checked; the line follows the finger through one SVG attribute written in `requestAnimationFrame`, and React re-renders only when a number is entered. A compact detail page slides in 160 ms. Reduced motion still collapses everything to opacity.

**Shortcuts** (`src/lib/shortcuts.ts` is the one table; the overlay, Help and the handler in `components/shell/shortcuts.ts` all read it). 33 shortcuts in four groups: General, Go to, Items, Selected item. Writing: single keys (`n`, `/`, `?`), modifier combos (`Mod+K`, `Mod+Shift+L`; `Mod` is Ctrl, or Cmd on Apple platforms) and two-key chords (`g` then `a`, 1.5 s window). Single keys and chords are ignored while typing in a field or while a dialog is open; modifier combos, `F1` and `Esc` work anywhere. `?` or `F1` opens the overlay; Settings > Help and shortcuts shows the same table and the common questions.

**Settings are layered.** Eight pages: Security, App lock, Accounts, Date and time, App icon and name, Backup and files, Help and shortcuts, About. A phone (compact layout) shows a list of pages with a one-line state each and drills into one page with a back control (the system back gesture too); a tablet and a desktop show the list as a column on the left and the page on the right. The page is kept when the person returns from Import, Export, Backup or Files (`SETTINGS_CHILDREN`).

**First start.**
1. *Choose your time zone* is always the first page: a searchable list (place name or `utc+06`), the device's zone suggested, no skip. Nothing is saved before Continue. A lock-screen gate, when one exists, comes before it.
2. The app opens the demo vault "Hexis123" (a "Opening your vault" splash while it is made).
3. A sheet, "You are in a demo vault", once: *Create my own vault*, *Open a vault file*, *Restore from a backup*, *Explore the demo*. Until it is answered the demo is labelled; after that it looks like any other vault. An existing install with vaults gets the zone page once and no sheet.
4. After an erase or a forgotten-password reset the zone and the "setup done" flag survive (`device.json`), so the app opens straight into a fresh demo vault with no page and no label.

**Lock screen.** A wide screen shows a product panel (three plain statements) beside the form; a phone shows the form alone. First-run choices live in the sheet above, not on the lock screen. Typography: Fraunces for names and headings, Instrument Sans for everything else.

**Time on screen.** `lib/format.ts` holds the display zone (`setDisplayZone`); every date and time the UI writes goes through it. The Date and time page names the zone, the online check (switch, status, "Check now", the measured difference to this device's clock) and what is stored (UTC).

**A CSS rule that matters.** The base `button { color: inherit }` reset sits in `@layer base`. Unlayered, it beat every Tailwind v4 utility and made all button text pale; keep every reset in a layer.

## 10. Two themes (2026-11-25)

**Choice.** Settings > Theme (`ThemePage`): *Device setting* (default), *Light*, *Dark*, each with a small drawing of the app in that palette (the first drawn half and half). It applies at once, is kept by the core in `device.json` (the web view stores nothing, D32/D33) and also drives the lock screens, because `device_get` is open while the app lock is closed. On desktop the native window (title bar, dialogs) follows through a hook; on Android the status and navigation bar icons follow through `HexisBars.setLook`.

**How it switches.** `<html data-theme="light|dark">` is written by `lib/theme.ts` once the core has answered; with no attribute the stylesheet follows `prefers-color-scheme`. The palette lives only in `src/styles/tokens.css`: no component carries a hard-coded colour for a surface or a text. The accent has two roles: `accent` (the key button's fill) and `accent-ink` (the accent as text, line, ring or dot). `[data-palette="dark|light"]` scopes a palette to a subtree, which the theme previews use.

**Checks.** `src/styles/tokens.test.ts` (vitest) keeps the four copies of the palette identical, requires that every colour the dark palette has is redefined for light, and checks WCAG contrast of every text colour on every surface in both palettes (text 4.5, primary text 7, marks 3), the key button's label in all three states, white text on the danger button, error and accent washes, and that each surface step is a visible step. End to end: `e2e/theme-ui.mjs` (emulated light and dark device against every choice) and `e2e/real-uninstall.mjs` (the choice kept by the core and applied on the next start). Both palettes were also looked at in headless Chromium on the desktop and the phone layout.

**Not verified.** How WebKitGTK and the Android WebView draw the light palette (only headless Chromium was used); the native title bar following the theme; the Android bar icons (the Kotlin was not built here).

## 11. The list, folders and search (2026-11-25)

**What the list pane is now** (`src/components/items/ListPane.tsx`). Title row (the title, or the chosen folder's name; a *Folders* button where there is no open sidebar; *New* on wide layouts); the search box with an *Order and filters* icon button (a small number shows how many filters are on); the tick *Include earlier versions*; the panel; the type chips on narrower layouts; a folder path when a folder is chosen; a line with the number of items and the **sort button**; then the items. The list is always **flat**: folders are never rows in it. What it shows is decided in one place, `visibleList` (`state/app.ts`), so the keyboard shortcuts that step through the list agree with the screen.

* **Folders are a sidebar helper** (`shell/FolderTree.tsx`), the way Bitwarden does it. A *Folders* section under Trash, which folds away, with a button for a new folder; a tree with an arrow on any folder that has folders inside; each folder's count (subfolders included); *No folder* at the end. Choosing one narrows the list to everything inside it, search and filters included. A folder's actions (new inside, rename, remove) are on its "more" button or a right click. Without an open sidebar (phone, icon rail) the same tree opens in a sheet from the list's *Folders* button.
* **Item tiles** (`ui/ItemAvatar.tsx`), first match wins: the person's own icon, filling a pale tile and never cropped; the website's icon, centred at 62 % on a pale tile (`site-tile`, the same in both themes because many icons are dark on nothing); the initials tile. An own icon is set in the item editor, by the camera on the tile beside the title. An icon is asked for only when its row is on screen or nearly (`state/icons.ts`). **Account pictures** fill the whole tile. They are set in one place, Settings > Accounts, by the camera on the corner of the open account's tile (no picture yet: it opens the file picker; otherwise a menu to change or remove it). Not in the account switcher: that is used daily, a picture is set once. A vault opened with its PIN shows the picture without the camera. Both cameras are one component, `ui/PictureButton.tsx`.
* **Where an item is filed** shows on its row as a small path, outermost first (`Work > Servers`, drawn with chevrons), except when that is the very folder being shown.
* **The path.** Under the search when a folder is chosen: *All items*, then one button per level, the current one bold and `aria-current="page"`, then a rename and a remove button.
* **Order and headings are the person's choice.** The sort button names the current order and opens the nine orders plus *Show headings*. Headings are off unless switched on; they then follow the order (time for the date orders, the first letter for titles, the type for *Type*, none for versions). Both are kept by the core.
* **Where a hit was found.** An item row may carry a quiet line (`note`): "Found in Website, Notes" for a deeper hit, "Earlier version 3: Title" for an old version. Never a value.
* **The panel** (`ListTools.tsx`) is inline under the search, not a pop-over, so it works on a phone and needs no positioning: *Order* (a select with the nine orders), type chips (`aria-pressed`), three switches (favorites, has a code, asks for the master password), *Tag* and *Changed* selects, and *At least* / *At most* for the number of versions (a warning when the two cannot both be true), then *Clear filters* and *Done*.
* **Folder dialogs** (`FolderSheets.tsx`, mounted once like the item menu): *Move* (a list of every folder with its depth as indentation, a check on the current one, *New folder* at the bottom), *New folder* / *Rename* (a name and, when inside a folder, "Inside Work"), and *Remove*. The editor's Folder box is the same list as a select, with *New folder…* turning it into a text box (`Work/Clients` nests).
* **Item menu.** *Move to folder* after Archive. A login with several addresses gets one *Open <address>* entry each (the first five) instead of *Launch*.
* **Several websites.** The editor shows one box per address and *Add another website*; the item shows one row per address with its own open and copy buttons.

**Deleting for good** (`TrashPane.tsx`). Step 1 is the warning plus one line about what it will take, from `item_purge_plan` ("Deleted 3 June 2026, less than six months ago. To erase it you need your master password **and** the answer to a sum. From 3 December 2026 the master password alone is enough." or "...over six months ago. Your master password is all it takes."). Step 2 asks for the password and, for a recent item, shows the sum in the same large type as the reset (`prettyEquation`, `aria-label="What is ...?"`) with *Your answer*. A wrong password keeps the sum; a wrong answer says "That is not the answer, so nothing was deleted. Here is a new sum." and shows a new one.

**The copy notice** (`Toasts.tsx`, earlier in this round): a small notice that goes after 5 seconds (`TOAST_MS`) or on a swipe to either side, never a countdown over buttons. **The generator** under the password box has a *Hide* button (the *Generate* button next to the password shows it again).

**Not verified.** How the panel and the folder rows look in a real WebKitGTK window and the Android WebView (headless Chromium only); whether the keyboard comes up on Android when "open in search" focuses the box (a focus without a touch may not show it on every WebView); the screen-reader reading of the path and the panel (roles and labels are set, but no screen reader was run).


## 12. The account bar, the PIN screen and the limited vault (2026-11-25)

* **Account bar** (`AccountBar` in `shell/AccountMenu.tsx`). On a phone every page's top bar ends with one plain row, 44 px tall, of 40 px touch targets: the page's own actions, the scan button, the **lock** icon (closes the vault at once; hidden for the demo vault) and the **account button**, a 28 px avatar. No capsule, no gloss. A computer shows the account chip in the side bar and draws no bar. While the vault is open on its PIN the avatar carries a small key badge in the accent.
* **Account menu** (`shell/ProfileMenu.tsx`, replaces the old `AccountSheet`). A popover under the avatar (the side-bar chip on a computer), 328 px wide, every row one line and 40 px high (44 px on touch). The order follows how people reach for things, and how Bitwarden, Google and SAP's user menu lay it out: who is open, then what acts on them, then the other accounts, then places, then the way out.
  **Freeze settings (D71).** Under Settings there is one more row, "Freeze settings" (a snowflake): one tap, no password, a toast says "Settings are frozen." Frozen, the row reads "Unfreeze settings" (it opens the master-password sheet), the Settings row says "Frozen" on its right, and "Add account" is gone from the folded list. The demo vault shows neither row. `settings/FrozenSettings.tsx` is the Settings screen while frozen: one `surface` card, a snowflake tile, "Settings are frozen", one line, one key button ("Unfreeze with master password") and a quiet line that a lock does not unfreeze; on the demo vault the button is replaced by "Open one of your own accounts to unfreeze". The lock screen's account list shows "Settings are frozen, so no account can be added." instead of the Add account button, and a lone account has no "Add or switch account" link.
  1. **The open account**: a 40 px avatar, the name and one quiet line ("Open now", "Open now, on its PIN"). It is not a button.
  2. **Lock now** (and **Lock app**, side by side, when an app lock is set): bordered buttons straight under the account they close. *Lock now* is hidden for the demo vault.
  3. **Switch account**: one row that shows up to three small avatars of the other accounts and a chevron. It opens an inset panel with each other account (and what choosing it does: "Its PIN opens it", "Master password") and *Add account*. Choosing one switches at once; the screen that follows asks for its PIN or its master password. A locked account stays in the list; only *Log out* closes them all.
  4. **Settings**, **Keyboard shortcuts** (a `?` key cap on a computer), **Help**, **About Hexis** (the version on the right).
  5. **Log out**, alone at the bottom in the danger colour, with the line "Locks every account. Nothing is deleted." so nobody hits it on the way to something else. Under it, the post-quantum suite.
  When the vault is limited, a bordered note with *Use master password* sits under the account. There is no Quick settings block: the theme, backups and the lock timer live in Settings.
* **PIN on the lock screen** (`lock/PinForm.tsx`). When the selected account waits behind a PIN, the lock screen shows one field, *PIN* (hidden, with the show/hide eye), the key button *Open with PIN*, and the line "Secrets and settings will still ask for your master password." Below the rule: *Use the master password instead* (and back), then the account switch. A wrong PIN shakes once and says how many tries are left; the fifth, a timer that ran out or a closed app turns the screen into the ordinary master-password form with one sentence above it saying why.
* **Limited vault.** No banner over the content. The account button's badge, the sheet's note, the chip's "On its PIN" line and the wording of the master-password sheet ("This vault was opened with its PIN, so secrets ask for the master password.") say it where it matters. A change that needs the master password (backup targets, lock timers) opens the same *Confirm it is you* sheet and then runs; cancelling leaves things as they were.
* **Settings > Security > Account PIN.** *Set PIN* / *Change* and *Remove*. The sheet asks for the master password, the new PIN (4 to 64 characters, hidden) and a repeat, with the rules said under the field before the person submits.

## 13. The scanner, passkey rows and Settings > Passkeys (2026-11-25, D47 to D51)

* **Camera button** (`scan/ScanButton.tsx`). A `Camera` icon button in the account bar (`shell/AccountMenu.tsx`), labelled "Scan a code or passkey"; shortcut `S` or `Ctrl/Cmd+Shift+S` (listed in Help). On a phone it opens the sheet and starts the camera at once; on a computer it opens the sheet on its first step.
* **One sheet** (`scan/ScanSheet.tsx`, a `form` sheet, level 1, `ScanLine` icon). First step: "Open the camera" on a phone; "Choose a picture" on a computer, with a drop zone for a picture or a pasted screenshot and one hidden-by-default field for a typed or pasted setup key or link (eye toggle, "Check it"). The native camera runs behind a transparent web view and the rest of the interface is hidden while `data-scanning` is set on `<html>` (`scan/ScanOverlay.tsx`; unchanged from the earlier QR scanner). Nothing is stored by the page.
* **Result steps** (`scan/ScanResult.tsx`), one sentence each, in plain words:
  * a one-time code: the issuer, the account, the digits and the period; then "n logins that fit", each row showing *why* ("Same account", "Same website", "Same name") and, when it applies, "Already has this code" or "No room for another code" (such a row cannot be chosen; a login that asks for the master password is marked); the first row is emphasised only when it is the same account. With no match the line says that no login matches the account. Below that **always** a section "Make a new login" (a name field, prefilled from the issuer, and the button *Make login*; "Or make a new login" when there are suggestions) and a collapsed "Add to another login" with a search field that lists the other logins (30 at a time). Choosing a row adds the code at once; a login that asks for the master password opens the usual master-password sheet first.
  * a browser's passkey code: the explanation of §6 in `PASSKEYS.md` (a phone answers it with its own camera; a computer cannot).
  * an authenticator export: "Several accounts from an authenticator app" with "Add them as separate codes".
  * a link: "A link to <host>", nothing saved, "Make a login for <host>".
  * anything else: "Nothing to save from this".
  After a save the footer offers "Scan another"; after a result that saved nothing, "Scan something else".
* **Passkey rows** (`items/PasskeyRows.tsx`). Detail and editor show a group "Passkeys": one row per passkey with the website, the user name and the date it was made, and, in the editor only, "Remove" (with the line that removing it here does not remove it from the website). There is no value, no eye and no copy: a passkey has nothing to show. (`ItemSummary.hasPasskey` is in the contract for a list mark; the list does not use it yet.)
* **Settings > Passkeys** (`settings/PasskeysPage.tsx`, category "Passkeys", shown only where `passkey_provider_status` says `supported`: an Android 14 or newer phone; the preview pretends to be one). Group "Passkeys on this phone": the switch *Offer Hexis for passkeys* (off until turned on; changing it asks for the master password; the page says that the phone's list shows the real app name even when the icon is disguised), the button *Open Android settings* (disabled with "Turn the switch on first" until the switch is on; with the switch on the row says whether Android uses Hexis, and if not, to pick it there, choosing None first when it already shows Hexis), and the switch *Check an app with its website* (default on; says what is asked, that nothing from the vault is sent, and what off means). Group "What stays the same": the rules in plain words (a fingerprint or screen lock each time, the master password to open a locked vault, no way around the app lock, one request to the website for an app, ES256 only).
* **Settings > Autofill** (`settings/AutofillPage.tsx`, 2026-12-11, shown only where `autofill_service_status` says `supported`: Android; the preview pretends to be one). Group "Autofill on this phone": the switch *Fill logins in apps and browsers* (master password), the button *Open Android settings* with a line saying whether Android uses Hexis yet, and the same *Check an app with its website* switch as Passkeys. Group "How it behaves": the rules and limits in plain words. The page looks again when the app returns to the screen, because the choice is made on Android's own screen. The sheet over other apps is native Android (`scripts/android/AutofillActivity.kt`), not part of this design system.
* **Export page** (`tools/ExportView.tsx`): the warning now says that the file holds the private keys of passkeys (Bitwarden JSON only) and that CSV leaves them out.

## 14. Settings > Browsers and the request sheet (Linux, 2026-11-25, D52 to D55)

* **Settings > Browsers** (`settings/BrowsersPage.tsx`, category "Browsers", icon `Globe`, listed only where `bridge_status` says `supported`: a Linux computer; the preview pretends to be one). Three groups. *Passkeys in browsers*: the switch *Use Hexis for passkeys in browsers* (off until turned on; asks for the master password when needed) and any error from opening the socket. *Browsers*: one row per browser that was found (a browser that was never started is not listed), with its state in a sentence ("Connected." / "Not connected yet." / "Connected to an older copy of Hexis. Connect again to fix it.") and *Connect* (key button), *Connect again* or *Disconnect*; a line naming Snap and Flatpak browsers that cannot use Hexis. *The extension*: the two folders, each with a *Copy* button and one sentence on how to load it (Chromium family: developer mode, *Load unpacked*; Firefox: a signed add-on, or a temporary one), shown once Hexis has written them. A fourth block, "What stays the same", says the rules in plain words (each request opens in Hexis and waits; the website's address comes from the browser; the key stays in Hexis; the master password is typed in this window; nothing works while the app lock is closed; ES256 only; Hexis must be open).
* **The request sheet** (`bridge/BridgeHost.tsx`, a `dialog` sheet, level 2, `Fingerprint` icon; a bottom sheet on a phone-width window). The **website is the title** (Fraunces, large, break-all): the one thing to check. Under it one sentence ("wants to sign you in." / "wants to save a passkey for ana@example.com.") and, for a page that is not an https website, a quiet line with a warning icon ("A page on this computer, not a website. Port 3000."). Sign in: the passkeys that fit, as radio rows (the account first, the login under it, a key icon when the login asks for the master password; the first is chosen). Save: "Save it on" with the logins that fit (with the reason, "Already has a passkey for this website" and "No room for another passkey" where it applies), **"Create a new login"** always, and "Choose another login". The master-password field appears only when it is needed (the website requires verification, the login asks for it) and takes the focus. A line at the bottom counts down the last 30 seconds. Footer: *Cancel* (ghost), *Use another way*, and the key button *Sign in* / *Save passkey*, which waits 700 ms after the sheet appears and for a password when one is needed. Esc and the backdrop cancel. Only the master password's own error shows ("That master password is not right."), with the field's shake.
* **Over the lock screen** a request is a **note, not a sheet** (`role="status"`, top of the window): "<website> wants to sign you in with a passkey. Unlock Hexis to answer." with *Use another way* and *Cancel*. The lock screen stays usable and is the only way to unlock; after unlocking the note becomes the sheet.

## 15. Calmer screens and fewer steps (2026-12-11)

* **Rows show what a thing is; the ••• menu holds what can be done to it** (`ui/MoreMenu.tsx`, labelled "More actions for <name>"): accounts, files, backups. The destructive entry is last, red, under its own line, and still asks what it asked before. Delete is never a button in a list.
* **Add another …** is a small text link (`AddLink` in `ui/Button.tsx`), never a button that competes with the fields. A remove bin shows beside a website only when there are two or more.
* **Find anything** (`shell/CommandPalette.tsx`, `Ctrl/Cmd K`): items and commands in one box over any screen of an open vault. `Enter` copies the password (or the type's first quick copy), `Shift+Enter` the username, `Ctrl+Enter` opens the website. `/` still goes to the list's search box, where `Enter` does the same for the chosen result.
* **A phone's rows have a copy button**, one tap, under the same re-prompt rules as the item menu.
* **A new login names itself** from the website as it is typed or pasted, until the person types a title of their own. *Generate* fills the password box in one press.
* **Import by dropping a file on the window** (desktop). The core takes the path and the page gets the same handle the file dialog would give; nothing happens while the app or the vault is locked.
* **Not backed up yet** (`items/BackupReminder.tsx`): above the list of All items, for a vault that holds something and has no backup; never for the demo vault. It can be put away until the app is next started.

**Not verified.** A real WebKitGTK window or an Android phone, including a real drag from a file manager onto the window.

## The website's colours

The website, the promo video and the social preview use a violet palette of their own (`site/site.css`); the app keeps the colours above.
Dark: background `#16151f`, card `#201e2d`, line `#35324a`, text `#f4f3fa`, quiet text `#a39ec0`, accent `#6d4aff` (filled, white text) and `#a792ff` (links).
Light follows the system and uses the same violet.


## 16. A compact top and bottom (2026-12-12)

* **Nothing but the content scrolls.** The shell is a `100dvh` column: the top bar, the content scroller and the bottom bar. `Page` (`shell/Page.tsx`) is the frame every page uses: on a phone an `AppBar` (title, optional count, a back arrow when it has one, the account buttons) plus its own `overflow-y-auto` scroller; on a computer a plain header. `DetailFrame` does the same for a detail page on a phone (back arrow, Edit and the ⋯ menu in the bar). The bottom navigation is a flex child, not `fixed`, and the safe-area insets are in the bars' padding. There are no `pb-28` hacks: the list and Codes leave `pb-20` for the add button only.
* **Glass bars.** `glass-top`, `glass-bottom` and `glass-active` in `base.css`: a lit surface with a one-pixel inner highlight and a soft shadow. The two bars and the active tab pill share them, so the top and the bottom match in dark and light. The icons on the bar are plain; nothing inside it is glossy.
* **Three tabs.** Vault, Codes, Generator. Settings is in the account menu. The Settings page on a phone is a list in grouped cards (Protection, Vault, Filling and passkeys, This device, More), each row 44 px with a short value on the right.
* **Denser tools.** The generator fits one screen on a 360 px phone (mode, result and Generate another, a one-row length slider, two-column switches). The list header is a title, a count and the account buttons, then one search row with Sort and Filters beside it. Touch targets are 44 px (buttons, icon buttons, inputs 44, segmented controls 40).
