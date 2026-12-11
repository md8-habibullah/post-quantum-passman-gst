// Freeze Settings (decision D71) against the REAL core (the HTTP shim over the real Rust backend): one tap in the account menu
// freezes, the core refuses every setting before it runs, the vault and everything set up keep working, the freeze survives a
// lock and a restart, and only the master password unfreezes.
import { readFileSync } from "node:fs";
import { Core, check, finish, freshDir, launch, text, has, waitText, waitGone, createAccount, firstStart, runSteps, unlockUi, btn, nav, reprompt, noDialog } from "./lib.mjs";
const BIN = process.env.E2E_BIN; const only = process.argv[2];
const DATA = freshDir("freeze-data");
const core = new Core({ bin: BIN, data: DATA, port: 1458 });
const PW = "correct horse battery staple 9";
const steps = []; const step = (name, fn) => steps.push({ name, fn });
const ok = async (cmd, args = {}) => { const r = await core.ipc(cmd, args); if (r.err) throw new Error(`${cmd}: ${r.err.code} ${r.err.message}`); return r.ok; };
const code = async (cmd, args = {}) => (await core.ipc(cmd, args)).err?.code ?? "ok";
const frozen = async () => (await ok("device_get")).settingsFrozen === true;
const deviceFile = () => { try { return JSON.parse(readFileSync(`${DATA}/device.json`, "utf8")); } catch { return {}; } };
const login = (title) => ({ type: "login", title, favorite: false, reprompt: false, tags: [], folder: null, customFields: [], fields: { username: "me@example.com", password: "pw-" + title, url: "", notes: "" } });
const chip = (p) => p.click('button[aria-label^="Account: Marlowe"]');
const menuHas = async (p, s) => (await p.eval(`(document.querySelector('[role=dialog]')||document.body).innerText`)).includes(s);

step("an account with one login and the usual settings", async (p) => {
  await p.goto(core.ui); await firstStart(p);
  await createAccount(p, "Marlowe", PW);
  await ok("item_create", { draft: login("Cabin") });
  check("a new device is not frozen", !(await frozen()) && deviceFile().settingsFrozen === undefined);
  check("the settings can be changed", (await ok("device_set_clipboard_clear", { seconds: 60 })).clipboardClear === 60);
  await ok("device_set_clipboard_clear", { seconds: 30 });
});

step("one tap in the account menu freezes, with no password", async (p) => {
  await chip(p);
  await p.waitFor(`document.body.innerText.includes('Freeze settings')`, { timeout: 5000 });
  check("the menu offers Freeze settings", await menuHas(p, "Freeze settings"));
  await p.click("[role=dialog] button", "Freeze settings");
  await waitText(p, "Settings are frozen.");
  check("the core says frozen", await frozen());
  check("no password sheet was asked", !(await has(p, "Confirm it is you")));
  check("device.json holds it, so it is not just on the screen", deviceFile().settingsFrozen === true, JSON.stringify(deviceFile()));
  await chip(p);
  await p.waitFor(`document.body.innerText.includes('Unfreeze settings')`, { timeout: 5000 });
  check("the menu now offers Unfreeze settings, and Settings says Frozen", (await menuHas(p, "Unfreeze settings")) && (await menuHas(p, "Frozen")));
  await p.press("Escape");
});

step("the core refuses every setting before it runs", async () => {
  for (const [cmd, args] of [
    ["device_set_clipboard_clear", { seconds: 60 }], ["device_set_theme", { theme: "dark" }], ["device_set_time_zone", { zone: "Asia/Dhaka" }],
    ["device_set_time_check", { on: false }], ["device_set_open_in_search", { on: true }], ["device_set_site_icons", { on: false }],
    ["app_settings_set", {}], ["gate_configure", {}], ["disguise_set", {}], ["bridge_set", {}], ["backup_add", {}],
    ["account_pin_set", { password: PW, pin: "4829-pin" }], ["vault_change_password", { oldPassword: PW, newPassword: "another long password" }],
    ["profile_create", { displayName: "Intruder", password: PW }], ["profile_rename", {}], ["profile_remove", {}],
  ]) check(`${cmd} answers frozen`, (await code(cmd, args)) === "frozen", await code(cmd, args));
  check("nothing was changed", (await ok("device_get")).clipboardClear === 30 && (await ok("profile_list")).profiles.length === 1);
});

