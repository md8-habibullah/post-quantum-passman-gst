// The website's only script: the video's sound button, the pretend vault, the install tabs and the copy buttons.
// It stores nothing and asks for nothing except this site's own three sound files. Every page works without it.
(() => {
  "use strict";
  const $ = (selector, within = document) => within.querySelector(selector);
  const $$ = (selector, within = document) => [...within.querySelectorAll(selector)];
  const audioBase = new URL("audio/", document.currentScript.src);

  // ---------------------------------------------------------------- sounds: off until the visitor turns them on
  let soundOn = false;
  const loaded = new Map();
  function play(name) {
    if (!soundOn) return;
    if (!loaded.has(name)) loaded.set(name, new Audio(new URL(`${name}.mp3`, audioBase)));
    const sound = loaded.get(name);
    sound.currentTime = 0;
    sound.play().catch(() => {});
  }

  // ---------------------------------------------------------------- the promo video
  const video = $("#promo");
  const videoSound = $("#promo-sound");
  if (video) {
    if (!matchMedia("(prefers-reduced-motion: reduce)").matches) video.play().catch(() => {});
    const label = () => { videoSound.textContent = video.muted ? "Turn sound on" : "Turn sound off"; };
    videoSound.hidden = false;
    videoSound.addEventListener("click", () => {
      video.muted = !video.muted;
      if (!video.muted) { video.currentTime = 0; video.play().catch(() => {}); }
    });
    video.addEventListener("volumechange", label);
    label();
  }

  // ---------------------------------------------------------------- the pretend vault
  const sim = $("#sim");
  if (sim) {
    const section = sim.closest("section");
    const field = (name) => $(`[data-f="${name}"]`, section);
    const act = (name) => $(`[data-act="${name}"]`, sim);
    const ITEMS = {
      github: { title: "GitHub", user: "hexis-dev", password: "mR7!qkV2-zTn8#pW", seed: 7 },
      bank: { title: "Chase Bank", user: "hexis.alden", password: "Tide-Orchard-58-Lantern", seed: 13 },
      aws: { title: "AWS Console", user: "hexis-admin", password: "c4Xp@9Lw_eB6sHd2", seed: 29 },
    };
    let current = "github";
    let waiting = 1;
    let shown = false;

    const say = (text) => { field("toast").textContent = text; };
    const randomHex = (bytes) => [...crypto.getRandomValues(new Uint8Array(bytes))].map((b) => b.toString(16).padStart(2, "0")).join("");
    const scrambled = () => randomHex(16).replace(/(.{4})/g, "$1 ").trim();

    // A pretend one-time code: it changes every 30 seconds like a real one, but is made from nothing secret.
    function code(seed) {
      let x = Math.imul(Math.floor(Date.now() / 30000) ^ (seed * 40503), 2654435761) >>> 0;
      x = Math.imul(x ^ (x >>> 13), 1274126177) >>> 0;
      return String(x % 1000000).padStart(6, "0").replace(/^(...)/, "$1 ");
    }
    function tick() {
      const left = 30 - (Math.floor(Date.now() / 1000) % 30);
      field("code").textContent = code(ITEMS[current].seed);
      field("left").textContent = `${left} s`;
      field("ring").style.setProperty("--left", left / 30);
    }
    function showItem() {
      const item = ITEMS[current];
      field("title").textContent = item.title;
      field("user").textContent = item.user;
      field("password").textContent = shown ? item.password : "•".repeat(12);
      act("reveal").textContent = shown ? "Hide" : "Show";
      for (const b of $$("[data-item]", sim)) b.setAttribute("aria-pressed", String(b.dataset.item === current));
      tick();
    }
    function showStatus(text, state) {
      field("status").textContent = text;
      field("status").dataset.state = state;
    }
    function addObject(name, size, fresh) {
      const row = document.createElement("li");
      if (fresh) row.className = "fresh";
      row.innerHTML = "<span></span><span></span><code></code>";
      const [label, bytes, preview] = row.children;
      label.textContent = name;
      bytes.textContent = `${size.toLocaleString("en-US")} B`;
      preview.textContent = scrambled();
      field("bucket").append(row);
      while (field("bucket").children.length > 5) field("bucket").children[1].remove();
      return preview;
    }
    addObject("_keyring", 1376);
    addObject(`items/${randomHex(4)}`, 4212);
    addObject(`items/${randomHex(4)}`, 1980);

    function setOpen(open) {
      $(".screen-locked", sim).hidden = open;
      $(".screen-open", sim).hidden = !open;
    }

    sim.addEventListener("click", (event) => {
      const button = event.target.closest("button");
      if (!button) return;
      if (button.dataset.item) { current = button.dataset.item; shown = false; showItem(); return; }
      switch (button.dataset.act) {
        case "unlock":
          setOpen(true);
          showItem();
          showStatus("1 change waiting to upload", "waiting");
          play("unlock");
          say("Unlocked. Try copying a password, then back up.");
          $(`[data-item="${current}"]`, sim).focus();
          break;
        case "lock":
          shown = false;
          setOpen(false);
          say("Locked. The real app also locks by itself when you leave it idle.");
          act("unlock").focus();
          break;
        case "reveal":
          shown = !shown;
          showItem();
          break;
        case "copy-password":
        case "copy-code":
          play("copy");
          say(`${button.dataset.act === "copy-code" ? "Code" : "Password"} copied. The real app clears the clipboard after 30 seconds. This demo copies nothing.`);
          break;
        case "change":
          ITEMS[current].password = btoa(String.fromCharCode(...crypto.getRandomValues(new Uint8Array(12)))).replace(/[+/=]/g, "-");
          waiting += 1;
          showItem();
          showStatus(`${waiting} change${waiting === 1 ? "" : "s"} waiting to upload`, "waiting");
          say("New password made. It is saved on the device and waits for the next backup.");
          break;
        case "sync": {
          if (!waiting) { play("sync"); say("Already up to date. Make a new password to have something to upload."); break; }
          button.disabled = true;
          showStatus("Backing up", "busy");
          const preview = addObject(`items/${randomHex(4)}`, 2000 + Math.floor(Math.random() * 3000), true);
          const calm = matchMedia("(prefers-reduced-motion: reduce)").matches;
          const churn = calm ? 0 : setInterval(() => { preview.textContent = scrambled(); }, 70);
          setTimeout(() => {
            clearInterval(churn);
            waiting = 0;
            button.disabled = false;
            showStatus("Up to date", "ok");
            play("sync");
            say("Backed up. Only the encrypted bytes on the storage side left the device.");
          }, 1100);
          break;
        }
      }
    });

    const toggle = $("#sim-sound");
    toggle.hidden = false;
    toggle.addEventListener("click", () => {
      soundOn = !soundOn;
      toggle.setAttribute("aria-checked", String(soundOn));
      $("b", toggle).textContent = soundOn ? "on" : "off";
      play("copy");
    });
    act("unlock").disabled = false;
    setInterval(() => { if (!$(".screen-open", sim).hidden) tick(); }, 1000);
  }

  // ---------------------------------------------------------------- install tabs (without a script both are shown)
  const tablist = $('[role="tablist"]');
  if (tablist) {
    const tabs = $$('[role="tab"]', tablist);
    const select = (tab) => {
      for (const t of tabs) {
        const on = t === tab;
        t.setAttribute("aria-selected", String(on));
        t.tabIndex = on ? 0 : -1;
        document.getElementById(t.getAttribute("aria-controls")).hidden = !on;
      }
    };
    tablist.hidden = false;
    tablist.closest(".install").classList.add("tabbed");
    tablist.addEventListener("click", (e) => { const t = e.target.closest('[role="tab"]'); if (t) select(t); });
    tablist.addEventListener("keydown", (e) => {
      if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return;
      const next = tabs[(tabs.indexOf(document.activeElement) + (e.key === "ArrowRight" ? 1 : tabs.length - 1)) % tabs.length];
      select(next);
      next.focus();
    });
    select(tabs[/Android/i.test(navigator.userAgent) ? 1 : 0]);
    for (const link of $$("[data-platform]")) link.addEventListener("click", () => select(document.getElementById(`tab-${link.dataset.platform}`)));
  }

  // ---------------------------------------------------------------- copy buttons on commands
  if (navigator.clipboard) {
    for (const pre of $$("pre.cmd")) {
      const wrap = document.createElement("div");
      wrap.className = "copyable";
      pre.before(wrap);
      const button = document.createElement("button");
      button.type = "button";
      button.className = "copy";
      button.textContent = "Copy";
      wrap.append(pre, button);
      button.addEventListener("click", async () => {
        try {
          await navigator.clipboard.writeText(pre.textContent.trim());
          button.textContent = "Copied";
          play("copy");
        } catch {
          button.textContent = "Select it";
        }
        setTimeout(() => { button.textContent = "Copy"; }, 1600);
      });
    }
  }
})();
