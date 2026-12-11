#!/usr/bin/env node
// Turns the raw captures from capture.mjs into the GIFs, screenshots and promo video used by the README and the website.
// Layouts are drawn in a headless Chromium of its own and photographed frame by frame; ffmpeg does the encoding.
//
//   WORK=/some/scratch/dir node scripts/media/compose.mjs [stills] [gifs] [video]     (no argument: all three)

import { execFileSync, spawn } from "node:child_process";
import { once } from "node:events";
import { mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { launch } from "../../e2e/cdp.mjs";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "../..");
const WORK = process.env.WORK || join(tmpdir(), "hexis-media");
const RAW = join(WORK, "raw");
const STAGE = join(WORK, "stage");
const MEDIA = join(ROOT, "assets/media");
const SITE_MEDIA = join(ROOT, "site/assets/media");
for (const d of [STAGE, MEDIA, SITE_MEDIA]) mkdirSync(d, { recursive: true });

const rects = JSON.parse(readFileSync(join(RAW, "rects.json"), "utf8"));
const recording = JSON.parse(readFileSync(join(RAW, "rec.json"), "utf8"));
const raw = (name) => pathToFileURL(join(RAW, `${name}.png`)).href;
const ICON = pathToFileURL(join(ROOT, "assets/app-icon.png")).href;
const font = (pkg, file) => `data:font/woff2;base64,${readFileSync(join(ROOT, "node_modules", pkg, "files", file)).toString("base64")}`;
const ffmpeg = (...args) => execFileSync("ffmpeg", ["-y", "-loglevel", "error", ...args], { stdio: ["ignore", "inherit", "inherit"] });
const report = (path) => console.log(`  ${path.slice(ROOT.length + 1)}  ${(statSync(path).size / 1024).toFixed(0)} KB`);

const BASE_CSS = `
@font-face{font-family:Sans;src:url(${font("@fontsource-variable/instrument-sans", "instrument-sans-latin-wght-normal.woff2")}) format("woff2");font-weight:400 700}
@font-face{font-family:Display;src:url(${font("@fontsource-variable/fraunces", "fraunces-latin-wght-normal.woff2")}) format("woff2");font-weight:300 700}
*{box-sizing:border-box;margin:0;padding:0}
html,body{background:transparent;overflow:hidden;font-family:Sans,sans-serif;color:#f4f3fa;-webkit-font-smoothing:antialiased}
img{display:block}
.abs{position:absolute}
.canvas{position:relative;overflow:hidden;background:radial-gradient(110% 85% at 80% -5%,#322a63 0%,#16151f 58%)}
.window{overflow:hidden;border-radius:16px;box-shadow:0 0 0 1px #35324a,0 28px 70px rgba(0,0,0,.55)}
.phone{border-radius:54px;background:#0b0a10;padding:12px;box-shadow:inset 0 0 0 2px #35324a,0 28px 70px rgba(0,0,0,.55)}
.phone img{border-radius:43px}
`;

/** The part `r` of a screenshot that is `sourceWidth` CSS pixels wide, drawn `width` pixels wide. */
function crop(name, sourceWidth, r, width) {
  const s = width / r.w;
  return `<div style="position:relative;overflow:hidden;width:${width}px;height:${r.h * s}px"><img class="abs" src="${raw(name)}" style="width:${sourceWidth * s}px;left:${-r.x * s}px;top:${-r.y * s}px"></div>`;
}
const pad = (r, x, y) => ({ x: r.x - x, y: r.y - y, w: r.w + 2 * x, h: r.h + 2 * y });
const phone = (name, height) => `<div class="phone" style="height:${height}px"><img src="${raw(name)}" style="height:${height - 24}px;width:${((height - 24) * 390) / 844}px"></div>`;

let page;
async function open(name, width, height, body, script = "") {
  const file = join(STAGE, `${name}.html`);
  writeFileSync(file, `<!doctype html><meta charset="utf-8"><style>${BASE_CSS}</style><body>${body}<script>${script}</script></body>`);
  await page.viewport(width, height);
  await page.goto(pathToFileURL(file).href);
  await page.eval(`Promise.all([document.fonts.load('600 20px Sans'), document.fonts.load('600 20px Display'), ...[...document.images].map((i) => i.src ? i.decode() : null)]).then(() => true)`);
}
const screenshot = async (format = "png") =>
  Buffer.from((await page.send("Page.captureScreenshot", format === "png" ? { format } : { format, quality: 95 })).data, "base64");

