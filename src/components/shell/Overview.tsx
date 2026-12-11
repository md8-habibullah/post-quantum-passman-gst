import { useMemo } from "react";
import { ChevronRight, Copy, ShieldCheck } from "lucide-react";
import { app, setFilter } from "../../state/app";
import { backups, summarize } from "../../state/backup";
import { useStore } from "../../state/store";
import { copyQuick, QUICK_COPY, viewItem } from "../items/actions";
import { ItemAvatar } from "../ui/ItemAvatar";
import { Button, IconButton } from "../ui/Button";
import { TONE_DOT } from "./Navigation";

const SHOWN = 5;

/** The right-hand pane before an item is chosen: the favorites, ready to copy, and how the backup is doing. */
export function Overview() {
  const items = useStore(app, (s) => s.items);
  const backup = summarize(useStore(backups, (s) => s.targets));
  const favorites = useMemo(() => items.filter((i) => i.favorite && !i.archived).sort((a, b) => a.title.localeCompare(b.title)), [items]);
  return (
    <div className="grid min-h-full place-items-center px-8 py-10">
      <div className="flex w-full max-w-sm flex-col gap-6">
        <div className="text-center">
          <ShieldCheck className="mx-auto size-9 text-fog" aria-hidden strokeWidth={1.4} />
          <p className="mt-4 font-display text-heading">Choose an item</p>
          <p className="mx-auto mt-2 max-w-xs text-mist">Its details open here. Passwords stay hidden until you reveal them.</p>
        </div>

        <section aria-labelledby="overview-favorites" className="flex flex-col gap-2">
          <h3 id="overview-favorites" className="px-1 font-semibold">Favorites</h3>
          {favorites.length === 0 ? (
            <p className="surface rounded-lg px-4 py-3 text-mist">Mark an item as a favorite and it waits here, ready to copy.</p>
          ) : (
            <ul className="surface overflow-hidden rounded-lg">
              {favorites.slice(0, SHOWN).map((item) => {
                // The thing most often wanted from it: a login's password, otherwise the first thing it can copy.
                const copies = QUICK_COPY[item.type] ?? [];
                const copy = copies.find((c) => c.key === "password") ?? copies[0];
                return (
                  <li key={item.id} className="flex items-center gap-1 border-b border-hairline pr-2 last:border-b-0">
                    <button type="button" onClick={() => viewItem(item)} className="pressable flex min-h-14 min-w-0 flex-1 items-center gap-3 px-3 text-left hover:bg-raised/60">
                      <ItemAvatar title={item.title} site={item.site} own={item.icon} size={34} />
                      <span className="min-w-0">
                        <span className="block truncate font-medium">{item.title}</span>
                        {item.subtitle && <span className="block truncate text-small text-mist">{item.subtitle}</span>}
                      </span>
                    </button>
                    {copy && (
                      <IconButton label={`Copy ${copy.label} of ${item.title}`} onClick={() => void copyQuick(item, copy)}>
                        <Copy className="size-4" />
                      </IconButton>
                    )}
                  </li>
                );
              })}
            </ul>
          )}
          {favorites.length > SHOWN && <Button variant="ghost" className="self-start" onClick={() => setFilter("favorites")}>See all {favorites.length} favorites</Button>}
        </section>

        <button type="button" onClick={() => setFilter("backup")} className="pressable surface flex items-start gap-3 rounded-lg px-4 py-3 text-left hover:bg-raised/70">
          <span className={`mt-[7px] size-2 shrink-0 rounded-full ${TONE_DOT[backup.tone]}`} aria-hidden />
          <span className="min-w-0 flex-1">
            <span className="block font-medium">{backup.title}</span>
            <span className="block text-small text-mist">{backup.detail}</span>
          </span>
          <ChevronRight className="mt-1 size-4 shrink-0 text-fog" aria-hidden />
        </button>
      </div>
    </div>
  );
}
