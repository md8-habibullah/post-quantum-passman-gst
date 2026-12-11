import { Camera, ImageUp, Trash2 } from "lucide-react";
import { useRef, useState, type ReactNode } from "react";
import { openPicker } from "../../lib/picture";
import { pushToast } from "../../state/app";
import { ActionMenu, menuAnchor, type MenuAnchor } from "./ActionMenu";

interface Props {
  /** What is being chosen, as the person would call it: "picture" or "icon". */
  noun: "picture" | "icon";
  /** The menu's heading, and the hidden file box's name. */
  title: string;
  /** Whether one of their own is set. */
  has: boolean;
  accept?: string;
  onPick: (file: File) => Promise<void>;
  onRemove: () => void | Promise<void>;
  /** The tile that shows what is there now. */
  children: ReactNode;
}

/**
 * A tile with a camera on its corner. Press it to add a picture; once there is one, the same press offers to change or
 * remove it. Used for an account's picture and for an item's icon, so it is learned once.
 */
export function PictureButton({ noun, title, has, accept = "image/png,image/jpeg,image/webp,image/gif", onPick, onRemove, children }: Props) {
  const input = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [menu, setMenu] = useState<MenuAnchor | null>(null);
  const choose = () => { if (input.current) openPicker(input.current); };

  async function run(job: () => void | Promise<void>) {
    setBusy(true);
    try {
      await job();
    } catch (e) {
      pushToast({ kind: "error", text: e instanceof Error ? e.message : `The ${noun} could not be saved.` });
    } finally {
      setBusy(false);
    }
  }

  const label = has ? `Change or remove ${noun}` : `Add ${noun}`;
  return (
    <>
      <button
        type="button"
        aria-label={label}
        title={label}
        aria-haspopup={has ? "menu" : undefined}
        disabled={busy}
        onClick={(e) => {
          if (!has) return choose();
          const tile = e.currentTarget.getBoundingClientRect();
          setMenu(menuAnchor({ x: tile.left, y: tile.bottom + 6 }));
        }}
        className="pressable relative shrink-0 rounded-lg disabled:opacity-60"
      >
        {children}
        <span aria-hidden className="absolute -right-1.5 -bottom-1.5 grid size-5 place-items-center rounded-full border border-hairline bg-raised text-mist shadow-e2">
          <Camera className="size-3" />
        </span>
      </button>
      <input
        ref={input}
        type="file"
        accept={accept}
        aria-label={`${title} file`}
        className="hidden"
        tabIndex={-1}
        onChange={(e) => {
          const file = e.target.files?.[0];
          e.target.value = "";
          if (file) void run(() => onPick(file));
        }}
      />
      {menu && (
        <ActionMenu
          anchor={menu}
          title={title}
          label={title}
          onClose={() => setMenu(null)}
          entries={[
            { id: "change", label: `Change ${noun}`, icon: ImageUp, run: choose },
            { id: "remove", label: `Remove ${noun}`, icon: Trash2, run: () => void run(onRemove) },
          ]}
        />
      )}
    </>
  );
}
