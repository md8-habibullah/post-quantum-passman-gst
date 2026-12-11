# Autofill: what it does and the rules that keep it safe

Autofill puts a saved username and password into a sign-in page. The main danger is giving a password to the wrong
website. This file is the design; the code and its tests must keep every rule here.

§1 to §6 are browsers on Linux (built first); §7 is Android (its design was written before its code).

## 1. What the person does (browser on Linux)

1. On a sign-in page, press the **Hexis** button in the browser's toolbar (or `Alt+Shift+H`).
2. The Hexis window comes forward and names the website. Press **Fill**.
3. The username and password appear in the page. Nothing is submitted.

Step 2 is deliberate. Any program of the same user can open the app's browser socket, so a password must never leave
Hexis on the strength of a message alone. It leaves only after a click in Hexis's own window, the same rule passkeys
follow (`PASSKEYS.md` §10).

## 2. Rules

| Danger | Rule |
|---|---|
| A fake or look-alike website | Only logins **saved for this address** are offered (§3). There is no "pick any other login". |
| The page lies about its address | The address comes from the browser (the tab), never from the page. |
| The page asks by itself | A page cannot ask. Only the toolbar button and its shortcut start a fill; the script that runs in pages carries passkey requests only. |
| The page moves while you decide | The script that fills checks the page's origin again, inside the page, and does nothing if it changed. |
| Another program opens the socket | It gets nothing without a click in Hexis, not even whether a login exists. The request says to cancel if you did not press the button. |
| A shortcut or click meant for something else | The Fill button ignores the first 700 ms and is never focused for you. |
| Filling the wrong box | Only boxes that can be seen. Never a "new password" box. A form with two or more password boxes and no "current password" mark is a sign-up form and is left alone. |
| Sign-in boxes inside a frame | Only the top page is filled. |
| Locked vault, PIN, "ask again" logins | The same rules as inside the app: unlock first; the master password for a login that asks for it and for every login while the vault is open with the PIN. |
| The password lying around | The extension has no storage permission and keeps nothing. |
| Someone who only wanted passkeys | Autofill has its own switch, **off** until it is turned on (Settings > Browsers). |
| A page without encryption | `https` only (`http` only for `localhost`). |

The core checks the website match twice: when it lists the logins and again when it releases the password.

## 3. Which logins belong to a page

A saved address counts only if it is `http`, `https` or has no scheme, has no `user@` part, and its host is made of
letters, digits, `-` and `.`.

* **This website**: the same host (a leading `www.` is ignored) and the same port. The first one is selected.
* **Same site, other address**: the same registrable domain by the Public Suffix List (`login.example.com` and
  `example.com`). Shown with the address it was saved for, and **not selected**: it takes an extra, deliberate pick.
* Names many unrelated owners share (`github.io`, `co.uk`) never make two hosts the same site.
* IP addresses, `localhost` and names without a dot must match exactly, port included.
* A login saved with `https://` is never offered to an `http` page.
* Archived and deleted logins are never offered.

## 4. Messages

Same socket and framing as passkeys (`PASSKEYS.md` §10).

```
request  {"v":1,"id":…,"op":"fill","origin":"https://example.com","timeoutMs":60000}
filled   {"v":1,"id":…,"ok":true,"username":"…","password":"…"}      (either may be absent)
refused  {"v":1,"id":…,"ok":false,"code":"fallback"|"cancelled"|"timeout"|"error","reason":…}
```

## 5. What this does not protect against

* A program running as you can fake a request. If you press Fill for it, it gets that one password. (Such a program
  can already read your clipboard and your screen.)
* A real website that has been broken into, or a script it loads, can read what is filled, as it can read typing.
* A saved address written with non-Latin letters does not match (it fails safely). Save the `xn--` form.
* Not filled: sign-in boxes inside frames or closed shadow roots, and one-time code boxes.

## 6. Where it is, and how it is checked

| Part | File |
|---|---|
| Which addresses belong to a page | `src-tauri/src/autofill.rs` (unit tests with hostile addresses) |
| Listing and releasing under the password rules | `storage/vault_autofill.rs`, `storage/session_autofill.rs` |
| The queue, the switch, the answer | `src-tauri/src/bridge/` (`fill_tests.rs`) |
| The sheet and the switch in the window | `src/components/bridge/FillSheet.tsx`, `settings/BrowsersPage.tsx` |
| The button, the panel, the filling | `extension/src/` (`background.js`, `popup.js`, `fill.js`; `extension/tests`) |
| The whole chain | `e2e/real-fill.mjs` (Chromium), `e2e/real-bridge-firefox.mjs` (Firefox) |

**Not verified:** a real desktop window, including whether the compositor (Hyprland) lets Hexis come to the front;
Brave, Chrome, Edge and Vivaldi (Chromium and Firefox were tried); real websites (made-up sign-in pages were used);
the `Alt+Shift+H` shortcut; a signed Firefox add-on or a store build.

