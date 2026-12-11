import { useEffect, useMemo } from "react";
import { motion } from "motion/react";
import { ChevronDown, ChevronRight, CloudUpload, Lock, PanelLeftClose, PanelLeftOpen, Plus } from "lucide-react";
import { app, counts, lockVault, setFilter, type Filter } from "../../state/app";
import { backups, refreshBackups, summarize } from "../../state/backup";
import { useStore } from "../../state/store";
import type { ItemType } from "../../backend";
import { openNewItem, setTypesOpen, ui } from "../../state/ui";
import { brand } from "../../state/brand";
import { VaultMark } from "../lock/VaultMark";
import { IconButton } from "../ui/Button";
import { AccountChip } from "./AccountMenu";
import { FolderSection } from "./FolderTree";
import { ALL_ITEMS, LIST_NAV, navPlace, RAIL, TABS, TOOL_NAV, TYPE_NAV, type NavEntry } from "./nav";

function useCounts() {
  const items = useStore(app, (s) => s.items);
  const trash = useStore(app, (s) => s.trash);
  return useMemo(() => counts(items, trash.length), [items, trash]);
}

const SPRING = { type: "spring", stiffness: 520, damping: 42 } as const;
const NO_COUNT: ReadonlySet<Filter> = new Set<Filter>(["files", "generator", "backup", "settings"]);

/** Keeps the backup summary fresh while the app is open (cheap read; the core does the work). */
function useBackupSummary() {
  const targets = useStore(backups, (s) => s.targets);
  const phase = useStore(app, (s) => s.phase);
  useEffect(() => {
    if (phase !== "ready") return;
    let alive = true;
    const load = () => { if (alive) void refreshBackups().catch(() => undefined); };
    load();
    const t = setInterval(load, 30_000);
    return () => { alive = false; clearInterval(t); };
  }, [phase]);
  return summarize(targets);
}

export const TONE_DOT = { none: "bg-fog", ok: "bg-verdigris", busy: "bg-accent-ink", bad: "bg-ember", untested: "bg-accent-ink" } as const;

/** The open sidebar: the account chip, the places with their counts, the folders, and the real backup state. */
export function Sidebar({ onCollapse, onPlace }: { onCollapse: () => void; /** A place was chosen (the floating sidebar closes then). */ onPlace?: () => void }) {
  const brandName = useStore(brand, (b) => b.name);
  const filter = navPlace(useStore(app, (s) => s.filter));
  const folder = useStore(app, (s) => s.folder);
  const typesOpen = useStore(ui, (s) => s.typesOpen);
  const total = useCounts();
  const summary = useBackupSummary();
  const go = (f: Filter) => { setFilter(f); onPlace?.(); };
  const row = (n: NavEntry, inside = false) => {
    // With a folder chosen, the folder is the lit place, not "All items".
    const on = filter === n.filter && !(n.filter === "all" && folder !== null);
    const Icon = n.icon;
    return (
      <li key={n.filter}>
        <button
          type="button"
          aria-current={on ? "page" : undefined}
          onClick={() => go(n.filter)}
          className={`pressable relative flex min-h-8 w-full items-center gap-3 rounded-sm pr-2.5 text-left font-medium transition-colors pointer-coarse:min-h-12 ${inside ? "pl-6" : "pl-2.5"} ${on ? "text-frost" : "text-mist hover:bg-raised/60 hover:text-frost"}`}
        >
          {on && <motion.span layoutId="nav-active" className="absolute inset-0 rounded-sm bg-raised shadow-e2" transition={SPRING} />}
          {on && <motion.span layoutId="nav-edge" className="absolute top-2 bottom-2 left-0 w-[3px] rounded-full bg-accent-ink" transition={SPRING} />}
          <Icon className={`relative size-5 ${on ? "text-accent-ink" : ""}`} aria-hidden />
          <span className="relative flex-1">{n.label}</span>
          {!NO_COUNT.has(n.filter) && <span className="relative text-small text-fog tabular-nums">{total[n.filter]}</span>}
        </button>
      </li>
    );
  };
  // A folded group still shows the one place you are in.
  const types = typesOpen ? TYPE_NAV : TYPE_NAV.filter((n) => n.filter === filter);
  return (
    <nav aria-label="Main" className="float-panel flex h-full flex-col px-2.5 pt-3 pb-2.5">
      <div className="mb-2 flex items-center gap-2.5 pl-2.5">
        <VaultMark size={28} />
        <span className="min-w-0 flex-1 truncate font-display text-heading leading-none font-semibold tracking-[-0.01em]">{brandName}</span>
        <IconButton label="Collapse sidebar" size="sm" data-sidebar-toggle onClick={onCollapse}>
          <PanelLeftClose className="size-5" />
        </IconButton>
      </div>
      <AccountChip className="mb-2 bg-pane/60 shadow-e1" />
      <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain">
        <ul className="flex flex-col gap-px">
          {row(ALL_ITEMS)}
          <li>
            <button type="button" aria-expanded={typesOpen} onClick={() => setTypesOpen(!typesOpen)} className="pressable flex min-h-8 w-full items-center gap-3 rounded-sm px-2.5 text-left font-medium text-mist hover:bg-raised/60 hover:text-frost pointer-coarse:min-h-12">
              {typesOpen ? <ChevronDown className="size-5" aria-hidden /> : <ChevronRight className="size-5" aria-hidden />}
              Types
            </button>
          </li>
          {types.map((n) => row(n, true))}
          {LIST_NAV.map((n) => row(n))}
        </ul>
        <FolderSection onChoose={onPlace} />
        <ul className="mt-1.5 flex flex-col gap-px border-t border-hairline pt-1.5">{TOOL_NAV.map((n) => row(n))}</ul>
      </div>
      <div className="flex flex-col gap-2 pt-3">
        <button type="button" onClick={() => go("backup")} className="pressable mx-1 flex items-start gap-2.5 rounded-lg bg-raised/70 px-3 py-2.5 text-left shadow-e1 hover:bg-raised">
          <span className={`mt-[7px] size-2 shrink-0 rounded-full ${TONE_DOT[summary.tone]}`} aria-hidden />
          <span className="min-w-0">
            <span className="block leading-5 font-medium">{summary.title}</span>
            <span className="block text-small leading-4 text-fog">{summary.detail}</span>
          </span>
        </button>
        <button type="button" onClick={() => void lockVault()} className="pressable flex min-h-9 items-center gap-3 rounded-sm px-2.5 font-medium text-mist hover:bg-raised/60 hover:text-frost">
          <Lock className="size-5" aria-hidden />
          Lock now
        </button>
      </div>
    </nav>
  );
}

