import type { FillMatch } from "../backend";

/** One sign-in: a login may hold several. */
export const fillKey = (m: Pick<FillMatch, "itemId" | "slot">) => `${m.itemId}/${m.slot}`;

/**
 * What is selected when the sheet opens: the first login saved for this exact address. One saved for another address of the
 * same site is never selected for the person (`ai-docs/AUTOFILL.md` §3).
 */
export function firstFill(matches: FillMatch[]): string | null {
  const exact = matches.find((m) => m.exact);
  return exact ? fillKey(exact) : null;
}