// ---------------------------------------------------------------------------------------------------- screenshots
async function still(name, body) {
  await open(name, 1600, 1000, body);
  const out = join(MEDIA, `${name}.png`);
  writeFileSync(out, await screenshot());
  report(out);
}
const canvas = (inner) => `<div class="canvas" style="width:1600px;height:1000px;border-radius:22px;display:flex;align-items:center;justify-content:center;gap:72px">${inner}</div>`;

async function stills() {
  console.log("screenshots");
  await still("vault-desktop", `<div style="position:relative;width:1600px;height:1000px;border-radius:22px;overflow:hidden"><img src="${raw("vault-desktop")}" style="width:1600px"><div class="abs" style="inset:0;border-radius:22px;box-shadow:inset 0 0 0 2px #35324a"></div></div>`);
  const backup = pad(rects.backup, 26, 22);
  await still("s3-multi-sync", canvas(`<div class="window">${crop("backup", 1280, backup, Math.round((900 * backup.w) / backup.h))}</div>`));
  const disguise = { ...pad(rects.disguise, 0, 18), w: 632 }; // the panel is narrower than the column it sits in
  await still("disguise-gate", canvas(`<div class="window">${crop("disguise", 1280, disguise, Math.round((880 * disguise.w) / disguise.h))}</div>${phone("gate", 880)}`));
  await still("android-vault", canvas(`${phone("phone-list", 912)}${phone("phone-item", 912)}`));
}

// ---------------------------------------------------------------------------------------------------- the autofill scene
const CURSOR = `<svg width="26" height="30" viewBox="0 0 22 26"><path d="M3 2v19l5-4.600 3.200 7.100 3.700-1.600-3.200-7h6.800z" fill="#fff" stroke="#111" stroke-width="1.600" stroke-linejoin="round"/></svg>`;
const SHEET = { left: (960 - rects.dialog.w) / 2, top: 150 };
const FILL = [SHEET.left + rects.fillButton.x - rects.dialog.x, SHEET.top + rects.fillButton.y - rects.dialog.y];

const AUTOFILL_HTML = `<div id="af" style="position:relative;width:960px;height:600px;overflow:hidden;border-radius:16px;background:#eef0f6">
  <div class="abs" style="top:0;left:0;right:0;height:52px;background:#2a2837;display:flex;align-items:center;gap:8px;padding:0 16px">
    ${["#5d5973", "#5d5973", "#5d5973"].map((c) => `<i style="width:12px;height:12px;border-radius:6px;background:${c}"></i>`).join("")}
    <div style="margin-left:14px;flex:1;height:32px;border-radius:16px;background:#16151f;color:#cbc8dc;font-size:14px;line-height:32px;padding:0 16px">localhost:3000/login</div>
    <img src="${ICON}" style="width:28px;height:28px;margin-left:6px">
  </div>
  <div class="abs" style="top:52px;left:0;width:960px;height:548px;overflow:hidden">
    <img class="abs" src="${raw("web-empty")}" style="width:960px;top:-26px">
    <img class="abs" id="filled" src="${raw("web-filled")}" style="width:960px;top:-26px">
  </div>
  <div class="abs" id="dim" style="top:52px;left:0;right:0;bottom:0;background:rgba(14,12,24,.5)"></div>
  <div class="abs window" id="sheet" style="left:${SHEET.left}px;top:${SHEET.top}px">${crop("fill-sheet", 880, rects.dialog, rects.dialog.w)}</div>
  <div class="abs" id="chip" style="left:50%;bottom:26px;translate:-50% 0;white-space:nowrap;background:#201e2d;border:1px solid #6d4aff;border-radius:99px;padding:11px 22px;font-size:17px;font-weight:600">Filled after you approved it in Hexis</div>
  <div class="abs" id="ring" style="width:44px;height:44px;margin:-22px;border-radius:50%;border:3px solid #6d4aff;left:0;top:0"></div>
  <div class="abs" id="cursor" style="left:-4px;top:-2px">${CURSOR}</div>
</div>`;

