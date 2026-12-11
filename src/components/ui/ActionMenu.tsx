import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Check, type LucideIcon } from "lucide-react";
import { useLayout } from "../../lib/layout";
import { Sheet } from "./Sheet";

export interface MenuEntry {
  id: string;
  label: string;
  icon?: LucideIcon;
  run: () => void | Promise<void>;
  /** The entry is a choice, shown with a tick when it is on. One of several, unless `toggle` says it is a switch. */
  checked?: boolean;
  toggle?: boolean;
  tone?: "danger";
  /** A hairline above this entry. */
  group?: boolean;
}

export interface MenuAnchor {
  x: number;
  y: number;
  /** Where the menu was opened from, to put focus back when it closes. */
  from: HTMLElement | null;
  /** Opened from a button: the menu hangs below it, right edges aligned. Otherwise it opens at the pointer. */
  button: boolean;
}

/** The anchor for a menu opened at a pointer position or under a button. */
export function menuAnchor(at: { x: number; y: number } | HTMLElement): MenuAnchor {
  if (at instanceof HTMLElement) {
    const r = at.getBoundingClientRect();
    return { x: r.right, y: r.bottom + 4, from: at, button: true };
  }
  return { ...at, from: document.activeElement instanceof HTMLElement ? document.activeElement : null, button: false };
}

const roleOf = (e: MenuEntry) => (e.checked === undefined ? "menuitem" : e.toggle ? "menuitemcheckbox" : "menuitemradio");
const ITEMS = '[role^="menuitem"]';

/** An entry's picture: its icon, or for a choice the tick (and the room for it when it is off). */
function Mark({ entry, size }: { entry: MenuEntry; size: string }) {
  const Icon = entry.checked === undefined ? entry.icon : entry.checked ? Check : undefined;
  return Icon ? <Icon className={`${size} shrink-0 opacity-80`} aria-hidden /> : <span className={`${size} shrink-0`} aria-hidden />;
}

interface MenuProps {
  anchor: MenuAnchor;
  /** The heading of the bottom sheet on a phone. */
  title: string;
  /** The accessible name of the popover. */
  label: string;
  entries: MenuEntry[];
  onClose: () => void;
}

function Popover({ anchor, label, entries, onClose }: MenuProps) {
  const ref = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState({ left: anchor.x, top: anchor.y, ready: false });
  // The listeners below live as long as the menu is open, so they reach the latest `onClose` through a ref.
  const close = useRef(onClose);
  close.current = onClose;

  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const w = el.offsetWidth;
    const h = el.offsetHeight;
    const pad = 8;
    // A button anchors the menu's right edge under itself; a pointer anchors its top-left corner.
    const left = anchor.button ? anchor.x - w : anchor.x;
    const below = anchor.y + h + pad <= window.innerHeight;
    setPos({ left: Math.max(pad, Math.min(left, window.innerWidth - w - pad)), top: below ? anchor.y : Math.max(pad, anchor.y - h - (anchor.button ? 36 : 0)), ready: true });
  }, [anchor, entries.length]);

  // Only once it is placed: nothing hidden can take the focus.
  useEffect(() => {
    if (!pos.ready) return;
    (ref.current?.querySelector<HTMLElement>('[aria-checked="true"]') ?? ref.current?.querySelector<HTMLElement>(ITEMS))?.focus({ preventScroll: true });
  }, [pos.ready]);

  useEffect(() => {
    const done = () => close.current();
    const away = (e: PointerEvent) => { if (!ref.current?.contains(e.target as Node)) done(); };
    const key = (e: KeyboardEvent) => {
      if (e.key === "Escape") { e.stopPropagation(); done(); return; }
      if (e.key === "Tab") { done(); return; }
      if (!["ArrowDown", "ArrowUp", "Home", "End"].includes(e.key)) return;
      e.preventDefault();
      const items = [...(ref.current?.querySelectorAll<HTMLElement>(ITEMS) ?? [])];
      const at = items.indexOf(document.activeElement as HTMLElement);
      const next = e.key === "Home" ? 0 : e.key === "End" ? items.length - 1 : (at + (e.key === "ArrowDown" ? 1 : -1) + items.length) % items.length;
      items[next]?.focus();
    };
    window.addEventListener("pointerdown", away, true);
    window.addEventListener("keydown", key, true);
    window.addEventListener("resize", done);
    window.addEventListener("blur", done);
    document.addEventListener("scroll", done, true);
    return () => {
      window.removeEventListener("pointerdown", away, true);
      window.removeEventListener("keydown", key, true);
      window.removeEventListener("resize", done);
      window.removeEventListener("blur", done);
      document.removeEventListener("scroll", done, true);
      anchor.from?.focus?.({ preventScroll: true });
    };
  }, [anchor]);

  return createPortal(
    <div
      ref={ref}
      role="menu"
      aria-label={label}
      className="surface-float fixed z-[60] max-w-[min(22rem,calc(100vw-1rem))] min-w-52 rounded-lg p-1.5"
      style={{ left: pos.left, top: pos.top, visibility: pos.ready ? "visible" : "hidden" }}
    >
      {entries.map((e) => (
        <div key={e.id}>
          {e.group && <div role="separator" className="mx-2 my-1 h-px bg-hairline" />}
          <button
            type="button"
            role={roleOf(e)}
            aria-checked={e.checked}
            onClick={() => { onClose(); void e.run(); }}
            className={`pressable flex min-h-9 w-full items-center gap-3 rounded-sm px-3 text-left hover:bg-raised focus-visible:bg-raised ${e.tone === "danger" ? "text-ember" : "text-frost"}`}
          >
            <Mark entry={e} size="size-4" />
            <span className="min-w-0 truncate">{e.label}</span>
          </button>
        </div>
      ))}
    </div>,
    document.body,
  );
}

/** A list of actions: a popover next to the pointer or button on desktop, a bottom sheet on the compact layout. */
export function ActionMenu(props: MenuProps) {
  const layout = useLayout();
  if (layout !== "compact") return <Popover {...props} />;
  const { title, entries, onClose } = props;
  return (
    <Sheet open onClose={onClose} title={title} variant="dialog" size="sm">
      <ul className="flex flex-col pb-2">
        {entries.map((e) => (
          <li key={e.id} className={e.group ? "mt-1 border-t border-hairline pt-1" : ""}>
            <button type="button" aria-pressed={e.checked} onClick={() => { onClose(); void e.run(); }} className={`pressable flex min-h-12 w-full items-center gap-4 rounded-lg px-2 text-left hover:bg-raised ${e.tone === "danger" ? "text-ember" : ""}`}>
              <Mark entry={e} size="size-5" />
              <span className="min-w-0 truncate">{e.label}</span>
            </button>
          </li>
        ))}
      </ul>
    </Sheet>
  );
}
