# Privacy

Short version: **Hexis's own code collects nothing.** There is no account, no server of ours, no analytics, no
telemetry, no crash reporting and no update check. What you store stays on your device, encrypted, unless you choose
to back it up to storage you control. **One exception on Android:** the optional QR scanner uses Google's ML Kit
library, which Google documents as able to send technical usage metrics (see "Android permissions" below).

## The app

* **Your vault** is a file on your device. Every item is encrypted on the device before it is written; the master
  password and keys exist only in memory while the vault is unlocked.
* **Your last password generator settings** (the length and which character types) are kept inside the encrypted vault, so they
  are in your backups and follow the vault to your other devices. The generated passwords themselves are never stored.
* **An icon you give an item** is encrypted as part of that item. It is redrawn small on your device first, which also drops
  what a photo carries with it.
* **Your account picture**, if you give an account one, is kept inside the encrypted vault, so it is in your backups and follows the
  vault to your other devices. It is resized on your device first, which also drops what a photo carries with it (such as where it was taken).
* **Not encrypted, next to the vaults:** the list of account names, a copy of each account's picture (so the login screen can show it), the app lock's settings and hashes, the icon and name you chose
  for the disguise, and `device.json` (your time zone, your colour theme, how long a copied secret stays on the clipboard, whether the
  first-run welcome was seen, the time-check and website-icon switches, whether Settings are frozen and the id of the demo vault). None of them holds an item, a key or a password.
  Erasing everything removes all of them except `device.json`'s settings, so that an erased app can open without asking again.
* **No cache, no cookies, no stored page data.** The app's window runs without a persistent profile: it keeps no cookies, no cache and
  no local storage on disk, and the screen itself stores nothing in the window (your theme and the clipboard time are in `device.json`).
  Versions up to 0.2.0 let the window keep a few such files in the data folder; this version removes them when it starts and when you erase.
* **Removing Hexis completely.** **Settings > Security > Remove Hexis from this device** (three confirmations and a sum, then it works
  without asking again) destroys every vault on the device and the app lock (each file is overwritten with zeros before it is deleted), then deletes
  the settings and the window's leftovers, makes nothing new and closes the app. After that you uninstall it like any other program. The
  installer's `--uninstall` does the same clean-up for the files (without overwriting them) and then removes the program. Removing the
  program with a package manager alone (`apt remove`, `dnf remove`, `pacman -R`) leaves your data: by the rules of every distribution a
  package never touches your home folder. **What a removal cannot do:** a deleted or overwritten file can survive on an SSD or in a
  file-system journal until the space is reused; your backups are not touched and stay until you delete them yourself, with
  your storage provider or, for a backup kept in a folder (which may well be on this computer), in that folder; other accounts on the same computer keep their own data; and files you exported or copied somewhere yourself
  are yours to delete. Hexis never touches system-wide folders, such as a font cache or your desktop's recent-files list.
* **Android.** Android's automatic backup (to your Google account, or to a new phone) is switched off for Hexis, so a vault cannot be
  restored behind your back after a reinstall. Uninstalling the app removes its private data folder.
