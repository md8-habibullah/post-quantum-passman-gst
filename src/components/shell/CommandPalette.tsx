import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from "react";
import { createPortal } from "react-dom";
import { CloudUpload, Download, ExternalLink, Eye, Keyboard, Lock, Plus, Search, Settings, ShieldAlert, Timer, Upload, User, Wand2, type LucideIcon } from "lucide-react";
import type { ItemSummary } from "../../backend";
import { rankItems } from "../../lib/listView";
import { isMacPlatform, keycaps, shortcutById } from "../../lib/shortcuts";
import { app, setFilter } from "../../state/app";
import { useBackHandler } from "../../state/back";
import { useStore } from "../../state/store";
import { openNewItem, setPaletteOpen, ui } from "../../state/ui";
import { mainAction, userAction, viewItem, websiteAction } from "../items/actions";
import { ItemAvatar } from "../ui/ItemAvatar";
import { Keycap } from "../ui/Keycap";
import { openSettings, runShortcut } from "./shortcuts";

/** One line of the palette: an item, something to do with the best item, or a command. */
interface Row {
  key: string;
  title: string;
  detail?: string;
  icon?: LucideIcon;
  /** The item the line is about: it draws the item's tile, and Shift+Enter and Ctrl+Enter act on it. */
  item?: ItemSummary;
  tile?: boolean;
  /** What Enter does here, said on the right. */
  does?: string;
  /** The keys that do the same. */
  keys?: string[];
  run: () => unknown;
}

const keysOf = (id: string) => {
  const combo = shortcutById(id)?.combos[0];
  return combo ? keycaps(combo, isMacPlatform()) : undefined;
};

/** The commands, with the other words someone might type to find each. */
const COMMANDS: (Row & { words: string })[] = [
  { key: "new-login", title: "New login", icon: Plus, words: "add create password", run: () => openNewItem("login") },
  { key: "new-item", title: "New item", icon: Plus, words: "add create note card identity ssh code file", keys: keysOf("new"), run: () => openNewItem(null) },
  { key: "lock", title: "Lock the vault", icon: Lock, words: "sign out close", keys: keysOf("lock"), run: () => runShortcut("lock") },
  { key: "generator", title: "Password generator", icon: Wand2, words: "make random new password", run: () => setFilter("generator") },
  { key: "report", title: "Password report", icon: ShieldAlert, words: "weak repeated reused same check health audit security", run: () => openSettings("report") },
  { key: "codes", title: "One-time codes", icon: Timer, words: "2fa totp authenticator", run: () => setFilter("codes") },
  { key: "import", title: "Import passwords", icon: Download, words: "bitwarden csv file bring", run: () => setFilter("import") },
  { key: "export", title: "Export the vault", icon: Upload, words: "save copy file", run: () => setFilter("export") },
  { key: "backup", title: "Backup", icon: CloudUpload, words: "sync cloud s3 webdav nextcloud folder restore", run: () => setFilter("backup") },
  { key: "settings", title: "Settings", icon: Settings, words: "theme preferences options security account", keys: keysOf("settings"), run: () => runShortcut("settings") },
  { key: "help", title: "Keyboard shortcuts", icon: Keyboard, words: "help keys", keys: keysOf("help"), run: () => runShortcut("help") },
];

function itemRow(item: ItemSummary, best: boolean): Row {
  const main = mainAction(item);
  return { key: `item-${item.id}`, title: item.title, detail: item.subtitle ?? undefined, item, tile: true, does: main.label, keys: best ? ["Enter"] : undefined, run: main.run };
}

function buildRows(items: ItemSummary[], query: string): Row[] {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  const commands = COMMANDS.filter((c) => words.every((w) => `${c.title} ${c.words}`.toLowerCase().includes(w)));
  if (words.length === 0) return [...rankItems(items, "", 4).map((i) => itemRow(i, false)), ...commands];

  const [best, ...others] = rankItems(items, query, 7);
  if (!best) return commands;
  const user = userAction(best);
  const site = best.site ? websiteAction(best) : null;
  const mod = isMacPlatform() ? "⌘" : "Ctrl";
  return [
    itemRow(best, true),
    ...(user ? [{ key: "best-user", title: user.label, detail: best.title, icon: User, item: best, keys: ["Shift", "Enter"], run: user.run }] : []),
    ...(site ? [{ key: "best-site", title: site.label, detail: best.site, icon: ExternalLink, item: best, keys: [mod, "Enter"], run: site.run }] : []),
    { key: "best-show", title: "Show item", detail: best.title, icon: Eye, item: best, run: () => viewItem(best) },
    ...others.map((i) => itemRow(i, false)),
    ...commands,
  ];
}