/** The closed sidebar: a 64px rail of icons, with the button that opens it. */
export function Rail({ onExpand }: { onExpand: () => void }) {
  const filter = navPlace(useStore(app, (s) => s.filter));
  const summary = useBackupSummary();
  const itemFilterOn = !RAIL.flat().some((n) => n.filter === filter);
  return (
    <nav aria-label="Main" className="float-panel flex h-full flex-col items-center gap-1 py-3">
      <VaultMark size={30} />
      <IconButton label="Expand sidebar" className="mt-2" data-sidebar-toggle onClick={onExpand}>
        <PanelLeftOpen className="size-5" />
      </IconButton>
      <AccountChip compact className="mt-1" />
      <div className="no-scrollbar mt-2 min-h-0 flex-1 overflow-y-auto">
        {RAIL.map((group, gi) => (
          <ul key={gi} className={`flex flex-col items-center gap-1 ${gi > 0 ? "mt-2 border-t border-hairline pt-2" : ""}`}>
            {group.map((n) => {
              const on = filter === n.filter || (n.filter === "all" && itemFilterOn);
              const Icon = n.icon;
              return (
                <li key={n.filter}>
                  <button type="button" aria-label={n.label} title={n.label} aria-current={on ? "page" : undefined} onClick={() => setFilter(n.filter)} className={`pressable relative grid size-11 place-items-center rounded-sm ${on ? "text-accent-ink" : "text-mist hover:bg-raised/60 hover:text-frost"}`}>
                    {on && <motion.span layoutId="rail-active" className="absolute inset-0 rounded-sm bg-raised shadow-e2" transition={SPRING} />}
                    <Icon className="relative size-5" />
                  </button>
                </li>
              );
            })}
          </ul>
        ))}
      </div>
      {/* The rail has no room for the status card, so a failing backup gets its own mark. */}
      {summary.tone === "bad" && (
        <IconButton label={summary.title} className="relative mt-1" onClick={() => setFilter("backup")}>
          <CloudUpload className="size-5" />
          <span className="absolute top-1.5 right-1.5 size-2 rounded-full bg-ember" aria-hidden />
        </IconButton>
      )}
      <IconButton label="Lock now" className="mt-1" onClick={() => void lockVault()}>
        <Lock className="size-5" />
      </IconButton>
    </nav>
  );
}

/**
 * Compact layout: the bottom navigation, three places only (Vault, Codes, Generator) with a pill behind the active icon. It is
 * the last row of the screen's column, not laid over it, so the content above it scrolls on its own and is never hidden by it.
 * Settings and the rest live in the account menu. In Settings no tab is lit.
 */
export function BottomNav() {
  const filter = useStore(app, (s) => s.filter);
  useBackupSummary();
  return (
    <nav aria-label="Main" className="glass-bottom relative z-30 shrink-0 pt-1 pb-[calc(0.25rem+var(--safe-bottom))]">
      <ul className="mx-auto flex max-w-md justify-around px-2">
        {TABS.map((t) => {
          const on = t.owns.has(filter);
          const Icon = t.icon;
          return (
            <li key={t.filter} className="flex-1">
              <button type="button" aria-current={on ? "page" : undefined} onClick={() => setFilter(t.filter)} className="pressable flex min-h-[3.25rem] w-full flex-col items-center justify-center gap-0.5">
                <span className="relative grid h-7 w-14 place-items-center">
                  {on && <motion.span layoutId="tab-pill" className="glass-active absolute inset-0 rounded-full" transition={SPRING} />}
                  <Icon className={`relative size-5 ${on ? "text-accent-ink-hi" : "text-mist"}`} aria-hidden />
                </span>
                <span className={`text-small leading-4 font-medium ${on ? "text-frost" : "text-fog"}`}>{t.label}</span>
              </button>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}

/** Thumb-reach floating action button (compact layout). */
export function Fab({ visible, type = null }: { visible: boolean; type?: ItemType | null }) {
  return (
    <motion.button
      type="button"
      aria-label="New item"
      onClick={() => openNewItem(type)}
      initial={false}
      animate={visible ? { scale: 1, opacity: 1, y: 0 } : { scale: 0.6, opacity: 0, y: 16 }}
      transition={{ type: "spring", stiffness: 520, damping: 34 }}
      tabIndex={visible ? 0 : -1}
      className="key-surface fixed right-4 bottom-[calc(4.75rem+var(--safe-bottom))] z-20 grid size-14 place-items-center rounded-xl"
      style={{ pointerEvents: visible ? "auto" : "none" }}
    >
      <Plus className="size-7" strokeWidth={2.2} />
    </motion.button>
  );
}

