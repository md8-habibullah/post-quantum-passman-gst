// Folder and WebDAV backups through the screen against the REAL core: add both, check what was stored, then restore from the
// folder on a second device. The system's folder dialog is answered by the shim (`/e2e/pick-next`); WebDAV is the stand-in
// `scripts/mock_webdav.py`.
import { spawn } from "node:child_process";
import { Core, SP, check, finish, freshDir, walkFiles, scanFor, launch, sleep, has, waitText, btn, nav, createAccount, firstStart, unlockUi, addLogin, runSteps } from "./lib.mjs";
const BIN = process.env.E2E_BIN; const only = process.argv[2];
const ROOT = new URL("..", import.meta.url).pathname.replace(/\/$/, "");
const DAV_PORT = 9336, DISK = freshDir("k-disk"), DATA = freshDir("k-data"), DATA2 = freshDir("k-data2");
const core = new Core({ bin: BIN, data: DATA, port: 1455, args: ["--fast-backup"] });
const core2 = new Core({ bin: BIN, data: DATA2, port: 1456, args: ["--fast-backup"] });
const PW = "correct horse battery staple 7";

let dav;
const davState = async () => (await fetch(`http://127.0.0.1:${DAV_PORT}/__mock/state`)).json();
async function startDav() {
  dav = spawn("python3", ["-I", `${ROOT}/scripts/mock_webdav.py`, "--port", String(DAV_PORT), "--user", "me", "--password", "mockpassword"], { stdio: ["ignore", "pipe", "pipe"] });
  for (let i = 0; i < 50; i++) { try { await davState(); return; } catch { await sleep(100); } }
  throw new Error("mock WebDAV did not start");
}
const rows = (p) => p.eval(`[...document.querySelectorAll('ul[aria-label="Backup targets"] > li')].map((l) => l.innerText.replace(/\\n+/g, ' / '))`);
const upToDate = (p, count) => p.waitFor(`[...document.querySelectorAll('ul[aria-label="Backup targets"] > li')].filter((l) => l.innerText.includes('Up to date')).length === ${count}`, { timeout: 20000 });
const closed = (p) => p.waitFor(`!document.querySelector('[role=dialog]')`, { timeout: 15000 });

const steps = []; const step = (name, fn) => steps.push({ name, fn });

step("account with a login", async (p) => {
  await p.goto(core.ui); await firstStart(p);
  await createAccount(p, "Marlowe", PW);
  await addLogin(p, [["Title", "GitHub"], ["Username", "marlowe-dev"], ["Password", "Tr0ub4dor&3-horse"]]);
  await waitText(p, "GitHub");
});

step("a folder: chosen in the system dialog, tested, saved as the master", async (p) => {
  await nav(p, "Backup"); await btn(p, "Add your first backup"); await waitText(p, "Where to keep it");
  await p.click("[role=dialog] [role=radio]", "Folder on this computer");
  await p.typeLabel("Name", "Second disk");
  await core.post("/e2e/pick-next", { path: DISK });
  await p.click("[role=dialog] button", "Choose folder");
  await waitText(p, DISK);
  await p.click("[role=dialog] button", "Test folder");
  await waitText(p, "The folder works.", 15000);
  await p.click("[role=dialog] button", "Add backup"); await closed(p);
  await upToDate(p, 1);
  check("the row names the folder", (await rows(p))[0]?.includes(DISK), JSON.stringify(await rows(p)));
  const files = walkFiles(DISK);
  check("the folder holds the key bundle, the item and the list of items", ["vault/meta/keybundle.json", "vault/meta/index.enc"].every((k) => files.some((f) => f.endsWith(k))) && files.some((f) => /vault\/items\/.+\.enc$/.test(f)), files.join("\n"));
  const leaks = scanFor(files, ["GitHub", "marlowe-dev", "Tr0ub4dor&3-horse"]);
  check("nothing readable is in the folder", leaks.length === 0, leaks.join("; "));
});

step("a WebDAV folder beside it", async (p) => {
  await btn(p, "Add backup"); await waitText(p, "Where to keep it");
  await p.click("[role=dialog] [role=radio]", "WebDAV");
  await p.typeLabel("Name", "Home cloud");
  await p.typeLabel("WebDAV address", `http://127.0.0.1:${DAV_PORT}/dav/`);
  await p.typeLabel("User name", "me");
  await p.typeLabel("Password", "mockpassword");
  await p.click("[role=dialog] button", "Test connection");
  await waitText(p, "enforces safe (conditional) writes", 15000);
  await p.click("[role=dialog] button", "Add backup"); await closed(p);
  await upToDate(p, 2);
  const state = await davState();
  check("the server holds the key bundle and the item below the chosen folder", state.files.includes("dav/hexis/vault/meta/keybundle.json") && state.files.some((f) => /^dav\/hexis\/vault\/items\/.+\.enc$/.test(f)), state.files.join("\n"));
});

step("a second device restores from the folder and keeps using it", async (p) => {
  await core.stop(); await core2.start();
  await p.goto(core2.ui); await firstStart(p);
  await btn(p, "Restore from a backup"); await waitText(p, "Where your backup is");
  await p.typeLabel("Account name", "Restored");
  await p.click("[role=radio]", "Folder on this computer");
  await core2.post("/e2e/pick-next", { path: DISK });
  await btn(p, "Choose folder"); await waitText(p, DISK);
  await btn(p, "Restore vault");
  await waitText(p, "Master password", 30000);
  await unlockUi(p, PW);
  await p.waitFor(`!!document.querySelector('nav[aria-label="Main"]')`, { timeout: 20000 });
  await waitText(p, "GitHub");
  await nav(p, "Backup"); await waitText(p, "Backup folder", 20000);
  await upToDate(p, 2);
  const list = await rows(p);
  check("the folder is the master of the restored vault, and the WebDAV backup came with it", list.some((r) => r.startsWith("Backup folder") && r.includes("Master backup")) && list.some((r) => r.startsWith("Home cloud")), JSON.stringify(list));
  check("no error is shown", !(await has(p, "Not reaching it")));
  await p.shot(`${SP}/shots2/real-kinds-restored.png`);
});

await startDav(); await core.start();
const page = await launch({ width: 1280, height: 900, port: 9745, profile: `${SP}/chrome-e2e-kinds-real` });
try { await runSteps(page, steps, only); }
finally { if (page.logs.length) console.log("\nbrowser console:", [...new Set(page.logs)].slice(0, 10)); await page.close(); await core.stop(); await core2.stop(); dav.kill(); }
finish("real-kinds");