function Palette() {
  const items = useStore(app, (s) => s.items);
  const [query, setQuery] = useState("");
  const [at, setAt] = useState(0);
  const input = useRef<HTMLInputElement>(null);
  const rows = useMemo(() => buildRows(items, query), [items, query]);
  const active = Math.max(0, Math.min(at, rows.length - 1));
  const close = () => setPaletteOpen(false);
  const go = (run: () => unknown) => { close(); void run(); };
  useBackHandler(true, close);

  useEffect(() => {
    const before = document.activeElement as HTMLElement | null;
    input.current?.focus({ preventScroll: true });
    return () => before?.focus?.({ preventScroll: true });
  }, []);
  useEffect(() => { document.getElementById(`palette-${rows[active]?.key}`)?.scrollIntoView({ block: "nearest" }); }, [rows, active]);

  function onKey(e: KeyboardEvent<HTMLInputElement>) {
    if (e.nativeEvent.isComposing) return;
    if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); close(); }
    else if (e.key === "Tab") e.preventDefault(); // the box is the only thing to type in; the arrows move through the lines
    else if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      if (rows.length) setAt((active + (e.key === "ArrowDown" ? 1 : -1) + rows.length) % rows.length);
    } else if (e.key === "Enter") {
      e.preventDefault();
      const row = rows[active];
      if (!row || e.repeat) return;
      const mod = e.ctrlKey || e.metaKey;
      if (!mod && !e.shiftKey) return go(row.run);
      const other = row.item ? (mod ? websiteAction(row.item) : userAction(row.item)) : null;
      if (other) go(other.run);
    }
  }

  return (
    <div className="fixed inset-0 z-[55]">
      <div aria-hidden className="absolute inset-0 bg-marine/70" onClick={close} />
      <div role="dialog" aria-modal="true" aria-label="Find anything" className="surface-float relative mx-auto mt-[calc(var(--safe-top)+10vh)] flex max-h-[70dvh] w-[min(36rem,calc(100vw-1.5rem))] flex-col overflow-hidden rounded-xl">
        <div className="flex items-center gap-3 border-b border-hairline px-4">
          <Search className="size-5 shrink-0 text-mist" aria-hidden />
          <input
            ref={input}
            role="combobox"
            aria-label="Find an item or a command"
            aria-expanded="true"
            aria-controls="palette-list"
            aria-activedescendant={rows[active] ? `palette-${rows[active].key}` : undefined}
            value={query}
            onChange={(e) => { setQuery(e.target.value); setAt(0); }}
            onKeyDown={onKey}
            placeholder="Find an item or a command"
            autoComplete="off" autoCorrect="off" autoCapitalize="off" spellCheck={false}
            className="bare-box min-h-14 min-w-0 flex-1 bg-transparent text-heading placeholder:text-fog"
          />
          <Keycap className="pointer-coarse:hidden">Esc</Keycap>
        </div>
        <ul id="palette-list" role="listbox" aria-label="Results" className="min-h-0 overflow-y-auto overscroll-contain p-2">
          {rows.map((r, i) => {
            const Icon = r.icon;
            return (
              <li
                key={r.key}
                id={`palette-${r.key}`}
                role="option"
                aria-selected={i === active}
                onMouseDown={(e) => e.preventDefault()}
                onMouseMove={() => { if (i !== active) setAt(i); }}
                onClick={() => go(r.run)}
                className={`flex min-h-11 cursor-pointer items-center gap-3 rounded-sm px-2.5 py-1 pointer-coarse:min-h-12 ${i === active ? "bg-hover" : ""}`}
              >
                <span className="grid size-8 shrink-0 place-items-center text-mist">
                  {r.tile && r.item ? <ItemAvatar title={r.item.title} site={r.item.site} own={r.item.icon} size={30} /> : Icon ? <Icon className="size-4" aria-hidden /> : null}
                </span>
                <span className="flex min-w-0 flex-1 items-baseline gap-2">
                  <span className={`truncate ${r.tile ? "font-semibold" : ""}`}>{r.title}</span>
                  {r.detail && <span className="min-w-0 truncate text-small text-mist">{r.detail}</span>}
                </span>
                {r.does && (i === active || r.keys) && <span className="shrink-0 text-small text-mist">{r.does}</span>}
                {r.keys && <span className="flex shrink-0 gap-1 pointer-coarse:hidden">{r.keys.map((k) => <Keycap key={k}>{k}</Keycap>)}</span>}
              </li>
            );
          })}
        </ul>
        {rows.length === 0 && <p role="status" className="px-5 pb-5 text-mist">Nothing found.</p>}
      </div>
    </div>
  );
}

/** Ctrl+K: one box over any screen that finds an item, copies from it, or runs a command. */
export function CommandPalette() {
  const open = useStore(ui, (s) => s.paletteOpen);
  // Locking takes the whole app away; the palette must not be waiting there at the next unlock.
  useEffect(() => () => setPaletteOpen(false), []);
  return open ? createPortal(<Palette />, document.body) : null;
}
