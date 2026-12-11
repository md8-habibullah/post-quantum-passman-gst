import { useEffect, type RefObject } from "react";

/**
 * Puts the cursor in the lock screen's box: on arrival, when `which` changes (another account, PIN or password), and after
 * a wrong try, because the shake draws the box anew. A touch screen is left alone on arrival, so the keyboard does not
 * cover the screen before anyone asked for it.
 */
export function useCursorInBox(box: RefObject<HTMLInputElement | null>, wrongTries: number, which = "") {
  useEffect(() => {
    if (wrongTries > 0 || matchMedia("(pointer: fine)").matches) box.current?.focus({ preventScroll: true });
  }, [box, wrongTries, which]);
}
