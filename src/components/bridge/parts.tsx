import { useEffect, useState, type ReactNode, type RefObject } from "react";
import { KeyRound, TriangleAlert } from "lucide-react";
import type { BridgeAction, BridgeRequest } from "../../backend";
import { originParts } from "../../lib/origin";
import { be } from "../../state/app";
import { bridge, markHandled } from "../../state/bridge";
import { useStore } from "../../state/store";
import { Avatar } from "../ui/Avatar";
import { Field, TextInput } from "../ui/Inputs";

/** What the passkey sheet and the autofill sheet share. */

/** A click right after a sheet appears is ignored: a key the person was pressing for something else must not allow a request. */
export const ARM_MS = 700;

export const messageOf = (e: unknown) => (e instanceof Error ? e.message : "That did not work. Try again.");

export function useArmed(): boolean {
  const [armed, setArmed] = useState(false);
  useEffect(() => {
    const t = setTimeout(() => setArmed(true), ARM_MS);
    return () => clearTimeout(t);
  }, []);
  return armed;
}

/** Takes the request off the screen once the person has dealt with it. */
export function dismiss(id: string) {
  markHandled(id);
  bridge.set((s) => (s.front?.id === id ? { ...s, front: null } : s));
}

/** Ends the request the quick way (Cancel, Use another way): nothing here can fail in a way the person could fix. */
export async function end(request: BridgeRequest, action: Extract<BridgeAction, { kind: "decline" | "cancel" }>) {
  dismiss(request.id);
  try {
    await be().bridgeAnswer(request.id, action);
  } catch {
    // the request had ended already: there is nothing left to answer
  }
}

export function useSecondsLeft(request: BridgeRequest): number {
  const arrivedAt = useStore(bridge, (s) => s.arrivedAt);
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, []);
  return Math.max(0, Math.ceil((request.remainingMs - (now - arrivedAt)) / 1000));
}

/** The website is the one thing to check, so it is the title of the request. */
export function Site({ request, lead }: { request: BridgeRequest; lead: string }) {
  const { host, port, secure, local } = originParts(request.origin);
  return (
    <div className="flex flex-col gap-1.5 pt-1">
      <p className="font-display text-title leading-[1.15] font-medium tracking-[-0.005em] break-all">{host}</p>
      <p className="text-mist">{lead}</p>
      {(port || !secure) && (
        <p className="flex items-center gap-1.5 text-small text-fog">
          {!secure && <TriangleAlert className="size-4 shrink-0" aria-hidden />}
          {local ? "A page on this computer, not a website." : request.origin}
          {local && port ? ` Port ${port}.` : ""}
        </p>
      )}
    </div>
  );
}

/** One choice in a list: who it is, why it fits, and a mark that it is the one picked. */
export function ChoiceRow({ selected, onSelect, title, avatarTitle, subtitle, note, warn, locked, icon }: {
  selected: boolean;
  onSelect: () => void;
  title: string;
  /** The login the tile stands for, when the line above it names someone else (the account at the website). */
  avatarTitle?: string;
  subtitle?: string | null;
  note?: string;
  /** The note is a reason to look twice. */
  warn?: boolean;
  locked?: boolean;
  icon?: ReactNode;
}) {
  return (
    <li role="presentation">
      <button
        type="button"
        role="radio"
        aria-checked={selected}
        onClick={onSelect}
        className={`pressable flex w-full items-center gap-3 rounded-lg p-3 text-left shadow-e1 transition-colors ${selected ? "bg-hover ring-2 ring-accent-ink/70" : "bg-pane/70 ring-1 ring-hairline hover:bg-raised"}`}
      >
        {icon ?? <Avatar title={avatarTitle ?? title} size={38} />}
        <span className="min-w-0 flex-1">
          <span className="flex items-center gap-1.5 truncate font-semibold">
            <span className="truncate">{title}</span>
            {locked && <KeyRound className="size-4 shrink-0 text-fog" aria-label="Asks for the master password" />}
          </span>
          {subtitle && <span className="block truncate text-mist">{subtitle}</span>}
          {note && (
            <span className={`mt-0.5 flex items-start gap-1.5 text-small break-all ${warn ? "text-frost" : "text-fog"}`}>
              {warn && <TriangleAlert className="mt-0.5 size-4 shrink-0" aria-hidden />}
              {note}
            </span>
          )}
        </span>
      </button>
    </li>
  );
}

/** The master password, when a request needs it. */
export function PasswordAsk({ value, onChange, inputRef, error, hint, disabled, shake }: {
  value: string;
  onChange: (v: string) => void;
  inputRef: RefObject<HTMLInputElement | null>;
  error: string | null;
  hint: string;
  disabled: boolean;
  /** Goes up with each wrong password. */
  shake: number;
}) {
  return (
    <div key={shake} className={shake > 0 ? "animate-shake" : ""}>
      <Field label="Master password" error={error} hint={hint}>
        {({ id, describedBy, invalid }) => (
          <TextInput
            id={id}
            ref={inputRef}
            data-autofocus
            type="password"
            autoComplete="current-password"
            value={value}
            disabled={disabled}
            invalid={invalid}
            aria-describedby={describedBy}
            onChange={(e) => onChange(e.target.value)}
          />
        )}
      </Field>
    </div>
  );
}
