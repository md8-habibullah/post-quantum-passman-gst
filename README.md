<p align="center">
  <img src="assets/app-icon.png" width="112" height="112" alt="Hexis app icon: two pillars joined by a crossbar">
</p>

<h1 align="center">Hexis</h1>

<p align="center"><strong>A zero-knowledge, post-quantum password manager &amp; 2FA vault that syncs directly to your own S3, WebDAV, or local storage.</strong></p>

<p align="center">
  <a href="https://github.com/md8-habibullah/post-quantum-passman-gst/releases/latest"><img src="https://img.shields.io/github/v/release/md8-habibullah/post-quantum-passman-gst?label=latest%20release&color=6d4aff" alt="Latest release"></a>
  <a href="#10-second-install"><img src="https://img.shields.io/badge/platforms-Linux%20%26%20Android-6d4aff" alt="Platforms: Linux and Android"></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-MIT-6d4aff" alt="MIT License"></a>
  <a href="#security-architecture"><img src="https://img.shields.io/badge/built%20with-Rust%20%2B%20Tauri%20v2-6d4aff" alt="Built with Rust and Tauri v2"></a>
  <a href="https://md8-habibullah.github.io/post-quantum-passman-gst/"><img src="https://img.shields.io/badge/website-live-6d4aff" alt="Live website"></a>
</p>

<p align="center">
  <a href="https://md8-habibullah.github.io/post-quantum-passman-gst/#demo"><strong>Live Website &amp; Interactive Demo</strong></a> •
  <a href="#10-second-install"><strong>10-Second Install</strong></a> •
  <a href="#screenshots"><strong>Screenshots</strong></a> •
  <a href="#security-architecture"><strong>Security Architecture</strong></a>
</p>

<p align="center">
  <img src="assets/media/hexis-demo.gif" width="860" alt="Hexis unlocking, searching for a login, copying its password and one-time code, then backing up to S3, Nextcloud and a USB drive">
</p>

## 10-Second Install

**Linux** (any 64-bit distribution):

```sh
curl -fsS https://md8-habibullah.github.io/post-quantum-passman-gst/install.sh | sh
```

