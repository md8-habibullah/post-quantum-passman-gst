import { withNativeUi } from "./nativeUi";

const UNREADABLE = "That file is not a picture Hexis can read. Use a PNG or JPEG.";

/** A chosen photo as a small square PNG (base64): the middle of the picture, resized. For an account's picture. */
export const squarePng = (file: File) => redraw(file, 128, "fill");

/** A chosen image as an item's icon (base64): all of it, with clear space around it if it is not square, so a wide logo is not cut. */
export const iconPng = (file: File) => redraw(file, 96, "fit");

/** Drawing the picture afresh also leaves behind what a photo carries with it, such as where it was taken. */
async function redraw(file: File, side: number, how: "fill" | "fit"): Promise<string> {
  if (file.size > 20 * 1024 * 1024) throw new Error("That picture is too large. Choose one under 20 MB.");
  const picture = await createImageBitmap(file).catch(() => { throw new Error(UNREADABLE); });
  const scale = side / (how === "fill" ? Math.min : Math.max)(picture.width, picture.height);
  const width = picture.width * scale;
  const height = picture.height * scale;
  const canvas = document.createElement("canvas");
  canvas.width = side;
  canvas.height = side;
  const draw = canvas.getContext("2d");
  if (!draw) throw new Error("This device could not resize the picture.");
  draw.drawImage(picture, (side - width) / 2, (side - height) / 2, width, height);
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
