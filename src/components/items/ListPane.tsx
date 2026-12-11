import { Fragment, useEffect, useMemo, useRef, useState } from "react";
import { LayoutGroup } from "motion/react";
import { Archive, ChevronRight, Folder, Pencil, Plus, Search, SlidersHorizontal, Star, Trash2, X } from "lucide-react";
import { TYPE_LABEL } from "../../backend";
import { folderName, NO_FOLDER, trail } from "../../lib/folders";
import { plural, TYPE_NOUN } from "../../lib/format";
import { useLayout } from "../../lib/layout";
import { activeFilterCount, groupItems, NO_FILTERS } from "../../lib/listView";
import { app, be, consumeSearchOnOpen, openFolder, select, setDeep, setFilters, setQuery, visibleList, type Filter } from "../../state/app";
import { useStore } from "../../state/store";
import { openFolderDialog, openNewItem } from "../../state/ui";
import { Button, IconButton } from "../ui/Button";
import { Keycap } from "../ui/Keycap";
import { TextInput } from "../ui/Inputs";
import { Sheet } from "../ui/Sheet";
import { AppBar } from "../shell/Page";
import { ScanButton } from "../scan/ScanButton";
import { FilterChips } from "../shell/FilterChips";
import { FolderTree } from "../shell/FolderTree";
import { useSidebarOpen } from "../shell/useSidebar";
import { FILTER_TYPE, TITLE } from "../shell/nav";
import { mainAction, userAction, websiteAction } from "./actions";
import { BackupReminder } from "./BackupReminder";
import { ItemRow } from "./ItemRow";
import { ListTools, OldVersionsTick, SortButton } from "./ListTools";

function EmptyState({ query, filter, empty, filtered }: { query: string; filter: Filter; empty: boolean; filtered: boolean }) {
  if (query || filtered) {
    return (
      <div className="px-8 pt-16 text-center">
        <p className="font-display text-heading">{query ? `Nothing matches “${query}”` : "Nothing matches these filters"}</p>
        <p className="mt-2 text-mist">
          {query
            ? "Search looks at titles, websites, usernames, notes, field names, tags and folders. Passwords and card numbers are never searched."
            : "Loosen a filter to see more."}
        </p>
        {filtered && <Button variant="quiet" className="mt-5" onClick={() => setFilters(NO_FILTERS)}>Clear filters</Button>}
      </div>
    );
  }
  if (filter === "archive") {
    return (
      <div className="px-8 pt-16 text-center">
        <Archive className="mx-auto size-8 text-fog" aria-hidden strokeWidth={1.4} />
        <p className="mt-3 font-display text-heading">Nothing archived</p>
        <p className="mt-2 text-mist">Archive items you rarely need. They stay encrypted, keep their history, and disappear from your lists and codes.</p>
      </div>
    );
  }
  if (filter === "favorites") {
    return (
      <div className="px-8 pt-16 text-center">
        <Star className="mx-auto size-8 text-fog" aria-hidden strokeWidth={1.4} />
        <p className="mt-3 font-display text-heading">No favorites yet</p>
        <p className="mt-2 text-mist">Turn on Favorite when you edit an item to keep it here.</p>
      </div>
    );
  }
  const type = FILTER_TYPE[filter] ?? null;
  return (
    <div className="px-8 pt-16 text-center">
      <p className="font-display text-heading">{empty ? "Your vault is empty" : type ? `No ${TITLE[filter].toLowerCase()} yet` : "Nothing here yet"}</p>
      <p className="mt-2 text-mist">
        {type ? `Add your first ${TYPE_NOUN[type]}. Everything is encrypted on this device.` : "Add a login, card, identity, SSH key, note or one-time code. Everything is encrypted on this device."}
      </p>
      <Button variant="key" className="mt-5" icon={<Plus className="size-4" />} onClick={() => openNewItem(type)}>
        {type ? `New ${TYPE_NOUN[type]}` : "New item"}
      </Button>
    </div>
  );
}

