import { Camera, ImageUp, Trash2 } from "lucide-react";
import { useRef, useState } from "react";
import { openPicker, squarePng } from "../../lib/picture";
import { app, pushToast, setAccountPicture } from "../../state/app";
import { useStore } from "../../state/store";
import { ActionMenu, menuAnchor, type MenuAnchor } from "../ui/ActionMenu";
import { Avatar } from "../ui/Avatar";

/** The picture of an account, if it has one. The account list is where it is kept up to date. */
export const usePicture = (id: string | undefined) => useStore(app, (s) => s.profiles.find((p) => p.id === id)?.picture);

/**
 * The open account's tile in Settings, with a camera on its corner: press it to add a picture, or to change or remove
 * the one that is there. This is done rarely, so it is not in the account switcher, which is used every day.
 * A vault opened with its PIN shows the picture without the camera.
 */
export function PictureAvatar({ name, size = 38 }: { name: string; size?: number }) {
  const id = useStore(app, (s) => s.profile?.id);
  const limited = useStore(app, (s) => s.limited);
  const picture = usePicture(id);
  const input = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [menu, setMenu] = useState<MenuAnchor | null>(null);
  if (limited) return <Avatar title={name} picture={picture} size={size} />;

  const choose = () => { if (input.current) openPicker(input.current); };

  async function save(file: File | null) {
    setBusy(true);
    try {
      await setAccountPicture(file ? await squarePng(file) : null);
    } catch (e) {
      pushToast({ kind: "error", text: e instanceof Error ? e.message : "The picture could not be saved." });
    } finally {
      setBusy(false);
    }
  }

  const label = picture ? "Change or remove picture" : "Add picture";
  return (
    <>
      <button
        type="button"
        aria-label={label}
        title={label}
        aria-haspopup={picture ? "menu" : undefined}
        disabled={busy}
        onClick={(e) => {
          if (!picture) return choose();
          const tile = e.currentTarget.getBoundingClientRect();
          setMenu(menuAnchor({ x: tile.left, y: tile.bottom + 6 }));
        }}
        className="pressable relative shrink-0 rounded-lg disabled:opacity-60"
      >
        <Avatar title={name} picture={picture} size={size} />
        <span aria-hidden className="absolute -right-1.5 -bottom-1.5 grid size-5 place-items-center rounded-full border border-hairline bg-raised text-mist shadow-e2">
          <Camera className="size-3" />
        </span>
      </button>
      <input
        ref={input}
        type="file"
        accept="image/png,image/jpeg,image/webp,image/gif"
        aria-label="Account picture file"
        className="hidden"
        tabIndex={-1}
        onChange={(e) => {
          const file = e.target.files?.[0];
          e.target.value = "";
          if (file) void save(file);
        }}
      />
      {menu && (
        <ActionMenu
          anchor={menu}
          title="Account picture"
          label="Account picture"
          onClose={() => setMenu(null)}
          entries={[
            { id: "change", label: "Change picture", icon: ImageUp, run: choose },
            { id: "remove", label: "Remove picture", icon: Trash2, run: () => save(null) },
          ]}
        />
      )}
    </>
  );
}