Prefer a file? Get the [`.deb`, `.rpm`, `.AppImage` or `.tar.gz` from the latest release](https://github.com/md8-habibullah/post-quantum-passman-gst/releases/latest).

**Android** (9 or newer, 64-bit ARM): [**download the signed APK**](https://md8-habibullah.github.io/post-quantum-passman-gst/download/apk/) and open it on your phone. Or fetch and check it from Termux or a computer:

```sh
curl -fsS https://md8-habibullah.github.io/post-quantum-passman-gst/install.sh | sh -s -- --apk
adb install hexis-*-android-arm64.apk   # from a computer, with USB debugging on
```

## Why Hexis

- **Own your cloud.** Sync straight to your S3 bucket, Nextcloud (WebDAV) or a folder, several at once. No account, no server of ours.
- **Post-quantum ready.** ML-KEM-1024 + X25519, Argon2id and XChaCha20-Poly1305, in a memory-safe Rust core.
- **100% offline-first.** Everything works with no network at all. Changes wait on your device and sync when you are back online.
- **Passkeys & autofill.** In Linux browsers through the Hexis extension, and in Android apps and browsers. Nothing fills until you confirm.
- **2FA, SSH keys & encrypted drive.** Live one-time codes, SSH keys, cards and notes, plus encrypted files up to 50 MB.
- **Panic gate & duress protection.** A decoy maths screen, a panic code that wipes the app, and disguises for its icon and name.

## Screenshots

<table>
  <tr>
    <td width="50%" valign="top">
      <img src="assets/media/vault-desktop.png" alt="The Hexis vault on Linux with a GitHub login open and its one-time code counting down">
      <p align="center">Your vault on Linux, with live 2FA codes.</p>
    </td>
    <td width="50%" valign="top">
      <img src="assets/media/autofill-demo.gif" alt="A sign-in page in the browser being filled after the login is approved in Hexis">
      <p align="center">Browser autofill, approved inside Hexis.</p>
    </td>
  </tr>
  <tr>
    <td width="50%" valign="top">
      <img src="assets/media/s3-multi-sync.png" alt="The Backup page with an S3 bucket, a Nextcloud folder and a USB drive, all up to date">
      <p align="center">One vault mirrored to S3, Nextcloud and a USB drive.</p>
    </td>
    <td width="50%" valign="top">
      <img src="assets/media/android-vault.png" alt="The Hexis list of logins and one login's details in the phone layout">
      <p align="center">The phone layout, as used on Android.</p>
    </td>
  </tr>
</table>

## Security Architecture

Everything is encrypted on your device before it is saved or synced. Your storage only ever receives ciphertext, plus the object names, sizes and times any storage can see. The interface never sees a key.

```
master password
      │  Argon2id
      ▼
your private keys        ML-KEM-1024 + X25519
      │  unwrap
      ▼
vault key
      │  HKDF-SHA512
      ▼
one key per item         XChaCha20-Poly1305 seals it
      │
      ▼
your storage             receives only ciphertext
```

> **v1.1.0 — not yet independently audited.** Keep a separate copy of anything you cannot lose.

<details>
<summary><strong>Cryptography and wire formats</strong></summary>

| Job | Choice |
|---|---|
| Password key | Argon2id, 64 MiB, 4 passes, 4 lanes by default; 32-byte random salt; the password is NFKC-normalised first |
| Vault key wrap | Hybrid ML-KEM-1024 + X25519, combined with HKDF-SHA512: it stays secret if either one holds |
| Per-object keys | HKDF-SHA512 from the vault key, with a separate label for items, versions, attachments and settings |
| Encryption | XChaCha20-Poly1305 with a fresh random 24-byte nonce every time |

Every encrypted object has the same layout, and the header is authenticated with the contents:

```
"PMV1" (4 bytes) | header length (u32, big-endian) | header (JSON) | nonce (24 bytes) | ciphertext + tag (16 bytes)

{"v":1,"kem":"ML-KEM-1024+X25519","kdf":"Argon2id","aead":"XChaCha20-Poly1305","itemId":"…","version":1,"timestamp":…}
```

An honest note: against someone who steals a copy of your vault, the master password is what protects it. The hybrid key wrap does not make a weak password stronger.

Key hierarchy, formats and test vectors: [crypto specification](https://md8-habibullah.github.io/post-quantum-passman-gst/docs/crypto-spec/).

</details>

<details>
<summary><strong>What it protects against, and what it does not</strong></summary>

**Protects against:** theft of a locked device, a copied data folder, a copied or hostile backup, "harvest now, decrypt later" attackers with a future quantum computer, shoulder-surfing (secrets stay hidden until you reveal them) and a forgotten unlocked app (it locks itself).

**Does not protect against:** malware or a debugger on an *unlocked* device, a weak master password, a storage provider that rolls objects back to older versions (partly mitigated) and analysis of your traffic patterns.

The panic gate is a privacy screen, not a second layer of encryption: a copied data folder resets its attempt counter, and a wipe cannot be proven on an SSD. The master password is always needed to open a vault.

Full text: [architecture and threat model](https://md8-habibullah.github.io/post-quantum-passman-gst/docs/architecture/). To report a vulnerability, read [SECURITY.md](SECURITY.md).

</details>

<details>
<summary><strong>Network use and privacy switches</strong></summary>

Hexis's own code has no accounts, analytics, telemetry, crash reports or update checks. These are all the things that can reach the internet:

| What | Why | How to switch it off |
|---|---|---|
| Your own S3 or WebDAV | Backup and sync, only on unlock, after a change, when you leave the app and when you come back online | Don't add a backup, or remove it |
| Time check (`google.com`, `cloudflare.com`, `aws.amazon.com`) | So that changing the device clock cannot shorten a lock wait. Nothing of yours is sent | Settings, Date and time |
| Website icons (favicons) | Each site you have a login for is asked for its icon, so those sites learn your IP address | Settings, Vault list |
| App website check (Android) | Only with passkeys or autofill on: asks a website whether an app really is its own | "Check an app with its website", under Passkeys and under Autofill |
| Google ML Kit QR scanner (Android) | Reads a 2FA code with the camera. Google says ML Kit may send usage metrics to Google | Don't use the camera scanner; type the setup key. Linux builds don't include it |

Details: [PRIVACY.md](PRIVACY.md).

</details>

<details>
<summary><strong>Sync: how it works, and what is tested</strong></summary>

- One **master** that your other devices sync from, and any number of **mirrors** that receive every change.
- S3-compatible storage (Amazon S3, Cloudflare R2, Backblaze B2, Wasabi, MinIO and others), WebDAV (Nextcloud, ownCloud, many NAS boxes) or a folder on a computer. Folders are not available on Android.
- A device never overwrites remote changes it has not seen. Items edited on two devices are merged field by field, and both earlier states stay in the history.
- Restore anywhere: point a fresh install at a backup and enter your master password.

**Not verified yet:** the S3 side is tested against Hexis's own test server and the Versity S3 Gateway, not against real AWS, Cloudflare, Backblaze, Wasabi or MinIO accounts. WebDAV has only met Hexis's own test server, not a real Nextcloud or NAS. A folder cannot refuse a stale write, so use a shared folder from one device at a time.

More: [storage and sync](https://md8-habibullah.github.io/post-quantum-passman-gst/docs/storage-and-sync/).

</details>

<details>
<summary><strong>Passkeys and autofill: setup and limits</strong></summary>

- **Linux browsers:** switch it on in Settings, Browsers, and load the Hexis extension. Press the Hexis button on a sign-in page (or Alt+Shift+H), then Fill in Hexis. Chromium-family browsers load the extension unpacked. A release Firefox needs it signed, which is not done yet, so Firefox loads it as a temporary add-on.
- **Android:** passkeys need Android 14 or later. So far autofill and passkeys have been tried on one Android 16 phone, in Brave.
- Only logins saved for that website are offered, nothing is submitted for you, and a passkey's private key never leaves the Rust core.

</details>

<details>
<summary><strong>Import, export, update and remove</strong></summary>

**Import** about 25 formats, recognised by content, with a preview first: KeePass, Bitwarden, Proton Pass, 1Password, LastPass, Dashlane, NordPass, Enpass, browser password CSVs, Aegis, 2FAS, Google Authenticator and any other CSV.

**Export** an encrypted archive, or a readable Bitwarden-compatible JSON or CSV copy (not encrypted; delete it after use).

**Update or remove** with the installer. An update never touches your vaults. `--uninstall` removes Hexis *and* its data, after you type `REMOVE`; add `--keep-data` to keep your vaults.

```sh
curl -fsS https://md8-habibullah.github.io/post-quantum-passman-gst/install.sh | sh -s -- --update
curl -fsS https://md8-habibullah.github.io/post-quantum-passman-gst/install.sh | sh -s -- --uninstall
```

**Check a download:** `sha256sum -c SHA256SUMS --ignore-missing`. Package repositories and every option are on the [download page](https://md8-habibullah.github.io/post-quantum-passman-gst/download/). Windows, macOS and iOS are not supported.

</details>

## Run it from source

```sh
npm install
npm run tauri dev       # the app; system libraries are listed in the build guide
npm run dev             # the interface only, in a browser, with a pretend backend
scripts/verify_all.sh   # every check CI runs
```

The [build guide](https://md8-habibullah.github.io/post-quantum-passman-gst/docs/build-targets/) covers system packages, Linux bundles and the Android toolchain. The screenshots, GIFs and video on this page are captured from the real app by the scripts in [`scripts/media/`](scripts/media/).

## Contributing and license

Bug reports, fixes and docs are welcome: read [CONTRIBUTING.md](CONTRIBUTING.md) and the [Code of Conduct](CODE_OF_CONDUCT.md). Security problems go through [SECURITY.md](SECURITY.md), never a public issue.

[MIT licensed](LICENSE). Third-party crates and packages keep their own licences; the passphrase word list is the EFF long wordlist, [CC BY 3.0 US](src/lib/words.NOTICE.md).
