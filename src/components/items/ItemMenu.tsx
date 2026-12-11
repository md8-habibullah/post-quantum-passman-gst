import { useEffect, useState } from "react";
import { Archive, ArchiveRestore, Copy, ExternalLink, Eye, Files, FolderInput, Pencil, Trash2 } from "lucide-react";
import { shortUrl } from "../../lib/urls";
import { be } from "../../state/app";
import { createStore, useStore } from "../../state/store";
import { ActionMenu, menuAnchor, type MenuAnchor, type MenuEntry } from "../ui/ActionMenu";
import { cloneItem, copyQuick, editItem, findUrls, launch, moveItemToFolder, openLink, QUICK_COPY, setArchived, trashItem, viewItem, type Target } from "./actions";

/** What the menu needs of an item: what the actions take, plus the folder it is in (for "Move to folder"). */
type MenuItem = Target & { folder?: string | null };

interface Open {
  item: MenuItem;
  anchor: MenuAnchor;
}

const menu = createStore<Open | null>(null);

/** Opens the item menu at a pointer position or under a button. */
export function openItemMenu(item: MenuItem, at: { x: number; y: number } | HTMLElement) {
  menu.set({ item, anchor: menuAnchor(at) });
}
const closeMenu = () => menu.set(null);

/** A login with many addresses gets this many "Open ..." entries; the rest are on its screen. */
const MAX_OPEN_ENTRIES = 5;

function useEntries(item: MenuItem | null): MenuEntry[] {
  const [urls, setUrls] = useState<string[]>([]);
  const id = item?.id;
  useEffect(() => {
    setUrls([]);
    if (!id) return;
    let alive = true;
    be().getItem(id).then((v) => alive && setUrls(findUrls(v))).catch(() => undefined);
    return () => { alive = false; };
  }, [id]);
  if (!item) return [];
  const quick = QUICK_COPY[item.type] ?? [];
  const list: MenuEntry[] = [
    { id: "view", label: "View", icon: Eye, run: () => viewItem(item) },
    { id: "edit", label: "Edit", icon: Pencil, run: () => editItem(item) },
    { id: "clone", label: "Clone", icon: Files, run: () => cloneItem(item) },
    item.archived
      ? { id: "archive", label: "Unarchive", icon: ArchiveRestore, run: () => setArchived(item, false) }
      : { id: "archive", label: "Archive", icon: Archive, run: () => setArchived(item, true) },
    { id: "move", label: "Move to folder", icon: FolderInput, run: () => moveItemToFolder({ id: item.id, title: item.title, folder: item.folder ?? null }) },
    { id: "trash", label: "Move to trash", icon: Trash2, run: () => trashItem(item), tone: "danger" },
  ];
  // One address: "Launch". Several: one entry each, so the right one is a single tap.
  if (urls.length === 1) list.push({ id: "launch", label: "Launch", icon: ExternalLink, run: () => launch(item), group: true });
  else urls.slice(0, MAX_OPEN_ENTRIES).forEach((u, i) => list.push({ id: `open-${i}`, label: `Open ${shortUrl(u)}`, icon: ExternalLink, run: () => openLink(u), group: i === 0 }));
  const hasUrl = urls.length > 0;
  quick.forEach((q, i) => list.push({ id: `copy-${q.key}`, label: `Copy ${q.label}`, icon: Copy, run: () => copyQuick(item, q), group: !hasUrl && i === 0 }));
  return list;
}

/** Mounted once in the app. A popover next to the pointer on desktop, a bottom sheet on the compact layout. */
export function ItemMenuHost() {
  const open = useStore(menu, (s) => s);
  const entries = useEntries(open?.item ?? null);
  if (!open) return null;
  return <ActionMenu anchor={open.anchor} title={open.item.title} label={`Actions for ${open.item.title}`} entries={entries} onClose={closeMenu} />;
}
