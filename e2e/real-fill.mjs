// Autofill in a browser on this Linux computer, the whole chain and nothing pretended (`ai-docs/AUTOFILL.md`): a headless
// Chromium with the real Hexis extension -> the toolbar button really pressed (CDP `Extensions.triggerAction`, which is what
// grants the extension the tab) -> the native host -> the private socket -> the REAL core -> the Fill sheet in the Hexis UI
// (a second headless browser) -> the username and password in the page's boxes. Then the ways it must NOT fill.
//
// Everything lives in a throw-away home, as in real-bridge.mjs.
import { mkdirSync, readFileSync, statSync } from "node:fs";
import { createServer } from "node:http";
import { Page } from "./cdp.mjs";
import { rogueOn } from "./bridge-common.mjs";
import { Core, SP, check, finish, freshDir, walkFiles, scanFor, launch, sleep, text, waitText, createAccount, firstStart, settingsPage } from "./lib.mjs";

const BIN = process.env.E2E_BIN;
const ROOT = freshDir("fill-real");
const DATA = `${ROOT}/data`;
const HOME = `${ROOT}/home`;
const RUN = `${HOME}/run`;
const SOCKET = `${RUN}/hexis/bridge.sock`;
const SITE_PORT = 1485, OTHER_PORT = 1486, WEB_PORT = 9681;
const SITE = `http://localhost:${SITE_PORT}`, OTHER = `http://localhost:${OTHER_PORT}`;
const PW = "correct horse battery staple 9";
const SECRET = "Fill-me-Tr0ub4dor&3", BANK_SECRET = "Never-here-7Qz!x";
const EXTENSION_ID = "pejbejenceojhjhcanlfnibgdihclnhm";
const FILL_JS = readFileSync(new URL("../extension/src/fill.js", import.meta.url), "utf8");
const core = new Core({ bin: BIN, data: DATA, port: 1457, args: ["--bridge-home", HOME] });
const ok = async (cmd, args = {}) => { const r = await core.ipc(cmd, args); if (r.err) throw new Error(`${cmd}: ${r.err.code} ${r.err.message}`); return r.ok; };
const rogue = rogueOn(SOCKET);

// ---- the website ------------------------------------------------------------------------------------------------------------
const box = (id, attrs = "") => `<input id="${id}" name="${id}" ${attrs}>`;
const PAGES = {
  "/login": `<input id="q" type="search" placeholder="Search">
    <form onsubmit="window.__submitted = true; return false">
      <div style="position:absolute;left:-9999px">${box("offscreen", 'type="text" autocomplete="username"')}</div>
      <div style="opacity:0">${box("seethrough", 'type="password"')}</div>
      <div style="display:none">${box("gone", 'type="password"')}</div>
      <label>Name ${box("user", 'type="text" autocomplete="username"')}</label>
      <label>Password ${box("pass", 'type="password"')}</label>
      <button>Sign in</button>
    </form>`,
  "/signup": `<form>${box("email", 'type="email"')}${box("p1", 'type="password"')}${box("p2", 'type="password"')}</form>`,
  "/change": `<form>${box("old", 'type="password" autocomplete="current-password"')}${box("new1", 'type="password" autocomplete="new-password"')}${box("new2", 'type="password" autocomplete="new-password"')}</form>`,
  "/both": `<form id="register">${box("remail", 'type="email"')}${box("r1", 'type="password"')}${box("r2", 'type="password"')}</form>
    <form id="signin">${box("user", 'type="text"')}${box("pass", 'type="password"')}</form>`,
  "/first-step": `<input type="search" id="q"><form>${box("identifier", 'type="text"')}<button>Next</button></form>`,
  "/chat": `<form>${box("message", 'type="text"')}<button>Send</button></form>`,
  "/framed": `<iframe src="/login" style="width:600px;height:200px"></iframe>`,
  "/shadow": `<div id="host"></div><script>
    document.getElementById("host").attachShadow({ mode: "open" }).innerHTML = '<form><input id="user" autocomplete="username"><input id="pass" type="password"></form>';</script>`,
  "/swap": `<form>${box("user", 'type="text"')}${box("pass", 'type="password"')}</form>
    <script>document.getElementById("user").addEventListener("input", () => { document.getElementById("pass").type = "text"; });</script>`,
};
const pageFor = (path) => `<!doctype html><meta charset="utf-8"><title>Fill test</title><body>${PAGES[path] ?? "<p>nothing</p>"}
<script>window.__submitted = false; window.__events = [];
for (const t of ["input", "change"]) document.addEventListener(t, (e) => window.__events.push(e.target.id + ":" + t), true);</script>`;
const serve = (port) => new Promise((resolve) => {
  const s = createServer((req, res) => { res.writeHead(200, { "content-type": "text/html; charset=utf-8", "cache-control": "no-store" }); res.end(pageFor(new URL(req.url, "http://x").pathname)); });
  s.listen(port, "127.0.0.1", () => resolve(s));
});

