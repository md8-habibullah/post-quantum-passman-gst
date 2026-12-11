import { describe, expect, it } from "vitest";
import { DETAIL_MIN, LIST_RANGE, paneWidths, RAIL_WIDTH, SIDEBAR_RANGE } from "./panes";

const usual = { sidebar: null, list: null };

describe("pane widths", () => {
  it("uses the usual widths until the person drags an edge", () => {
    expect(paneWidths({ window: 1366, wide: true, sidebarOpen: true, ...usual })).toMatchObject({ sidebar: 232, list: 344 });
    expect(paneWidths({ window: 956, wide: false, sidebarOpen: false, ...usual })).toMatchObject({ sidebar: RAIL_WIDTH, list: 320 });
  });

  it("keeps what the person chose", () => {
    expect(paneWidths({ window: 1600, wide: true, sidebarOpen: true, sidebar: 280, list: 460 })).toMatchObject({ sidebar: 280, list: 460 });
  });

  it("never lets a saved width squeeze the open item away on a smaller window", () => {
    const p = paneWidths({ window: 956, wide: false, sidebarOpen: true, sidebar: 340, list: 560 });
    expect(956 - 40 - p.sidebar - p.list).toBeGreaterThanOrEqual(DETAIL_MIN);
  });

  it("holds both edges inside their ranges", () => {
    expect(paneWidths({ window: 2400, wide: true, sidebarOpen: true, sidebar: 20, list: 5000 })).toMatchObject({ sidebar: SIDEBAR_RANGE.min, list: LIST_RANGE.max });
  });
});
