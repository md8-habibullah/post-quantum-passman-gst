// Password and passphrase generation, and strength estimation. Randomness comes from crypto.getRandomValues with
// rejection sampling (no modulo bias). The strength meter is guidance only; the core enforces the minimum.
import wordFile from "./words.txt?raw"; // the EFF long wordlist, see words.NOTICE.md

export interface GenOptions {
  length: number;
  lower: boolean;
  upper: boolean;
  digits: boolean;
  symbols: boolean;
  avoidAmbiguous: boolean;
  /** Word passphrases. Absent until the person has chosen one. */
  passphrase?: PhraseOptions;
}

export const SEPARATORS = ["-", ".", "_", " "] as const;
export interface PhraseOptions {
  /** The generator makes passphrases, not passwords. */
  on: boolean;
  words: number;
  separator: (typeof SEPARATORS)[number];
  capitalize: boolean;
  number: boolean;
}
export const DEFAULT_PHRASE: PhraseOptions = { on: false, words: 5, separator: "-", capitalize: false, number: false };
/** The range the word slider offers. The core accepts 3 to 12. */
export const PHRASE_MIN = 3;
export const PHRASE_MAX = 10;

export const WORDS: readonly string[] = wordFile.split(/\s+/).filter(Boolean);
const WORD_SET: ReadonlySet<string> = new Set(WORDS);

export const DEFAULT_GEN: GenOptions = { length: 20, lower: true, upper: true, digits: true, symbols: true, avoidAmbiguous: true };

/** The range the length slider offers. The core accepts 4 to 128; a saved value outside the slider's range is pulled into it. */
export const GEN_LENGTH_MIN = 8;
export const GEN_LENGTH_MAX = 64;

/** At least one character type is on, which is what both the generator and the vault need before they accept the settings. Passphrases need none. */
export const canGenerate = (o: Pick<GenOptions, "lower" | "upper" | "digits" | "symbols" | "passphrase">): boolean => o.passphrase?.on === true || o.lower || o.upper || o.digits || o.symbols;

const within = (n: number, min: number, max: number, otherwise: number): number => (Number.isFinite(n) ? Math.min(max, Math.max(min, Math.round(n))) : otherwise);

/**
 * The settings to show for what the vault remembered. Nothing saved, or something this app cannot use, means the defaults;
 * a length outside the slider is moved to its nearest end so what is shown is what is generated.
 */
export function savedOrDefault(saved: GenOptions | null | undefined): GenOptions {
  if (!saved || !canGenerate(saved)) return { ...DEFAULT_GEN };
  const length = within(saved.length, GEN_LENGTH_MIN, GEN_LENGTH_MAX, DEFAULT_GEN.length);
  const out: GenOptions = { length, lower: saved.lower, upper: saved.upper, digits: saved.digits, symbols: saved.symbols, avoidAmbiguous: saved.avoidAmbiguous };
  const p = saved.passphrase;
  if (p) {
    out.passphrase = {
      on: p.on,
      words: within(p.words, PHRASE_MIN, PHRASE_MAX, DEFAULT_PHRASE.words),
      separator: SEPARATORS.includes(p.separator) ? p.separator : DEFAULT_PHRASE.separator,
      capitalize: p.capitalize,
      number: p.number,
    };
  }
  return out;
}

