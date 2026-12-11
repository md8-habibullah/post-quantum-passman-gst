import { withNativeUi } from "./nativeUi";

const UNREADABLE = "That file is not a picture Hexis can read. Use a PNG or JPEG.";

/**
 * A chosen photo as a small square PNG (base64): the middle of the picture, resized. Drawing it afresh also leaves
 * behind what a photo carries with it, such as where it was taken.
 */
export async function squarePng(file: File, side = 128): Promise<string> {
  if (file.size > 20 * 1024 * 1024) throw new Error("That picture is too large. Choose one under 20 MB.");
  const picture = await createImageBitmap(file).catch(() => { throw new Error(UNREADABLE); });
  const cut = Math.min(picture.width, picture.height);
  const canvas = document.createElement("canvas");
  canvas.width = side;
  canvas.height = side;
  const draw = canvas.getContext("2d");
  if (!draw) throw new Error("This device could not resize the picture.");
  draw.drawImage(picture, (picture.width - cut) / 2, (picture.height - cut) / 2, cut, cut, 0, 0, side, side);
  picture.close();
  return canvas.toDataURL("image/png").replace(/^data:image\/png;base64,/, "");
}

/**
 * Opens a file input's picker. On a phone the picker covers the app, which must not count as leaving it (that would
 * lock the vault while the person is still choosing).
 */
export function openPicker(input: HTMLInputElement): void {
  void withNativeUi(() => new Promise<void>((done) => {
    const end = () => {
      window.clearTimeout(giveUp);
      input.removeEventListener("change", end);
      input.removeEventListener("cancel", end);
      done();
    };
    // a picker that reports neither must not switch the "lock when I leave" rule off for good
    const giveUp = window.setTimeout(end, 60_000);
    input.addEventListener("change", end);
    input.addEventListener("cancel", end);
    input.click();
  }));
}
