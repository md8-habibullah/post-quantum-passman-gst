import { useEffect, useRef, useState, type FormEvent } from "react";
import { ArrowLeft, Eye, EyeOff } from "lucide-react";
import { BackendError } from "../../backend";
import { checkDisplayName } from "../../lib/profileName";
import { app, createProfile } from "../../state/app";
import { Button, IconButton } from "../ui/Button";
import { Field, TextInput } from "../ui/Inputs";
import { NameField, useNameCheck } from "./NameField";
import { StrengthMeter } from "./StrengthMeter";
import { useBrandName } from "../../state/brand";

const MIN_LENGTH = 8;

/** "My vault", or "My vault 2" and so on when that is taken. */
function freeName(profiles: { id: string; displayName: string }[]): string {
  for (let n = 1; ; n++) {
    const name = n === 1 ? "My vault" : `My vault ${n}`;
    if (checkDisplayName(name, profiles).ok) return name;
  }
}

/**
 * Creating an account is one screen: the master password twice, and a name that is already filled in. The vault opens
 * straight away; backing it up is a reminder inside it, not a question on the way in.
 */
export function CreateFlow({ onBack, onFinish }: { onBack: () => void; onFinish: () => void }) {
  const brandName = useBrandName();
  const [name, setName] = useState(() => freeName(app.get().profiles));
  const first = useRef<HTMLInputElement>(null);
  useEffect(() => first.current?.focus({ preventScroll: true }), []);
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [understood, setUnderstood] = useState(false);
  const [reveal, setReveal] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const check = useNameCheck(name);
  const mismatch = confirm.length > 0 && confirm !== password;
  const ready = check.ok && password.length >= MIN_LENGTH && confirm === password && understood;

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (!ready || busy || !check.ok) return;
    setBusy(true);
    setError(null);
    try {
      await createProfile(check.name, password);
      setPassword(""); setConfirm("");
      onFinish();
    } catch (err) {
      setBusy(false);
      setError(err instanceof BackendError || err instanceof Error ? err.message : "Could not create the vault.");
    }
  }

  return (
    <form onSubmit={submit} className="flex flex-col gap-4" noValidate>
      <button type="button" onClick={onBack} disabled={busy} className="pressable -mt-1 mb-1 inline-flex min-h-9 items-center gap-1.5 self-start rounded-sm text-mist hover:text-frost">
        <ArrowLeft className="size-4" aria-hidden /> Back
      </button>
      {error && <p role="alert" className="rounded-lg border border-ember/40 bg-danger/10 px-4 py-3">{error}</p>}
      <Field label="Master password" hint={`At least ${MIN_LENGTH} characters. Longer is better.`}>
        {({ id, describedBy }) => (
          <div className="relative">
            <TextInput ref={first} id={id} type={reveal ? "text" : "password"} autoComplete="new-password" value={password} disabled={busy} aria-describedby={describedBy} onChange={(e) => setPassword(e.target.value)} className="pr-11" mono={reveal} />
            <IconButton label={reveal ? "Hide password" : "Show password"} size="sm" className="absolute top-1/2 right-1 -translate-y-1/2" onClick={() => setReveal((r) => !r)}>
              {reveal ? <EyeOff className="size-4" /> : <Eye className="size-4" />}
            </IconButton>
          </div>
        )}
      </Field>
      <StrengthMeter password={password} />
      <Field label="Confirm master password" error={mismatch ? "The passwords do not match yet." : null}>
        {({ id, describedBy, invalid }) => <TextInput id={id} type={reveal ? "text" : "password"} autoComplete="new-password" value={confirm} disabled={busy} invalid={invalid} aria-describedby={describedBy} onChange={(e) => setConfirm(e.target.value)} mono={reveal} />}
      </Field>
      <NameField value={name} onChange={setName} disabled={busy} />
      <label className="flex cursor-pointer items-start gap-3 rounded-sm py-1 text-mist pointer-coarse:py-2">
        <input type="checkbox" checked={understood} onChange={(e) => setUnderstood(e.target.checked)} className="mt-0.5 size-4.5 shrink-0 accent-[var(--color-accent-ink)] pointer-coarse:size-5.5" />
        I understand that {brandName} cannot recover a forgotten master password.
      </label>
      <Button type="submit" variant="key" block busy={busy} disabled={!ready} className="mt-1 min-h-11">
        {busy ? "Creating your vault" : "Create vault"}
      </Button>
      {busy && <p className="-mt-1 text-center text-small text-fog">Deriving your key with Argon2id. This takes a moment on purpose.</p>}
    </form>
  );
}
