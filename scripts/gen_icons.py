#!/usr/bin/env python3
"""Render every raster icon of the app from the vector sources in src/assets/.

    python3 scripts/gen_icons.py            # needs rsvg-convert (librsvg) and node_modules (npm ci)

  src/assets/logo.svg             the full squircle icon      -> assets/app-icon.png (1024 px)
  src/assets/logo-mark.svg        the transparent H           -> assets/app-icon-fg.png (Android adaptive foreground)
  src/assets/logo-mark-mono.svg   the one-colour H            -> assets/app-icon-monochrome.png (Android 13 themed icons)
  assets/icon-manifest.json       tells `tauri icon` which file is which (background colour #0B0E14)

then `tauri icon assets/icon-manifest.json` writes src-tauri/icons/* (32x32, 128x128, 128x128@2x, icon.png, icon.icns,
icon.ico, Square*Logo, StoreLogo, ios/*, android/*). With Chromium installed it also renders assets/social-preview.png
(1280x640: the picture GitHub shows when the repository is shared; upload it under Settings, Social preview, and the site
uses it as its Open Graph image). The PNGs are committed: only run this when the artwork changes.
The disguise icons (src-tauri/icons/disguise) come from scripts/gen_disguise_icons.py and are not touched.
"""
import json
import pathlib
import re
import shutil
import subprocess
import sys

ROOT = pathlib.Path(__file__).resolve().parent.parent
SRC = ROOT / "src" / "assets"
OUT = ROOT / "assets"
BG = "#0B0E14"
# The adaptive-icon safe zone is a circle of 66 dp inside the 108 dp layer; the mark's corners must stay inside it.
FG_MARK_SCALE = 0.60


def render(svg: pathlib.Path, png: pathlib.Path, size: int) -> None:
    subprocess.run(["rsvg-convert", "-w", str(size), "-h", str(size), str(svg), "-o", str(png)], check=True)


def inner(svg_text: str) -> str:
    """The drawing inside the root <svg> of one of our files (they have a single root and no scripts)."""
    m = re.search(r"<svg[^>]*>(.*)</svg>", svg_text, re.S)
    if not m:
        raise SystemExit("not an SVG file")
    return m.group(1)


def padded(src: pathlib.Path, dst_svg: pathlib.Path, scale: float) -> None:
    """The 256-unit mark centred on a 1024 canvas at `scale` of the canvas (the rest stays transparent)."""
    side = 1024 * scale
    off = (1024 - side) / 2
    dst_svg.write_text(
        f'<svg xmlns="http://www.w3.org/2000/svg" width="1024" height="1024" viewBox="0 0 1024 1024">'
        f'<svg x="{off}" y="{off}" width="{side}" height="{side}" viewBox="0 0 256 256">{inner(src.read_text())}</svg></svg>'
    )


SOCIAL_HTML = """<!doctype html><html><head><meta charset="utf-8"><style>
@font-face { font-family: Fraunces; src: url("file://@NM@/@fontsource-variable/fraunces/files/fraunces-latin-wght-normal.woff2"); font-weight: 100 900; }
@font-face { font-family: "Instrument Sans"; src: url("file://@NM@/@fontsource-variable/instrument-sans/files/instrument-sans-latin-wght-normal.woff2"); font-weight: 400 700; }
html,body { margin:0; width:1280px; height:640px; overflow:hidden; }
body { position:relative; color:#f4f3fa; font-family:"Instrument Sans",sans-serif; background: radial-gradient(90% 110% at 82% -10%, #3b2d7d 0%, #16151f 62%); }
.copy { position:absolute; left:72px; top:84px; width:500px; }
.copy svg { display:block; }
h1 { font-family:Fraunces,serif; font-weight:600; font-size:112px; line-height:1; margin:34px 0 0; letter-spacing:-.02em; }
.tag { font-size:40px; line-height:1.22; margin:22px 0 0; font-weight:550; letter-spacing:-.01em; }
.sub { font-size:23px; line-height:1.4; margin:22px 0 0; color:#a39ec0; }
.shot { position:absolute; left:620px; top:112px; width:880px; border-radius:16px; box-shadow:0 0 0 1px #4a4570, 0 40px 90px rgb(0 0 0 / .6); }
</style></head><body>
<div class="copy">@LOGO@<h1>Hexis</h1><p class="tag">Your passwords, your cloud, nobody in between.</p>
<p class="sub">Post-quantum password and 2FA vault for Linux and Android. Syncs to your own S3 or WebDAV.</p></div>
<img class="shot" src="file://@SHOT@" alt="">
</body></html>"""