const SETS = {
  lower: "abcdefghijklmnopqrstuvwxyz",
  upper: "ABCDEFGHIJKLMNOPQRSTUVWXYZ",
  digits: "0123456789",
  symbols: "!@#$%^&*-_=+?",
} as const;
const AMBIGUOUS = /[0O1lI|`'"]/g;

export type Rng = (a: Uint32Array<ArrayBuffer>) => Uint32Array<ArrayBuffer>;

/** Uniform integer in [0, max) without modulo bias. */
export function randomBelow(max: number, rng: Rng = (a) => crypto.getRandomValues(a)): number {
  if (!Number.isInteger(max) || max <= 0 || max > 0x1_0000_0000) throw new RangeError("max out of range");
  const limit = Math.floor(0x1_0000_0000 / max) * max;
  const buf = new Uint32Array(1);
  for (;;) {
    const v = rng(buf)[0]!;
    if (v < limit) return v % max;
  }
}

/** Words picked evenly from the list; the number, if asked for, goes after one of them. */
export function generatePassphrase(opts: Omit<PhraseOptions, "on">, rng?: Rng): string {
  const count = within(opts.words, PHRASE_MIN, 12, DEFAULT_PHRASE.words);
  const words = Array.from({ length: count }, () => WORDS[randomBelow(WORDS.length, rng)]!);
  const parts = opts.capitalize ? words.map((w) => w[0]!.toUpperCase() + w.slice(1)) : words;
  if (opts.number) parts[randomBelow(parts.length, rng)] += String(randomBelow(10, rng));
  return parts.join(opts.separator);
}

export function generatePassword(opts: GenOptions, rng?: Rng): string {
  if (opts.passphrase?.on) return generatePassphrase(opts.passphrase, rng);
  const classes = (Object.keys(SETS) as (keyof typeof SETS)[])
    .filter((k) => opts[k])
    .map((k) => (opts.avoidAmbiguous ? SETS[k].replace(AMBIGUOUS, "") : SETS[k]));
  if (classes.length === 0) throw new RangeError("Select at least one character type.");
  const length = Math.min(128, Math.max(classes.length, Math.floor(opts.length)));
  const pool = classes.join("");
  const out: string[] = classes.map((c) => c[randomBelow(c.length, rng)]!); // one of each chosen class
  while (out.length < length) out.push(pool[randomBelow(pool.length, rng)]!);
  for (let i = out.length - 1; i > 0; i--) {
    const j = randomBelow(i + 1, rng);
    [out[i], out[j]] = [out[j]!, out[i]!];
  }
  return out.join("");
}

export type CharClass = "letter" | "digit" | "symbol";
export function charClass(ch: string): CharClass {
  if (/\p{L}/u.test(ch)) return "letter";
  if (/\p{N}/u.test(ch)) return "digit";
  return "symbol";
}

export interface Strength {
  bits: number;
  score: 0 | 1 | 2 | 3 | 4;
  label: "Too short" | "Weak" | "Fair" | "Strong" | "Excellent";
}

/**
 * Three or more listed words with one separator are only as strong as the choice of words, however long they look to a
 * character count. `null` when `pw` is something else.
 */
function phraseBits(pw: string): number | null {
  const separator = pw.match(/[-._ ]/)?.[0];
  const parts = separator ? pw.split(separator) : [];
  if (parts.length < 3) return null;
  let digits = 0;
  for (const part of parts) {
    const found = part.match(/^([A-Za-z]+)(\d*)$/);
    if (!found || !WORD_SET.has(found[1]!.toLowerCase())) return null;
    digits += found[2]!.length;
  }
  return Math.round(parts.length * Math.log2(WORDS.length) + digits * Math.log2(10));
}

/** Rough entropy estimate: pool size from character classes, discounted for repeats and runs; word passphrases by their words. */
export function estimateStrength(pw: string): Strength {
  if (pw.length === 0) return { bits: 0, score: 0, label: "Too short" };
  const chars = [...pw];
  let pool = 0;
  if (/\p{Ll}/u.test(pw)) pool += 26;
  if (/\p{Lu}/u.test(pw)) pool += 26;
  if (/\p{N}/u.test(pw)) pool += 10;
  if (/[^\p{L}\p{N}]/u.test(pw)) pool += 33;
  let effective = 0;
  const seen = new Map<string, number>();
  for (let i = 0; i < chars.length; i++) {
    const c = chars[i]!;
    const n = (seen.get(c) ?? 0) + 1;
    seen.set(c, n);
    const prev = chars[i - 1];
    const run = prev !== undefined && (c.codePointAt(0)! - prev.codePointAt(0)! === 1 || c === prev);
    effective += n > 1 ? 0.35 : run ? 0.4 : 1;
  }
  const bits = phraseBits(pw) ?? Math.round(effective * Math.log2(Math.max(pool, 2)));
  if (chars.length < 8) return { bits, score: 0, label: "Too short" };
  if (bits < 40) return { bits, score: 1, label: "Weak" };
  if (bits < 60) return { bits, score: 2, label: "Fair" };
  if (bits < 85) return { bits, score: 3, label: "Strong" };
  return { bits, score: 4, label: "Excellent" };
}
