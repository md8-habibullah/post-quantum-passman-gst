import { readFileSync } from "node:fs";
import { beforeEach, describe, expect, it } from "vitest";
import { FROZEN_METHODS, previewBackend as be, PREVIEW_PASSWORD, seedPreview } from "./mock";

// The preview follows the core for frozen Settings (src-tauri/src/storage/freeze.rs, decision D71).
describe("preview backend: frozen Settings", () => {
  beforeEach(async () => {
    await seedPreview();
    const id = (await be.listProfiles()).profiles[0]!.id;
    await be.selectProfile(id);
    if (!(await be.status()).unlocked) await be.unlock(PREVIEW_PASSWORD);
    if ((await be.deviceGet()).settingsFrozen) await be.settingsUnfreeze(PREVIEW_PASSWORD);
  });

  it("freezing refuses every setting with `frozen` and leaves the day to day alone", async () => {
    expect((await be.deviceGet()).settingsFrozen).toBe(false);
    expect((await be.settingsFreeze()).settingsFrozen).toBe(true);
    await expect(be.deviceSetClipboardClear(60)).rejects.toMatchObject({ code: "frozen" });
    await expect(be.deviceSetTheme("dark")).rejects.toMatchObject({ code: "frozen" });
    await expect(be.setAccountPin(PREVIEW_PASSWORD, "4829-pin")).rejects.toMatchObject({ code: "frozen" });
    await expect(be.changePassword(PREVIEW_PASSWORD, "another long password")).rejects.toMatchObject({ code: "frozen" });
    expect((await be.deviceGet()).clipboardClear).toBe(30);
    // the list's order and widths are view choices, and the vault keeps working
    await be.deviceSetListSort("title-asc");
    expect((await be.listItems()).length).toBeGreaterThan(0);
    // a lock does not unfreeze
    await be.lock();
    expect((await be.deviceGet()).settingsFrozen).toBe(true);
    await be.unlock(PREVIEW_PASSWORD);
  });

  it("only the master password unfreezes", async () => {
    await be.settingsFreeze();
    await expect(be.settingsUnfreeze("not the password")).rejects.toMatchObject({ code: "wrong_password" });
    expect((await be.deviceGet()).settingsFrozen).toBe(true);
    expect((await be.settingsUnfreeze(PREVIEW_PASSWORD)).settingsFrozen).toBe(false);
    expect((await be.deviceSetClipboardClear(60)).clipboardClear).toBe(60);
    await be.deviceSetClipboardClear(30);
  });

  it("a locked vault can neither freeze nor unfreeze", async () => {
    await be.lock();
    await expect(be.settingsFreeze()).rejects.toMatchObject({ code: "locked" });
    await expect(be.settingsUnfreeze(PREVIEW_PASSWORD)).rejects.toMatchObject({ code: "locked" });
    await be.unlock(PREVIEW_PASSWORD);
  });

  // The real list is the Rust one; the preview wraps the methods that call those commands. A command renamed or added on one side only fails here.
  it("wraps exactly the methods behind the commands the core refuses", () => {
    const rust = readFileSync(new URL("../../src-tauri/src/storage/freeze.rs", import.meta.url), "utf8");
    const block = rust.slice(rust.indexOf("pub const PROTECTED"), rust.indexOf("];", rust.indexOf("pub const PROTECTED")));
    const commands = [...block.matchAll(/^\s*"(\w+)",/gm)].map((m) => m[1]!);
    expect(commands.length).toBeGreaterThan(25);
    const tauri = readFileSync(new URL("./tauri.ts", import.meta.url), "utf8");
    const methodOf = new Map<string, string>();
    for (const m of tauri.matchAll(/(\w+):\s*(?:async\s*)?\([^)]*\)\s*=>\s*call(?:<[^>]*>)?\(\s*"(\w+)"/g)) methodOf.set(m[2]!, m[1]!);
    const wrapped = commands.map((c) => {
      const method = methodOf.get(c);
      expect(method, `no method calls ${c} in tauri.ts`).toBeTruthy();
      return method!;
    });
    expect([...FROZEN_METHODS].sort()).toEqual([...wrapped].sort());
  });
});