const AUTOFILL_JS = `
const ease = (x) => x <= 0 ? 0 : x >= 1 ? 1 : x * x * (3 - 2 * x);
const during = (t, a, b) => ease((t - a) / (b - a));
const mix = (a, b, k) => [a[0] + (b[0] - a[0]) * k, a[1] + (b[1] - a[1]) * k];
const $ = (id) => document.getElementById(id);
function autofill(t) {
  const start = [600, 520], icon = [930, 27], fill = ${JSON.stringify(FILL)}, rest = [760, 548];
  const [x, y] = t < 1.7 ? mix(start, icon, during(t, .35, 1.15)) : t < 3.4 ? mix(icon, fill, during(t, 1.9, 2.8)) : mix(fill, rest, during(t, 3.6, 4.4));
  $('cursor').style.transform = 'translate(' + x + 'px,' + y + 'px)';
  const open = during(t, 1.35, 1.65) - during(t, 3.2, 3.45);
  $('sheet').style.opacity = open; $('sheet').style.transform = 'translateY(' + (1 - open) * 16 + 'px)';
  $('dim').style.opacity = open;
  $('filled').style.opacity = during(t, 3.3, 3.55);
  $('chip').style.opacity = during(t, 3.9, 4.3);
  const click = [[1.2, icon], [3.05, fill]].find(([at]) => t >= at && t < at + .4);
  $('ring').style.opacity = click ? 1 - (t - click[0]) / .4 : 0;
  if (click) $('ring').style.transform = 'translate(' + click[1][0] + 'px,' + click[1][1] + 'px) scale(' + (.4 + (t - click[0]) * 2.4) + ')';
}`;

// ---------------------------------------------------------------------------------------------------- GIFs
const GIF_FILTER = (fps, width) =>
  `fps=${fps},scale=${width}:-1:flags=lanczos,split[a][b];[a]palettegen=max_colors=160:stats_mode=diff[p];[b][p]paletteuse=dither=none:diff_mode=rectangle`;

/** A list ffmpeg can read that plays the recording's frames with their real timing. */
function frameList() {
  const { frames, duration } = recording;
  const file = (f) => `file '${join(RAW, "rec", f.file)}'`;
  const lines = frames.map((f, i) => `${file(f)}\nduration ${((frames[i + 1]?.t ?? duration) - f.t).toFixed(4)}`);
  const list = join(STAGE, "frames.txt");
  writeFileSync(list, `${lines.join("\n")}\n${file(frames.at(-1))}\n`);
  return list;
}

async function gifs() {
  console.log("GIFs");
  const demo = join(MEDIA, "hexis-demo.gif");
  const speed = Math.max(1, recording.duration / 11.4);
  ffmpeg("-f", "concat", "-safe", "0", "-i", frameList(), "-vf", `setpts=PTS/${speed.toFixed(4)},${GIF_FILTER(12, 960)}`, "-loop", "0", demo);
  report(demo);

  const frames = join(STAGE, "autofill");
  rmSync(frames, { recursive: true, force: true });
  mkdirSync(frames);
  await open("autofill", 960, 600, AUTOFILL_HTML.replace("border-radius:16px;", ""), AUTOFILL_JS);
  const fps = 12, seconds = 6.6;
  for (let i = 0; i < Math.round(seconds * fps); i++) {
    await page.eval(`(autofill(${i / fps}), new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))))`);
    writeFileSync(join(frames, `${String(i).padStart(4, "0")}.png`), await screenshot());
  }
  const fill = join(MEDIA, "autofill-demo.gif");
  ffmpeg("-framerate", String(fps), "-i", join(frames, "%04d.png"), "-vf", GIF_FILTER(fps, 960), "-loop", "0", fill);
  report(fill);
}

