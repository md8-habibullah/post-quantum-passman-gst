// Hexis autofill: the small panel under the toolbar button. Opening it asks the background to fill the page; it only shows
// how that goes. It never sees a username or a password. It may close at any moment (the Hexis window comes forward), and
// the background carries on without it.
"use strict";
(function () {
  const api = typeof browser !== "undefined" ? browser : chrome;
  const title = document.getElementById("title");
  const text = document.getElementById("text");
  const again = document.getElementById("again");
  const port = api.runtime.connect({ name: "hexis-fill" });

  port.onMessage.addListener(function (state) {
    title.textContent = state.host || "Hexis";
    text.textContent = state.text;
    text.className = state.tone;
    again.hidden = !state.again;
    document.body.dataset.tone = state.tone;
    if (state.tone === "ok") setTimeout(function () { window.close(); }, 1200);
  });
  again.addEventListener("click", function () {
    again.hidden = true;
    port.postMessage({ again: true });
  });
})();
