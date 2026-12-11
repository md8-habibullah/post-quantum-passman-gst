#!/usr/bin/env python3
"""Write the GitHub release description for one version (Markdown, on stdout). Standard library only.

    python3 scripts/release_notes.py --version 0.1.0 --repo owner/name --site https://owner.github.io/name \\
        [--sums files/SHA256SUMS] [--changelog CHANGELOG.md] [--nightly-of SHA]

The description leads with the highlights and the install command; downloads, checksums and upgrade notes follow.

The CI release job runs this with the checksums of the files it is about to attach, so the table in the description
always matches the attachments. "Highlights" and "What is new" come from the matching section of CHANGELOG.md: its
`### Highlights` bullets if it has them, otherwise the bold opening words of its first changes. A paragraph starting
"**Upgrading from X:**" is shown under "Upgrading".
"""
import argparse
import pathlib
import re
import sys

# file name pattern -> (what it is, who it is for)
KINDS = [
    (r"^Hexis_.+_amd64\.deb$", "Debian package", "Debian, Ubuntu, Linux Mint, Pop!_OS and relatives (64-bit x86)"),
    (r"^Hexis-.+\.x86_64\.rpm$", "RPM package", "Fedora, RHEL, Rocky, openSUSE and relatives (64-bit x86)"),
    (r"^Hexis_.+_amd64\.AppImage$", "AppImage", "Any Linux with glibc 2.35 or newer; no root needed (64-bit x86)"),
    (r"^hexis-.+-linux-x86_64\.tar\.gz$", "Tarball", "Any Linux; also what the installer uses on Arch-family systems (64-bit x86)"),
    (r"^hexis-.+-android-arm64.*\.apk$", "Android app", "Android 9 or newer, 64-bit ARM phones and tablets"),
]


def changelog_section(text: str, version: str) -> str:
    """The body of `## [version]` in a Keep a Changelog file, without its heading, or an empty string."""
    m = re.search(rf"^## \[{re.escape(version)}\][^\n]*\n(.*?)(?=^## \[|\Z)", text, re.S | re.M)
    return m.group(1).strip() if m else ""


def shift_headings(md: str) -> str:
    """`### Added` becomes `#### Added`: the notes already use `##` for their own sections."""
    return re.sub(r"^(#{3,5}) ", lambda m: m.group(1) + "# ", md, flags=re.M)


def subsection(body: str, name: str) -> str:
    """The text under `### name` inside one version's section."""
    m = re.search(rf"^### {name}[ \t]*\n(.*?)(?=^### |\Z)", body, re.S | re.M)
    return m.group(1).strip() if m else ""


def summary(body: str, version: str) -> str:
    """The plain sentence a section may open with, without a repeated "Hexis X.Y.Z:" in front."""
    first = body.split("\n\n", 1)[0].strip()
    if not first or first.startswith(("#", "*", "-", ">", "|")):
        return ""
    text = re.sub(rf"^Hexis {re.escape(version)}:\s*", "", " ".join(first.split()))
    return text[:1].upper() + text[1:]


def highlights(body: str, limit: int = 5) -> list[str]:
    """What to read first: the `### Highlights` bullets, else the bold opening words of the first changes."""
    own = re.findall(r"^[*-] +(.+)$", subsection(body, "Highlights"), re.M)
    if own:
        return own
    found = []
    for name, prefix in (("Added", ""), ("Fixed", "Fixed: "), ("Changed", "")):
        for lead in re.findall(r"^[*-] +\*\*(.+?)\*\*", subsection(body, name), re.M):
            found.append(prefix + lead.strip().rstrip(".:,"))
    return found[:limit]


def upgrade_note(body: str) -> str:
    m = re.search(r"^\*\*Upgrading from .*?(?=\n[ \t]*\n|\Z)", body, re.S | re.M)
    return m.group(0).strip() if m else ""


def apk_name(sums_text: str) -> str:
    m = re.search(r"[ *](hexis-[\w.-]+-android-arm64[\w-]*\.apk)$", sums_text, re.M)
    return m.group(1) if m else ""


def downloads_table(sums_text: str) -> str:
    rows = []
    for line in sums_text.splitlines():
        parts = line.split()
        if len(parts) != 2:
            continue
        digest, name = parts[0], parts[1].lstrip("*")
        for pattern, kind, who in KINDS:
            if re.match(pattern, name):
                note = " (signed with a throw-away key; it cannot update an app installed from another build)" if "-testkey" in name else ""
                rows.append((kind, f"`{name}`", who + note, f"`{digest[:16]}…`"))
                break
    if not rows:
        return ""
    out = ["| Download | File | For | SHA-256 (start) |", "| --- | --- | --- | --- |"]
    out += [f"| {k} | {f} | {w} | {d} |" for k, f, w, d in rows]
    return "\n".join(out)