// ---------------------------------------------------------------------------------------------------- promo video
const SECONDS = 27;
const FPS = 30;
const { marks } = recording;
// Three stretches of the recording, each with the time it gets in the video.
const cutA = marks.unlock + 1.9;
const cutB = marks.copyCode + 1.6;
const SCENES = [
  { from: 3.0, to: 7.6, rec: [0, cutA], title: "Post-Quantum Encryption", sub: "ML-KEM-1024 with X25519, Argon2id and XChaCha20-Poly1305, written in Rust" },
  { from: 7.6, to: 13.0, rec: [cutA, cutB], title: "Passwords and 2FA codes", sub: "Search, copy, done. The clipboard clears itself." },
  { from: 13.0, to: 18.0, rec: [cutB, recording.duration], title: "Sync to Your Own S3 / Nextcloud", sub: "Only encrypted data leaves your device" },
  { from: 18.0, to: 23.0, autofill: true, title: "Autofill in your browser", sub: "Nothing is filled until you approve it in Hexis" },
];
const AUTOFILL_SPEED = 1.15;

/** When a moment of the recording happens in the video. */
function inVideo(t) {
  const s = SCENES.find((x) => x.rec && t >= x.rec[0] && t <= x.rec[1]);
  return s.from + ((t - s.rec[0]) / (s.rec[1] - s.rec[0])) * (s.to - s.from);
}

const PROMO_HTML = `<div class="canvas" style="width:1280px;height:720px">
  <div class="abs" id="title" style="inset:0;display:flex;flex-direction:column;align-items:center;justify-content:center">
    <img src="${ICON}" style="width:150px;height:150px">
    <div style="font-family:Display;font-weight:600;font-size:96px;line-height:1.15;margin-top:18px">Hexis</div>
    <div style="font-size:34px;color:#cbc6e6;margin-top:6px">Your passwords, your cloud, nobody in between.</div>
  </div>
  <div class="abs" id="head" style="left:0;right:0;top:26px;text-align:center">
    <div id="h" style="font-size:44px;font-weight:650;letter-spacing:-.01em;line-height:1.2"></div>
    <div id="sub" style="font-size:20px;color:#b7b2d3;margin-top:4px"></div>
  </div>
  <div class="abs window" id="footage" style="left:192px;top:136px;width:896px;height:560px;background:#16181d"><img id="shot" style="width:896px;height:560px"></div>
  <div class="abs" id="auto" style="left:192px;top:136px;width:896px;height:560px;overflow:hidden;border-radius:16px;box-shadow:0 28px 70px rgba(0,0,0,.55)"><div style="width:960px;height:600px;transform:scale(${896 / 960});transform-origin:0 0">${AUTOFILL_HTML}</div></div>
  <div class="abs" id="end" style="inset:0;display:flex;flex-direction:column;align-items:center;justify-content:center;text-align:center">
    <img src="${ICON}" style="width:104px;height:104px">
    <div style="font-size:64px;font-weight:700;letter-spacing:-.02em;margin-top:26px">Zero Accounts. Zero Telemetry.</div>
    <div style="font-size:28px;color:#cbc6e6;margin-top:14px">Hexis is free and open source, for Linux and Android.</div>
    <div style="font-size:24px;font-weight:600;color:#fff;background:#6d4aff;border-radius:14px;padding:14px 28px;margin-top:40px">md8-habibullah.github.io/post-quantum-passman-gst</div>
    <div class="abs" style="bottom:26px;left:0;right:0;font-size:15px;color:#8f8aad">Hexis has no analytics of its own. The Android camera QR scanner uses Google ML Kit, which may report usage to Google.</div>
  </div>
</div>`;

const PROMO_JS = `${AUTOFILL_JS}
const SCENES = ${JSON.stringify(SCENES)};
const FRAMES = ${JSON.stringify(recording.frames.map((f) => [f.t, pathToFileURL(join(RAW, "rec", f.file)).href]))};
async function seek(t) {
  const i = SCENES.findIndex((s) => t >= s.from && t < s.to);
  const s = SCENES[i];
  $('title').style.opacity = 1 - during(t, 2.65, 3.0);
  $('title').style.transform = 'scale(' + (1 + t * .008) + ')';
  $('end').style.opacity = during(t, 23.0, 23.5);
  const body = during(t, 2.85, 3.25) * (1 - during(t, 22.65, 23.0));
  $('head').style.opacity = body * (s ? during(t, s.from, s.from + .35) : 1);
  $('head').style.transform = 'translateY(' + (s ? (1 - during(t, s.from, s.from + .45)) * 12 : 0) + 'px)';
  if (s) { $('h').textContent = s.title; $('sub').textContent = s.sub; }
  const auto = during(t, 17.8, 18.15);
  $('footage').style.opacity = body * (1 - auto);
  $('auto').style.opacity = body * auto;
  autofill(Math.max(0, t - 18) * ${AUTOFILL_SPEED});
  const shot = $('shot');
  const rec = s && s.rec ? s.rec[0] + (t - s.from) / (s.to - s.from) * (s.rec[1] - s.rec[0]) : t < 4 ? 0 : 1e9;
  let src = FRAMES[0][1];
  for (const [at, url] of FRAMES) { if (at > rec) break; src = url; }
  if (shot.src !== src) { shot.src = src; await shot.decode(); }
  await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
}`;

