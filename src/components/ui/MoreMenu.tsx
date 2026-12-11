import { useState } from "react";
import { MoreHorizontal } from "lucide-react";
import { ActionMenu, menuAnchor, type MenuAnchor, type MenuEntry } from "./ActionMenu";
import { IconButton } from "./Button";

/**
 * The one "more actions" button of the app. A row in a list shows what it is; what can be done to it lives here, with the
 * destructive entry last, in red, under its own line.
 */
export function MoreMenu({ name, entries, className }: { /** What the actions are about: an account, a file, a backup. */ name: string; entries: MenuEntry[]; className?: string }) {
  const [anchor, setAnchor] = useState<MenuAnchor | null>(null);
  return (
    <>
      <IconButton label={`More actions for ${name}`} aria-haspopup="menu" aria-expanded={anchor !== null} onClick={(e) => setAnchor(menuAnchor(e.currentTarget))} className={className}>
        <MoreHorizontal className="size-4" />
      </IconButton>
      {anchor && <ActionMenu anchor={anchor} title={name} label={`Actions for ${name}`} entries={entries} onClose={() => setAnchor(null)} />}
    </>
  );
}
