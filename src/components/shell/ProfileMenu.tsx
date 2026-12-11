import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { ArrowLeftRight, ChevronDown, CircleHelp, Info, Keyboard, KeyRound, Lock, LockKeyhole, LogOut, Plus, Settings, ShieldCheck, Snowflake, type LucideIcon } from "lucide-react";
import type { ProfileInfo } from "../../backend";
import { useLayout } from "../../lib/layout";
import { app, freezeSettings, isLabelledDemo, lockApp, lockVault, logOut, setFilter, showPicker, switchAccount } from "../../state/app";
import { useBackHandler } from "../../state/back";
import { useBrandName } from "../../state/brand";
import { useStore } from "../../state/store";
import { setLockIntent, setSettingsPage, setShortcutsOpen, type SettingsPageId } from "../../state/ui";
import { Avatar } from "../ui/Avatar";
import { Keycap } from "../ui/Keycap";
import { unlockFully } from "../reprompt/Reprompt";
import { askUnfreeze } from "../settings/FrozenSettings";

const WIDTH = 328;

/** The short line under an account's name: what happens when it is chosen. */
function accountNote(p: ProfileInfo, on: boolean, limited: boolean, labelledDemo: boolean): string {
  if (labelledDemo) return on ? "Demo vault, open now" : "Demo vault";
  if (on) return limited ? "Open now, on its PIN" : "Open now";
  if (p.resumable) return "Its PIN opens it";
  return "Master password";
}

/** One line of the menu: an icon, a label, and on the right what it holds or where it goes. Every row is the same height. */
function Row({ icon: Icon, label, trailing, title, onClick }: { icon: LucideIcon; label: string; trailing?: ReactNode; title?: string; onClick: () => void }) {
  return (
    <button type="button" data-row onClick={onClick} title={title} className="pressable flex min-h-10 w-full items-center gap-3 rounded-sm px-2.5 text-left text-frost hover:bg-raised focus-visible:bg-raised pointer-coarse:min-h-11">
      <Icon className="size-[18px] shrink-0 text-mist" aria-hidden />
      <span className="min-w-0 flex-1 truncate">{label}</span>
      {trailing && <span className="flex shrink-0 items-center gap-1.5 text-small text-mist">{trailing}</span>}
    </button>
  );
}

/** A button that closes something, set side by side with its neighbour. */
function Action({ icon: Icon, label, title, onClick }: { icon: LucideIcon; label: string; title: string; onClick: () => void }) {
  return (
    <button type="button" data-row onClick={onClick} title={title} className="pressable flex min-h-10 items-center justify-center gap-2 rounded-sm border border-hairline-strong bg-raised/60 px-3 font-medium text-frost hover:bg-raised focus-visible:bg-raised pointer-coarse:min-h-11">
      <Icon className="size-4 shrink-0 text-mist" aria-hidden />
      <span className="truncate">{label}</span>
    </button>
  );
}

const Rule = () => <div role="separator" className="mx-1 my-1.5 h-px bg-hairline" />;

/**
 * The menu's own business, in the order people reach for it. Who is open, with the lock beside them (it acts on that
 * account). Then the other accounts, folded behind one row that shows how many there are. Then the places. Last, and
 * alone, the way out of everything: Log out is its own button so nobody hits it on the way to something else.
 */
