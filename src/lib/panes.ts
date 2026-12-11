// How wide the sidebar and the item list are on the desktop and tablet layouts. A person may drag either edge; what they
// chose is kept, and drawn as far as the window allows, so that a smaller window never squeezes the open item away.

export const RAIL_WIDTH = 64;
export const SIDEBAR_RANGE = { min: 184, max: 340 } as const;
export const LIST_RANGE = { min: 256, max: 560 } as const;
/** The least the item being read keeps. */
export const DETAIL_MIN = 300;
/** The window's padding and the two gaps between the three columns. */
const CHROME = 40;

export const clamp = (n: number, min: number, max: number): number => Math.round(Math.min(Math.max(n, min), Math.max(min, max)));

export interface PaneInput {
  window: number;
  wide: boolean;
  sidebarOpen: boolean;
  /** What the person dragged to; `null` is the usual width. */
  sidebar: number | null;
  list: number | null;
}

export interface Panes {
  sidebar: number;
  sidebarMax: number;
  list: number;
  listMax: number;
}

export function paneWidths(p: PaneInput): Panes {
  const sidebarMax = clamp(p.window - CHROME - LIST_RANGE.min - DETAIL_MIN, SIDEBAR_RANGE.min, SIDEBAR_RANGE.max);
  const sidebar = p.sidebarOpen ? clamp(p.sidebar ?? (p.wide ? 232 : 208), SIDEBAR_RANGE.min, sidebarMax) : RAIL_WIDTH;
  const room = p.window - CHROME - sidebar;
  const listMax = clamp(room - DETAIL_MIN, LIST_RANGE.min, LIST_RANGE.max);
  // The usual width: fixed where there is plenty of room, else the list and the item share what the open sidebar leaves.
  const usual = p.wide ? 344 : p.sidebarOpen ? (room * 5) / 11 : 320;
  return { sidebar, sidebarMax, list: clamp(p.list ?? usual, LIST_RANGE.min, listMax), listMax };
}
