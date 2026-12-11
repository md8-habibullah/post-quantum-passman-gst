import { useRef, useState, type ReactNode } from "react";
import { ChevronsUpDown, KeyRound, Lock } from "lucide-react";
import { useLayout } from "../../lib/layout";
import { app, lockVault } from "../../state/app";
import { useStore } from "../../state/store";
import { Avatar } from "../ui/Avatar";
import { usePicture } from "./AccountPicture";
import { IconButton } from "../ui/Button";
import { ScanButton } from "../scan/ScanButton";
import { ProfileMenu } from "./ProfileMenu";

/** The account chip: who is signed in, and the way to open the account menu. `compact` shows only the avatar. */
export function AccountChip({ compact = false, className = "" }: { compact?: boolean; className?: string }) {
  const profile = useStore(app, (s) => s.profile);
  const picture = usePicture(profile?.id);
  const limited = useStore(app, (s) => s.limited);
  const [open, setOpen] = useState(false);
  const button = useRef<HTMLButtonElement>(null);
  if (!profile) return null;
  return (
    <>
      <button
        ref={button}
        type="button"
        onClick={() => setOpen(true)}
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-label={`Account: ${profile.displayName}. Open the account menu`}
        title={`Account: ${profile.displayName}`}
        className={`pressable flex items-center gap-2.5 rounded-lg text-left hover:bg-raised/60 ${compact ? "p-1" : "w-full px-2 py-1.5"} ${className}`}
      >
        <Avatar title={profile.displayName} picture={picture} size={34} />
        {!compact && (
          <>
            <span className="min-w-0 flex-1">
              <span className="block truncate leading-5 font-semibold">{profile.displayName}</span>
              <span className="block text-small leading-4 text-fog">{limited ? "On its PIN" : "Account menu"}</span>
            </span>
            <ChevronsUpDown className="size-4 shrink-0 text-fog" aria-hidden />
          </>
        )}
      </button>
      {open && <ProfileMenu anchor={button.current} align="start" onClose={() => setOpen(false)} />}
    </>
  );
}

/**
 * The phone's account bar, at the right end of the top bar, as one glass capsule: whatever the page adds (`children`), the
 * camera on the pages where codes and passkeys are added (`scan`), the lock button (the vault closes at once), and the avatar,
 * which opens the account menu. A computer has the account chip in the side bar, so this draws nothing there.
 */
export function AccountBar({ className = "", scan = false, children }: { className?: string; scan?: boolean; children?: ReactNode }) {
  const compact = useLayout() === "compact";
  const profile = useStore(app, (s) => s.profile);
  const picture = usePicture(profile?.id);
  const limited = useStore(app, (s) => s.limited);
  const [open, setOpen] = useState(false);
  const button = useRef<HTMLButtonElement>(null);
  if (!compact || !profile) return null;
  return (
    <div role="group" aria-label="Page and account" className={`flex h-11 shrink-0 items-center ${className}`}>
      {children}
      {scan && <ScanButton size="bar" />}
      {!profile.demo && (
        <IconButton label="Lock now" size="bar" onClick={() => void lockVault()}>
          <Lock className="size-[18px]" />
        </IconButton>
      )}
      <button
        ref={button}
        type="button"
        onClick={() => setOpen(true)}
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-label={`Account: ${profile.displayName}. Open the account menu`}
        title={`Account: ${profile.displayName}`}
        className="pressable relative grid h-full w-10 place-items-center rounded-full hover:bg-hover/60"
      >
        <Avatar title={profile.displayName} picture={picture} size={28} />
        {limited && <span aria-hidden className="absolute right-0.5 bottom-0.5 grid size-3.5 place-items-center rounded-full bg-marine ring-2 ring-pane"><KeyRound className="size-2 text-accent-ink" /></span>}
      </button>
      {open && <ProfileMenu anchor={button.current} onClose={() => setOpen(false)} />}
    </div>
  );
}
