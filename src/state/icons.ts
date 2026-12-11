// Websites' icons for the rows on screen. The core downloads and keeps them (this window never goes online); here is
// only what is being shown, and it is forgotten the moment the vault is no longer open.
import { app, be } from "./app";
import { createStore } from "./store";

const AT_ONCE = 6;

/**
 * `known`: a `data:` address, or null for a site that has none; a site that is not listed has not answered.
 * `round` goes up when rows should ask again.
 */
export const icons = createStore<{ known: Record<string, string | null>; round: number }>({ known: {}, round: 0 });

const asked = new Set<string>();
const queue: string[] = [];
let running = false;

export function wantIcon(site: string): void {
  if (asked.has(site)) return;
  asked.add(site);
  queue.push(site);
  void run();
}

async function run(): Promise<void> {
  if (running) return;
  running = true;
  await Promise.resolve(); // rows that appear together go out together
  while (queue.length > 0) {
    const round = icons.get().round;
    const found = await be().siteIcons(queue.splice(0, AT_ONCE)).catch(() => null);
    // locked or switched while waiting: the answer belongs to what is no longer on screen
    if (found && icons.get().round === round) icons.set((s) => ({ ...s, known: { ...s.known, ...found } }));
  }
  running = false;
}

function forget(): void {
  asked.clear();
  queue.length = 0;
  icons.set((s) => ({ known: {}, round: s.round + 1 }));
}

/** Which vault's icons are wanted: none while it is locked or the setting is off. */
const owner = () => {
  const s = app.get();
  return s.phase === "ready" && s.device?.siteIcons ? (s.profile?.id ?? "") : "";
};
let current = owner();
app.subscribe(() => {
  const next = owner();
  if (next === current) return;
  current = next;
  forget();
});

// Back online: the sites that did not answer are asked again.
if (typeof window !== "undefined") {
  window.addEventListener("online", () => {
    const { known } = icons.get();
    for (const site of asked) if (!(site in known)) asked.delete(site);
    icons.set((s) => ({ ...s, round: s.round + 1 }));
  });
}