/** Where you are inside the folders, one button per level, and what can be done to the open folder. */
function Breadcrumb({ folder }: { folder: string }) {
  const real = folder !== NO_FOLDER;
  const steps = real ? trail(folder) : [{ path: NO_FOLDER, name: "No folder" }];
  return (
    <div className="flex items-center gap-1">
      <nav aria-label="Folder path" className="no-scrollbar -ml-2 flex min-w-0 flex-1 items-center gap-0.5 overflow-x-auto">
        <button type="button" onClick={() => openFolder(null)} className="pressable min-h-9 shrink-0 rounded-sm px-2 text-mist hover:bg-raised hover:text-frost pointer-coarse:min-h-11">All items</button>
        {steps.map((t, i) => {
          const last = i === steps.length - 1;
          return (
            <Fragment key={t.path}>
              <ChevronRight className="size-4 shrink-0 text-fog" aria-hidden />
              <button type="button" aria-current={last ? "page" : undefined} onClick={() => openFolder(t.path)} className={`pressable min-h-9 shrink-0 rounded-sm px-2 pointer-coarse:min-h-11 ${last ? "font-semibold text-frost" : "text-mist hover:bg-raised hover:text-frost"}`}>{t.name}</button>
            </Fragment>
          );
        })}
      </nav>
      {real && (
        <>
          <IconButton label={`Rename folder ${folderName(folder)}`} size="sm" onClick={() => openFolderDialog({ kind: "rename", path: folder })}><Pencil className="size-4" /></IconButton>
          <IconButton label="Remove this folder" size="sm" tone="danger" onClick={() => openFolderDialog({ kind: "remove", path: folder })}><Trash2 className="size-4" /></IconButton>
        </>
      )}
    </div>
  );
}

/**
 * The deeper search: the core reads notes and every other field and answers with ids and field names. It runs a moment
 * after typing stops, and again when the items change or "include earlier versions" is switched.
 */
function useDeepSearch() {
  const query = useStore(app, (s) => s.query);
  const includeOld = useStore(app, (s) => s.includeOld);
  const items = useStore(app, (s) => s.items);
  useEffect(() => {
    const q = query.trim();
    if (!q) { if (app.get().deep) setDeep(null); return; }
    let live = true;
    const timer = setTimeout(() => {
      be().searchItems(q, includeOld).then(
        (hits) => { if (live) setDeep({ query: q, oldVersions: includeOld, hits }); },
        () => { if (live) setDeep(null); },
      );
    }, 160);
    return () => { live = false; clearTimeout(timer); };
  }, [query, includeOld, items]);
}

/** Where a hit was found, in words ("Found in Website, Notes"), for the row. Titles are the row itself and need no note. */
function hitNote(matched: string[], oldVersion: number | null): string | undefined {
  const where = matched.filter((m) => m !== "Title");
  if (oldVersion !== null) return `Earlier version ${oldVersion}${where.length ? `: ${where.join(", ")}` : ""}`;
  return where.length ? `Found in ${where.join(", ")}` : undefined;
}

