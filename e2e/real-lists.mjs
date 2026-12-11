// The item list against the REAL core: one flat list with folders in the sidebar, search through notes and old versions, filters and order, several
// web addresses, "open in search", and the list's folder dialogs. Items are made over IPC; everything else is the real UI.
import { Core, SP, check, finish, freshDir, launch, sleep, text, has, waitText, createAccount, firstStart, noDialog, runSteps, unlockUi } from "./lib.mjs";
const BIN = process.env.E2E_BIN; const only = process.argv[2];
const DATA = freshDir("l-data");
const core = new Core({ bin: BIN, data: DATA, port: 1449 });
const PW = "correct horse battery staple 8";
const steps = []; const step = (name, fn) => steps.push({ name, fn });
const ok = async (cmd, args = {}) => { const r = await core.ipc(cmd, args); if (r.err) throw new Error(`${cmd}: ${r.err.code} ${r.err.message}`); return r.ok; };
const items = () => ok("item_list");
const login = (title, over = {}, fields = {}) => ({ type: "login", title, favorite: false, reprompt: false, tags: [], folder: null, customFields: [], fields: { username: "me@example.com", password: "pw-" + title, url: "", notes: "", ...fields }, ...over });
async function rename(id, title) {
  const b = await ok("item_begin_edit", { id, password: PW });
  await ok("item_update", { id, token: b.token, expectedVersion: b.version, draft: { ...b.draft, title } });
}
/** Reloads the page: the core stays unlocked, so the list is read again from it. */
async function reload(p) {
  await p.goto(core.ui);
  await p.waitFor(`!!document.querySelector('[data-item-row],[data-folder-row],[aria-label="Items"]')`, { timeout: 15000, label: "the item list" });
}
const rows = (p) => p.eval(`[...document.querySelectorAll('[data-item-row]')].map((r) => r.querySelector('span.block.truncate.font-semibold')?.textContent ?? '')`);
const folderRows = (p) => p.eval(`[...document.querySelectorAll('[data-folder-row]')].map((r) => r.querySelector('span.truncate')?.textContent ?? '')`);
const sorted = async (p) => (await rows(p)).sort().join();
/** The folder path a row prints under its item, "" for an item that is filed nowhere. */
const pathOf = (p, title) => p.eval(`[...([...document.querySelectorAll('[data-item-row]')].find((r) => r.querySelector('span.block.truncate.font-semibold')?.textContent === ${JSON.stringify(title)})?.querySelectorAll('[data-folder-path] span') ?? [])].map((s) => s.textContent).join('/')`);
const listIs = (p, titles) => p.waitFor(`[...document.querySelectorAll('[data-item-row] span.block.truncate.font-semibold')].map((s) => s.textContent).sort().join() === ${JSON.stringify(titles)}`, { label: `the list to hold ${titles}` });
const EVERY = "Bank,Broker,Cabin,Letters,Mail";
const search = async (p, q) => { await p.typeAria("Search items", q); await sleep(500); };
const clearSearch = async (p) => { await p.typeAria("Search items", ""); await sleep(300); };
const setOrder = (p, value) => p.eval(`(()=>{const l=[...document.querySelectorAll('label')].find((x)=>x.textContent.trim()==='Order'); const el=l&&document.getElementById(l.htmlFor); if(!el) return false; Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype,'value').set.call(el, ${JSON.stringify(value)}); el.dispatchEvent(new Event('change',{bubbles:true})); return true;})()`);
const openTools = (p) => p.click('button[aria-label^="Order and filters"]');

step("account, then items made through the core", async (p) => {
  await p.goto(core.ui); await firstStart(p);
  await createAccount(p, "Marlowe", PW);
  await ok("item_create", { draft: login("Cabin", {}, { url: "https://cabin.example\nhttps://alt.cabin.example", notes: "the alarm code is behind the clock" }) });
  await ok("item_create", { draft: login("Bank", { folder: "Money" }) });
  await ok("item_create", { draft: login("Broker", { folder: "Money/Savings", favorite: true }) });
  await ok("item_create", { draft: login("Mail", { tags: ["daily"] }) });
  const postbox = await ok("item_create", { draft: login("Postbox") });
  await rename(postbox.id, "Letters");
  await reload(p);
  check("five items exist", (await items()).length === 5);
  const cabin = (await items()).find((i) => i.title === "Cabin");
  const view = await ok("item_get", { id: cabin.id });
  check("a login keeps several web addresses, a line each", view.fields.find((f) => f.key === "url").value === "https://cabin.example\nhttps://alt.cabin.example", JSON.stringify(view.fields.find((f) => f.key === "url")));
});

step("a vault with no backup says so above its list, and the note can be put away", async (p) => {
  const note = '[role=note][aria-label="Backup reminder"]';
  await p.waitFor(`!!document.querySelector('${note}')`, { label: "the backup reminder" });
  check("the reminder offers to set one up", await has(p, "Set up a backup"));
  await p.click('button[aria-label="Hide this reminder"]');
  await p.waitFor(`!document.querySelector('${note}')`, { label: "the reminder to go" });
  check("it can be put away", true);
});