## 7. Android

Android 9 and later (the app's own minimum). Hexis is an `AutofillService`. The phone shows apps' screens to it as a
tree of boxes; it does not prove which website a box belongs to, so the rules below are stricter than on Linux.

### What the person does

1. Once: turn autofill on in Hexis's settings, then choose Hexis as the phone's autofill service (the button there
   opens that screen). Chrome and Brave also need "Autofill using another service" in the browser's own settings.
2. On a sign-in screen, tap a box, then **Fill with Hexis**.
3. A Hexis sheet opens. Unlock if asked, then tap the login. The boxes are filled. Nothing is submitted.

### Rules

| Danger | Rule |
|---|---|
| An app claims to show a website | A web address is believed only from a browser on the trusted list (`assets/passkey/privileged_apps.json`), checked by package **and** signing certificate. From any other app it is ignored. |
| An ordinary app asks for a website's password | The website itself must name the app in `/.well-known/assetlinks.json` (`delegate_permission/common.get_login_creds`). Which website to ask comes from the app's package name and from `androidapp://<package>` lines on logins. Those only choose whom to ask; they never grant anything. Turned off by "Check an app with its website". |
| A box from another site, hidden in the page | Only boxes with the same web address as the **tapped** box are filled. |
| A box in another site's frame | Nothing is filled when the browser shows that the frame and the page are different sites. |
| A page without encryption | Nothing is filled on `http`. |
| An app finding out whether you have an account | The suggestion says only "Fill with Hexis". The vault is not read until you tap it. |
| Locked vault, PIN, "ask again" logins, the app lock | The same as the passkey sheet. |
| Screenshots, windows drawn on top | The sheet blocks both, like the passkey sheet. |
| A tap meant for something else | A login in the sheet ignores the first 700 ms. |
| Sign-up forms | The same rule as in browsers: two password boxes and no "current password" mark means nothing is filled. |
| Saving what is typed | Hexis never offers to save from the screen. |
| Someone who did not ask for autofill | The service is switched off in the app until its own switch is turned on. |

The core, not the Android code, decides which boxes, which website and which logins (`provider/screen.rs`), and checks
again when it releases the password. The Android code only describes the screen.

### What it does not protect against, or cannot do

* Some browsers (Brave among them, per the [AutoFail study](https://www.usenix.org/system/files/usenixsecurity26-lamarca.pdf))
  do not say that a box sits inside another site's frame. There, a bad frame on a good page could receive the good
  page's login if you tap into it and choose to fill.
* Samsung Internet gives no address for the boxes: nothing is filled there.
* Which box was tapped comes from the system (Android 10 and later). On Android 9 it rests on the box's own "focused"
  mark, which a browser's page may not set: nothing is offered there then.
* Browsers do not send the port, so a login saved with a special port is "same site, other address".
* An app whose website does not publish the list gets nothing.
* No suggestions inside the keyboard's bar (the drop-down only), and no saving of new logins.
* The username and password pass through Android's autofill system. That is how Android autofill works.
* The suggestion says "Hexis" even when the app's icon and name are disguised.
* To read the certificate of the app on screen, Hexis declares that it may see apps with a launcher icon
  (`<queries>`; not a permission). An app without an icon gets nothing.

### Messages (the core's JSON interface)

```
autofillLook {screen}                             {offer, usernameField, passwordField}   (reads no vault)
autofillList {screen}                             {site, app, matches[]}                  (no secrets)
autofillFill {screen, itemId, slot, host?, password?}  {usernameField, passwordField, username?, password?}
screen = {package, certSha256, fields[{hints, inputType, htmlType, autocomplete, names, web[{scheme, domain}], focused}]}
```

### Where it is, and how it is checked

| Part | File |
|---|---|
| Which boxes, which website, which browser | `src-tauri/src/provider/screen.rs` (tests with the study's hostile cases) |
| Listing and releasing, the website's word for an app | `src-tauri/src/provider/mod.rs` (`fill_tests.rs`) |
| Describing the screen, the suggestion, the sheet | `scripts/android/HexisAutofillService.kt`, `AutofillActivity.kt`, `HexisSheet.kt` |
| The switch | `commands/autofill_service.rs`, `ProviderPlugin.kt`, `settings/AutofillPage.tsx` |
| Manifest entries, and the rule that allows this one more service | `scripts/android_patch_manifest.py`, `scripts/check_no_notifications.py` |

**Seen on a phone** (2026-12-11, Android 16, Brave, a public test sign-in page): the suggestion, the sheet, unlocking it with
the master password, and both boxes filled, with the app open and after it was closed. A screenshot of the sheet is black.

**Not verified:** Chrome and other browsers, apps (the website's word for them), frames, Android 9, a release (R8) build.
