import { useCallback, useEffect, useRef, useState } from "react";
import { ChevronUp, RefreshCw } from "lucide-react";
import { canGenerate, DEFAULT_PHRASE, GEN_LENGTH_MAX, GEN_LENGTH_MIN, generatePassword, PHRASE_MAX, PHRASE_MIN, SEPARATORS, WORDS, type GenOptions, type PhraseOptions } from "../../lib/password";
import { flushGenerator, rememberGenerator, app } from "../../state/app";
import { useStore } from "../../state/store";
import { Button, IconButton } from "../ui/Button";
import { Segmented, Switch } from "../ui/Inputs";
import { PasswordText } from "./FieldRows";

const TOGGLES: { key: keyof Pick<GenOptions, "lower" | "upper" | "digits" | "symbols" | "avoidAmbiguous">; label: string }[] = [
  { key: "lower", label: "Lowercase letters" },
  { key: "upper", label: "Uppercase letters" },
  { key: "digits", label: "Numbers" },
  { key: "symbols", label: "Symbols" },
  { key: "avoidAmbiguous", label: "Avoid look-alike characters (0 O 1 l I)" },
];

/**
 * Inline generator. Randomness: crypto.getRandomValues with rejection sampling (lib/password.ts).
 * The settings are the vault's: every place that shows the generator starts from what was chosen last (password or word
 * passphrase and its choices), and a change is remembered in the vault and synced with it.
 */
export function PasswordGenerator({ onUse, actionLabel = "Use this password", onClose, onRoll }: { onUse: (pw: string) => void; actionLabel?: string; onClose?: () => void; /** Told every password as it is made, for a box that should hold it at once. */ onRoll?: (pw: string) => void }) {
  const remembered = useStore(app, (s) => s.generator);
  // With every character type switched off there is nothing to generate and nothing worth remembering: it is only shown.
  const [unusable, setUnusable] = useState<GenOptions | null>(null);
  const opts = unusable ?? remembered;
  const [value, setValue] = useState("");
  const [error, setError] = useState<string | null>(null);

  // Through a ref: the caller's function is new on every render, and must not make another password by being new.
  const told = useRef(onRoll);
  told.current = onRoll;
  const roll = useCallback((o: GenOptions) => {
    try {
      const next = generatePassword(o);
      setValue(next);
      told.current?.(next);
      setError(null);
    } catch (e) {
      setValue("");
      setError(e instanceof Error ? e.message : "Could not generate a password.");
    }
  }, []);
  useEffect(() => roll(opts), [opts, roll]);
  // A change still waiting for its save goes to the vault when this closes.
  useEffect(() => () => void flushGenerator(), []);

  const change = (what: Partial<GenOptions>) => {
    const next = { ...opts, ...what };
    if (canGenerate(next)) {
      setUnusable(null);
      rememberGenerator(next);
    } else {
      setUnusable(next);
    }
  };

  const phrase = opts.passphrase ?? DEFAULT_PHRASE;
  const changePhrase = (what: Partial<PhraseOptions>) => change({ passphrase: { ...phrase, ...what } });
  const slider = phrase.on
    ? { label: "Words", value: phrase.words, min: PHRASE_MIN, max: PHRASE_MAX, set: (words: number) => changePhrase({ words }) }
    : { label: "Length", value: opts.length, min: GEN_LENGTH_MIN, max: GEN_LENGTH_MAX, set: (length: number) => change({ length }) };
  const toggles = phrase.on
    ? [
        { label: "Capital first letters", checked: phrase.capitalize, set: (v: boolean) => changePhrase({ capitalize: v }) },
        { label: "Add a number", checked: phrase.number, set: (v: boolean) => changePhrase({ number: v }) },
      ]
    : TOGGLES.map((t) => ({ label: t.label, checked: opts[t.key], set: (v: boolean) => change({ [t.key]: v }) }));

  return (
    <div className="flex flex-col gap-4 rounded-lg bg-pane/80 p-4 shadow-e1">
      {onClose && (
        <div className="-mb-1 flex items-center justify-between gap-3">
          <p className="font-medium text-mist">Password generator</p>
          <button type="button" onClick={onClose} aria-label="Hide the generator" className="pressable inline-flex items-center gap-1.5 rounded-sm px-2 py-1 font-semibold text-accent-ink hover:bg-hover hover:text-accent-ink-hi pointer-coarse:min-h-11">
            <ChevronUp className="size-4" aria-hidden /> Hide
          </button>
        </div>
      )}
      <div className="self-start">
        <Segmented label="What to generate" value={phrase.on ? "phrase" : "password"} onChange={(v) => changePhrase({ on: v === "phrase" })} options={[{ value: "password", label: "Password" }, { value: "phrase", label: "Passphrase" }]} />
      </div>
      <div className="flex items-start gap-2">
        <div className="min-h-[3rem] min-w-0 flex-1 rounded-sm bg-raised px-3 py-2.5 shadow-e1" aria-live="polite">
          {error ? <span className="text-ember">{error}</span> : <PasswordText value={value} />}
        </div>
        <IconButton label="Generate another" onClick={() => roll(opts)}>
          <RefreshCw className="size-4" />
        </IconButton>
      </div>
      <div>
        <label htmlFor="gen-length" className="flex items-baseline justify-between font-medium text-mist">
          {slider.label}
          <span className="font-mono text-frost tabular-nums">{slider.value}</span>
        </label>
        <input
          id="gen-length"
          type="range"
          min={slider.min}
          max={slider.max}
          value={slider.value}
          onChange={(e) => slider.set(Number(e.target.value))}
          className="mt-2 h-6 w-full accent-[var(--color-accent-ink)] pointer-coarse:h-9"
        />
      </div>
      {phrase.on && (
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span>Between words</span>
          <Segmented label="Between words" value={phrase.separator} onChange={(separator) => changePhrase({ separator })} options={SEPARATORS.map((s) => ({ value: s, label: s === " " ? "Space" : s }))} />
        </div>
      )}
      <ul className="flex flex-col gap-1">
        {toggles.map((t) => (
          <li key={t.label} className="flex min-h-9 items-center justify-between gap-4 pointer-coarse:min-h-12">
            <span>{t.label}</span>
            <Switch label={t.label} checked={t.checked} onChange={t.set} />
          </li>
        ))}
      </ul>
      {phrase.on && <p className="text-small text-fog">Words come from the EFF&rsquo;s list of {WORDS.length.toLocaleString("en")}. Five or more are hard to guess.</p>}
      <Button variant="key" disabled={!value} onClick={() => onUse(value)}>
        {actionLabel}
      </Button>
    </div>
  );
}
