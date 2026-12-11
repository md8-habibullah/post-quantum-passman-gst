import { describe, expect, it } from "vitest";
import type { FillMatch } from "../backend";
import { fillKey, firstFill } from "./fill";

const match = (itemId: string, exact: boolean, slot = 1): FillMatch => ({ itemId, slot, title: itemId, username: null, savedFor: "example.com", exact, hasPassword: true, reprompt: false });

describe("what the autofill sheet selects", () => {
  it("is the first login saved for this exact address", () => {
    expect(firstFill([match("a", true), match("b", true)])).toBe("a/1");
  });
  it("is nothing when only other addresses of the site have a login", () => {
    expect(firstFill([match("a", false), match("b", false)])).toBeNull();
    expect(firstFill([])).toBeNull();
  });
  it("tells the sign-ins of one login apart", () => {
    expect(fillKey(match("a", true, 2))).not.toBe(fillKey(match("a", true, 1)));
  });
});
