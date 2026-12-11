import { squarePng } from "../../lib/picture";
import { app, setAccountPicture } from "../../state/app";
import { useStore } from "../../state/store";
import { Avatar } from "../ui/Avatar";
import { PictureButton } from "../ui/PictureButton";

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
  const tile = <Avatar title={name} picture={picture} size={size} />;
  if (limited) return tile;
  return (
    <PictureButton
      noun="picture"
      title="Account picture"
      has={!!picture}
      onPick={async (file) => setAccountPicture(await squarePng(file))}
      onRemove={() => setAccountPicture(null)}
    >
      {tile}
    </PictureButton>
  );
}
