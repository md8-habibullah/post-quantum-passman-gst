import { Fragment, useMemo, useState } from "react";
import { ChevronDown, ChevronRight, Folder, FolderOpen, FolderPlus, Inbox, MoreHorizontal, Pencil, Plus, Trash2 } from "lucide-react";
import { allFolders, childFolders, cleanFolder, NO_FOLDER } from "../../lib/folders";
import { app, openFolder } from "../../state/app";
import { useStore } from "../../state/store";
import { openFolderDialog, setFolderOpen, setFoldersHidden, ui, type FolderDialog } from "../../state/ui";
import { ActionMenu, menuAnchor, type MenuAnchor, type MenuEntry } from "../ui/ActionMenu";
import { IconButton } from "../ui/Button";

const ROW = "pressable flex min-h-8 min-w-0 flex-1 items-center gap-2.5 rounded-sm pr-2 pl-1 text-left font-medium pointer-coarse:min-h-11";
const tone = (on: boolean) => (on ? "bg-raised text-frost shadow-e2" : "text-mist hover:bg-raised/60 hover:text-frost");

/**
 * The folders as a tree, in the sidebar or, where there is no sidebar, in a sheet. Choosing one narrows the item list to
 * what is inside it. An arrow opens a folder that has folders of its own.
 */
export function FolderTree({ onChoose }: { onChoose?: () => void }) {
  const items = useStore(app, (s) => s.items);
  const folders = useStore(app, (s) => s.folders);
  const chosen = useStore(app, (s) => s.folder);
  const opened = useStore(ui, (s) => s.openFolders);
  const [menu, setMenu] = useState<{ anchor: MenuAnchor; path: string; name: string } | null>(null);
  const live = useMemo(() => items.filter((i) => !i.archived), [items]);
  const all = useMemo(() => allFolders(folders, live), [folders, live]);
  const unfiled = useMemo(() => live.filter((i) => !cleanFolder(i.folder)).length, [live]);

  const choose = (path: string) => { openFolder(path); onChoose?.(); };
  // A dialog takes over from whatever holds the tree.
  const ask = (dialog: FolderDialog) => { onChoose?.(); openFolderDialog(dialog); };
  const entries = (path: string): MenuEntry[] => [
    { id: "inside", label: "New folder inside", icon: FolderPlus, run: () => ask({ kind: "create", parent: path }) },
    { id: "rename", label: "Rename", icon: Pencil, run: () => ask({ kind: "rename", path }) },
    { id: "remove", label: "Remove folder", icon: Trash2, run: () => ask({ kind: "remove", path }), tone: "danger", group: true },
  ];

  const level = (parent: string | null, depth: number): React.ReactNode =>
    childFolders(all, live, parent).map((node) => {
      const open = opened.includes(node.path);
      const on = chosen === node.path;
      return (
        <Fragment key={node.path}>
          <li className="group/folder relative flex items-center" style={{ paddingLeft: depth * 14 }}>
            {node.folders > 0 ? (
              <button type="button" aria-label={`${open ? "Close" : "Open"} ${node.name}`} aria-expanded={open} onClick={() => setFolderOpen(node.path, !open)} className="grid h-8 w-6 shrink-0 place-items-center rounded-sm text-fog hover:text-frost pointer-coarse:h-11 pointer-coarse:w-9">
                {open ? <ChevronDown className="size-4" aria-hidden /> : <ChevronRight className="size-4" aria-hidden />}
              </button>
            ) : (
              <span aria-hidden className="w-6 shrink-0 pointer-coarse:w-9" />
            )}
            <button type="button" data-folder-row aria-current={on ? "page" : undefined} onClick={() => choose(node.path)} onContextMenu={(e) => { e.preventDefault(); setMenu({ anchor: menuAnchor({ x: e.clientX, y: e.clientY }), path: node.path, name: node.name }); }} className={`${ROW} ${tone(on)}`}>
              {on || open ? <FolderOpen className={`size-4 shrink-0 ${on ? "text-brass-ink" : ""}`} aria-hidden /> : <Folder className="size-4 shrink-0" aria-hidden />}
              <span className="min-w-0 flex-1 truncate">{node.name}</span>
              <span className="text-[0.86em] text-fog tabular-nums group-hover/folder:invisible pointer-coarse:group-hover/folder:visible">{node.total}</span>
            </button>
            <IconButton
              label={`Folder actions for ${node.name}`}
              size="sm"
              aria-haspopup="menu"
              onClick={(e) => setMenu({ anchor: menuAnchor(e.currentTarget), path: node.path, name: node.name })}
              className="absolute right-0 opacity-0 group-hover/folder:opacity-100 focus-visible:opacity-100 pointer-coarse:static pointer-coarse:opacity-100"
            >
              <MoreHorizontal className="size-4" />
            </IconButton>
          </li>
          {open && node.folders > 0 && level(node.path, depth + 1)}
        </Fragment>
      );
    });

  return (
    <>
      <ul aria-label="Folders" className="flex flex-col gap-px">
        {level(null, 0)}
        {all.length > 0 && (
          <li className="flex items-center">
            <span aria-hidden className="w-6 shrink-0 pointer-coarse:w-9" />
            <button type="button" aria-current={chosen === NO_FOLDER ? "page" : undefined} onClick={() => choose(NO_FOLDER)} className={`${ROW} ${tone(chosen === NO_FOLDER)}`}>
              <Inbox className={`size-4 shrink-0 ${chosen === NO_FOLDER ? "text-brass-ink" : ""}`} aria-hidden />
              <span className="min-w-0 flex-1 truncate">No folder</span>
              <span className="text-[0.86em] text-fog tabular-nums">{unfiled}</span>
            </button>
          </li>
        )}
      </ul>
      {all.length === 0 && <p className="px-2.5 py-1 text-[0.86em] text-fog">No folders yet.</p>}
      {menu && <ActionMenu anchor={menu.anchor} title={menu.name} label={`Folder actions for ${menu.name}`} entries={entries(menu.path)} onClose={() => setMenu(null)} />}
    </>
  );
}

/** The sidebar's folder section: a heading that folds it away, a button for a new folder, and the tree. */
export function FolderSection({ onChoose }: { onChoose?: () => void }) {
  const hidden = useStore(ui, (s) => s.foldersHidden);
  return (
    <div className="mt-1.5 border-t border-hairline pt-1.5">
      <div className="flex items-center justify-between">
        <button type="button" aria-expanded={!hidden} onClick={() => setFoldersHidden(!hidden)} className="pressable flex min-h-8 items-center gap-2 rounded-sm pr-2 pl-1 text-[0.93em] font-semibold text-mist hover:text-frost pointer-coarse:min-h-11">
          <span className="grid w-6 place-items-center">{hidden ? <ChevronRight className="size-4" aria-hidden /> : <ChevronDown className="size-4" aria-hidden />}</span>
          Folders
        </button>
        <IconButton label="Add folder" size="sm" onClick={() => openFolderDialog({ kind: "create", parent: null })}>
          <Plus className="size-4" />
        </IconButton>
      </div>
      {!hidden && <FolderTree onChoose={onChoose} />}
    </div>
  );
}
