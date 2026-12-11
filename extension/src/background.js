// Hexis: the extension's background. One native host process serves one request: it is started when a page asks for a
// passkey or the person presses the toolbar button to fill a login, answers once, and is closed. When the page goes away
// first, closing the host's pipe tells the Hexis app to drop its prompt.
"use strict";

// Chromium runs this file as a service worker and loads the filling function here; Firefox lists both files in its manifest.
if (typeof importScripts === "function" && typeof hexisFill !== "function") importScripts("fill.js");

const api = typeof browser !== "undefined" ? browser : chrome;
const HOST = "dev.habibullah.hexis.passkeys";
const MAX_REQUEST = 64 * 1024;
const SLACK_MS = 6000; // how long past the request's own timeout the app is given to answer before the page is released

function fallback(reason) {
  return { ok: false, code: "fallback", reason: reason };
}

// The page address comes from the browser (the sender), never from what the content script wrote.
function originOf(sender) {
  try {
    if (sender && sender.url) return new URL(sender.url).origin;
  } catch (e) { /* no address */ }
  return null;
}

function secure(origin) {
  try {
    const u = new URL(origin);
    return u.protocol === "https:" || (u.protocol === "http:" && u.hostname === "localhost");
  } catch (e) {
    return false;
  }
}

// ---------------------------------------------------------------- autofill (ai-docs/AUTOFILL.md)

const FILL_MS = 60000;
const SEEN_FOR_MS = 120000; // how long a failure nobody saw is shown instead of asking again

// what to tell the person, by the reason Hexis (or this script) gave
const WHY = {
  disabled: "In Hexis, open Settings, Browsers and switch it on.",
  fill_off: "Filling is off. In Hexis, open Settings, Browsers and switch on Fill passwords.",
  not_installed: "This browser is not connected to Hexis. In Hexis, open Settings, Browsers and press Connect.",
  not_running: "Hexis is not open. Open it, then press this button again.",
  app_locked: "Unlock Hexis, then press this button again.",
  no_vault: "Make a vault in Hexis first.",
  busy: "Hexis is busy. Try again in a moment.",
  declined: "Nothing was filled.",
  cancelled: "Nothing was filled.",
  timeout: "Nobody answered in Hexis, so nothing was filled.",
  moved: "The page changed, so nothing was filled.",
  no_field: "No sign-in box was found on this page.",
  insecure: "Hexis fills only on secure (https) pages.",
};

let filling = null; // the fill in progress: { tabId, state, popups }
let unseen = null; // a failure that happened after the panel had closed: { tabId, state, at }

// Only the panel under the toolbar button may start a fill. Pages and the script in them have no way to.
function fromPanel(port) {
  const s = port.sender;
  return !!s && !s.tab && s.id === api.runtime.id && s.url === api.runtime.getURL("popup.html");
}

function tell(job, state) {
  job.state = state;
  job.popups.forEach(function (p) {
    try { p.postMessage(state); } catch (e) { /* closed */ }
  });
}

function end(job, tone, text, host) {
  const state = { tone: tone, text: text, host: host, again: tone === "bad" };
  if (tone === "bad" && job.popups.size === 0) unseen = { tabId: job.tabId, state: state, at: Date.now() };
  tell(job, state);
  if (filling === job) filling = null;
}

function filledText(result, password) {
  if (result.username && result.password) return "Filled.";
  if (result.password) return "Filled the password.";
  return password ? "Filled the username. On the password page, press this button again." : "Filled the username.";
}

// The tab's address is the browser's, given because the person pressed the button (activeTab).
async function activeTab() {
  const tabs = await api.tabs.query({ active: true, lastFocusedWindow: true });
  return tabs[0] || null;
}