// ---- helpers --------------------------------------------------------------------------------------------------------------
let ui; let web; let browserCdp; const sites = [];
const targets = async () => (await fetch(`http://127.0.0.1:${WEB_PORT}/json/list`)).json();
const popupTarget = async () => (await targets()).find((t) => t.url === `chrome-extension://${EXTENSION_ID}/popup.html`);
async function closePopup() {
  const t = await popupTarget();
  if (t) await browserCdp.send("Target.closeTarget", { targetId: t.id }).catch(() => {});
  for (let i = 0; i < 40 && (await popupTarget()); i++) await sleep(100);
}
/** Press the extension's toolbar button on the web tab, as a person would. */
async function pressButton() {
  await closePopup();
  // the action belongs to the tab around the page, which the usual target list leaves out
  const { targetInfos } = await browserCdp.send("Target.getTargets", { filter: [{ type: "tab" }] });
  const tab = targetInfos.find((t) => t.url.startsWith("http://localhost:"));
  await browserCdp.send("Extensions.triggerAction", { id: EXTENSION_ID, targetId: tab.targetId });
}
/** What the panel under the button says, once it says something final or `want`. */
async function popupSays(want) {
  let last = "(no panel)";
  for (let i = 0; i < 100; i++) {
    const t = await popupTarget();
    if (t) {
      const p = new Page(t.webSocketDebuggerUrl, null, null);
      try { await p.ready; last = await p.eval("document.body.innerText"); } catch { /* it closed */ } finally { p.ws.close(); }
      if (last.includes(want)) return last;
    }
    await sleep(100);
  }
  return last;
}
const dialog = () => ui.eval(`document.querySelector('[role=dialog]')?.innerText ?? null`);
const sheetOpen = async () => { await ui.waitFor(`(document.querySelector('[role=dialog]')?.innerText ?? '').includes('Fill a login') && !document.querySelector('[role=dialog]').innerText.includes('Looking in your vault')`, { timeout: 20000, label: "the fill sheet" }); await sleep(900); }; // it ignores the first 700 ms on purpose
const sheetClick = (label) => ui.click("[role=dialog] footer button", label);
const noSheet = () => ui.waitFor(`!document.querySelector('[role=dialog]')`, { timeout: 15000, label: "the sheet gone" });
const values = (...ids) => web.eval(`${JSON.stringify(ids)}.map((id) => document.getElementById(id)?.value ?? null)`);
/** The filling function itself on one page, for the many shapes a sign-in takes. */
async function fillOn(path, ids, origin) {
  await web.goto(`${SITE}${path}`);
  const result = await web.eval(`(() => { ${FILL_JS.replace('"use strict";', "")}; return hexisFill(${origin ? JSON.stringify(origin) : "location.origin"}, "ana", ${JSON.stringify(SECRET)}); })()`);
  return { result, values: await values(...ids) };
}

const steps = []; const step = (name, fn) => steps.push({ name, fn });
let noExtension = false;

step("an account with two logins; Browsers on, filling still off", async () => {
  await core.start();
  for (const port of [SITE_PORT, OTHER_PORT]) sites.push(await serve(port));
  ui = await launch({ width: 1200, height: 1000, port: 9680, profile: `${SP}/chrome-e2e-fill-ui` });
  await ui.goto(core.ui); await firstStart(ui);
  await createAccount(ui, "Marlowe", PW);
  await ok("item_create", { draft: { type: "login", title: "Local shop", fields: { username: "ana@example.com", password: SECRET, url: `${SITE}/login` } } });
  await ok("item_create", { draft: { type: "login", title: "My bank", fields: { username: "ana", password: BANK_SECRET, url: "https://bank.example" } } });
  mkdirSync(`${HOME}/.config/chromium`, { recursive: true });
  await ui.goto(core.ui);
  await settingsPage(ui, "Browsers");
  await waitText(ui, "Fill passwords from the browser");
  const fillSwitch = 'button[role=switch][aria-label="Fill passwords from the browser"]';
  check("filling cannot be switched on before the browsers are", await ui.eval(`document.querySelector('${fillSwitch}').disabled`));
  await ui.click('button[role=switch][aria-label="Use Hexis for passkeys in browsers"]');
  await ui.waitFor(`!document.querySelector('${fillSwitch}').disabled`, { timeout: 10000 });
  check("and it stays off when they are", (await ui.eval(`document.querySelector('${fillSwitch}').getAttribute('aria-checked')`)) === "false");
  await ui.click("button", "Connect");
  await waitText(ui, "Chromium is connected");
  const manifest = JSON.parse(readFileSync(`${DATA}/extension/chromium/manifest.json`, "utf8"));
  check("the extension may use the tab its button is pressed on, and no website by itself", JSON.stringify(manifest.permissions) === '["nativeMessaging","activeTab","scripting"]' && !("host_permissions" in manifest), JSON.stringify(manifest));
});