/** Search, filters and order, then the item list: one flat list, narrowed by whatever is chosen. */
export function ListPane() {
  const layout = useLayout();
  const compact = layout === "compact";
  const sidebarOpen = useSidebarOpen();
  const items = useStore(app, (s) => s.items);
  const filter = useStore(app, (s) => s.filter);
  const query = useStore(app, (s) => s.query);
  const filters = useStore(app, (s) => s.filters);
  const folder = useStore(app, (s) => s.folder);
  const deep = useStore(app, (s) => s.deep);
  const includeOld = useStore(app, (s) => s.includeOld);
  const device = useStore(app, (s) => s.device);
  const searchOnOpen = useStore(app, (s) => s.searchOnOpen);
  const selectedId = useStore(app, (s) => s.selectedId);
  const search = useRef<HTMLInputElement>(null);
  const list = useRef<HTMLUListElement>(null);
  const [tools, setTools] = useState(false);
  const [pickFolder, setPickFolder] = useState(false);
  const sort = device?.listSort ?? "updated-desc";
  const headings = device?.listHeadings === true;
  const filtered = activeFilterCount(filters);

  useDeepSearch();

  // "Open in search": the cursor goes to the search box once after the vault opens (on a phone the keyboard comes up with it).
  useEffect(() => {
    if (!searchOnOpen) return;
    const timer = setTimeout(() => { search.current?.focus(); consumeSearchOnOpen(); }, 120);
    return () => clearTimeout(timer);
  }, [searchOnOpen]);

  const model = useMemo(
    () => visibleList({ items, filter, query, filters, folder, deep, includeOld, device }),
    [items, filter, query, filters, folder, deep, includeOld, device],
  );
  const groups = useMemo(() => (headings ? groupItems(model.items, sort, (t) => TYPE_LABEL[t]) : [{ name: "", items: model.items }]), [model.items, sort, headings]);
  const nothing = model.items.length === 0;
  const place = folder === null ? TITLE[filter] : folder === NO_FOLDER ? "No folder" : folderName(folder);

  // Enter takes what you searched for without a trip to the mouse: the password, with Shift the username, with Ctrl the
  // website. The arrows choose which of the results.
  function onSearchKey(e: React.KeyboardEvent<HTMLInputElement>) {
    if (e.nativeEvent.isComposing) return;
    const at = model.items.findIndex((i) => i.id === selectedId);
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      if (compact) return;
      e.preventDefault();
      const next = model.items[Math.max(0, Math.min(model.items.length - 1, at + (e.key === "ArrowDown" ? 1 : -1)))];
      if (next) select(next.id);
      return;
    }
    if (e.key !== "Enter" || e.repeat) return;
    e.preventDefault();
    // A phone's keyboard has this key to put itself away: it must not copy anything.
    if (compact) return e.currentTarget.blur();
    const item = model.items[Math.max(0, at)];
    if (!query.trim() || !item) return;
    const action = e.ctrlKey || e.metaKey ? websiteAction(item) : e.shiftKey ? userAction(item) : mainAction(item);
    if (!action) return;
    select(item.id);
    void action.run();
  }

  function onListKey(e: React.KeyboardEvent) {
    if (e.key !== "ArrowDown" && e.key !== "ArrowUp") return;
    e.preventDefault();
    const rows = [...(list.current?.querySelectorAll<HTMLElement>("[data-item-row]") ?? [])];
    const at = rows.findIndex((r) => r === document.activeElement);
    const next = rows[Math.max(0, Math.min(rows.length - 1, at + (e.key === "ArrowDown" ? 1 : -1)))];
    next?.focus();
    next?.click();
  }

  const count = (
    <span role="status">{query.trim() ? `${model.items.length} found` : plural(model.items.length, "item")}</span>
  );
  const foldersButton = (size: "md" | "bar") => (compact || !sidebarOpen) && (
    <IconButton label="Folders" size={size} tone={folder === null ? "default" : "key"} onClick={() => setPickFolder(true)}>
      <Folder className="size-[18px]" />
    </IconButton>
  );

  return (
    <section aria-label="Items" className="flex min-h-0 flex-1 flex-col">
      {compact ? (
        <AppBar title={place} subtitle={count} actions={foldersButton("bar")} scan />
      ) : (
        <div className="flex items-center justify-between gap-3 px-4 pt-4 pb-2.5">
          <div className="min-w-0">
            <h2 className="truncate font-display text-title leading-tight font-semibold tracking-[-0.005em]">{place}</h2>
            <p className="text-small leading-4 text-fog">{count}</p>
          </div>
          <div className="flex items-center gap-2">
            <ScanButton />
            {foldersButton("md")}
            {filter !== "archive" && (
              <Button variant="key" icon={<Plus className="size-4" />} onClick={() => openNewItem(FILTER_TYPE[filter] ?? null)}>
                New
              </Button>
            )}
          </div>
        </div>
      )}
      <div className="flex flex-col gap-2 px-4 pt-2.5 pb-2 min-[720px]:pt-0">
        <div className="flex items-center gap-1">
          <div className="relative min-w-0 flex-1">
            <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-fog" aria-hidden />
            <TextInput
              ref={search}
              type="search"
              data-search
              aria-label="Search items"
              placeholder="Search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              onKeyDown={onSearchKey}
              className="pr-10 pl-9"
            />
            {!query && !compact && (
              <Keycap className="pointer-events-none absolute top-1/2 right-2.5 -translate-y-1/2">/</Keycap>
            )}
            {query && (
              <IconButton label="Clear search" size="sm" className="absolute top-1/2 right-1 -translate-y-1/2" onClick={() => { setQuery(""); search.current?.focus(); }}>
                <X className="size-4" />
              </IconButton>
            )}
          </div>
          <SortButton />
          <div className="relative shrink-0">
            <IconButton label={filtered ? `Order and filters, ${filtered} on` : "Order and filters"} aria-expanded={tools} tone={tools || filtered ? "key" : "default"} onClick={() => setTools((v) => !v)}>
              <SlidersHorizontal className="size-5" />
            </IconButton>
            {filtered > 0 && !tools && <span aria-hidden className="pointer-events-none absolute top-0 right-0 grid size-4 place-items-center rounded-full bg-accent-ink text-badge leading-none font-semibold text-marine">{filtered}</span>}
          </div>
        </div>
        {(query.trim() || tools) && <OldVersionsTick />}
        {tools && <ListTools onClose={() => setTools(false)} />}
        {(compact || !sidebarOpen) && <FilterChips />}
        {folder !== null && <Breadcrumb folder={folder} />}
        {filter === "all" && folder === null && !query.trim() && <BackupReminder />}
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-2 pb-20 min-[720px]:fade-bottom min-[720px]:pb-6" onKeyDown={onListKey}>
        {nothing ? (
          folder !== null && !query.trim() && !filtered ? (
            <div className="px-8 pt-14 text-center">
              <Folder className="mx-auto size-8 text-fog" aria-hidden strokeWidth={1.4} />
              <p className="mt-3 font-display text-heading">This folder is empty</p>
              <p className="mt-2 text-mist">Put items in it with “Move to folder” in an item’s menu, or when you edit an item.</p>
            </div>
          ) : (
            <EmptyState query={query.trim()} filter={filter} empty={items.length === 0} filtered={filtered > 0} />
          )
        ) : (
          <LayoutGroup id="list">
            <ul ref={list} role="listbox" aria-label={place} className="flex flex-col gap-0.5">
              {groups.map((g) => (
                <li key={g.name} role="presentation" className="contents">
                  {g.name && <p className="list-heading sticky top-0 z-10 -mx-2 px-5 pt-3 pb-1.5 text-small font-medium text-fog">{g.name}</p>}
                  <ul role="presentation" className="flex flex-col gap-0.5">
                    {g.items.map((i) => {
                      const hit = model.hits.get(i.id);
                      const note = hit ? hitNote(hit.matched, hit.oldVersion) : undefined;
                      // Where it is filed, unless that is the very folder being shown.
                      const path = i.folder && i.folder !== folder ? i.folder.split("/") : undefined;
                      return <ItemRow key={i.id} item={i} selected={i.id === selectedId} roomy={compact} note={note} path={path} showType={filter === "all" || filter === "favorites" || filter === "archive"} onSelect={() => select(i.id)} />;
                    })}
                  </ul>
                </li>
              ))}
            </ul>
          </LayoutGroup>
        )}
      </div>
      {/* Where there is no sidebar to hold them (a phone, the icon rail), the folders are one press away. */}
      <Sheet open={pickFolder} onClose={() => setPickFolder(false)} title="Folders" variant="dialog" size="sm">
        <div className="flex flex-col gap-3 pb-3">
          <FolderTree onChoose={() => setPickFolder(false)} />
          <div className="flex items-center justify-between gap-3 border-t border-hairline pt-3">
            <Button variant="ghost" onClick={() => { openFolder(null); setPickFolder(false); }}>Show all items</Button>
            <Button icon={<Plus className="size-4" />} onClick={() => { setPickFolder(false); openFolderDialog({ kind: "create", parent: null }); }}>Add folder</Button>
          </div>
        </div>
      </Sheet>
    </section>
  );
}