async function video() {
  console.log("promo video");
  const cues = [
    ["unlock", inVideo(marks.unlock)], ["copy", inVideo(marks.copyPassword)], ["copy", inVideo(marks.copyCode)], ["sync", inVideo(marks.synced)],
    ["copy", 18 + 1.2 / AUTOFILL_SPEED], ["sync", 18 + 3.3 / AUTOFILL_SPEED], ["unlock", 23.2],
  ];
  const music = join(STAGE, "music.wav");
  execFileSync("python3", [join(ROOT, "scripts/media/audio.py"), "music", music, "--seconds", String(SECONDS), ...cues.flatMap(([n, t]) => ["--cue", `${n}@${t.toFixed(2)}`])], { stdio: "inherit" });

  await open("promo", 1280, 720, PROMO_HTML, PROMO_JS);
  const master = join(STAGE, "promo-master.mp4");
  const encoder = spawn("ffmpeg", ["-y", "-loglevel", "error", "-f", "image2pipe", "-framerate", String(FPS), "-c:v", "mjpeg", "-i", "-",
    "-vf", "scale=in_range=pc:out_range=tv:out_color_matrix=bt709,format=yuv420p", "-c:v", "libx264", "-preset", "veryfast", "-crf", "12", master], { stdio: ["pipe", "inherit", "inherit"] });
  for (let i = 0; i < SECONDS * FPS; i++) {
    await page.eval(`seek(${i / FPS})`);
    if (!encoder.stdin.write(await screenshot("jpeg"))) await once(encoder.stdin, "drain");
    if (i % 90 === 0) console.log(`  frame ${i} of ${SECONDS * FPS}`);
  }
  encoder.stdin.end();
  const [code] = await once(encoder, "close");
  if (code !== 0) throw new Error(`ffmpeg exited with ${code}`);

  const color = ["-colorspace", "bt709", "-color_primaries", "bt709", "-color_trc", "bt709"];
  const mp4 = join(SITE_MEDIA, "hexis-promo.mp4");
  ffmpeg("-i", master, "-i", music, "-c:v", "libx264", "-preset", "slow", "-crf", "24", "-pix_fmt", "yuv420p", ...color, "-c:a", "aac", "-b:a", "128k", "-movflags", "+faststart", "-map_metadata", "-1", "-shortest", mp4);
  report(mp4);
  const webm = join(SITE_MEDIA, "hexis-promo.webm");
  ffmpeg("-i", master, "-i", music, "-c:v", "libvpx-vp9", "-crf", "36", "-b:v", "0", "-row-mt", "1", "-threads", "4", "-cpu-used", "2", ...color, "-c:a", "libopus", "-b:a", "96k", "-map_metadata", "-1", "-shortest", webm);
  report(webm);
  await page.eval(`seek(${inVideo(marks.copyCode) + 0.4})`);
  const poster = join(SITE_MEDIA, "hexis-promo-poster.jpg");
  writeFileSync(poster, await screenshot("jpeg"));
  report(poster);
}

const wanted = process.argv.slice(2);
page = await launch({ width: 1280, height: 720, port: 9703, profile: join(WORK, "chrome-stage"), flags: ["--allow-file-access-from-files"] });
try {
  await page.send("Emulation.setDefaultBackgroundColorOverride", { color: { r: 0, g: 0, b: 0, a: 0 } });
  for (const [name, run] of [["stills", stills], ["gifs", gifs], ["video", video]]) if (!wanted.length || wanted.includes(name)) await run();
} finally {
  await page.close();
}
