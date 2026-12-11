// The password report of the browser preview. The real one is in the core (src-tauri/src/report.rs) and judges strength
// with zxcvbn; this one only has to behave the same way: the same shape, the same rules for what is looked at.
import { SIGN_IN, slotsOf } from "../lib/instances";
import { estimateStrength } from "../lib/password";
import { instanceKey, type ItemDraft, type PasswordReport, type ReportLogin, type Weakness } from "./types";

const COMMON = new Set(["password", "password1", "123456", "12345678", "123456789", "qwerty", "qwerty123", "iloveyou", "letmein", "welcome", "admin123"]);

function weakness(password: string, words: string[]): Weakness | null {
  const lower = password.toLowerCase();
  if (COMMON.has(lower)) return "common";
  if ([...password].length < 8) return "short";
  if (estimateStrength(password).score >= 2) return null;
  return words.some((w) => w.length >= 4 && lower.includes(w)) ? "personal" : "guessable";
}

const ORDER: Weakness[] = ["common", "short", "personal", "guessable"];
const byName = (a: ReportLogin, b: ReportLogin) => a.title.localeCompare(b.title) || a.slot - b.slot;

export function mockReport(stored: { id: string; deleted: boolean; archived: boolean; draft: ItemDraft }[], flagged: boolean): PasswordReport {
  const out: PasswordReport = { checked: 0, skipped: 0, weak: [], reused: [] };
  const same = new Map<string, ReportLogin[]>();
  for (const { id, deleted, archived, draft } of stored) {
    if (deleted || archived || draft.type !== "login") continue;
    const slots = slotsOf(draft.fields, SIGN_IN).filter((n) => draft.fields[instanceKey("password", n)]);
    if (draft.reprompt && !flagged) {
      out.skipped += slots.length ? 1 : 0;
      continue;
    }
    for (const slot of slots) {
      const password = draft.fields[instanceKey("password", slot)]!;
      const login: ReportLogin = { itemId: id, slot, title: draft.title, username: draft.fields[instanceKey("username", slot)] || null };
      const words = `${draft.title} ${login.username ?? ""}`.toLowerCase().split(/[\s@._+-]+/);
      const reason = weakness(password, words);
      if (reason) out.weak.push({ ...login, reason });
      same.set(password, [...(same.get(password) ?? []), login]);
      out.checked += 1;
    }
  }
  out.weak.sort((a, b) => ORDER.indexOf(a.reason) - ORDER.indexOf(b.reason) || byName(a, b));
  out.reused = [...same.values()]
    .filter((group) => new Set(group.map((l) => l.itemId)).size > 1)
    .map((group) => group.sort(byName))
    .sort((a, b) => b.length - a.length || byName(a[0]!, b[0]!));
  return out;
}
