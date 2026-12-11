import { useEffect, useId, useRef, useState, type FormEvent } from "react";
import { KeyRound } from "lucide-react";
import { BackendError, type BridgeRequest, type FillMatch } from "../../backend";
import { fillKey, firstFill } from "../../lib/fill";
import { originParts } from "../../lib/origin";
import { be, pushToast, syncAfterCoreLock } from "../../state/app";
import { Button } from "../ui/Button";
import { Sheet } from "../ui/Sheet";
import { ChoiceRow, PasswordAsk, Site, dismiss, end, messageOf, useArmed, useSecondsLeft } from "./parts";

/**
 * The Hexis button was pressed on a sign-in page (`ai-docs/AUTOFILL.md`). The page's address is the thing to check, so it is
 * the largest text; only logins saved for it are offered, and nothing leaves until Fill is pressed here.
 */
export function FillSheet({ request }: { request: BridgeRequest }) {
  const formId = useId();
  const [matches, setMatches] = useState<FillMatch[] | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [pick, setPick] = useState<string | null>(null);
  const [password, setPassword] = useState("");
  const [askPassword, setAskPassword] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [shake, setShake] = useState(0);
  const input = useRef<HTMLInputElement>(null);
  const armed = useArmed();
  const seconds = useSecondsLeft(request);
  const { host } = originParts(request.origin);

  useEffect(() => {
    let live = true;
    be()
      .bridgeOptions(request.id)
      .then((o) => {
        if (!live || o.kind !== "fill") return;
        setMatches(o.matches);
        setPick(firstFill(o.matches));
      })
      .catch((e: unknown) => {
        if (!live) return;
        if (e instanceof BackendError && e.code === "locked") void syncAfterCoreLock();
        setLoadError(e instanceof BackendError && e.code === "not_found" ? "The browser stopped waiting." : messageOf(e));
      });
    return () => {
      live = false;
    };
  }, [request.id]);

  const selected = matches?.find((m) => fillKey(m) === pick) ?? null;
  const needsPassword = selected?.reprompt === true || askPassword;
  const showPassword = matches !== null && needsPassword;
  useEffect(() => {
    if (showPassword) input.current?.focus();
  }, [showPassword]);
  const ready = selected !== null && (!needsPassword || password.length > 0) && armed && !busy;
  const none = matches !== null && matches.length === 0;
  const onlyOthers = matches !== null && matches.length > 0 && !matches.some((m) => m.exact);

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (!ready || !selected) return;
    setBusy(true);
    setError(null);
    try {
      await be().bridgeAnswer(request.id, { kind: "fill", itemId: selected.itemId, slot: selected.slot, ...(needsPassword ? { password } : {}) });
      dismiss(request.id);
      pushToast({ kind: "success", text: `Sent the login for ${host} to your browser.` });
    } catch (e) {
      setBusy(false);
      const code = e instanceof BackendError ? e.code : "unknown";
      if (code === "wrong_password") {
        setError("That master password is not right.");
        setPassword("");
        setShake((n) => n + 1);
        input.current?.focus();
      } else if (code === "password_required" || code === "master_required") {
        setAskPassword(true);
        setError("Enter your master password.");
      } else if (code === "not_found") {
        setLoadError("The browser stopped waiting.");
      } else {
        if (code === "locked") void syncAfterCoreLock();
        setError(messageOf(e));
      }
    }
  }

  const close = () => void end(request, { kind: "cancel" });

  return (
    <Sheet
      open
      onClose={() => !busy && close()}
      title="Fill a login"
      variant="dialog"
      size="md"
      level={2}
      dismissible={!busy}
      titleIcon={<KeyRound className="size-5 text-accent-ink" aria-hidden />}
      footer={
        none || loadError ? (
          <div className="flex justify-end">
            <Button onClick={close}>Close</Button>
          </div>
        ) : (
          <div className="flex flex-wrap items-center justify-between gap-2">
            <Button variant="ghost" onClick={close} disabled={busy}>Cancel</Button>
            <Button type="submit" form={formId} variant="key" busy={busy} disabled={!ready && !busy}>Fill</Button>
          </div>
        )
      }
    >
      <form id={formId} onSubmit={(e) => void submit(e)} className="flex flex-col gap-5">
        <Site request={request} lead="Your browser asks for the login of this page." />

        {loadError ? (
          <p role="alert" className="text-ember">{loadError}</p>
        ) : !matches ? (
          <p className="text-mist" role="status">Looking in your vault</p>
        ) : none ? (
          <div className="flex flex-col gap-2">
            <p className="font-medium">No login is saved for this website.</p>
            <p className="text-mist">
              To use one here, add this address to the login's websites, then press the Hexis button again. Read the address
              first: a look-alike name is how passwords are stolen.
            </p>
          </div>
        ) : (
          <div className="flex flex-col gap-2">
            {onlyOthers && <p className="text-mist">None is saved for this exact address. Choose one only if you trust this page.</p>}
            <ul role="radiogroup" aria-label="Login" aria-disabled={busy} className="flex flex-col gap-2">
              {matches.map((m) => (
                <ChoiceRow
                  key={fillKey(m)}
                  selected={pick === fillKey(m)}
                  onSelect={() => setPick(fillKey(m))}
                  title={m.title}
                  subtitle={m.username}
                  note={[m.exact ? "" : `Saved for ${m.savedFor}`, m.hasPassword ? "" : "No password saved"].filter(Boolean).join(". ")}
                  warn={!m.exact}
                  locked={m.reprompt}
                />
              ))}
            </ul>
          </div>
        )}

        {showPassword && (
          <PasswordAsk
            value={password}
            onChange={setPassword}
            inputRef={input}
            error={error}
            hint={selected?.reprompt ? "This login asks for it every time." : "Needed for this."}
            disabled={busy}
            shake={shake}
          />
        )}
        {error && !needsPassword && <p role="alert" className="text-small text-ember">{error}</p>}

        {!none && !loadError && (
          <p className="text-small text-fog">
            {busy && needsPassword
              ? "Checking with Argon2id. This takes a moment on purpose."
              : seconds > 0 && seconds <= 30
                ? `The browser stops waiting in ${seconds} ${seconds === 1 ? "second" : "seconds"}.`
                : "Cancel if you did not just press the Hexis button in your browser."}
          </p>
        )}
      </form>
    </Sheet>
  );
}