function Body({ close }: { close: () => void }) {
  const brand = useBrandName();
  const profiles = useStore(app, (s) => s.profiles);
  const current = useStore(app, (s) => s.profile);
  const gateOn = useStore(app, (s) => s.gate?.enabled ?? false);
  const device = useStore(app, (s) => s.device);
  const limited = useStore(app, (s) => s.limited);
  const suite = useStore(app, (s) => s.suite);
  const [expanded, setExpanded] = useState(false);
  const version = typeof __APP_VERSION__ === "string" ? __APP_VERSION__ : "dev";

  const go = (page: SettingsPageId | null) => { close(); setSettingsPage(page); setFilter("settings"); };
  async function switchTo(id: string) {
    close();
    if (id !== current?.id) await switchAccount(id);
  }
  async function add() {
    close();
    setLockIntent("choose");
    await showPicker();
  }

  const others = profiles.filter((p) => p.id !== current?.id);
  const canLock = !current?.demo;
  // Frozen (D71): the one menu row that undoes it asks for the master password; adding an account is a setting, so it waits.
  const frozen = device?.settingsFrozen === true;
  const canFreeze = !current?.demo;

  return (
    <>
      {current && (
        <div aria-current="true" className="flex items-center gap-3 px-2.5 pt-1.5 pb-2">
          <Avatar title={current.displayName} picture={current.picture} size={40} />
          <span className="min-w-0 flex-1">
            <span className="block truncate leading-5 font-semibold">{current.displayName}</span>
            <span className="block truncate text-small leading-4 text-mist">{accountNote(current, true, limited, isLabelledDemo(device, current))}</span>
          </span>
        </div>
      )}
      {limited && (
        <div className="mb-1.5 flex flex-col gap-2 rounded-sm border border-hairline bg-raised/50 px-3 py-2.5">
          <p className="text-small text-mist">Opened with the PIN. Secrets and settings ask for your master password.</p>
          <button type="button" data-row onClick={() => void unlockFully()} className="pressable inline-flex min-h-9 items-center justify-center gap-2 self-start rounded-sm border border-hairline bg-raised px-3 font-medium hover:bg-hover pointer-coarse:min-h-11">
            <KeyRound className="size-4" aria-hidden /> Use master password
          </button>
        </div>
      )}
      {(canLock || gateOn) && (
        <div className={`grid gap-1.5 ${canLock && gateOn ? "grid-cols-2" : "grid-cols-1"}`}>
          {canLock && <Action icon={Lock} label="Lock now" title="Close this vault. Your master password or PIN opens it again." onClick={() => { close(); void lockVault(); }} />}
          {gateOn && <Action icon={LockKeyhole} label="Lock app" title="Show the app lock screen" onClick={() => { close(); void lockApp(); }} />}
        </div>
      )}

      <Rule />
      <button type="button" data-row aria-expanded={expanded} aria-controls="menu-accounts" onClick={() => setExpanded((v) => !v)} className="pressable flex min-h-10 w-full items-center gap-3 rounded-sm px-2.5 text-left text-frost hover:bg-raised focus-visible:bg-raised pointer-coarse:min-h-11">
        <ArrowLeftRight className="size-[18px] shrink-0 text-mist" aria-hidden />
        <span className="min-w-0 flex-1 truncate">Switch account</span>
        {!expanded && others.length > 0 && (
          <span aria-hidden className="flex shrink-0 -space-x-2">
            {others.slice(0, 3).map((p) => <span key={p.id} className="rounded-lg ring-2 ring-pane"><Avatar title={p.displayName} picture={p.picture} size={22} /></span>)}
          </span>
        )}
        <ChevronDown className={`size-4 shrink-0 text-mist transition-transform duration-150 ${expanded ? "rotate-180" : ""}`} aria-hidden />
      </button>
      {expanded && (
        <div id="menu-accounts" className="mt-0.5 mb-1 flex animate-rise flex-col gap-0.5 rounded-sm border border-hairline bg-raised/40 p-1">
          <ul aria-label="Accounts" className="flex flex-col gap-0.5">
            {others.map((p) => (
              <li key={p.id}>
                <button type="button" data-row onClick={() => void switchTo(p.id)} className="pressable flex min-h-11 w-full items-center gap-3 rounded-sm px-1.5 text-left hover:bg-raised focus-visible:bg-raised">
                  <Avatar title={p.displayName} picture={p.picture} size={30} />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate leading-5 font-medium">{p.displayName}</span>
                    <span className="block truncate text-small leading-4 text-mist">{accountNote(p, false, limited, isLabelledDemo(device, p))}</span>
                  </span>
                </button>
              </li>
            ))}
          </ul>
          {!frozen && <Row icon={Plus} label="Add account" onClick={() => void add()} />}
        </div>
      )}

      <Rule />
      <Row icon={Settings} label="Settings" onClick={() => go(null)} trailing={frozen ? "Frozen" : undefined} />
      {canFreeze && (frozen
        ? <Row icon={Snowflake} label="Unfreeze settings" title="Needs your master password" onClick={() => { close(); void askUnfreeze(); }} />
        : <Row icon={Snowflake} label="Freeze settings" title="Settings stay as they are, and everything keeps working. Unfreezing needs your master password." onClick={() => { close(); void freezeSettings(); }} />)}
      <Row icon={Keyboard} label="Keyboard shortcuts" onClick={() => { close(); setShortcutsOpen(true); }} trailing={<Keycap className="pointer-coarse:hidden">?</Keycap>} />
      <Row icon={CircleHelp} label="Help" onClick={() => go("help")} />
      <Row icon={Info} label={`About ${brand}`} onClick={() => go("about")} trailing={version} />

      <Rule />
      <button type="button" data-row onClick={() => { close(); void logOut(); }} className="pressable flex min-h-11 w-full items-center gap-3 rounded-sm px-2.5 text-left text-ember hover:bg-ember/10 focus-visible:bg-ember/10">
        <LogOut className="size-[18px] shrink-0" aria-hidden />
        <span className="min-w-0 flex-1">
          <span className="block truncate leading-5 font-medium">Log out</span>
          <span className="block truncate text-small leading-4 text-mist">Locks every account. Nothing is deleted.</span>
        </span>
      </button>
      {suite && (
        <p className="mt-1 flex items-center justify-center gap-1.5 border-t border-hairline px-2 pt-2 pb-0.5 text-small text-fog" title={`${suite.kem} key protection, ${suite.kdf}, ${suite.aead}`}>
          <ShieldCheck className="size-3.5 shrink-0" aria-hidden />
          <span className="truncate">Post-quantum: {suite.kem}</span>
        </p>
      )}
    </>
  );
}