def build(version: str, repo: str, site: str, sums: str, changelog: str, apk_cert: str = "") -> str:
    site = site.rstrip("/")
    apk_cert = apk_cert.strip().lower().replace(":", "")
    if apk_cert and not re.fullmatch(r"[0-9a-f]{64}", apk_cert):
        raise ValueError("the Android certificate fingerprint must be 64 hexadecimal digits (SHA-256)")
    body = changelog_section(changelog, version)
    full_changelog = f"https://github.com/{repo}/blob/v{version}/CHANGELOG.md"
    table = downloads_table(sums)
    apk = apk_name(sums)
    android = (f"[**download the APK**](https://github.com/{repo}/releases/download/v{version}/{apk})" if apk
               else "download the `.apk` below")
    top = [p for p in (summary(body, version), "\n".join(f"* **{h}**" if "**" not in h else f"* {h}" for h in highlights(body))) if p]
    parts = [
        f"**Hexis {version}** is a post-quantum password manager and 2FA vault for Linux and Android that syncs to your "
        "own S3 storage, WebDAV folder or disk. No account, and no server of ours.",
        "## Highlights",
        *(top or [f"See [CHANGELOG.md]({full_changelog})."]),
        "## Quick install",
        "**Linux**, one command. It detects your system and installs the signed package for it, or a checked download:",
        f"```sh\ncurl -fsS {site}/install.sh | sh\n```",
        f"**Android**: {android} and open it on the phone, or run `curl -fsS {site}/install.sh | sh -s -- --apk` on a "
        "computer or in Termux.",
        "> Not independently audited. Keep a separate backup of anything you cannot lose.",
    ]
    if table:
        parts += ["## Downloads and checksums", table,
                  "Check a download: `sha256sum -c SHA256SUMS --ignore-missing` (the file `SHA256SUMS` is attached too). "
                  "The installer does this check for you."]
        if apk_cert and "android" in table:
            parts += ["The Android app is signed with the project's release key. Its certificate fingerprint (SHA-256) is "
                      f"`{apk_cert}`; check a downloaded file with `apksigner verify --print-certs <file>.apk`. "
                      "Every official release carries this same certificate, which is what lets one version update the previous one."]
    parts += ["## Upgrading"]
    if upgrade_note(body):
        parts += [upgrade_note(body)]
    parts += [
        "```sh\n"
        f"curl -fsS {site}/install.sh | sh -s -- --check       # is there a newer version?\n"
        f"curl -fsS {site}/install.sh | sh -s -- --update      # update, the way it was installed\n"
        f"curl -fsS {site}/install.sh | sh -s -- --uninstall   # remove it and everything it keeps (asks first)\n"
        "```",
        "Installs from the package repository also update with `apt upgrade`, `dnf upgrade`, `zypper update` or `pacman -Syu`. "
        "Files installed without a package manager get a `hexis-update` command next to the program. "
        f"Prefer to read the installer first? It is plain shell: {site}/download/install-script/. "
        "Add `--nightly` for the newest build of `main`, `--user` for an install in your home folder without root.",
    ]
    if body:
        parts += ["## What is new",
                  f"<details>\n<summary>Everything that changed in {version}</summary>\n\n{shift_headings(body)}\n\n</details>"]
    parts += [
        "## More",
        f"* Website and guides: {site}/\n"
        f"* Privacy: nothing is collected. By default the app asks websites for their icons and reads the time from three "
        f"well-known sites; both can be switched off. [PRIVACY.md](https://github.com/{repo}/blob/v{version}/PRIVACY.md)\n"
        f"* Security reports: [SECURITY.md](https://github.com/{repo}/blob/v{version}/SECURITY.md)",
    ]
    return "\n\n".join(parts) + "\n"


def main() -> int:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--version", required=True)
    ap.add_argument("--repo", required=True, help="owner/name")
    ap.add_argument("--site", required=True)
    ap.add_argument("--sums", help="a SHA256SUMS file of the attachments")
    ap.add_argument("--changelog", default=str(pathlib.Path(__file__).resolve().parent.parent / "CHANGELOG.md"))
    ap.add_argument("--apk-cert", default="", help="SHA-256 fingerprint of the Android release certificate; printed under the downloads table")
    a = ap.parse_args()
    version = a.version.lstrip("v")
    if not re.fullmatch(r"\d+\.\d+\.\d+(-[0-9A-Za-z.]+)?", version):
        print(f"not a version: {a.version}", file=sys.stderr)
        return 2
    sums = pathlib.Path(a.sums).read_text() if a.sums else ""
    changelog = pathlib.Path(a.changelog).read_text() if pathlib.Path(a.changelog).exists() else ""
    try:
        sys.stdout.write(build(version, a.repo, a.site, sums, changelog, a.apk_cert))
    except ValueError as e:
        print(str(e), file=sys.stderr)
        return 2
    return 0


if __name__ == "__main__":
    sys.exit(main())