step("with filling off, the button says how to switch it on and Hexis shows nothing", async () => {
  web = await launch({ width: 900, height: 700, port: WEB_PORT, profile: `${HOME}/.config/chromium`, extension: `${DATA}/extension/chromium`, env: { HOME, XDG_RUNTIME_DIR: RUN }, flags: ["--enable-unsafe-extension-debugging"] });
  const version = await (await fetch(`http://127.0.0.1:${WEB_PORT}/json/version`)).json();
  browserCdp = new Page(version.webSocketDebuggerUrl, null, null);
  await browserCdp.ready;
  await web.goto(`${SITE}/login`);
  const loaded = await web.waitFor(`window.__hexisPasskeysInstalled === true`, { timeout: 15000 }).catch(() => false);
  if (!loaded && process.env.CI) {
    noExtension = true;
    console.log("SKIPPED (CI): this browser did not load the extension; run e2e/real-fill.mjs where Chromium or Chrome for Testing is available.");
    return;
  }
  await pressButton();
  const said = await popupSays("Filling is off");
  check("the panel says filling is off", said.includes("Filling is off"), said);
  check("nothing opened in Hexis and nothing was filled", (await dialog()) === null && (await values("user", "pass")).join("") === "");
  await ui.click('button[role=switch][aria-label="Fill passwords from the browser"]');
  await ui.waitFor(`document.querySelector('button[role=switch][aria-label="Fill passwords from the browser"]').getAttribute('aria-checked')==='true'`, { timeout: 10000 });
});

step("the button on a sign-in page: Hexis asks, and Fill puts the name and password in the visible boxes", async () => {
  if (noExtension) return;
  await web.goto(`${SITE}/login`);
  await pressButton();
  await sheetOpen();
  const t = await dialog();
  check("the sheet names the page and offers only the login saved for it", t.includes("localhost") && t.includes(`Port ${SITE_PORT}`) && t.includes("Local shop") && t.includes("ana@example.com") && !t.includes("My bank"), t);
  check("the page has nothing yet", (await values("user", "pass")).join("") === "");
  await ui.shot(`${SP}/shots2/real-fill-sheet.png`);
  await sheetClick("Fill");
  await noSheet();
  await web.waitFor(`document.getElementById("pass").value !== ""`, { timeout: 10000 });
  const got = await values("user", "pass", "q", "offscreen", "seethrough", "gone");
  check("the name and password are in the boxes a person sees, and nowhere else", got[0] === "ana@example.com" && got[1] === SECRET && got.slice(2).join("") === "", JSON.stringify(got));
  const events = await web.eval("window.__events");
  check("the page heard it as typing, and nothing was submitted", ["user:input", "user:change", "pass:input", "pass:change"].every((e) => events.includes(e)) && (await web.eval("window.__submitted")) === false, JSON.stringify(events));
  check("Hexis says where it sent it", await waitText(ui, "Sent the login for localhost to your browser.", 5000).then(() => true, () => false));
});

step("Cancel fills nothing and the panel says so", async () => {
  if (noExtension) return;
  await web.goto(`${SITE}/login`);
  await pressButton();
  await sheetOpen();
  await sheetClick("Cancel");
  await noSheet();
  await sleep(500);
  check("the boxes stay empty", (await values("user", "pass")).join("") === "");
});

step("the page goes to another website while Hexis is asking: nothing is filled there", async () => {
  if (noExtension) return;
  await web.goto(`${SITE}/login`);
  await pressButton();
  await sheetOpen();
  await web.goto(`${OTHER}/login`);
  await sheetClick("Fill");
  await noSheet();
  await sleep(1500);
  check("the other website's boxes stay empty", (await values("user", "pass")).join("") === "", JSON.stringify(await values("user", "pass")));
});