* **Network.** Four things can reach the internet (the third only on an Android phone where you switched passkeys or autofill on). (1) **Your own backup targets** (S3-compatible storage or a WebDAV server), only when you add one, and then only
  that address, over HTTPS (plain HTTP is accepted for the loopback address only, for testing). What leaves the device is
  ciphertext plus the object names, sizes and timestamps the storage provider sees by nature. A WebDAV server also gets the user
  name and password you typed for it with every request, which is how WebDAV signs in; use an app password where the server offers
  one. A backup kept in a folder makes no connection of its own: if that folder is on a network share, or another program copies it
  somewhere, that traffic is theirs. Sync runs on four triggers only: unlock, a saved change, leaving or backgrounding the app, and
  the device coming back online. There are no timers and no background services.
  (2) **The time check**, on by default and switchable in Settings, Date and time. To keep the waits after wrong passcodes
  honest when someone changes the device date, the app sends a `HEAD` request to `google.com`, `cloudflare.com` and
  `aws.amazon.com` and reads the `Date` header of the reply: at most once every six hours after a good check, and again
  after the device restarts. Nothing of yours is sent; those sites see your IP address and the request, as with any website.
  Switched off, no such request is made, and after a restart a wait is judged by the device clock.
  (3) **The app website check** (Android only, only after you switched on passkeys or autofill, and only when a *native
  app*, not a browser, is involved). Hexis asks a website for `https://<the website>/.well-known/assetlinks.json` to see
  whether the website says that app is its own. For a passkey it is that passkey's website, asked after you chose it. For
  autofill it is asked after you tap "Fill with Hexis" in an app: the website the app's package name points to, and the
  websites of logins you saved with `androidapp://<the app>`, at most four hosts (each also tried under its main domain), and again when
  you choose a login. Each is a plain `GET` with no cookies and no identifying headers, a 2 second and 64 KB limit, no
  redirects, only to a name that can be a public website, and the answer is kept in memory only. The website sees your IP
  address and that someone asked for that file; nothing from your vault is sent. It can be switched off ("Check an app with
  its website", under Passkeys and under Autofill); then apps get nothing and no request is made. Browsers cause no such
  request.
  (4) **Website icons**, on by default and switchable in Settings, Vault list. To show a login with its website's icon, Hexis
  asks that website for it (`https://<the website>/favicon.ico`, then a few usual places on the same domain) when the login
  first comes on screen. It is a plain `GET` over HTTPS with no cookies, nothing from your vault and nothing that names Hexis,
  never to an address on your own machine or network, and no icon service sits in between. **What this reveals:** each such
  website sees your IP address and that its icon was asked for, and your network or DNS provider can see which names were
  looked up, much as if you had visited them. Icons are kept encrypted inside the vault on each device (they are not uploaded
  to your backups), so a site is normally asked once; one that had no icon is asked again after a week. If you would rather
  nobody learns which sites you have accounts on, switch it off: then no such request is made.
* **Links** in your items open in your default browser only when you click them, and only `http` and `https` links.
* **Clipboard.** Copied passwords and codes are cleared after 15, 30 or 60 seconds (your choice), when Hexis closes and
  when the device is erased. Something you copied yourself in the meantime is left alone. Each such copy also carries the
  system's "do not keep this" mark, which clipboard history tools are asked to respect. **What this cannot do:** a program
  that reads the clipboard while the secret is on it has it; a history tool that ignores the mark keeps its own copy; and
  if Hexis is killed, nothing clears it (on Linux the copied value normally disappears with the program anyway). On Android
  the timer can be late while the app is in the background.
* **Your account PIN, when your device has a secure key store.** The PIN itself is never written down; a short check value of it
  is kept next to the account name. When you set a PIN, Hexis also makes a random secret and keeps it **only** in the key store of
  this device (the system keyring on Linux, the Android Keystore on a phone), and writes your vault key, locked under the PIN and
  that secret, to a file in the account's own folder on this device. That is what lets the PIN open the account after Hexis was
  closed. Neither the file nor the secret is ever sent anywhere, put in a backup or an export, or copied by sync. Five wrong PINs,
  **Log out**, removing the PIN or the account, or erasing the device delete both. Without a key store the PIN only works
  while Hexis stays open. A PIN is a weaker door than your master password: whoever can use your unlocked computer can read the key store, and
  the limit on wrong tries is kept by Hexis, not by hardware. A vault opened with the PIN is limited: secrets, exports and
  backup settings still ask for the master password.
* **Memory.** While a vault is open, its keys are in the memory of your device. With a PIN, Lock hides the vault but keeps
  the key in memory until the lock timer ends. On Linux the installed app asks the system to take no copy of its memory
  after a crash. A program running with your rights or an administrator's may still be able to read the memory of the
  running app.
* **Passkeys.** A passkey you save lives inside the encrypted vault like a password (private key included), so it is in your
  backups and follows the vault to your other devices. Its private key never leaves Hexis's core: a website gets only the signed
  answer. Android's own passkey list shows the real app name "Hexis" even when you disguised the app. The list of apps Android
  treats as browsers (a copy of Google's list, dated 2026-11-25) is inside the app and is not fetched at run time. A readable
  Bitwarden export writes passkeys with their private keys, so it is as sensitive as the vault itself.
* **Browsers on Linux** (Settings > Browsers, off until you turn it on). Hexis listens on a private socket in your own runtime folder (`$XDG_RUNTIME_DIR/hexis/`, closed to other users) and nowhere on the network. A browser extension you load yourself tells Hexis which website asks for a passkey and what it asked; Hexis opens it in its own window and answers only after you click. The extension's permissions are to start Hexis's helper and, for autofill, to use the one tab whose toolbar button you press; its passkey scripts run on https pages and `localhost`; it sends nothing to anyone else and stores nothing. Hexis writes the extension's files into its data folder and one small manifest per browser you connect into that browser's own folder; *Disconnect* and *Remove Hexis from this device* take them away. A web page can learn that the switch is on (a page may ask whether a platform authenticator exists, and Hexis answers yes only when the switch is on).
* **Autofill** (Settings > Browsers > Fill passwords from the browser, off until you turn it on). When you press the Hexis button, the extension tells Hexis the address of that tab. Hexis shows the logins saved for it, and only after you press Fill does that one username and password go to the browser and into the page. From then on the page has them, as if you had typed them: the website, and any script it loads, can read them.
* **Autofill on Android** (Settings > Autofill, off until you turn it on, and Android must be told to use Hexis). When you
  tap a sign-in box, Android shows Hexis what is on the screen: which app, and its boxes. Hexis uses it to decide whether to
  offer "Fill with Hexis" and keeps nothing of it. Only after you tap that, and choose a login, do that username and password
  go to Android, which types them into the boxes. Hexis never saves what you type. So that Hexis can check which app is
  asking, the app is allowed to see other apps that have an icon on your phone (it reads the signing certificate of the one
  on screen; it makes no list and sends nothing).
* **Files you import or export** are read or written only where you point the app. A readable (unencrypted) export is
  written with owner-only permissions after you re-enter the master password; delete it when you are done.
* **No tracking identifiers.** The app generates none and sends none.

### Android permissions and the QR scanner

The Android app asks for only what its features need. It declares no notification permission, no foreground
service and no vibration permission (a build check and the manifest patch enforce this). It does declare two
`<service>` entries, which only Android itself can start, while you are signing in: the passkey provider and the
autofill service. Each is switched off in the manifest until you turn it on in Settings, needs a permission only the
system holds, and does nothing by itself (neither is a foreground or background service, and the build check allows
only these two in only that shape). It also declares that it may see apps that have an icon on your phone (a
`<queries>` entry, not a permission), for autofill.

* `INTERNET` and `ACCESS_NETWORK_STATE`: to reach the backup endpoint you configure and, unless you switch it off, the time check.
* `CAMERA` (asked at the moment you scan with the camera button in the app): to read an `otpauth://` QR code. Scanning is optional; you can type the setup key. The camera is not required to install the app.
* `USE_BIOMETRIC` and `USE_FINGERPRINT`: the optional fingerprint for the Stage 1 gate. It never opens a vault; the master password always does.
* The screen is protected from screenshots and the recent-apps preview while a decrypted file is open.

**Google ML Kit.** The QR scanner is the Tauri barcode-scanner plugin, which relies on Google's ML Kit barcode library
through Google Play services. Google documents that ML Kit may send technical usage and performance metrics to Google,
and the APK contains Google's data-transport components for that. Hexis's own code never receives or sends that
traffic, and it has **not been measured** what the library sends or when. If that matters to you, do not use the
scanner (type the setup key instead), or use the Linux builds, which do not include it. Replacing the scanner with
one that never leaves the device is an open task (see `ai-docs/CHANGELOG_AND_STATE.md`).

The exact list in a given build is the merged manifest of that build; the release notes of each version state it.

## The one-line installer

`install.sh` (the command on the Download page) is a script you run once, not part of the app. It sends ordinary HTTPS
requests, with nothing from your machine in them beyond what any download reveals (your address, the file asked for):
to the project site for the script, the signing key and the package-repository files, and to `github.com` for release
files and their `SHA256SUMS` when it downloads directly. It reads `/etc/os-release` and checks which tools exist on your
machine to choose a package, and it does not send that anywhere. It sets nothing up that phones home. Read it before
you run it: it is one plain shell file, shown on the site at `/download/install-script/`.

## The project website and repository

The project site is static pages hosted by GitHub Pages. It sets no cookies, loads no third-party scripts, fonts or
images, and has no analytics. Its one script is its own: it runs the pretend vault on the home page (made-up values only),
the install tabs and the copy buttons, stores nothing and sends nothing. A copy button puts that command on your clipboard
when you press it; the pretend vault never touches your clipboard. GitHub, as the host, keeps its own server logs under
[GitHub's privacy statement](https://docs.github.com/en/site-policy/privacy-policies/github-general-privacy-statement).

## If you report a bug

Issues are public. Never paste real passwords, vault files, one-time-code seeds or exports into an issue; use a
throw-away vault with made-up data.

## Changes

If this ever changes (for example an opt-in feature that contacts a server), this file changes first and the release
notes say so.