step("every item is in one list, and the folders are a tree beside it", async (p) => {
  await listIs(p, EVERY);
  check("filed or not, all five items are listed", true);
  check("the tree shows the top folder, with its inner one still shut", (await folderRows(p)).join() === "Money", (await folderRows(p)).join());
  const paths = [await pathOf(p, "Bank"), await pathOf(p, "Broker"), await pathOf(p, "Cabin")];
  check("each row says where its item is filed", paths.join("|") === "Money|Money/Savings|", paths.join("|"));
  await p.shot(`${SP}/shots2/real-lists-top.png`);
});

step("choose a folder, open it, go deeper, come back by the path", async (p) => {
  await p.click("[data-folder-row]", "Money");
  await listIs(p, "Bank,Broker");
  check("a folder shows what is in it and below it", true);
  await p.click('button[aria-label="Open Money"]');
  await p.waitFor(`[...document.querySelectorAll('[data-folder-row]')].length === 2`, { label: "the inner folder" });
  check("the arrow shows the folders inside", (await folderRows(p)).join() === "Money,Savings", (await folderRows(p)).join());
  await p.click("[data-folder-row]", "Savings");
  await listIs(p, "Broker");
  check("the deepest folder holds its own item", true);
  check("a path shows where you are", await p.eval(`!!document.querySelector('nav[aria-label="Folder path"] [aria-current="page"]')`));
  await p.click('nav[aria-label="Folder path"] button', "Money");
  await listIs(p, "Bank,Broker");
  await p.click('nav[aria-label="Folder path"] button', "All items");
  await listIs(p, EVERY);
  check("the path leads back to every item", true);
});

step("search looks through notes, and says where it found the words", async (p) => {
  await search(p, "alarm clock");
  await waitText(p, "Found in Notes");
  check("a note is found, from any folder", (await rows(p)).join() === "Cabin", (await rows(p)).join());
  await clearSearch(p); await search(p, "bank");
  await listIs(p, "Bank");
  check("an item in a folder is found by its title, with its folder shown", (await pathOf(p, "Bank")) === "Money", await pathOf(p, "Bank"));
  await clearSearch(p); await search(p, "pw-Cabin");
  await waitText(p, "Nothing matches");
  check("a password is never searched", true);
  await clearSearch(p);
});

step("earlier versions are only searched when the tick is on", async (p) => {
  await search(p, "postbox");
  await waitText(p, "Nothing matches");
  check("the old title finds nothing at first", (await rows(p)).length === 0);
  await p.click("input[type=checkbox]");
  await waitText(p, "Earlier version 1");
  check("with the tick, the item is found by the title it had before", (await rows(p)).join() === "Letters", (await rows(p)).join());
  await p.click("input[type=checkbox]");
  await clearSearch(p);
});

step("filters and order", async (p) => {
  await openTools(p);
  await waitText(p, "Number of versions");
  await p.typeLabel("At least", "2");
  await sleep(300);
  check("a version count filter keeps only items with that many versions, from every folder", (await rows(p)).join() === "Letters", (await rows(p)).join());
  await p.click("button", "Clear filters");
  await sleep(200);
  await p.click("button[aria-pressed]", "Login");
  check("a type filter is switched on", await p.eval(`!!document.querySelector('button[aria-pressed="true"]')`));
  await p.click("button", "Clear filters");
  await p.click('[role=switch][aria-label="Favorites only"]');
  await sleep(200);
  check("favorites only reaches into folders", (await rows(p)).join() === "Broker", (await rows(p)).join());
  await p.click("button", "Clear filters");
  check("the order can be set", await setOrder(p, "title-desc"));
  await sleep(300);
  check("the list follows the chosen order", (await rows(p)).join() === "Mail,Letters,Cabin,Broker,Bank", (await rows(p)).join());
  check("the core keeps the order", (await ok("device_get")).listSort === "title-desc");
  await setOrder(p, "title-asc"); await sleep(300);
  check("the other way round", (await rows(p)).join() === "Bank,Broker,Cabin,Letters,Mail", (await rows(p)).join());
  await p.click("button", "Done");
  await p.click('button[aria-label^="Sort:"]');
  await p.click("[role=menuitemcheckbox]", "Show headings");
  await p.waitFor(`[...document.querySelectorAll('.list-heading')].map((h) => h.textContent).join() === 'B,C,L,M'`, { label: "letter headings" });
  check("headings are the person's choice, and the core keeps it", (await ok("device_get")).listHeadings === true);
  await p.click('button[aria-label^="Sort:"]');
  await p.click("[role=menuitemcheckbox]", "Show headings");
  await p.waitFor(`!document.querySelector('.list-heading')`, { label: "no headings" });
});

