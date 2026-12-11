// Hexis autofill: puts a username and password into the page's sign-in boxes (ai-docs/AUTOFILL.md). The background runs this
// one function inside the tab, only after the person pressed the toolbar button and then Fill in Hexis. It must be whole by
// itself: the browser carries its source into the page, so it can use nothing from outside it. It never submits anything.
"use strict";

function hexisFill(origin, username, password) {
  // The tab may have gone somewhere else while the person was deciding. This is checked here, inside the page itself.
  if (window.location.origin !== origin) return { ok: false, reason: "moved" };

  const inputs = [];
  (function collect(root) {
    for (const el of root.querySelectorAll("*")) {
      if (el instanceof HTMLInputElement) inputs.push(el);
      if (el.shadowRoot) collect(el.shadowRoot);
    }
  })(document);

  // Only boxes a person can see: not hidden, not see-through, not tiny and not pushed off the page.
  const visible = (el) => {
    if (el.disabled || el.readOnly) return false;
    if (el.checkVisibility && !el.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true, opacityProperty: true, visibilityProperty: true })) return false;
    const r = el.getBoundingClientRect();
    const page = Math.max(document.documentElement.scrollWidth, window.innerWidth);
    return r.width >= 8 && r.height >= 8 && r.right + window.scrollX > 0 && r.bottom + window.scrollY > 0 && r.left + window.scrollX < page;
  };
  const hints = (el) => (el.getAttribute("autocomplete") || "").toLowerCase().split(/\s+/);
  const has = (el, hint) => hints(el).includes(hint);
  const group = (el) => el.form || el.getRootNode();

  const seen = inputs.filter(visible);
  const secrets = seen.filter((el) => el.type === "password");
  // Never a "new password" box. Two or more password boxes together, none of them marked as the current one, is a form for
  // making or changing a password: it is left alone.
  const usable = secrets.filter(
    (el) => !has(el, "new-password") && !has(el, "one-time-code") && (has(el, "current-password") || secrets.filter((o) => group(o) === group(el)).length === 1),
  );

  let active = document.activeElement;
  while (active && active.shadowRoot && active.shadowRoot.activeElement) active = active.shadowRoot.activeElement;
  const inUse = active instanceof HTMLInputElement ? group(active) : null;
  const target = usable.find((el) => group(el) === inUse) || usable.find((el) => has(el, "current-password")) || usable[0] || null;

  const textual = (el) => (el.type === "text" || el.type === "email" || el.type === "tel") && !has(el, "one-time-code") && !has(el, "new-password");
  const marked = (el) => has(el, "username") || has(el, "email");
  const looksLikeName = (el) => el.type === "email" || /user|e-?mail|login|account|identifier/i.test(el.name + " " + el.id);
  let name = null;
  if (target) {
    // the box just before the password, in the same form
    const before = seen.slice(0, seen.indexOf(target)).filter((el) => textual(el) && group(el) === group(target)).reverse();
    name = before.find(marked) || before[0] || null;
  } else if (secrets.length === 0) {
    // the first step of a sign-in that asks for the name alone: only a box that says what it is
    const boxes = seen.filter(textual);
    name = boxes.find(marked) || boxes.find((el) => el === active && looksLikeName(el)) || boxes.find(looksLikeName) || null;
  }

  const put = (el, value) => {
    el.focus();
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set.call(el, value);
    el.dispatchEvent(new Event("input", { bubbles: true, composed: true }));
    el.dispatchEvent(new Event("change", { bubbles: true }));
  };
  const done = { ok: true, username: false, password: false };
  if (name && username) {
    put(name, username);
    done.username = true;
  }
  // the page's own handlers have run since: the password goes only into what is still a password box on the page
  if (target && password && target.isConnected && target.type === "password") {
    put(target, password);
    done.password = true;
  }
  return done.username || done.password ? done : { ok: false, reason: "no_field" };
}
