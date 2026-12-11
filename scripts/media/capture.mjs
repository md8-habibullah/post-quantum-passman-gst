// Captures the real app for the README and the website: the real Rust core (through the dev-only e2e shim), the real UI,
// the demo vault from src-tauri/src/storage/demo.rs, real backups to the local S3 and WebDAV stand-ins plus a folder,
// and the real browser extension filling a real page. The only thing added to a picture is the mouse pointer.
// Raw captures go to $WORK; scripts/media/compose.mjs turns them into the published files. Run it through make.sh.
//
// Needs: Vite on :1431, the shim built (cargo build --example e2e_server), chromium, python3, bwrap (optional).
import { spawn, spawnSync } from "node:child_process";
import { createServer } from "node:http";
import { mkdirSync, writeFileSync, readFileSync, rmSync, chmodSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { tmpdir } from "node:os";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const WORK = resolve(process.env.WORK || join(tmpdir(), "hexis-media"));
process.env.SP = WORK; // e2e/lib.mjs reads it when it is loaded
const { Core, firstStart, nav, settingsPage, waitText, btn } = await import("../../e2e/lib.mjs");
const { launch, sleep, Page } = await import("../../e2e/cdp.mjs");

const RAW = join(WORK, "raw"), DATA = join(WORK, "data"), HOME = join(WORK, "home"), USB = join(WORK, "usb");
for (const d of [RAW, DATA, HOME, USB, join(WORK, "chrome-ui")]) rmSync(d, { recursive: true, force: true });
for (const d of [RAW, join(RAW, "rec"), join(USB, "hexis-backup")]) mkdirSync(d, { recursive: true });

const BIN = process.env.E2E_BIN || join(ROOT, "src-tauri/target/debug/examples/e2e_server");
const PASSWORD = "Hexis123"; // the demo vault's public password
const S3 = { port: 9000, key: "hexisdemo", secret: "hexis-demo-secret", bucket: "hexis-vault" };
const DAV = { port: 8080, user: "hexis", pass: "demo-app-password" };
const SITE_PORT = 3000, WEB_DEBUG = 9702;
const EXTENSION_ID = "pejbejenceojhjhcanlfnibgdihclnhm";

// ---------------------------------------------------------------- servers
const children = [], servers = [];
const python = (...args) => { const c = spawn("python3", ["-I", ...args], { stdio: ["ignore", "ignore", "inherit"] }); children.push(c); return c; };
const SIGN_IN = `<!doctype html><meta charset="utf-8"><title>Sign in to Northwind</title>
<style>
  body{margin:0;min-height:100vh;display:grid;place-items:center;background:#eef1f6;font:16px/1.5 system-ui,sans-serif;color:#16202e}
  form{width:340px;background:#fff;padding:34px;border-radius:16px;box-shadow:0 20px 50px -24px rgb(22 32 46/.35)}
  h1{margin:0 0 4px;font-size:25px}p{margin:0 0 20px;color:#5b6778}
  label{display:block;font-size:14px;font-weight:600;margin:14px 0 6px}
  input{width:100%;box-sizing:border-box;padding:11px 12px;border:1px solid #c6ceda;border-radius:9px;font:inherit}
  button{margin-top:22px;width:100%;padding:12px;border:0;border-radius:9px;background:#0f766e;color:#fff;font:600 16px system-ui}
</style>
<form onsubmit="return false"><h1>Northwind</h1><p>Sign in to your account</p>
<label for="user">Email</label><input id="user" type="email" autocomplete="username">
<label for="pass">Password</label><input id="pass" type="password" autocomplete="current-password">
<button>Sign in</button></form>`;

// ---------------------------------------------------------------- the real core
// bubblewrap gives the folder backup an ordinary-looking address (/mnt/usb) instead of a temporary folder.
const sandbox = spawnSync("bwrap", ["--dev-bind", "/", "/", "true"]).status === 0;
const folder = sandbox ? "/mnt/usb/hexis-backup" : join(USB, "hexis-backup");
const launcher = join(WORK, "core.sh");
writeFileSync(launcher, sandbox
  ? `#!/bin/sh\nexec bwrap --die-with-parent --dev-bind / / --tmpfs /mnt --dir /mnt/usb --bind '${USB}' /mnt/usb '${BIN}' "$@"\n`
  : `#!/bin/sh\nexec '${BIN}' "$@"\n`);
chmodSync(launcher, 0o755);
const core = new Core({ bin: launcher, data: DATA, port: 1432, args: ["--web-icons", "--bridge-home", HOME] });
const ipc = async (cmd, args = {}) => { const r = await core.ipc(cmd, args); if (r.err) throw new Error(`${cmd}: ${r.err.code} ${r.err.message}`); return r.ok; };

// ---------------------------------------------------------------- browser helpers
async function view(p, width, height, scale, mobile = false) {
  await p.send("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: scale, mobile });
  await p.send("Emulation.setTouchEmulationEnabled", { enabled: mobile });
  await p.send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-color-scheme", value: "dark" }] });
}
/** Nothing focused and every list at its top: what a person sees on arriving at a screen. */
const tidy = (p) => p.eval(`(()=>{document.activeElement?.blur?.(); document.querySelectorAll('*').forEach((e) => { if (e.scrollTop) e.scrollTop = 0; }); return true;})()`);
const shot = async (p, name) => { await tidy(p); await sleep(250); await p.shot(join(RAW, `${name}.png`)); console.log("  captured", name); };
/** Where the interesting part of each screen is, so compose.mjs can crop to it. In CSS pixels. */
const rects = {};
const measure = async (p, name, js) => { rects[name] = await p.eval(`(()=>{${js}})()`); };
/** From the top of the heading `title` to the bottom of the element `selector`, as wide as that element. */
const fromHeading = (title, selector) => `const b=document.querySelector(${JSON.stringify(selector)}).getBoundingClientRect(); const h=[...document.querySelectorAll('h1,h2')].find((e)=>e.textContent.trim()===${JSON.stringify(title)}); const top=h?h.getBoundingClientRect().y:b.y; return {x:b.x,y:top,w:b.width,h:b.bottom-top};`;
/** Wait for the start of a 30-second one-time-code window, so a code is never caught in its red last seconds. */
const freshCode = async () => { while ((Date.now() / 1000) % 30 > 6) await sleep(500); };
const inApp = (p) => p.waitFor(`!!document.querySelector('nav[aria-label="Main"], [data-item-row]')`, { timeout: 20000, label: "the open vault" });
const allUpToDate = (p, n = 3) => p.waitFor(`[...document.querySelectorAll('ul[aria-label="Backup targets"] > li')].filter((l) => l.innerText.includes('Up to date')).length === ${n}`, { timeout: 60000, label: `${n} backups up to date` });

const addPointer = (p) => p.eval(`(()=>{
  const c = document.createElement('div'); c.id = 'demo-pointer';
  c.innerHTML = '<svg width="30" height="30" viewBox="0 0 24 24"><path d="M4 2.5l15.5 9-6.8 1.3-3.6 6.4z" fill="#fff" stroke="#111" stroke-width="1.3" stroke-linejoin="round"/></svg>';
  Object.assign(c.style, { position: 'fixed', left: '0', top: '0', zIndex: 2147483647, pointerEvents: 'none', transform: 'translate(760px,560px)', transition: 'transform .42s cubic-bezier(.35,.7,.2,1)' });
  document.documentElement.appendChild(c); return true;
})()`);
/**
 * Move the pointer to an element, show a ripple, click it. The click goes to the element itself: a synthetic mouse event
 * at coordinates can land somewhere else while a screenshot is being taken.
 */
async function press(p, sel, text) {
  const at = await p.settle(sel, text);
  await p.eval(`document.getElementById('demo-pointer').style.transform = 'translate(${at.x - 5}px, ${at.y - 3}px)'`);
  await sleep(480);
  await p.eval(`(()=>{const r=document.createElement('div'); Object.assign(r.style,{position:'fixed',left:'${at.x - 18}px',top:'${at.y - 18}px',width:'36px',height:'36px',borderRadius:'50%',border:'3px solid #a792ff',zIndex:2147483646,pointerEvents:'none'}); document.documentElement.appendChild(r); r.animate([{transform:'scale(.3)',opacity:1},{transform:'scale(1.35)',opacity:0}],{duration:420,easing:'ease-out'}).onfinish=()=>r.remove(); return true;})()`);
  await p.eval(`(()=>{const el=${p.locateExpr(sel, text)}; el.focus(); el.click(); return true;})()`);
}
const typeSlowly = async (p, text, gap) => { for (const ch of text) { await p.send("Input.insertText", { text: ch }); await sleep(gap); } };

function recorder(p, dir) {
  let on = true, loop;
  const frames = [], marks = {};
  let t0 = 0;
  return {
    start() {
      t0 = Date.now();
      loop = (async () => {
        while (on) {
          const t = Date.now();
          const r = await p.send("Page.captureScreenshot", { format: "jpeg", quality: 92 });
          const file = `${String(frames.length).padStart(4, "0")}.jpg`;
          writeFileSync(join(dir, file), Buffer.from(r.data, "base64"));
          frames.push({ file, t: (t - t0) / 1000 });
          const left = 66 - (Date.now() - t);
          if (left > 0) await sleep(left);
        }
      })();
    },
    mark(name) { marks[name] = (Date.now() - t0) / 1000; },
    async stop() { on = false; await loop; return { frames, marks, duration: (Date.now() - t0) / 1000 }; },
  };
}

// ---------------------------------------------------------------- the run
let ui, web;
try {
  python(join(ROOT, "scripts/mock_s3.py"), "--port", String(S3.port), "--access-key", S3.key, "--secret-key", S3.secret, "--region", "us-east-1", "--bucket", S3.bucket);
  python(join(ROOT, "scripts/mock_webdav.py"), "--port", String(DAV.port), "--user", DAV.user, "--password", DAV.pass);
  await new Promise((done) => { const s = createServer((_, res) => { res.writeHead(200, { "content-type": "text/html" }); res.end(SIGN_IN); }); servers.push(s); s.listen(SITE_PORT, "127.0.0.1", done); });
  await sleep(600);
  await core.start();

  console.log("first start: the demo vault");
  ui = await launch({ width: 1280, height: 800, port: 9701, profile: join(WORK, "chrome-ui") });
  await ui.send("Emulation.setTimezoneOverride", { timezoneId: "Europe/London" }); // never this computer's own zone
  await view(ui, 1280, 800, 2);
  await ui.goto(core.ui);
  await firstStart(ui);
  await btn(ui, "Explore the demo");
  await inApp(ui);

  console.log("three backups: S3, WebDAV, folder");
  const target = (o) => ({ region: "", bucket: "", prefix: "hexis/", accessKeyId: "", secretAccessKey: "", pathStyle: false, enabled: true, master: false, shareInMaster: false, ...o });
  await ipc("backup_add", { input: target({ kind: "s3", name: "Home MinIO", endpoint: `http://localhost:${S3.port}`, region: "us-east-1", bucket: S3.bucket, accessKeyId: S3.key, secretAccessKey: S3.secret, pathStyle: true, master: true }) });
  await ipc("backup_add", { input: target({ kind: "webdav", name: "Nextcloud", endpoint: `http://localhost:${DAV.port}/dav`, accessKeyId: DAV.user, secretAccessKey: DAV.pass }) });
  await core.post("/e2e/pick-next", { path: folder });
  const picked = await ipc("backup_pick_folder");
  await ipc("backup_add", { input: target({ kind: "folder", name: "USB drive", endpoint: picked, prefix: "" }) });
  await ipc("backup_run", { id: null });
  const broken = (await ipc("backup_list")).filter((t) => t.health.state !== "healthy");
  if (broken.length) throw new Error(`a backup is not healthy: ${broken.map((t) => `${t.name}: ${t.health.state} ${t.health.lastError ?? ""}`).join("; ")}`);
  const demo = (await ipc("profile_list")).profiles.find((x) => x.demo);
  await ipc("profile_rename", { id: demo.id, displayName: "Hexis Alden" });

  // Without its "demo" mark the same vault asks for its password like any other, which is what the recording shows.
  await core.stop();
  const deviceFile = join(DATA, "device.json");
  const device = JSON.parse(readFileSync(deviceFile, "utf8"));
  for (const k of Object.keys(device)) if (/^demo_?profile$/i.test(k)) delete device[k];
  writeFileSync(deviceFile, JSON.stringify(device));
  await core.start();

  console.log("recording: unlock, search, copy, back up");
  await view(ui, 1120, 700, 1.5);
  await ui.goto(core.ui);
  await waitText(ui, "Your vault is locked", 20000);
  await freshCode();
  await addPointer(ui);
  const rec = recorder(ui, join(RAW, "rec"));
  rec.start();
  await sleep(300);
  await press(ui, "input[type=password]");
  await typeSlowly(ui, PASSWORD, 60);
  await press(ui, "button", "Unlock");
  rec.mark("unlock");
  await inApp(ui);
  await sleep(700);
  await press(ui, 'input[aria-label="Search items"]');
  await typeSlowly(ui, "git", 110);
  await press(ui, "button[data-item-row]", "GitHub");
  rec.mark("open");
  await sleep(650);
  await press(ui, 'button[aria-label="Copy password"]');
  rec.mark("copyPassword");
  await sleep(650);
  await press(ui, 'button[aria-label="Copy one-time code"]');
  rec.mark("copyCode");
  await sleep(800);
  // The servers stall for a moment and a change is saved, so the app has something waiting to upload: long enough to watch.
  await ui.eval(`(()=>{document.querySelectorAll('button[aria-label="Dismiss notice"]').forEach((b) => b.click()); return true;})()`);
  for (const c of children) c.kill("SIGSTOP");
  await ipc("item_create", { draft: { type: "secureNote", title: "Cabin Wi-Fi", fields: { body: "Network: cabin-5g" } } });
  await press(ui, 'nav[aria-label="Main"] button', "Back");
  await waitText(ui, "waiting");
  await sleep(900);
  await press(ui, "button", "Back up everything now");
  rec.mark("sync");
  await sleep(700);
  for (const c of children) c.kill("SIGCONT");
  await allUpToDate(ui);
  rec.mark("synced");
  await sleep(1300);
  const recording = await rec.stop();
  writeFileSync(join(RAW, "rec.json"), JSON.stringify(recording));
  console.log(`  ${recording.frames.length} frames, ${recording.duration.toFixed(1)} s`);

  console.log("stills: vault, backups, disguise, phone");
  await ipc("backup_run", { id: null });
  await view(ui, 1280, 800, 2);
  await ui.goto(core.ui);
  await inApp(ui);
  await sleep(2500); // website icons arrive
  await freshCode();
  await ui.click("button[data-item-row]", "GitHub");
  await sleep(900);
  await shot(ui, "vault-desktop");
  await nav(ui, "Backup");
  await waitText(ui, "Back up everything now");
  await ipc("backup_run", { id: null });
  await allUpToDate(ui);
  await sleep(500);
  await shot(ui, "backup");
  await measure(ui, "backup", fromHeading("Backup", 'ul[aria-label="Backup targets"]'));
  await settingsPage(ui, "App icon and name");
  await waitText(ui, "Your own name (optional)");
  await sleep(500);
  await shot(ui, "disguise");
  await measure(ui, "disguise", fromHeading("App icon and name", 'section[aria-label="App icon and name"]'));

  await view(ui, 390, 844, 3, true);
  await ui.goto(core.ui);
  await inApp(ui);
  await sleep(2500);
  await shot(ui, "phone-list");
  await freshCode();
  await ui.click("button[data-item-row]", "GitHub");
  await sleep(900);
  await shot(ui, "phone-item");

  console.log("autofill: the real extension on a real page");
  await ipc("item_create", { draft: { type: "login", title: "Northwind", fields: { username: "hexis.alden@outlook.com", password: "Tide-Orchard-58-Lantern!", url: `http://localhost:${SITE_PORT}/login` } } });
  await view(ui, 1280, 800, 2);
  await ui.goto(core.ui);
  await inApp(ui);
  mkdirSync(join(HOME, ".config/chromium"), { recursive: true });
  await settingsPage(ui, "Browsers");
  await waitText(ui, "Fill passwords from the browser");
  const fillSwitch = 'button[role=switch][aria-label="Fill passwords from the browser"]';
  await ui.click('button[role=switch][aria-label="Use Hexis for passkeys in browsers"]');
  await ui.waitFor(`!document.querySelector('${fillSwitch}').disabled`, { timeout: 10000 });
  await ui.click("button", "Connect");
  await waitText(ui, "Chromium is connected");
  await ui.click(fillSwitch);
  await ui.waitFor(`document.querySelector('${fillSwitch}').getAttribute('aria-checked') === 'true'`, { timeout: 10000 });

  web = await launch({ width: 960, height: 600, port: WEB_DEBUG, profile: join(HOME, ".config/chromium"), extension: join(DATA, "extension/chromium"), env: { HOME, XDG_RUNTIME_DIR: join(HOME, "run") }, flags: ["--enable-unsafe-extension-debugging"] });
  await web.send("Emulation.setDeviceMetricsOverride", { width: 960, height: 600, deviceScaleFactor: 2, mobile: false });
  const version = await (await fetch(`http://127.0.0.1:${WEB_DEBUG}/json/version`)).json();
  const browser = new Page(version.webSocketDebuggerUrl, null, null);
  await browser.ready;
  await web.goto(`http://localhost:${SITE_PORT}/login`);
  await web.waitFor(`window.__hexisPasskeysInstalled === true`, { timeout: 15000, label: "the extension" });
  await shot(web, "web-empty");
  await view(ui, 880, 620, 2);
  await ui.goto(core.ui);
  await inApp(ui);
  await sleep(1200);
  const { targetInfos } = await browser.send("Target.getTargets", { filter: [{ type: "tab" }] });
  await browser.send("Extensions.triggerAction", { id: EXTENSION_ID, targetId: targetInfos.find((t) => t.url.startsWith("http://localhost:")).targetId });
  await ui.waitFor(`(document.querySelector('[role=dialog]')?.innerText ?? '').includes('Northwind')`, { timeout: 20000, label: "the fill sheet" });
  await sleep(1200); // the sheet ignores clicks for its first moment
  await shot(ui, "fill-sheet");
  await measure(ui, "dialog", `const r=document.querySelector('[role=dialog]').getBoundingClientRect(); return {x:r.x,y:r.y,w:r.width,h:r.height};`);
  const fillButton = await ui.settle("[role=dialog] footer button", "Fill");
  await ui.mouse(fillButton.x, fillButton.y);
  await web.waitFor(`document.getElementById('pass').value !== ''`, { timeout: 10000 });
  await sleep(400);
  await shot(web, "web-filled");
  rects.fillButton = { x: fillButton.x, y: fillButton.y };

  console.log("the app lock's maths screen");
  await view(ui, 1280, 800, 2);
  await ui.goto(core.ui);
  await inApp(ui);
  await settingsPage(ui, "App lock");
  await waitText(ui, "Lock an open vault after");
  await ui.click("section[aria-label='App lock'] button", "Set up");
  await waitText(ui, "Ask before showing the account list");
  await ui.typeLabel("Passcode", "24680");
  await ui.typeLabel("Enter it again", "24680");
  await ui.typeLabel("Master password of this vault", PASSWORD);
  await btn(ui, "Save app lock");
  await waitText(ui, "App lock is on");
  await ui.click('button[aria-label^="Account:"]');
  await ui.click("[role=dialog] button", "Lock app");
  await ui.waitFor(`!!document.querySelector('[aria-label^="What is "]')`, { timeout: 10000 });
  await view(ui, 390, 844, 3, true);
  await ui.goto(core.ui);
  await ui.waitFor(`!!document.querySelector('[aria-label^="What is "]')`, { timeout: 10000 });
  await sleep(900);
  await shot(ui, "gate");
  writeFileSync(join(RAW, "rects.json"), JSON.stringify(rects, null, 1));
  console.log("raw captures are in", RAW);
} catch (e) {
  if (ui) await ui.shot(join(WORK, "failed.png")).catch(() => undefined);
  console.error(e);
  process.exitCode = 1;
} finally {
  if (web) await web.close();
  if (ui) await ui.close();
  await core.stop();
  for (const c of children) { c.kill("SIGCONT"); c.kill(); }
  for (const s of servers) { s.closeAllConnections(); s.close(); }
}
