// The password report against the REAL core: what it lists, what it never shows, the logins that ask for the master
// password, a vault opened with the PIN, and the ways to get there. Items are made over IPC; the rest is the real UI.
import { Core, SP, check, finish, freshDir, launch, text, waitText, createAccount, firstStart, nav, btn, reprompt, settingsPage, runSteps } from "./lib.mjs";

const BIN = process.env.E2E_BIN; const only = process.argv[2];
const DATA = freshDir("report-data");
const core = new Core({ bin: BIN, data: DATA, port: 1459 });
const PW = "correct horse battery staple 7", PIN = "4829-pin";
const SHARED = "Zq7!vv-shared-Lm2x", STRONG = "kX9#mQ2vTz!8pLd4wR6s", COMMON = "password1";
const steps = []; const step = (name, fn) => steps.push({ name, fn });
const ok = async (cmd, args = {}) => { const r = await core.ipc(cmd, args); if (r.err) throw new Error(`${cmd}: ${r.err.code} ${r.err.message}`); return r.ok; };
const login = (title, password, over = {}) => ({ type: "login", title, favorite: false, reprompt: false, tags: [], folder: null, customFields: [], fields: { username: "me@example.com", password }, ...over });
const page = (p) => p.eval(`document.querySelector('section[aria-label="Password report"]')?.innerText ?? ''`);
const onReport = (p, say) => p.waitFor(`(document.querySelector('section[aria-label="Password report"]')?.innerText ?? '').includes(${JSON.stringify(say)})`, { timeout: 15000, label: `the report to say “${say}”` });
const noSecrets = async (p) => { const html = await p.eval("document.documentElement.outerHTML"); return [SHARED, STRONG, COMMON, "123456"].filter((s) => html.includes(s)); };

step("an account with repeated, weak, strong and ask-again passwords", async (p) => {
  await p.goto(core.ui); await firstStart(p);
  await createAccount(p, "Marlowe", PW);
  await ok("item_create", { draft: login("Forum", SHARED) });
  await ok("item_create", { draft: login("Shop", SHARED) });
  await ok("item_create", { draft: login("Old router", COMMON) });
  await ok("item_create", { draft: login("Mail", STRONG) });
  await ok("item_create", { draft: login("Bank", SHARED, { reprompt: true }) });
  await p.goto(core.ui);
  await p.waitFor(`!!document.querySelector('nav[aria-label="Main"]')`, { timeout: 15000, label: "app shell" });
});

step("Settings > Password report names them and shows no password", async (p) => {
  await settingsPage(p, "Password report");
  await onReport(p, "Weak passwords");
  const t = await page(p);
  check("it counts what it looked at", t.includes("1 weak and 2 repeated.") && t.includes("4 passwords checked"), t);
  check("the two that share a password are together", /These 2 share one password\s+[\s\S]*Forum[\s\S]*Shop/.test(t), t);
  check("the common one is listed with its reason", t.includes("Old router") && t.includes("A very common password"), t);
  check("the strong one is not listed", !t.includes("Mail"), t);
  check("the ask-again login is left out and said so", t.includes("1 login not checked") && !t.includes("Bank"), t);
  check("no password is anywhere in the page", (await noSecrets(p)).length === 0, (await noSecrets(p)).join());
  await p.shot(`${SP}/shots2/real-report-desktop.png`);
});

step("Check them too asks for the master password, and a wrong one gets nothing", async (p) => {
  await btn(p, "Check them too");
  await waitText(p, "Confirm it is you");
  await p.typeLabel("Master password", "not the password"); await p.press("Enter");
  await waitText(p, "That master password is not right.");
  check("still left out after a wrong password", !(await page(p)).includes("Bank"));
  await p.typeLabel("Master password", PW); await p.press("Enter");
  await onReport(p, "These 3 share one password");
  const t = await page(p);
  check("now the bank is in the group, and nothing is left out", t.includes("Bank") && !t.includes("not checked") && t.includes("5 passwords checked"), t);
});

step("a tap opens the login, and Settings comes back to the report", async (p) => {
  await p.click('section[aria-label="Password report"] button', "Old router");
  await p.waitFor(`!document.querySelector('section[aria-label="Password report"]') && document.body.innerText.includes('Old router')`, { timeout: 10000, label: "the login" });
  check("the login is open", (await text(p)).includes("me@example.com"));
  await nav(p, "Settings");
  await onReport(p, "Weak passwords");
  check("back on the report", true);
  await nav(p, "All items");
  await nav(p, "Settings");
  await p.waitFor(`!!document.querySelector('nav[aria-label="Settings categories"]')`);
  check("a later visit starts at the first page again", !(await p.eval(`!!document.querySelector('section[aria-label="Password report"]')`)));
});

step("Ctrl K finds it", async (p) => {
  await nav(p, "All items");
  await p.key("k", { ctrl: true });
  await p.waitFor(`!!document.querySelector('[role=combobox]')`);
  await p.typeAria("Find an item or a command", "weak");
  await p.press("Enter");
  await onReport(p, "Weak passwords");
  check("the command opens the report page", true);
});

step("a phone-sized window", async (p) => {
  await p.viewport(390, 844, true);
  await p.goto(core.ui);
  await p.waitFor(`!!document.querySelector('nav')`, { timeout: 15000, label: "app shell" });
  // the phone's bottom bar has three tabs; Settings is a row of the account menu
  await p.click('button[aria-label^="Account:"]');
  await p.click("[role=dialog] button", "Settings");
  await p.click('section[aria-label="Settings"] button', "Password report");
  await onReport(p, "Weak passwords");
  check("nothing runs off the side", await p.eval("document.documentElement.scrollWidth <= 390"));
  await p.shot(`${SP}/shots2/real-report-phone.png`);
  await p.viewport(1200, 900, false);
});

step("opened with the PIN, the report waits for the master password", async (p) => {
  await ok("account_pin_set", { password: PW, pin: PIN });
  await ok("vault_lock");
  await ok("vault_unlock_pin", { pin: PIN });
  await p.goto(core.ui);
  await p.waitFor(`!!document.querySelector('nav[aria-label="Main"]')`, { timeout: 15000, label: "app shell" });
  await settingsPage(p, "Password report");
  await onReport(p, "This vault was opened with its PIN");
  const t = await page(p);
  check("nothing is listed before the password", !["Forum", "Shop", "Old router", "Bank"].some((n) => t.includes(n)), t);
  await btn(p, "Check passwords");
  await reprompt(p, PW);
  await onReport(p, "Weak passwords");
  check("with it, everything is checked", (await page(p)).includes("5 passwords checked"));
  check("and the vault stays limited", (await ok("vault_status")).limited === true);
});

let ui;
try {
  await core.start();
  ui = await launch({ width: 1200, height: 900, port: 9682, profile: `${SP}/chrome-e2e-report` });
  await runSteps(ui, steps, only);
} finally {
  await ui?.close();
  await core.stop();
}
finish("report");