/**
 * The account menu, one popover for every layout. It hangs under the avatar (phone, top right) or the account chip in the
 * side bar. Everything in it is one press from the screen you are on: who is signed in, the few settings people change
 * often, the places that hold the rest, and the ways to close the vault.
 */
export function ProfileMenu({ anchor, onClose, align = "end" }: { anchor: HTMLElement | null; onClose: () => void; align?: "start" | "end" }) {
  const compact = useLayout() === "compact";
  const ref = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState<{ left: number; top: number; width: number; maxHeight: number } | null>(null);
  useBackHandler(true, onClose);

  useLayoutEffect(() => {
    if (!anchor) return;
    const place = () => {
      const r = anchor.getBoundingClientRect();
      const width = Math.min(WIDTH, window.innerWidth - 16);
      const left = Math.max(8, Math.min(align === "end" ? r.right - width : r.left, window.innerWidth - width - 8));
      const top = r.bottom + 6;
      setPos({ left, top, width, maxHeight: window.innerHeight - top - 8 });
    };
    place();
    window.addEventListener("resize", place);
    return () => window.removeEventListener("resize", place);
  }, [anchor, align]);

  // Focus goes in once it is placed, and back to the button when it closes.
  const placed = pos !== null;
  useEffect(() => {
    if (placed) ref.current?.querySelector<HTMLElement>("[data-row]")?.focus({ preventScroll: true });
  }, [placed]);
  useEffect(() => () => anchor?.focus?.({ preventScroll: true }), [anchor]);

  function onKeyDown(e: React.KeyboardEvent) {
    if (e.key === "Escape") { e.stopPropagation(); onClose(); return; }
    if (e.key === "Tab") {
      const rows = [...(ref.current?.querySelectorAll<HTMLElement>("[data-row]:not(:disabled)") ?? [])];
      if (rows.length === 0) return;
      const first = rows[0]!, last = rows[rows.length - 1]!;
      if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
      else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
      return;
    }
    if (e.key !== "ArrowDown" && e.key !== "ArrowUp") return;
    e.preventDefault();
    const rows = [...(ref.current?.querySelectorAll<HTMLElement>("[data-row]:not(:disabled)") ?? [])];
    const at = rows.indexOf(document.activeElement as HTMLElement);
    rows[(at + (e.key === "ArrowDown" ? 1 : -1) + rows.length) % rows.length]?.focus();
  }

  return createPortal(
    <div className="fixed inset-0 z-[60]" onKeyDown={onKeyDown}>
      <div aria-hidden className={`absolute inset-0 ${compact ? "bg-marine/55" : ""}`} onPointerDown={onClose} />
      <div
        ref={ref}
        role="dialog"
        aria-label="Account menu"
        className="surface-float absolute animate-rise overflow-y-auto overscroll-contain rounded-lg p-1.5"
        style={{ left: pos?.left ?? 0, top: pos?.top ?? 0, width: pos?.width ?? WIDTH, maxHeight: pos?.maxHeight, visibility: pos ? "visible" : "hidden" }}
      >
        <Body close={onClose} />
      </div>
    </div>,
    document.body,
  );
}
