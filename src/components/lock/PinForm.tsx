import { useEffect, useRef, useState, type FormEvent } from "react";
import { Eye, EyeOff } from "lucide-react";
import { BackendError } from "../../backend";
import { refreshProfiles, unlockWithPin } from "../../state/app";
import { Button, IconButton } from "../ui/Button";
import { Field, TextInput } from "../ui/Inputs";
import { readWait } from "../../lib/pinWait";
import { useCursorInBox } from "./useCursorInBox";

/**
 * The account PIN, typed where the master password normally goes. It opens a vault that is still open in memory behind the
 * PIN (after Lock, or after switching to another account), and one that was closed (the app restarted, the lock timer
 * ended) when this device kept the PIN-wrapped key for it. It opens the vault limited: secrets and settings still ask for
 * the master password. After the third wrong try the next one has to wait; after the fifth only the master password works.
 * `onGone` says why the PIN is no longer an option.
 */
export function PinForm({ busyExternal, onUnlocked, onGone }: { busyExternal: boolean; onUnlocked: () => void; onGone: (why: string) => void }) {
  const [pin, setPin] = useState("");
  const [reveal, setReveal] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [shake, setShake] = useState(0);
  const input = useRef<HTMLInputElement>(null);
  const [wait, setWait] = useState<{ until: number; left: number | null } | null>(null);
  const [now, setNow] = useState(() => Date.now());
  useCursorInBox(input, shake);
  // while a wait is running, count it down once a second; the form comes back by itself
  useEffect(() => {
    if (!wait) return;
    const t = window.setInterval(() => { setNow(Date.now()); }, 500);
    return () => window.clearInterval(t);
  }, [wait]);
  const secondsLeft = wait ? Math.max(0, Math.ceil((wait.until - now) / 1000)) : 0;
  const waiting = secondsLeft > 0;

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (busy || busyExternal || !pin || waiting) return;
    setBusy(true);
    setError(null);
    try {
      await unlockWithPin(pin);
      setPin("");
      onUnlocked();
    } catch (err) {
      setBusy(false);
      setPin("");
      if (err instanceof BackendError && (err.code === "pin_locked" || err.code === "pin_unavailable" || err.code === "locked" || err.code === "no_vault")) {
        // the vault's key is gone (too many tries, the timer ran out, the key store does not answer): only the master password works now
        await refreshProfiles().catch(() => undefined);
        onGone(err.code === "pin_locked" ? "Too many wrong PINs. Use your master password." : err.code === "pin_unavailable" ? "The PIN cannot open Hexis right now. Use your master password." : "This account locked completely in the meantime. Use your master password.");
        return;
      }
      if (err instanceof BackendError && err.code === "pin_wait") {
        const w = readWait(err.message);
        if (w) { const at = Date.now(); setNow(at); setWait({ until: at + w.seconds * 1000, left: w.left }); }
        setShake((n) => n + 1);
        return;
      }
      setShake((n) => n + 1);
      setError(err instanceof Error ? err.message : "Something went wrong.");
    }
  }

  return (
    <div key={shake} className={shake > 0 ? "animate-shake" : ""}>
      <form onSubmit={submit} className="flex flex-col gap-4" noValidate>
        <Field label="PIN" error={waiting ? `Too many wrong tries. Wait ${secondsLeft} ${secondsLeft === 1 ? "second" : "seconds"}.${wait?.left != null ? ` Tries left: ${wait.left}.` : ""}` : error}>
          {({ id, describedBy, invalid }) => (
            <div className="relative">
              <TextInput id={id} ref={input} data-autofocus type={reveal ? "text" : "password"} autoComplete="off" value={pin} disabled={busy || busyExternal} invalid={invalid} aria-describedby={describedBy} onChange={(e) => setPin(e.target.value)} className="pr-11" mono={reveal} />
              <IconButton label={reveal ? "Hide PIN" : "Show PIN"} size="sm" className="absolute top-1/2 right-1 -translate-y-1/2" onClick={() => setReveal((r) => !r)}>
                {reveal ? <EyeOff className="size-4" /> : <Eye className="size-4" />}
              </IconButton>
            </div>
          )}
        </Field>
        <Button type="submit" variant="key" block busy={busy} disabled={busy || busyExternal || !pin || waiting} className="mt-1 min-h-11">
          {busy ? "Checking" : waiting ? `Wait ${secondsLeft} s` : "Open with PIN"}
        </Button>
        <p className="-mt-1 text-center text-small text-fog">Secrets and settings will still ask for your master password.</p>
      </form>
    </div>
  );
}
