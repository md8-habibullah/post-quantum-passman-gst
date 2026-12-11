// The account PIN against the REAL core (the HTTP shim over the real Rust backend): set, Lock, the PIN screen, wrong PINs,
// the limited vault, the master password lifting the limit, switching accounts, Log out, and the PIN never reaching a file.
// With a key store (the shim's `--keystore-dir`, standing in for the system's) it also covers the PIN that opens an account
// after the app was closed and started again (decision D70): the saved key, wrong tries counted across restarts, the waits,
// the fifth wrong PIN, and the files alone opening nothing.
import { existsSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { Core, SP, check, finish, freshDir, launch, sleep, text, has, waitText, waitGone, createAccount, firstStart, noDialog, runSteps, unlockUi, btn, nav, settingsPage, setSelect, walkFiles, scanFor } from "./lib.mjs";
const BIN = process.env.E2E_BIN; const only = process.argv[2];
const DATA = freshDir("pin-data");
const KEYS = freshDir("pin-keystore"); // the device secrets: outside the data folder, as the system's key store is
const core = new Core({ bin: BIN, data: DATA, port: 1451, args: ["--keystore-dir", KEYS] });
/** Close the app and start it again on the same data folder and key store. A kill: nothing is saved on the way out. */
const restart = async (extra = []) => { await core.stop(); core.args = ["--keystore-dir", KEYS, ...extra]; await core.start(); };
const secrets = () => (existsSync(KEYS) ? readdirSync(KEYS).filter((f) => f.endsWith(".secret")) : []);
const idOf = async (name) => (await ok("profile_list")).profiles.find((x) => x.displayName === name).id;
const startFile = async (name) => `${DATA}/vaults/${await idOf(name)}/pin-start.json`;
const PW = "correct horse battery staple 8", PW2 = "second long master password 22", PIN = "4829-pin";
const steps = []; const step = (name, fn) => steps.push({ name, fn });
const ok = async (cmd, args = {}) => { const r = await core.ipc(cmd, args); if (r.err) throw new Error(`${cmd}: ${r.err.code} ${r.err.message}`); return r.ok; };
const code = async (cmd, args = {}) => (await core.ipc(cmd, args)).err?.code ?? "ok";
const status = () => ok("vault_status");
const login = (title) => ({ type: "login", title, favorite: false, reprompt: false, tags: [], folder: null, customFields: [], fields: { username: "me@example.com", password: "pw-" + title, url: "", notes: "" } });
const chip = (p, name) => p.click(`button[aria-label^="Account: ${name}"]`);
// The menu starts folded; the open account row opens the other accounts, Lock now and Log out.
const accountsFold = (p) => p.click('[role=dialog] button[aria-controls="menu-accounts"]');

step("an account with one login", async (p) => {
  await p.goto(core.ui); await firstStart(p);
  await createAccount(p, "Marlowe", PW);
  await ok("item_create", { draft: login("Cabin") });
  check("a fresh status has neither PIN flag", (await status()).resumable === undefined && (await status()).limited === undefined);
});

step("Settings > Security > Set PIN, with every refusal explained", async (p) => {
  await settingsPage(p, "Security");
  await waitText(p, "Account PIN");
  await btn(p, "Set PIN");
  await waitText(p, "New PIN");
  await p.typeLabel("Master password", "not the password");
  await p.typeLabel("New PIN", PIN); await p.typeLabel("Repeat the PIN", PIN);
  await p.click("[role=dialog] button[type=submit]");
  await waitText(p, "not your master password");
  check("a wrong master password is refused by the core", (await ok("profile_list")).profiles[0].hasPin === undefined);
  await p.typeLabel("Master password", PW);
  await p.click("[role=dialog] button[type=submit]");
  await noDialog(p);
  check("the PIN is set", (await ok("profile_list")).profiles[0].hasPin === true);
  check("the settings row now offers Change and Remove", (await has(p, "Remove")) && (await has(p, "Change")));
});

step("Lock now parks the vault; the PIN screen opens it limited", async (p) => {
  await btn(p, "Lock now");
  await waitText(p, "Open with PIN");
  const st = await status();
  check("the core says locked but resumable", st.unlocked === false && st.resumable === true, JSON.stringify(st));
  check("every vault command answers locked meanwhile", (await code("item_list")) === "locked" && (await code("backup_list")) === "locked");
  await p.typeLabel("PIN", "000000-no");
  await btn(p, "Open with PIN");
  await waitText(p, "Tries left: 4");
  check("a wrong PIN says how many tries are left", true);
  await p.typeLabel("PIN", PIN);
  await btn(p, "Open with PIN");
  await p.waitFor(`!!document.querySelector('nav[aria-label="Main"]')`, { timeout: 15000, label: "the shell" });
  const after = await status();
  check("opened with the PIN means limited", after.unlocked === true && after.limited === true, JSON.stringify(after));
  await sleep(300);
  check("the sidebar chip says so", await has(p, "On its PIN"));
});

step("a limited vault: secrets and settings ask for the master password, enforced in the core", async (p) => {
  const it = (await ok("item_list"))[0];
  check("reveal without the password is refused", (await code("item_reveal", { id: it.id, password: null })) === "password_required");
  check("edit without the password is refused", (await code("item_begin_edit", { id: it.id, password: null })) === "password_required");
  check("clone without the password is refused", (await code("item_clone", { id: it.id, password: null })) === "password_required");
  check("history_get without the password is refused", (await code("history_get", { id: it.id, version: 1, password: null })) === "password_required");
  check("a backup target cannot be added", (await code("backup_add", { input: { name: "x", endpoint: null, region: "r", bucket: "b", prefix: "", accessKeyId: "AKIA1", secretAccessKey: "s3cret-1", pathStyle: false, enabled: true, master: false, shareInMaster: false } })) === "master_required");
  check("the lock timers cannot change", (await code("app_settings_set", { input: { lockAfterMinutes: 30, lockAfterLeaveSeconds: 300 } })) === "master_required");
  check("a wrong password in the same call is a wrong password", (await code("item_reveal", { id: it.id, password: "nope nope nope" })) === "wrong_password");
  // through the screen: the Cabin login's password asks for the master password
  await p.click("[data-item-row]", "Cabin");
  await p.waitFor(`!!document.querySelector('button[aria-label^="Reveal"]')`, { timeout: 8000 });
  await p.click('button[aria-label^="Reveal"]');
  await waitText(p, "Confirm it is you");
  check("the sheet explains why", await has(p, "opened with its PIN"));
  await p.typeLabel("Master password", PW); await p.press("Enter");
  await waitGone(p, "Confirm it is you");
  check("the password then shows", await has(p, "pw-Cabin"));
  await p.shot(`${SP}/shots2/real-pin-limited.png`);
});

step("the lock timer asks for the master password, then the limit is gone", async (p) => {
  await settingsPage(p, "App lock");
  await p.waitFor(`!!document.querySelector('select[aria-label="Lock after no activity for"]')`, { timeout: 8000 });
  await setSelect(p, "Lock after no activity for", "30");
  await waitText(p, "Confirm it is you");
  check("the sheet names the change", await has(p, "Change the lock timer"));
  await p.typeLabel("Master password", PW); await p.press("Enter");
  await waitGone(p, "Confirm it is you");
  await sleep(300);
  check("the timer was saved by the core", (await ok("app_settings_get")).lockAfterMinutes === 30);
  check("typing the master password lifted the limit", (await status()).limited === undefined);
  await ok("app_settings_set", { input: { lockAfterMinutes: 15, lockAfterLeaveSeconds: 300 } });
});

step("switching: the PIN account waits behind its PIN, the other is locked", async (p) => {
  await createAccount(p, "Atlas", PW2); // Marlowe is parked by the switch
  const list = (await ok("profile_list")).profiles;
  check("Marlowe is waiting behind its PIN", list.find((x) => x.displayName === "Marlowe")?.resumable === true, JSON.stringify(list));
  check("Atlas has no PIN", list.find((x) => x.displayName === "Atlas")?.hasPin === undefined);
  await chip(p, "Atlas");
  await accountsFold(p);
  await waitText(p, "Its PIN opens it");
  check("the account sheet says Marlowe's PIN opens it", true);
  await p.click("[role=dialog] button", "Marlowe");
  await waitText(p, "Open with PIN");
  check("choosing Marlowe asks for its PIN, not its master password", !(await has(p, "Master password\n")));
  await p.typeLabel("PIN", PIN);
  await btn(p, "Open with PIN");
  await p.waitFor(`!!document.querySelector('nav[aria-label="Main"]')`, { timeout: 15000 });
  check("its own items show and only its own", (await ok("item_list")).map((i) => i.title).join() === "Cabin");
  // Atlas had no PIN: leaving it wiped it
  await chip(p, "Marlowe");
  await accountsFold(p);
  await p.click("[role=dialog] button", "Atlas");
  await waitText(p, "Master password");
  check("Atlas needs its master password again", !(await has(p, "Open with PIN")));
  check("Marlowe's PIN does not open Atlas", (await code("vault_unlock_pin", { pin: PIN })) === "locked");
  await unlockUi(p, PW2);
  await p.waitFor(`!!document.querySelector('nav[aria-label="Main"]')`, { timeout: 15000 });
});

step("log out wipes every account and keeps them saved", async (p) => {
  await chip(p, "Atlas");
  await accountsFold(p);
  await btn(p, "Log out");
  await waitText(p, "Choose an account");
  const list = (await ok("profile_list")).profiles;
  check("both accounts are still saved", list.length === 2);
  check("nothing waits behind a PIN any more", list.every((x) => x.resumable === undefined));
  check("the screen does not offer a PIN", !(await has(p, "Its PIN opens it")));
  await p.click("button", "Marlowe");
  await waitText(p, "Master password");
  check("Marlowe needs its master password now", !(await has(p, "Open with PIN")));
  await unlockUi(p, PW);
  await p.waitFor(`!!document.querySelector('nav[aria-label="Main"]')`, { timeout: 15000 });
  check("a master-password unlock is not limited", (await status()).limited === undefined);
});

step("five wrong PINs close the vault for good", async (p) => {
  await btn(p, "Lock now");
  await waitText(p, "Open with PIN");
  for (let n = 4; n >= 1; n--) check(`wrong PIN, ${n} left`, (await code("vault_unlock_pin", { pin: "bad-" + n })) === "wrong_pin");
  check("the fifth says the vault is closed", (await code("vault_unlock_pin", { pin: "bad-0" })) === "pin_locked");
  check("even the right PIN is useless now", (await code("vault_unlock_pin", { pin: PIN })) === "locked");
  check("no longer resumable", (await status()).resumable === undefined);
  // the screen still shows the PIN form (the wipe happened behind its back): the next PIN it sends finds the vault gone and the form explains
  await p.typeLabel("PIN", PIN);
  await btn(p, "Open with PIN");
  await waitText(p, "locked completely in the meantime");
  check("the screen falls back to the master password with a reason", await has(p, "Master password") && !(await has(p, "Open with PIN")));
  await unlockUi(p, PW);
  await p.waitFor(`!!document.querySelector('nav[aria-label="Main"]')`, { timeout: 15000 });
  check("the master password opens it, fully", (await status()).unlocked === true && (await status()).limited === undefined);
});

step("cold start: the PIN saves a key on this device and the device secret stays out of every file", async (p) => {
  await ok("account_pin_set", { password: PW, pin: PIN });
  const list = await ok("profile_list");
  const marlowe = list.profiles.find((x) => x.displayName === "Marlowe");
  check("the account list says the PIN also opens it after a restart", marlowe.pinStart === true && list.pinStartSupported === true, JSON.stringify(marlowe));
  const file = await startFile("Marlowe");
  check("a saved key sits next to the vault", existsSync(file));
  check("one device secret sits in the key store", secrets().length === 1, secrets().join());
  const secretHex = readFileSync(`${KEYS}/${secrets()[0]}`, "utf8").trim();
  const files = walkFiles(DATA);
  check("the device secret is in no file of the data folder", scanFor(files, [secretHex]).length === 0);
  check("the PIN is in no file of the data folder", scanFor(files, [PIN]).length === 0);
  const saved = JSON.parse(readFileSync(file, "utf8"));
  check("the saved key holds a sealed envelope and a count, nothing readable", typeof saved.wrap?.envelope === "string" && saved.failures === 0 && !JSON.stringify(saved).includes("pw-"), JSON.stringify(saved).slice(0, 200));
});

step("cold start: after the app closed, the lock screen asks for the PIN and opens the account limited", async (p) => {
  await restart();
  await p.goto(core.ui);
  await p.waitFor(`document.body.innerText.includes('Open with PIN') || document.body.innerText.includes('Choose an account')`, { timeout: 15000 });
  if (await has(p, "Choose an account")) { check("the account list says its PIN opens it", await has(p, "Its PIN opens it")); await p.click("button", "Marlowe"); }
  await waitText(p, "Open with PIN");
  const st = await status();
  check("closed, with nothing in memory, and the PIN offered", st.unlocked === false && st.resumable === true, JSON.stringify(st));
  check("every vault command answers locked meanwhile", (await code("item_list")) === "locked");
  check("the screen asks for the PIN, not the master password", !(await has(p, "Master password\n")) && (await has(p, "Use the master password instead")));
  await p.shot(`${SP}/shots2/real-pin-cold.png`);
  await p.typeLabel("PIN", "000000-no");
  await btn(p, "Open with PIN");
  await waitText(p, "Tries left: 4");
  check("a wrong PIN says how many tries are left", true);
  check("the count is saved on disk before the answer", JSON.parse(readFileSync(await startFile("Marlowe"), "utf8")).failures === 1);
  await restart(); // closing the app does not give the try back
  await p.goto(core.ui);
  await p.waitFor(`document.body.innerText.includes('Open with PIN') || document.body.innerText.includes('Choose an account')`, { timeout: 15000 });
  if (await has(p, "Choose an account")) await p.click("button", "Marlowe");
  await waitText(p, "Open with PIN");
  check("a wrong PIN after a restart goes on from the old count", (await code("vault_unlock_pin", { pin: "000001-no" })) === "wrong_pin" && JSON.parse(readFileSync(await startFile("Marlowe"), "utf8")).failures === 2);
  await p.typeLabel("PIN", PIN);
  await btn(p, "Open with PIN");
  await p.waitFor(`!!document.querySelector('nav[aria-label="Main"]')`, { timeout: 15000 });
  const open = await status();
  check("the right PIN opens it, limited", open.unlocked === true && open.limited === true, JSON.stringify(open));
  check("its items are there", (await ok("item_list")).map((i) => i.title).includes("Cabin"));
  const id = (await ok("item_list"))[0].id;
  check("a secret still asks for the master password", (await code("item_reveal", { id, password: null })) === "password_required");
  check("the right PIN started the count again", JSON.parse(readFileSync(await startFile("Marlowe"), "utf8")).failures === 0);
});

step("cold start: the third wrong PIN waits, an early try costs nothing", async (p) => {
  await restart(["--pin-waits"]);
  await p.goto(core.ui);
  await p.waitFor(`document.body.innerText.includes('Open with PIN') || document.body.innerText.includes('Choose an account')`, { timeout: 15000 });
  if (await has(p, "Choose an account")) await p.click("button", "Marlowe");
  await waitText(p, "Open with PIN");
  check("wrong 1", (await code("vault_unlock_pin", { pin: "bad-1" })) === "wrong_pin");
  check("wrong 2", (await code("vault_unlock_pin", { pin: "bad-2" })) === "wrong_pin");
  await p.typeLabel("PIN", "bad-3");
  await btn(p, "Open with PIN");
  await waitText(p, "Wait 30 seconds");
  check("the third wrong PIN makes the screen wait, with the tries left", (await has(p, "Tries left: 2")) && !!(await p.eval(`[...document.querySelectorAll('button')].some(b=>/^Wait \\d+ s$/.test(b.innerText.trim()) && b.disabled)`)));
  await p.shot(`${SP}/shots2/real-pin-wait.png`);
  const file = await startFile("Marlowe");
  const before = JSON.parse(readFileSync(file, "utf8"));
  check("the wait is saved on disk", before.failures === 3 && before.notBefore > Date.now());
  check("even the right PIN is refused during the wait", (await code("vault_unlock_pin", { pin: PIN })) === "pin_wait");
  check("and the refusal used no try", JSON.parse(readFileSync(file, "utf8")).failures === 3);
  check("the master password is still the way in", (await has(p, "Use the master password instead")));
  // time passes: the saved moment is moved back, which is all the wait is
  const moved = { ...before, notBefore: 0 }; writeFileSync(file, JSON.stringify(moved));
  check("after the wait the next try runs; the 4th wrong one waits longer", (await code("vault_unlock_pin", { pin: "bad-4" })) === "pin_wait" && JSON.parse(readFileSync(file, "utf8")).failures === 4);
  writeFileSync(file, JSON.stringify({ ...JSON.parse(readFileSync(file, "utf8")), notBefore: 0 }));
  check("after that wait the right PIN opens it", (await code("vault_unlock_pin", { pin: PIN })) === "ok");
});

step("cold start: five wrong PINs delete the saved key and the device secret", async (p) => {
  await restart();
  await p.goto(core.ui);
  await p.waitFor(`document.body.innerText.includes('Open with PIN') || document.body.innerText.includes('Choose an account')`, { timeout: 15000 });
  if (await has(p, "Choose an account")) await p.click("button", "Marlowe");
  await waitText(p, "Open with PIN");
  for (let n = 4; n >= 1; n--) check(`wrong PIN, ${n} left`, (await code("vault_unlock_pin", { pin: "bad-" + n })) === "wrong_pin");
  check("the fifth ends it", (await code("vault_unlock_pin", { pin: "bad-0" })) === "pin_locked");
  check("the saved key is gone", !existsSync(await startFile("Marlowe")));
  check("the device secret is gone", secrets().length === 0);
  check("even the right PIN is useless now", (await code("vault_unlock_pin", { pin: PIN })) === "locked");
  await p.goto(core.ui);
  await p.waitFor(`document.body.innerText.includes('Master password') || document.body.innerText.includes('Choose an account')`, { timeout: 15000 });
  if (await has(p, "Choose an account")) { check("the account list no longer says its PIN opens it", !(await has(p, "Its PIN opens it"))); await p.click("button", "Marlowe"); }
  await waitText(p, "Master password");
  check("only the master password is offered", !(await has(p, "Open with PIN")));
  await unlockUi(p, PW);
  await p.waitFor(`!!document.querySelector('nav[aria-label="Main"]')`, { timeout: 15000 });
  const list = await ok("profile_list");
  check("the PIN itself is still set, its saved key is not", list.profiles.find((x) => x.displayName === "Marlowe").hasPin === true && list.profiles.find((x) => x.displayName === "Marlowe").pinStart === undefined);
});

step("cold start: the files alone open nothing, and Log out takes the saved key away", async (p) => {
  await ok("account_pin_set", { password: PW, pin: PIN }); // turns the saved key back on
  check("a new PIN saves a new key", existsSync(await startFile("Marlowe")) && secrets().length === 1);
  // another device: the data folder came along, the key store did not
  await restart();
  const { rmSync } = await import("node:fs");
  for (const f of secrets()) rmSync(`${KEYS}/${f}`);
  await p.goto(core.ui);
  await p.waitFor(`document.body.innerText.includes('Open with PIN') || document.body.innerText.includes('Choose an account')`, { timeout: 15000 });
  if (await has(p, "Choose an account")) await p.click("button", "Marlowe");
  await waitText(p, "Open with PIN");
  check("without the device secret the right PIN opens nothing", (await code("vault_unlock_pin", { pin: PIN })) === "pin_unavailable");
  check("the unusable key is deleted and the screen says to use the master password", !existsSync(await startFile("Marlowe")));
  // set again, then Log out
  await p.goto(core.ui);
  await p.waitFor(`document.body.innerText.includes('Master password') || document.body.innerText.includes('Choose an account') || !!document.querySelector('nav[aria-label="Main"]')`, { timeout: 15000 });
  if (await has(p, "Choose an account")) await p.click("button", "Marlowe");
  if (await has(p, "Master password")) { await unlockUi(p, PW); await p.waitFor(`!!document.querySelector('nav[aria-label="Main"]')`, { timeout: 15000 }); }
  await ok("account_pin_set", { password: PW, pin: PIN });
  check("a saved key and a device secret again", existsSync(await startFile("Marlowe")) && secrets().length === 1);
  await ok("vault_lock_all");
  check("Log out deleted the saved key", !existsSync(await startFile("Marlowe")));
  check("and the device secret", secrets().length === 0);
  await ok("vault_unlock", { password: PW });
});

step("the PIN is in no file, and removing it needs the master password", async (p) => {
  const files = walkFiles(DATA);
  check("no file of the data folder holds the PIN text", scanFor(files, [PIN]).length === 0, scanFor(files, [PIN]).join());
  check("profiles.json holds an Argon2id hash for it", (await import("node:fs")).readFileSync(`${DATA}/profiles.json`, "utf8").includes("$argon2id$"));
  check("removal with a wrong password is refused", (await code("account_pin_remove", { password: "wrong wrong wrong" })) === "wrong_password");
  await ok("account_pin_set", { password: PW, pin: PIN });
  check("a PIN set again saves its key", existsSync(await startFile("Marlowe")) && secrets().length === 1);
  await ok("account_pin_remove", { password: PW });
  check("removing the PIN deletes the saved key and the device secret", !existsSync(await startFile("Marlowe")) && secrets().length === 0);
  await btn(p, "Lock now");
  await waitText(p, "Master password");
  check("without a PIN, Lock wipes: only the master password", !(await has(p, "Open with PIN")) && (await status()).resumable === undefined);
});

await core.start();
const page = await launch({ width: 1200, height: 1000, port: 9663, profile: `${SP}/chrome-e2e-pin-real` });
try { await runSteps(page, steps, only); } finally { await page.close(); await core.stop(); }
finish("real-pin");
