#!/usr/bin/env bash
# Rebuilds every screenshot, GIF, sound, the promo video and the social preview from the real app. It never touches your
# own vaults: the app runs on a throw-away data folder with made-up items, in a headless browser of its own.
#
#   scripts/media/make.sh
#
# Needs: node (after npm ci), cargo, chromium, ffmpeg, python3 with numpy, curl; bwrap if you have it. Ports 1431, 1432,
# 3000, 8080 and 9000 must be free. Takes a few minutes. Look at the results before you commit them.
set -euo pipefail
cd "$(dirname "$0")/../.."
WORK=${WORK:-$(mktemp -d "${TMPDIR:-/tmp}/hexis-media.XXXXXX")}
export WORK
mkdir -p "$WORK"
echo "working folder: $WORK"

cargo build --locked --manifest-path src-tauri/Cargo.toml --example e2e_server

node_modules/.bin/vite --port 1431 --strictPort >"$WORK/vite.log" 2>&1 &
vite=$!
trap 'kill "$vite" 2>/dev/null || true' EXIT
ready=
for _ in $(seq 60); do
    if curl -fs -o /dev/null http://localhost:1431/; then ready=1; break; fi
    sleep 0.5
done
[ -n "$ready" ] || { echo "the dev server did not start; see $WORK/vite.log" >&2; exit 1; }

node scripts/media/capture.mjs
python3 scripts/media/audio.py sfx site/assets/audio
node scripts/media/compose.mjs
python3 -c 'import sys; sys.path.insert(0, "scripts"); import gen_icons; gen_icons.social()'
echo "done: assets/media, site/assets and assets/social-preview.png"
