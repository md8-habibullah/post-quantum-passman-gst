import { beforeEach, describe, expect, it } from "vitest";
import { previewBackend as be, PREVIEW_PASSWORD, seedPreview } from "./mock";

// The preview follows the core for a PIN that also opens an account after Hexis was closed
// (src-tauri/src/storage/app/pin_start_api.rs, decision D70).
describe("preview backend: the PIN after a restart", () => {
  let id = "";
  beforeEach(async () => {
    await seedPreview();
    id = (await be.listProfiles()).profiles[0]!.id;
    await be.selectProfile(id);
    if (!(await be.status()).unlocked) await be.unlock(PREVIEW_PASSWORD);
  });

  it("a new PIN is also saved for the next start, and Log out takes that away", async () => {
    const info = await be.setAccountPin(PREVIEW_PASSWORD, "4829-pin");
    expect(info.hasPin).toBe(true);
    expect(info.pinStart).toBe(true);
    expect((await be.listProfiles()).pinStartSupported).toBe(true);

    await be.lockAll();
    // Log out: nothing opens from the PIN any more, the PIN itself stays
    await be.selectProfile(id);
    const st = await be.status();
    expect(st.resumable).toBeUndefined();
    await expect(be.unlockPin("4829-pin")).rejects.toMatchObject({ code: "locked" });
    await be.unlock(PREVIEW_PASSWORD);
    await be.removeAccountPin(PREVIEW_PASSWORD);
  });

  it("five wrong PINs end it with pin_locked", async () => {
    await be.setAccountPin(PREVIEW_PASSWORD, "4829-pin");
    await be.lock();
    await be.selectProfile(id);
    expect((await be.status()).resumable).toBe(true);
    for (let i = 0; i < 4; i += 1) await expect(be.unlockPin("0000")).rejects.toMatchObject({ code: "wrong_pin" });
    await expect(be.unlockPin("0000")).rejects.toMatchObject({ code: "pin_locked" });
    expect((await be.status()).resumable).toBeUndefined();
    await be.unlock(PREVIEW_PASSWORD);
    await be.removeAccountPin(PREVIEW_PASSWORD);
  }, 20_000); // the preview takes about 650 ms per PIN, as Argon2id does in the core
});