step("a website with no saved login is told apart, and offers nothing to pick", async () => {
  if (noExtension) return;
  await web.goto(`${OTHER}/login`);
  await pressButton();
  await sheetOpen();
  const t = await dialog();
  check("the sheet says no login is saved for this website and lists none", t.includes("No login is saved for this website.") && !t.includes("Local shop") && !t.includes("My bank"), t);
  await sheetClick("Close");
  await noSheet();
  check("nothing was filled", (await values("user", "pass")).join("") === "");
});

step("neither the page nor another program gets anything on its own", async () => {
  if (noExtension) return;
  await web.goto(`${SITE}/login`);
  await web.eval(`window.postMessage({ source: "hexis-page", id: "abcdefgh1234", op: "fill" }, location.origin)`);
  await sleep(1500);
  check("a page cannot open the fill sheet", (await dialog()) === null);

  // a program of this user writes to the private socket, claiming to be the bank's page
  const asked = rogue(JSON.stringify({ v: 1, id: "rogue-fill-0001", op: "fill", origin: "https://bank.example", timeoutMs: 20000 }), 25000);
  await sheetOpen();
  const early = await Promise.race([asked, sleep(1500).then(() => "(still waiting)")]);
  check("it gets no answer until a person decides", early === "(still waiting)", early);
  await sheetClick("Cancel");
  const answer = await asked;
  check("and Cancel gives it no password", answer.includes('"cancelled"') && !answer.includes(BANK_SECRET), answer);
});

step("the shapes a sign-in takes", async () => {
  if (noExtension) return;
  let r = await fillOn("/signup", ["email", "p1", "p2"]);
  check("a form for making an account is left alone", r.result.ok === false && r.values.join("") === "", JSON.stringify(r));
  r = await fillOn("/change", ["old", "new1", "new2"]);
  check("changing a password: only the current one", r.values[0] === SECRET && r.values[1] === "" && r.values[2] === "", JSON.stringify(r));
  r = await fillOn("/both", ["user", "pass", "remail", "r1", "r2"]);
  check("sign in and register side by side: only the sign-in form", r.values[0] === "ana" && r.values[1] === SECRET && r.values.slice(2).join("") === "", JSON.stringify(r));
  r = await fillOn("/first-step", ["identifier", "q"]);
  check("a first step that asks for the name alone: the name, not the search box", r.values[0] === "ana" && r.values[1] === "" && r.result.password === false, JSON.stringify(r));
  r = await fillOn("/chat", ["message"]);
  check("an ordinary text box is not a sign-in", r.result.reason === "no_field" && r.values[0] === "", JSON.stringify(r));
  r = await fillOn("/framed", []);
  check("a sign-in inside a frame is not filled", r.result.reason === "no_field" && (await web.eval(`document.querySelector("iframe").contentDocument.getElementById("pass").value`)) === "", JSON.stringify(r));
  r = await fillOn("/shadow", []);
  const inside = await web.eval(`[...document.getElementById("host").shadowRoot.querySelectorAll("input")].map((i) => i.value)`);
  check("a sign-in in an open shadow root is filled", inside[0] === "ana" && inside[1] === SECRET, JSON.stringify(inside));
  r = await fillOn("/swap", ["user", "pass"]);
  check("a box that stops being a password box gets no password", r.values[0] === "ana" && r.values[1] === "", JSON.stringify(r));
  r = await fillOn("/login", ["user", "pass"], OTHER);
  check("asked for another origin, it does nothing", r.result.reason === "moved" && r.values.join("") === "", JSON.stringify(r));
});

step("the extension kept nothing, and with Hexis closed the panel says so", async () => {
  if (noExtension) return;
  await web.goto(`${SITE}/login`);
  await core.stop();
  await pressButton();
  const said = await popupSays("not open");
  check("the panel says Hexis is not open", said.includes("Hexis is not open"), said);
  await closePopup();
  // the browser writes what it has on its way out; its lock files are links to nothing and are passed over
  web.proc.kill(); await sleep(1500);
  const files = walkFiles(`${HOME}/.config/chromium`).filter((f) => { try { return statSync(f).isFile(); } catch { return false; } });
  const leaks = scanFor(files, [SECRET, BANK_SECRET]);
  check("no password is anywhere in the browser's profile", files.length > 20 && leaks.length === 0, `${files.length} files; ${leaks.join("; ")}`);
});

try { for (const s of steps) { console.log(`\n== ${s.name}`); await s.fn(); } }
catch (e) { check("the run finished", false, e.stack ?? String(e)); if (ui) await ui.shot(`${SP}/shots2/real-fill-failed.png`).catch(() => {}); }
finally {
  browserCdp?.ws.close();
  await web?.close(); await ui?.close(); await core.stop();
  for (const s of sites) s.close();
}
finish("real-fill");
