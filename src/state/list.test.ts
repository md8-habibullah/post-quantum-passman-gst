import { describe, expect, it } from "vitest";
import type { ItemSummary } from "../backend";
import { NO_FILTERS } from "../lib/listView";
import { NO_FOLDER } from "../lib/folders";
import { visibleList, type AppState } from "./app";

let n = 0;
const item = (over: Partial<ItemSummary> = {}): ItemSummary => ({
  id: `id-${++n}`, type: "login", title: "Item", subtitle: null, favorite: false, tags: [], folder: null, hasTotp: false, codeKeys: [], hasPasskey: false,
  createdAt: 1000, updatedAt: 1000, version: 1, archived: false, reprompt: false, ...over,
});

type View = Pick<AppState, "items" | "filter" | "query" | "filters" | "folder" | "deep" | "includeOld" | "device">;
const view = (over: Partial<View>): View => ({ items: [], filter: "all", query: "", filters: NO_FILTERS, folder: null, deep: null, includeOld: false, device: null, ...over });
const titles = (xs: ItemSummary[]) => xs.map((i) => i.title);

describe("folders in the list", () => {
  const items = [
    item({ title: "Bank", folder: "Money" }),
    item({ title: "Broker", folder: "Money/Savings" }),
    item({ title: "Mail" }),
    item({ title: "Wi-Fi", folder: "Home" }),
  ];
  const shown = (over: Partial<View>) => titles(visibleList(view({ items, ...over })).items).sort();

  it("shows every item, filed or not, when no folder is chosen", () => {
    expect(shown({})).toEqual(["Bank", "Broker", "Mail", "Wi-Fi"]);
  });

  it("a chosen folder shows what is inside it, its subfolders included", () => {
    expect(shown({ folder: "Money" })).toEqual(["Bank", "Broker"]);
    expect(shown({ folder: "Money/Savings" })).toEqual(["Broker"]);
  });

  it("\"No folder\" shows the items that are in none", () => {
    expect(shown({ folder: NO_FOLDER })).toEqual(["Mail"]);
  });

  it("searching and filtering stay inside the chosen folder", () => {
    expect(shown({ query: "b" })).toEqual(["Bank", "Broker"]);
    expect(shown({ query: "b", folder: "Money/Savings" })).toEqual(["Broker"]);
    expect(shown({ folder: "Home", filters: { ...NO_FILTERS, favoritesOnly: true } })).toEqual([]);
  });
});

describe("order", () => {
  const items = [item({ title: "b", updatedAt: 1, version: 3 }), item({ title: "a", updatedAt: 3, version: 1 }), item({ title: "c", updatedAt: 2, version: 2 })];
  const sorted = (listSort: string) => titles(visibleList(view({ items, device: { listSort } as AppState["device"] })).items);

  it("follows the device setting", () => {
    expect(sorted("updated-desc")).toEqual(["a", "c", "b"]);
    expect(sorted("updated-asc")).toEqual(["b", "c", "a"]);
    expect(sorted("title-asc")).toEqual(["a", "b", "c"]);
    expect(sorted("title-desc")).toEqual(["c", "b", "a"]);
    expect(sorted("versions-desc")).toEqual(["b", "c", "a"]);
    expect(sorted("versions-asc")).toEqual(["a", "c", "b"]);
  });

  it("starts with the most recently changed when the device says nothing", () => {
    expect(titles(visibleList(view({ items })).items)).toEqual(["a", "c", "b"]);
  });
});

describe("the deeper search", () => {
  const a = item({ title: "Gym" });
  const b = item({ title: "Cabin" });
  const base = { items: [a, b], query: "zebra" };

  it("adds what the core found in notes and other fields", () => {
    const deep = { query: "zebra", oldVersions: false, hits: [{ id: b.id, matched: ["Notes"], oldVersion: null }] };
    const m = visibleList(view({ ...base, deep }));
    expect(titles(m.items)).toEqual(["Cabin"]);
    expect(m.hits.get(b.id)?.matched).toEqual(["Notes"]);
  });

  it("ignores an answer to another question (another query, or the old-versions tick changed)", () => {
    const hits = [{ id: b.id, matched: ["Notes"], oldVersion: null }];
    expect(visibleList(view({ ...base, deep: { query: "zeb", oldVersions: false, hits } })).items).toEqual([]);
    expect(visibleList(view({ ...base, includeOld: true, deep: { query: "zebra", oldVersions: false, hits } })).items).toEqual([]);
  });

  it("never shows an item the other filters leave out, even when the core found it", () => {
    const deep = { query: "zebra", oldVersions: false, hits: [{ id: b.id, matched: ["Notes"], oldVersion: null }] };
    const m = visibleList(view({ ...base, deep, filter: "favorites" }));
    expect(m.items).toEqual([]);
  });
});