def social() -> None:
    """assets/social-preview.png, rendered by headless Chromium from the logo, the app's own fonts and a real screenshot."""
    chrome = shutil.which("chromium") or shutil.which("chromium-browser") or shutil.which("google-chrome")
    if not chrome:
        print("Chromium not found: assets/social-preview.png was left as it is")
        return
    logo = re.sub(r"<svg[^>]*>", '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512" width="96" height="96">',
                  (SRC / "logo.svg").read_text(), count=1)
    html = (SOCIAL_HTML.replace("@NM@", str(ROOT / "node_modules")).replace("@LOGO@", logo)
            .replace("@SHOT@", str(OUT / "media" / "vault-desktop.png")))
    tmp = ROOT / "assets" / ".tmp-social.html"
    tmp.write_text(html)
    try:
        subprocess.run([chrome, "--headless=new", "--disable-gpu", "--no-sandbox", "--hide-scrollbars", "--allow-file-access-from-files",
                        "--force-device-scale-factor=1", "--window-size=1280,640", "--virtual-time-budget=3000",
                        f"--screenshot={OUT / 'social-preview.png'}", f"file://{tmp}"], check=True, timeout=120,
                       stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    finally:
        tmp.unlink(missing_ok=True)


def main() -> int:
    if not shutil.which("rsvg-convert"):
        print("rsvg-convert is needed (package librsvg / librsvg2-bin)", file=sys.stderr)
        return 2
    tmp = ROOT / "assets" / ".tmp-icons"
    tmp.mkdir(exist_ok=True)
    try:
        render(SRC / "logo.svg", OUT / "app-icon.png", 1024)
        padded(SRC / "logo-mark.svg", tmp / "fg.svg", FG_MARK_SCALE)
        subprocess.run(["rsvg-convert", "-w", "1024", "-h", "1024", str(tmp / "fg.svg"), "-o", str(OUT / "app-icon-fg.png")], check=True)
        padded(SRC / "logo-mark-mono.svg", tmp / "mono.svg", FG_MARK_SCALE)
        subprocess.run(["rsvg-convert", "-w", "1024", "-h", "1024", str(tmp / "mono.svg"), "-o", str(OUT / "app-icon-monochrome.png")], check=True)
    finally:
        shutil.rmtree(tmp, ignore_errors=True)
    manifest = {
        "default": "app-icon.png",
        "bg_color": BG,
        "android_fg": "app-icon-fg.png",
        "android_fg_scale": 100,
        "android_monochrome": "app-icon-monochrome.png",
    }
    (OUT / "icon-manifest.json").write_text(json.dumps(manifest, indent=2) + "\n")
    # With a generated Android project present, `tauri icon` writes the Android icons into that (untracked) project and
    # leaves src-tauri/icons/android alone. Move the project aside so the tracked folder is the one that is written.
    gen = ROOT / "src-tauri" / "gen" / "android"
    aside = gen.with_name("android.aside")
    moved = gen.exists() and not aside.exists()
    if moved:
        gen.rename(aside)
    try:
        subprocess.run([str(ROOT / "node_modules" / ".bin" / "tauri"), "icon", str(OUT / "icon-manifest.json")], cwd=ROOT, check=True)
    finally:
        if moved:
            aside.rename(gen)
    # keep a local generated project in step with the tracked icons (CI copies them after `tauri android init`)
    tracked = ROOT / "src-tauri" / "icons" / "android"
    res = gen / "app" / "src" / "main" / "res"
    if res.is_dir():
        for f in tracked.rglob("*"):
            if f.is_file():
                dst = res / f.relative_to(tracked)
                dst.parent.mkdir(parents=True, exist_ok=True)
                shutil.copy2(f, dst)
    social()
    print("icons written to src-tauri/icons; review them, then stage the changes")
    return 0


if __name__ == "__main__":
    sys.exit(main())