step("the vault and everything set up keep working", async (p) => {
  const made = await ok("item_create", { draft: login("Boat") });
  check("an item can still be added", !!made && (await ok("item_list")).length === 2);
  check("the list order is a view choice and still works", (await code("device_set_list_sort", { order: "title-asc" })) === "ok");
  check("sync and the lock still answer", (await code("sync_flush")) === "ok" && (await code("app_settings_get")) === "ok");
  await p.goto(core.ui); // the item was added behind the page's back: load the list again
  await p.waitFor(`!!document.querySelector('nav[aria-label="Main"]')`, { timeout: 15000, label: "app shell" });
  await waitText(p, "Boat");
  check("the item list shows the new item while frozen", true);
});

step("Settings is one frozen page", async (p) => {
  await nav(p, "Settings");
  await waitText(p, "Settings are frozen");
  const t = await text(p);
  check("it offers the master password and shows none of the settings", t.includes("Unfreeze with master password") && !t.includes("App lock") && !t.includes("Clipboard"), t.slice(0, 300));
  await p.shot(`${process.env.SP}/shots2/real-freeze-settings.png`);
});

step("a lock and a restart do not unfreeze", async (p) => {
  await btn(p, "Lock now");
  await waitText(p, "Master password");
  check("still frozen while locked", await frozen());
  check("a locked vault cannot unfreeze", (await code("settings_unfreeze", { password: PW })) === "locked");
  await unlockUi(p, PW);
  await p.waitFor(`!!document.querySelector('nav[aria-label="Main"]')`, { timeout: 15000, label: "app shell" });
  check("still frozen after unlocking", await frozen());
  await core.stop(); await core.start();
  await p.goto(core.ui);
  await waitText(p, "Master password");
  check("still frozen after the app was closed and started again", await frozen());
  await unlockUi(p, PW);
  await p.waitFor(`!!document.querySelector('nav[aria-label="Main"]')`, { timeout: 15000, label: "app shell" });
});

step("only the master password unfreezes", async (p) => {
  check("a wrong password does not", (await code("settings_unfreeze", { password: "not the password" })) === "wrong_password" && (await frozen()));
  await nav(p, "Settings");
  await waitText(p, "Settings are frozen");
  await btn(p, "Unfreeze with master password");
  await waitText(p, "Confirm it is you");
  await p.typeLabel("Master password", "not the password"); await p.press("Enter");
  await waitText(p, "That master password is not right.");
  check("the sheet stays open on a wrong password", (await has(p, "Confirm it is you")) && (await frozen()));
  await p.typeLabel("Master password", PW); await p.press("Enter");
  await waitGone(p, "Confirm it is you");
  await waitText(p, "Settings are unfrozen.");
  check("the right one unfreezes", !(await frozen()) && deviceFile().settingsFrozen === undefined, JSON.stringify(deviceFile()));
  await p.waitFor(`document.body.innerText.includes('Security') && !document.body.innerText.includes('Settings are frozen')`, { timeout: 6000 });
  check("the settings are back and can be changed", (await code("device_set_clipboard_clear", { seconds: 60 })) === "ok");
  await ok("device_set_clipboard_clear", { seconds: 30 });
});

await core.start();
const page = await launch({ width: 1200, height: 1000, port: 9665, profile: `${process.env.SP}/chrome-e2e-freeze-real` });
try { await runSteps(page, steps, only); } finally { await page.close(); await core.stop(); }
finish("real-freeze");
