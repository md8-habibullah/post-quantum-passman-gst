import { useEffect, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { AnimatePresence, motion } from "motion/react";
import { ShieldCheck } from "lucide-react";
import { ItemDetail } from "../items/ItemDetail";
import { BackupView } from "../backup/BackupView";
import { CodesView } from "../items/CodesView";
import { ListPane } from "../items/ListPane";
import { SettingsView } from "../settings/SettingsView";
import { ExportView } from "../tools/ExportView";
import { GeneratorView } from "../tools/GeneratorView";
import { ImportView } from "../tools/ImportView";
import { TrashDetail, TrashList } from "../trash/TrashPane";
import { app, be, consumeUnlockMoment, select, setFilter, setPaneWidths, setSidebarOpen } from "../../state/app";
import { setDroppedFile } from "../../state/ui";
import { useBackHandler } from "../../state/back";
import { useStore } from "../../state/store";
import { useLayout, useWindowWidth } from "../../lib/layout";
import { LIST_RANGE, paneWidths, SIDEBAR_RANGE } from "../../lib/panes";
import { FilesView } from "../files/FilesView";
import { CommandPalette } from "./CommandPalette";
import { BottomNav, Fab, Rail, Sidebar } from "./Navigation";
import { Overview } from "./Overview";
import { PaneHandle } from "./PaneHandle";
import { installShortcuts } from "./shortcuts";
import { focusSidebarToggle, useSidebarOpen, useSidebarRoom } from "./useSidebar";
import { FILTER_TYPE, ITEM_FILTERS, WIDE_VIEWS } from "./nav";
import type { Filter } from "../../state/app";

/** The full-width views (no list/detail split). */
function WideView({ filter }: { filter: Filter }) {
  switch (filter) {
    case "codes": return <CodesView />;
    case "generator": return <GeneratorView />;
    case "import": return <ImportView />;
    case "export": return <ExportView />;
    case "files": return <FilesView />;
    case "backup": return <BackupView />;
    default: return <SettingsView />;
  }
}

function EmptyTrashDetail() {
  return (
    <div className="grid h-full place-items-center px-8 text-center">
      <div className="max-w-xs">
        <ShieldCheck className="mx-auto size-9 text-fog" aria-hidden strokeWidth={1.4} />
        <p className="mt-4 font-display text-heading">Choose a deleted item</p>
        <p className="mt-2 text-mist">You can restore it, or delete it forever.</p>
      </div>
    </div>
  );
}

/** The open sidebar on a window too narrow to give it a column: it floats over the content until a place is chosen. */
function FloatingSidebar({ onClose }: { onClose: () => void }) {
  useBackHandler(true, onClose);
  return (
    <div className="fixed inset-0 z-30" onKeyDown={(e) => { if (e.key === "Escape") { e.stopPropagation(); onClose(); } }}>
      <div aria-hidden className="absolute inset-0 bg-marine/70" onClick={onClose} />
      <div className="absolute inset-y-2.5 left-2.5 w-[232px] animate-rise rounded-xl bg-pane">
        <Sidebar onCollapse={onClose} onPlace={onClose} />
      </div>
    </div>
  );
}

/** Rises into place once, right after unlocking (the second half of the unlock moment). */
function Rise({ play, order, className = "", children }: { play: boolean; order: number; className?: string; children: ReactNode }) {
  const style: CSSProperties | undefined = play ? { animationDelay: `${order * 40}ms` } : undefined;
  return <div className={`${className} ${play ? "animate-rise" : ""}`} style={style}>{children}</div>;
}

export function Shell() {
  const layout = useLayout();
  const sidebarOpen = useSidebarOpen();
  const sidebarRoom = useSidebarRoom();
  const windowWidth = useWindowWidth();
  const savedSidebar = useStore(app, (s) => s.device?.sidebarWidth ?? null);
  const savedList = useStore(app, (s) => s.device?.listWidth ?? null);
  /** The widths under the pointer while an edge is being dragged. */
  const [drag, setDrag] = useState<{ sidebar?: number; list?: number }>({});
  const [peek, setPeek] = useState(false);
  const floating = peek && !sidebarRoom && layout === "medium";
  useEffect(() => { if (sidebarRoom) setPeek(false); }, [sidebarRoom]);
  // With room for it, the choice is kept. Without, the sidebar only visits.
  const showSidebar = (open: boolean) => {
    if (sidebarRoom) void setSidebarOpen(open);
    else setPeek(open);
    focusSidebarToggle();
  };
  const filter = useStore(app, (s) => s.filter);
  const selectedId = useStore(app, (s) => s.selectedId);
  const justUnlocked = useStore(app, (s) => s.justUnlocked);
  const [play, setPlay] = useState(justUnlocked);
  const itemMode = ITEM_FILTERS.has(filter);
  const trashMode = filter === "trash";
  const hasDetailPage = (itemMode || trashMode) && selectedId !== null;

  useEffect(() => {
    if (!justUnlocked) return;
    const t = setTimeout(() => { setPlay(false); consumeUnlockMoment(); }, 700);
    return () => clearTimeout(t);
  }, [justUnlocked]);

  useEffect(() => installShortcuts(), []);

  // A file dropped on the window goes to the import screen, wherever you were.
  useEffect(() => be().onFileDropped((file) => { setDroppedFile(file); setFilter("import"); }), []);

  // Android back: the detail page is a history entry, so the system back gesture returns to the list.
  const pushed = useRef(false);
  useEffect(() => {
    if (layout !== "compact") return;
    if (hasDetailPage && !pushed.current) { history.pushState({ hexis: "detail" }, ""); pushed.current = true; }
    if (!hasDetailPage) pushed.current = false;
  }, [layout, hasDetailPage]);
  useEffect(() => {
    const onPop = () => { if (pushed.current) { pushed.current = false; select(null); } };
    window.addEventListener("popstate", onPop);
    return () => window.removeEventListener("popstate", onPop);
  }, []);
  const back = () => { if (pushed.current) history.back(); else select(null); };
  useBackHandler(layout === "compact" && hasDetailPage, back);

  if (layout === "compact") {
    return (
      <div className="relative flex h-dvh flex-col overflow-hidden">
        <Rise play={play} order={0} className="flex min-h-0 flex-1 flex-col bg-pane/82">
          {itemMode && <ListPane />}
          {trashMode && <TrashList />}
          {WIDE_VIEWS.has(filter) && <WideView filter={filter} />}
        </Rise>
        <AnimatePresence>
          {hasDetailPage && (
            <motion.div
              key="detail-page"
              data-compact-detail
              className="absolute inset-0 z-20 overflow-y-auto overscroll-contain bg-pane pt-[var(--safe-top)]"
              initial={{ x: "100%" }}
              animate={{ x: 0 }}
              exit={{ x: "100%" }}
              transition={{ duration: 0.16, ease: [0.2, 0.8, 0.2, 1] }}
            >
              {trashMode ? <TrashDetail id={selectedId!} onBack={back} /> : <ItemDetail id={selectedId!} onBack={back} />}
            </motion.div>
          )}
        </AnimatePresence>
        <Fab visible={((ITEM_FILTERS.has(filter) && filter !== "archive") || filter === "codes") && !hasDetailPage} type={FILTER_TYPE[filter] ?? null} />
        {!hasDetailPage && <BottomNav />}
        <CommandPalette />
      </div>
    );
  }

  const panes = paneWidths({ window: windowWidth, wide: layout === "wide", sidebarOpen, sidebar: drag.sidebar ?? savedSidebar, list: drag.list ?? savedList });
  const keep = (sidebar: number | null, list: number | null) => { void setPaneWidths(sidebar, list); setDrag({}); };
  const fullBleed = WIDE_VIEWS.has(filter);
  // The navigation and the list float as rounded panels; what you are reading sits open on the ground beside them.
  return (
    <>
    <div inert={floating} className="grid h-dvh grid-rows-[minmax(0,1fr)] gap-2.5 p-2.5" style={{ gridTemplateColumns: `${panes.sidebar}px ${panes.list}px minmax(0, 1fr)` }}>
      <div className="relative min-h-0">
        <Rise play={play} order={0} className="h-full">{sidebarOpen ? <Sidebar onCollapse={() => showSidebar(false)} /> : <Rail onExpand={() => showSidebar(true)} />}</Rise>
        {sidebarOpen && (
          <PaneHandle label="Sidebar width" value={panes.sidebar} min={SIDEBAR_RANGE.min} max={panes.sidebarMax} onDrag={(w) => setDrag({ sidebar: w })} onSave={(w) => keep(w, savedList)} onCancel={() => setDrag({})} />
        )}
      </div>
      {fullBleed ? (
        <Rise play={play} order={1} className="col-span-2 flex min-h-0 flex-col">
          <WideView filter={filter} />
        </Rise>
      ) : (
        <>
          <div className="relative min-h-0">
            <Rise play={play} order={1} className="float-panel flex h-full flex-col overflow-hidden">
              {trashMode ? <TrashList /> : <ListPane />}
            </Rise>
            <PaneHandle label="List width" value={panes.list} min={LIST_RANGE.min} max={panes.listMax} onDrag={(w) => setDrag({ list: w })} onSave={(w) => keep(savedSidebar, w)} onCancel={() => setDrag({})} />
          </div>
          <Rise play={play} order={2} className="min-h-0 overflow-y-auto overscroll-contain rounded-xl">
            {selectedId ? (trashMode ? <TrashDetail id={selectedId} /> : <ItemDetail id={selectedId} />) : trashMode ? <EmptyTrashDetail /> : <Overview />}
          </Rise>
        </>
      )}
    </div>
    {floating && <FloatingSidebar onClose={() => showSidebar(false)} />}
    <CommandPalette />
    </>
  );
}

