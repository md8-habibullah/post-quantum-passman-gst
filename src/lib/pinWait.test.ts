import { describe, expect, it } from "vitest";
import { readWait } from "./pinWait";

// The sentences come from src-tauri/src/storage/error.rs (`PinWait`); the screen counts the wait down from them.
describe("reading the wait after wrong PINs", () => {
  it("reads the seconds and the tries left", () => {
    expect(readWait("Wait 30 seconds before the next try. Tries left: 2.")).toEqual({ seconds: 30, left: 2 });
    expect(readWait("Wait 120 seconds before the next try. Tries left: 1.")).toEqual({ seconds: 120, left: 1 });
  });
  it("reads a single second and a missing count", () => {
    expect(readWait("Wait 1 second before the next try.")).toEqual({ seconds: 1, left: null });
  });
  it("gives nothing for any other message", () => {
    expect(readWait("That PIN is not right. Tries left: 3.")).toBeNull();
    expect(readWait("")).toBeNull();
  });
});