step("make a folder, move an item into it, remove the folder", async (p) => {
  await p.click('button[aria-label="Add folder"]');
  await waitText(p, "Make folder");
  await p.typeLabel("Name", "Clients");
  await p.click("[role=dialog] button[type=submit]");
  await noDialog(p);
  await waitText(p, "Clients");
  check("an empty folder is kept", (await folderRows(p)).includes("Clients") && (await ok("prefs_get")).folders.includes("Clients"));
  await p.rightClick("[data-item-row]", "Mail");
  await p.click("[role=menuitem]", "Move to folder");
  await waitText(p, "Move “Mail”");
  await p.click("[role=dialog] button", "Clients");
  await noDialog(p);
  await p.waitFor(`[...document.querySelectorAll('[data-item-row]')].some((r) => r.textContent.includes('Mail') && r.querySelector('[data-folder-path]'))`, { label: "Mail to show its folder" });
  check("the item stays in the list and names its new folder", (await pathOf(p, "Mail")) === "Clients" && (await sorted(p)) === EVERY, await sorted(p));
  check("the core has it in the folder", (await items()).find((i) => i.title === "Mail").folder === "Clients");
  await p.click("[data-folder-row]", "Clients");
  await listIs(p, "Mail");
  await p.click('button[aria-label="Remove this folder"]');
  await waitText(p, "Remove folder");
  check("removing a folder says nothing is deleted", await has(p, "Nothing is deleted"));
  await p.click("[role=dialog] button", "Remove folder");
  await noDialog(p);
  await listIs(p, EVERY);
  check("what was inside moved up and the folder is gone", (await items()).find((i) => i.title === "Mail").folder === null && !(await ok("prefs_get")).folders.includes("Clients"));
});

step("an item's several web addresses: each can be opened, and the editor keeps them", async (p) => {
  await p.click("[data-item-row]", "Cabin");
  await waitText(p, "Website 1");
  check("every address has its own row", (await has(p, "https://cabin.example")) && (await has(p, "https://alt.cabin.example")) && (await has(p, "Website 2")));
  await p.click("button", "Edit");
  await p.waitFor(`[...document.querySelectorAll('[role=dialog] label')].some((l) => l.textContent.trim() === 'Website 2')`, { label: "the second address box" });
  check("the editor has a box for each address and a way to add another", (await has(p, "Add another website")));
  await p.click('[role=dialog] button[aria-label^="Remove website 2"]');
  await p.click("[role=dialog] button", "Save changes");
  await noDialog(p);
  await sleep(400);
  const cabin = (await items()).find((i) => i.title === "Cabin");
  const v = await ok("item_get", { id: cabin.id });
  check("removing an address in the editor keeps the other", v.fields.find((f) => f.key === "url").value === "https://cabin.example", JSON.stringify(v.fields.find((f) => f.key === "url")));
});

step("deleting forever from the trash needs the sum while the item is recent", async (p) => {
  const m = (await items()).find((i) => i.title === "Letters");
  await ok("item_trash", { id: m.id });
  const plan = await ok("item_purge_plan", { id: m.id });
  check("a plan for a recent item carries a sum and no answer", plan.recent === true && typeof plan.sum === "string" && !JSON.stringify(plan).includes("answer"));
  const r1 = await core.ipc("item_purge", { id: m.id, password: PW, answer: null });
  check("no answer is refused", r1.err?.code === "wrong_answer", JSON.stringify(r1));
  const still = (await ok("trash_list")).some((t) => t.id === m.id);
  check("a refused delete erases nothing", still);
});

step("open in search: after unlocking, the cursor is in the search box", async (p) => {
  await ok("device_set_open_in_search", { on: true });
  await ok("vault_lock");
  await p.goto(core.ui);
  await waitText(p, "Master password");
  await unlockUi(p, PW);
  await p.waitFor(`document.activeElement && document.activeElement.matches('[data-search]')`, { timeout: 15000, label: "the search box focused" });
  check("the search box has the cursor right after the vault opens", true);
  await ok("device_set_open_in_search", { on: false });
});

step("the sidebar can be closed and opened, and the core remembers which", async (p) => {
  const chips = () => p.eval(`!!document.querySelector('[role=tablist][aria-label="Item type"]')`);
  await reload(p);
  await p.click('button[aria-label="Collapse sidebar"]');
  await p.waitFor(`!!document.querySelector('button[aria-label="Expand sidebar"]')`, { label: "the icon rail" });
  check("closed, the type filters move above the list", await chips());
  check("the core keeps the choice", (await ok("device_get")).sidebarOpen === false);
  await reload(p);
  await p.waitFor(`!!document.querySelector('button[aria-label="Expand sidebar"]')`, { label: "the rail after a reload" });
  check("it is still closed after a reload", true);
  await p.click('button[aria-label="Expand sidebar"]');
  await p.waitFor(`!!document.querySelector('button[aria-label="Collapse sidebar"]')`, { label: "the sidebar again" });
  check("open again, with no filter chips", !(await chips()) && (await ok("device_get")).sidebarOpen === true);
});

await core.start();
const page = await launch({ width: 1200, height: 1000, port: 9662, profile: `${SP}/chrome-e2e-lists` });
try { await runSteps(page, steps, only); } finally { await page.close(); await core.stop(); }
finish("real-lists");
