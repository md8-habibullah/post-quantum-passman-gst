// The PIN that opens an account after Hexis was closed (decision D70), in the browser PREVIEW backend: the lock screen asks for the PIN
// first, wrong tries count down and wait, five end it and only the master password is left, the master password is always one tap
// away, Log out takes the PIN start away. The real rules are in src-tauri/src/storage/app_tests.rs and e2e/real-pin.mjs.
import { launch } from "./cdp.mjs";
const SP = process.env.SP; const base = "http://localhost:1431/";
const PW = "preview-vault-1", PIN = "1234";
let bad = 0; const check = (n, c, extra = "") => { console.log(`${c ? "PASS" : "FAIL"} ${n}${!c && extra ? ` (${extra})` : ""}`); if (!c) bad++; };
const p = await launch({ width: 420, height: 860, port: 9641, profile: `${SP}/chrome-e2e-pinstart`, mobile: true });
const text = () => p.text();
const waitText = (s, timeout = 8000) => p.waitFor(`document.body.innerText.includes(${JSON.stringify(s)})`, { timeout, label: `text “${s}”` });
const waitReady = () => p.waitFor(`document.querySelector('[aria-label="Items"]') && !document.body.innerText.includes('Your vault is locked')`, { timeout: 12000 });
const tryPin = async (pin) => { await p.typeLabel("PIN", pin); await p.click("button", "Open with PIN"); };
try {
  // ---- a closed app whose account has a PIN: the PIN is asked for first
  await p.goto(base + "?vault=pin&pinwait=1");
  await waitText("Open with PIN");
  let t = await text();
  check("the lock screen names the account and asks for its PIN", t.includes("Marlowe") && t.includes("Its PIN opens it") && t.includes("Open with PIN"), t);
  check("it does not ask for the master password first", !t.includes("Master password\n") && !(await p.eval(`!!document.querySelector('input[autocomplete="current-password"]')`)));
  check("the master password is one tap away", t.includes("Use the master password instead"));
  await p.shot(`${SP}/shots2/pinstart-lock.png`);

  // ---- wrong tries: two plain, the third waits
  await tryPin("0000"); await waitText("Tries left: 4");
  check("a first wrong PIN says how many tries are left", (await text()).includes("Tries left: 4"));
  await tryPin("0001"); await waitText("Tries left: 3");
  await tryPin("0002"); await waitText("Wait 30 seconds");
  t = await text();
  check("the third wrong PIN makes the screen wait and count down", /Wait \d+ seconds?/.test(t) && t.includes("Tries left: 2"), t);
  check("while waiting the button is off and shows the seconds", await p.eval(`(()=>{const b=[...document.querySelectorAll('button')].find(x=>/^Wait \\d+ s$/.test(x.innerText.trim())); return !!b && b.disabled})()`));
  await p.shot(`${SP}/shots2/pinstart-wait.png`);
  const first = await p.eval(`(document.body.innerText.match(/Wait (\\d+) seconds?/)||[])[1]`);
  await new Promise((r) => setTimeout(r, 2300));
  const later = await p.eval(`(document.body.innerText.match(/Wait (\\d+) seconds?/)||[])[1]`);
  check("the countdown runs down by itself", Number(later) < Number(first), `${first} then ${later}`);
  check("the master password stays one tap away during the wait", (await text()).includes("Use the master password instead"));

  // ---- the master password opens it in full, and the PIN is not used up
  await p.click("button", "Use the master password instead");
  await p.typeLabel("Master password", PW);
  await p.click("button", "Unlock");
  await waitReady();
  check("the master password opens the account", true);

  // ---- five wrong tries end it: only the master password is left
  await p.goto(base + "?vault=pin");
  await waitText("Open with PIN");
  for (let i = 0; i < 4; i += 1) { await tryPin("9999"); await waitText(`Tries left: ${4 - i}`); }
  await tryPin("9999");
  await waitText("Too many wrong PINs");
  t = await text();
  check("the fifth wrong PIN says so and shows the master password", t.includes("Too many wrong PINs") && !!(await p.eval(`!!document.querySelector('input[autocomplete="current-password"]')`)), t);
  check("there is no way back to the PIN", !t.includes("Use the PIN instead") && !t.includes("Open with PIN"));
  await p.shot(`${SP}/shots2/pinstart-locked.png`);
  await p.typeLabel("Master password", PW);
  await p.click("button", "Unlock");
  await waitReady();
  await p.goto(base + "?vault=unlocked&pinstart=1&filter=settings&page=security");
  await waitText("Account PIN");
  t = await text();
  check("Settings says the PIN also opens Hexis when it starts", t.includes("Opens this account when Hexis starts") || t.includes("when Hexis starts"), t.slice(0, 600));

  // ---- the right PIN opens it, limited; Log out takes the PIN start away
  await p.goto(base + "?vault=pin");
  await waitText("Open with PIN");
  await tryPin(PIN);
  await waitReady();
  check("the right PIN opens the account", true);
  await p.click("button", "Account: Marlowe");
  await p.waitFor(`document.body.innerText.includes('Log out')`, { timeout: 4000 });
  await p.click("[role=dialog] button", "Log out");
  await waitText("Choose an account");
  t = await text();
  check("after Log out the account list no longer says its PIN opens it", t.includes("Marlowe") && !t.includes("Its PIN opens it"), t);
  await p.click("button", "Marlowe");
  await waitText("Your vault is locked");
  t = await text();
  check("choosing it asks for the master password only", !t.includes("Open with PIN") && !!(await p.eval(`!!document.querySelector('input[autocomplete="current-password"]')`)), t);
} catch (e) { console.log("FAIL", e.message); bad++; }
await p.close?.();
console.log(bad ? `\n${bad} FAILED` : "\nall passed");
process.exit(bad ? 1 : 0);
