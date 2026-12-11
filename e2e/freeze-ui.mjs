// Freeze Settings (decision D71), in the browser PREVIEW backend: the account menu freezes with one tap, Settings turn into one calm
// page, "Add account" goes away, the vault itself keeps working, and only the master password unfreezes (a wrong one keeps the sheet
// open). The real rules are in src-tauri/src/storage/freeze.rs, app_tests.rs and e2e/real-freeze.mjs.
import { launch } from "./cdp.mjs";
const SP = process.env.SP; const base = "http://localhost:1431/";
const PW = "preview-vault-1";
let bad = 0; const check = (n, c, extra = "") => { console.log(`${c ? "PASS" : "FAIL"} ${n}${!c && extra ? ` (${String(extra).slice(0, 300)})` : ""}`); if (!c) bad++; };
const p = await launch({ width: 420, height: 860, port: 9643, profile: `${SP}/chrome-e2e-freeze`, mobile: true });
const text = () => p.text();
const waitText = (s, timeout = 8000) => p.waitFor(`document.body.innerText.includes(${JSON.stringify(s)})`, { timeout, label: `text “${s}”` });
const waitGone = (s, timeout = 8000) => p.waitFor(`!document.body.innerText.includes(${JSON.stringify(s)})`, { timeout, label: `gone “${s}”` });
const menuText = () => p.eval(`(document.querySelector('[role=dialog]')||document.body).innerText`);
const openMenu = async () => { await p.click("button", "Account: Marlowe"); await p.waitFor(`document.body.innerText.includes('Log out')`, { timeout: 4000 }); };
try {
  // ---- not frozen: the menu offers it, Settings is the usual list
  await p.goto(base + "?vault=unlocked&filter=all");
  await p.waitFor(`!!document.querySelector('[aria-label="Items"]')`, { timeout: 12000 });
  await openMenu();
  let t = await menuText();
  check("the account menu has Freeze settings next to Settings", t.includes("Freeze settings") && t.includes("Settings") && !t.includes("Unfreeze"), t);
  check("nothing says Frozen yet", !t.includes("Frozen"));
  await p.shot(`${SP}/shots2/freeze-menu-open.png`);

  // ---- one tap, no password
  await p.click("[role=dialog] button", "Freeze settings");
  await waitText("Settings are frozen.");
  check("one tap freezes, with no password asked", !(await text()).includes("Confirm it is you"));
  await openMenu();
  t = await menuText();
  check("the menu now offers Unfreeze, and Settings says Frozen", t.includes("Unfreeze settings") && !t.includes("Freeze settings\n") && /Settings\s*\n?\s*Frozen/.test(t), t);
  await p.click("[role=dialog] button", "Switch account");
  t = await menuText();
  check("Add account is gone from the menu while frozen", !t.includes("Add account"), t);
  await p.shot(`${SP}/shots2/freeze-menu-frozen.png`);

  // ---- Settings is one calm page, not the list
  await p.click("[role=dialog] button", "Settings");
  await waitText("Settings are frozen");
  t = await text();
  check("Settings shows the frozen page with the way out", t.includes("Your vault, sync, autofill and locks work as before") && t.includes("Unfreeze with master password"), t);
  check("none of the settings is on that page", !t.includes("App lock") && !t.includes("Clipboard") && !t.includes("Date and time") && !t.includes("Theme"), t);
  await p.shot(`${SP}/shots2/freeze-settings.png`);

  // ---- the vault keeps working while frozen
  await p.goto(base + "?vault=unlocked&frozen=1&filter=all");
  await p.waitFor(`!!document.querySelector('[aria-label="Items"]') && document.querySelectorAll('[aria-label="Items"] li, [aria-label="Items"] [role=option], [aria-label="Items"] button').length > 0`, { timeout: 12000 });
  check("the items are listed while frozen", true);
  check("opening the account menu while frozen still offers Lock now and Log out", await (async () => { await openMenu(); const m = await menuText(); await p.press("Escape"); return m.includes("Lock now") && m.includes("Log out"); })());

  // ---- the Backup view (reached from the sidebar's backup card, outside Settings) shows the freeze and offers no change
  await p.goto(base + "?vault=unlocked&frozen=1&filter=backup");
  await waitText("Backup");
  await waitText("Settings are frozen. Your backups keep running");
  await waitText("Back up everything now");
  t = await text();
  const hasAdd = () => p.eval(`!!document.querySelector('button[aria-label="Add backup"]') || [...document.querySelectorAll('button')].some(b=>/^Add (your first )?backup$/.test(b.innerText.trim()))`);
  check("the Backup view says the targets cannot be changed and offers no Add", t.includes("cannot be added, changed or removed") && !(await hasAdd()), t);
  check("it still offers Back up everything now", t.includes("Back up everything now"));
  await p.shot(`${SP}/shots2/freeze-backup.png`);
  await p.goto(base + "?vault=unlocked&filter=backup");
  await waitText("Back up everything now");
  check("unfrozen, the Backup view offers Add backup again", (await hasAdd()) && !(await text()).includes("Settings are frozen"));

  // ---- a wrong master password keeps the sheet open, the right one unfreezes
  await p.goto(base + "?vault=unlocked&frozen=1&filter=settings");
  await waitText("Settings are frozen");
  await p.click("button", "Unfreeze with master password");
  await waitText("Confirm it is you");
  await p.typeLabel("Master password", "not the password");
  await p.press("Enter");
  await waitText("That master password is not right.");
  check("a wrong master password keeps the sheet open and says so", (await text()).includes("Confirm it is you"));
  await p.typeLabel("Master password", PW);
  await p.press("Enter");
  await waitText("Settings are unfrozen.");
  await waitGone("Confirm it is you");
  await p.waitFor(`document.body.innerText.includes('Security') && !document.body.innerText.includes('Settings are frozen')`, { timeout: 6000 });
  t = await text();
  check("the master password unfreezes it and the settings come back", t.includes("Security") && t.includes("Theme"), t);
  await p.shot(`${SP}/shots2/freeze-unfrozen.png`);

  // ---- frozen, locked: no Add account on the lock screen either
  await p.goto(base + "?vault=unlocked&frozen=1&filter=all");
  await p.waitFor(`!!document.querySelector('[aria-label="Items"]')`, { timeout: 12000 });
  await openMenu();
  await p.click("[role=dialog] button", "Lock now");
  await waitText("Your vault is locked");
  check("a lock does not unfreeze: the lock screen still offers to choose another account", (await text()).includes("Choose another account"));
  await p.click("button", "Choose another account");
  await waitText("Choose an account");
  t = await text();
  check("the account list says Add account must wait", t.includes("Settings are frozen, so no account can be added") && !(await p.eval(`[...document.querySelectorAll('button')].some(b=>b.innerText.trim()==='Add account')`)), t);
  await p.shot(`${SP}/shots2/freeze-picker.png`);
} catch (e) { console.log("FAIL", e.message); bad++; }
await p.close?.();
console.log(bad ? `\n${bad} FAILED` : "\nall passed");
process.exit(bad ? 1 : 0);
