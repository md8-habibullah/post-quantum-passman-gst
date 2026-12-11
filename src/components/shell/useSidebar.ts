import { useSyncExternalStore } from "react";
import { app } from "../../state/app";
import { useStore } from "../../state/store";
import { useLayout } from "../../lib/layout";

/** Narrower than this, an open sidebar would squeeze the list and the item to slivers, so it floats over them instead. */
const ROOM = "(min-width: 900px)";

function watchRoom(changed: () => void) {
  const query = matchMedia(ROOM);
  query.addEventListener("change", changed);
  return () => query.removeEventListener("change", changed);
}

/** Is the window wide enough for the open sidebar to sit beside the content? */
export function useSidebarRoom(): boolean {
  return useSyncExternalStore(watchRoom, () => matchMedia(ROOM).matches, () => true);
}

/** Does the sidebar sit open beside the content? The person's choice if they have made one, else the width decides. */
export function useSidebarOpen(): boolean {
  const layout = useLayout();
  const room = useSidebarRoom();
  const chosen = useStore(app, (s) => s.device?.sidebarOpen ?? null);
  return room && (chosen ?? layout === "wide");
}

/** The button that was pressed is replaced by its twin, so the focus moves there (the topmost one, if there are two). */
export function focusSidebarToggle(): void {
  requestAnimationFrame(() => [...document.querySelectorAll<HTMLElement>("[data-sidebar-toggle]")].at(-1)?.focus({ preventScroll: true }));
}