async function startFill(job, tab) {
  const origin = tab ? originOf({ url: tab.url }) : null;
  if (!origin || !secure(origin)) return end(job, "bad", WHY.insecure);
  const shown = new URL(origin).host;
  tell(job, { tone: "wait", text: "Choose the login in the Hexis window.", host: shown });

  let host;
  try {
    host = api.runtime.connectNative(HOST);
  } catch (e) {
    return end(job, "bad", WHY.not_installed, shown);
  }
  let answered = false;
  const timer = setTimeout(function () { settle({ ok: false, code: "timeout" }); }, FILL_MS + SLACK_MS);

  async function settle(answer) {
    if (answered) return;
    answered = true;
    clearTimeout(timer);
    try { host.disconnect(); } catch (e) { /* already closed */ }
    if (!answer || answer.ok !== true) {
      const code = answer && (answer.code === "fallback" ? answer.reason : answer.code);
      return end(job, "bad", WHY[code] || (answer && answer.message) || "That did not work.", shown);
    }
    let result;
    try {
      const frames = await api.scripting.executeScript({
        target: { tabId: tab.id }, // the top page only, never a frame inside it
        func: hexisFill,
        args: [origin, answer.username || "", answer.password || ""],
      });
      result = frames && frames[0] && frames[0].result;
    } catch (e) {
      result = null; // the tab was closed, or went to another website and took the permission with it
    }
    if (!result || result.ok !== true) return end(job, "bad", WHY[(result && result.reason) || "moved"], shown);
    return end(job, "ok", filledText(result, answer.password), shown);
  }

  host.onMessage.addListener(settle);
  host.onDisconnect.addListener(function () { settle({ ok: false, code: "fallback", reason: "not_installed" }); });
  host.postMessage({ v: 1, id: crypto.randomUUID(), op: "fill", origin: origin, timeoutMs: FILL_MS });
}

async function panel(port) {
  let job = null;
  port.onDisconnect.addListener(function () { if (job) job.popups.delete(port); });

  async function press() {
    const tab = await activeTab().catch(function () { return null; });
    const tabId = tab ? tab.id : null;
    if (filling) {
      job = filling; // the panel was opened again while Hexis is still asking: show that, do not ask twice
      job.popups.add(port);
      if (job.state) port.postMessage(job.state);
      return;
    }
    job = filling = { tabId: tabId, state: null, popups: new Set([port]) };
    await startFill(job, tab);
  }

  port.onMessage.addListener(function (message) {
    if (message && message.again === true) { unseen = null; void press(); }
  });

  const tab = await activeTab().catch(function () { return null; });
  if (!filling && unseen && tab && unseen.tabId === tab.id && Date.now() - unseen.at < SEEN_FOR_MS) {
    port.postMessage(unseen.state);
    unseen = null;
    return;
  }
  unseen = null;
  await press();
}

// ---------------------------------------------------------------- passkeys, asked by pages

api.runtime.onConnect.addListener(function (page) {
  if (page.name === "hexis-fill") {
    if (fromPanel(page)) void panel(page);
    return;
  }
  if (page.name !== "hexis-passkeys") return;
  const origin = originOf(page.sender);
  let host = null;
  let timer = null;
  let done = false;

  function finish(answer) {
    if (done) return;
    done = true;
    if (timer) clearTimeout(timer);
    if (host) {
      try { host.disconnect(); } catch (e) { /* already closed */ }
      host = null;
    }
    if (answer) {
      try { page.postMessage(answer); } catch (e) { /* the page is gone */ }
    }
    try { page.disconnect(); } catch (e) { /* already closed */ }
  }

  page.onDisconnect.addListener(function () { finish(null); });

  page.onMessage.addListener(function (message) {
    if (host || done || !message || typeof message.id !== "string") return;
    const op = message.op;
    if (op !== "get" && op !== "create" && op !== "status") return finish(fallback("invalid_request"));
    if (op !== "status" && (!origin || !secure(origin))) return finish(fallback("invalid_request"));
    if (op !== "status" && (typeof message.request !== "string" || message.request.length > MAX_REQUEST)) {
      return finish(fallback("invalid_request"));
    }
    const wanted = typeof message.timeoutMs === "number" ? message.timeoutMs : 60000;
    const timeoutMs = Math.min(Math.max(wanted, 5000), 120000);
    try {
      host = api.runtime.connectNative(HOST);
    } catch (e) {
      return finish(fallback("not_installed"));
    }
    host.onMessage.addListener(function (answer) { finish(answer); });
    host.onDisconnect.addListener(function () {
      // the host went away without answering: it is not set up (no manifest) or the app is not running
      host = null;
      finish(fallback("not_installed"));
    });
    timer = setTimeout(function () { finish(fallback("no_answer")); }, timeoutMs + SLACK_MS);
    host.postMessage({
      v: 1,
      id: message.id,
      op: op,
      origin: op === "status" ? undefined : origin,
      request: op === "status" ? undefined : message.request,
      timeoutMs: timeoutMs,
    });
  });
});
