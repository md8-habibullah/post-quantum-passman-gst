import type { ReactNode } from "react";
import { ArrowLeft } from "lucide-react";
import { useLayout } from "../../lib/layout";
import { setFilter } from "../../state/app";
import { useBackHandler } from "../../state/back";
import { IconButton } from "../ui/Button";
import { AccountBar } from "./AccountMenu";

/** The round button that goes back. */
function BackButton({ label, onClick }: { label: string; onClick: () => void }) {
  return (
    <div className="h-11 w-11 shrink-0">
      <IconButton label={label} size="bar" className="w-full" onClick={onClick}>
        <ArrowLeft className="size-5" />
      </IconButton>
    </div>
  );
}

/**
 * The top bar of a phone screen, a pane of glass that matches the bottom bar: where you are on the left, and on the right one
 * plain row with what you can do here and the account. It is a row of its own above the scrolling part, so it never moves:
 * only what is under it scrolls. `actions` go in that row; `scan` adds the camera button.
 */
export function AppBar({ title, subtitle, back, actions, scan = false }: { title: ReactNode; subtitle?: ReactNode; back?: { label: string; onBack: () => void }; actions?: ReactNode; scan?: boolean }) {
  return (
    <header className="glass-top relative z-10 shrink-0 pt-[var(--safe-top)]">
      <div className="flex min-h-[3.5rem] items-center gap-2.5 px-3 py-1.5">
        {back && <BackButton label={back.label} onClick={back.onBack} />}
        <div className={`min-w-0 flex-1 ${back ? "" : "pl-1.5"}`}>
          <h2 className="truncate font-display text-heading leading-6 font-semibold tracking-[-0.005em]">{title}</h2>
          {subtitle && <p className="truncate text-small leading-4 text-fog">{subtitle}</p>}
        </div>
        <AccountBar scan={scan}>{actions}</AccountBar>
      </div>
    </header>
  );
}

/**
 * A full-width screen (Generator, Files, Import, Export, Backup): the title stays at the top and only the content under it
 * scrolls. On a phone the title is the app bar and the one-line explanation is the first thing in the content; on a computer
 * both stay in a header above the content.
 */
export function Page({ title, subtitle, back = false, actions, scan = false, wide = false, left = false, hideSubtitleOnPhone = false, children }: {
  title: string;
  subtitle?: string;
  /** `true`: a way back to Settings (the phone's Back button goes there too). A function: a way back of the page's own, and the page handles the Back button. */
  back?: boolean | (() => void);
  actions?: ReactNode;
  scan?: boolean;
  wide?: boolean;
  /** Keep the column at the left edge of the space (a page beside the Settings list), not centred. */
  left?: boolean;
  /** The page puts its own explanation where it wants it on a phone. */
  hideSubtitleOnPhone?: boolean;
  children: ReactNode;
}) {
  const compact = useLayout() === "compact";
  const toSettings = () => setFilter("settings");
  useBackHandler(back === true && compact, toSettings);
  const goBack = typeof back === "function" ? back : toSettings;
  const width = `${wide ? "max-w-[52rem]" : "max-w-[40rem]"} ${left ? "min-[720px]:mx-0" : ""}`;
  return (
    <section aria-label={title} className="flex min-h-0 flex-1 flex-col">
      {compact ? (
        <AppBar title={title} back={back ? { label: "Back to settings", onBack: goBack } : undefined} actions={actions} scan={scan} />
      ) : (
        <header className={`mx-auto flex w-full shrink-0 items-start gap-3 px-5 pt-6 pb-3 ${width}`}>
          <div className="min-w-0 flex-1">
            <h2 className="font-display text-title leading-[1.2] font-semibold tracking-[-0.005em]">{title}</h2>
            {subtitle && <p className="mt-1 max-w-[34rem] text-mist">{subtitle}</p>}
          </div>
          {actions}
        </header>
      )}
      <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain">
        <div className={`mx-auto flex w-full flex-col gap-4 px-4 pt-3 pb-6 min-[720px]:px-5 min-[720px]:pt-1 min-[720px]:pb-10 ${width}`}>
          {compact && subtitle && !hideSubtitleOnPhone && <p className="text-small text-mist">{subtitle}</p>}
          {children}
        </div>
      </div>
    </section>
  );
}

/**
 * The phone's detail page (an item, a deleted item): the same glass bar with the way back and the actions, which stays put,
 * and the page under it that scrolls. Where there is no way back (the computer's detail pane) it draws nothing of its own.
 */
export function DetailFrame({ onBack, backLabel, actions, children }: { onBack?: () => void; backLabel: string; actions?: ReactNode; children: ReactNode }) {
  if (!onBack) return <>{children}</>;
  return (
    <div className="flex h-full min-h-0 flex-col">
      <header className="glass-top relative z-10 shrink-0 pt-[var(--safe-top)]">
        <div className="flex min-h-[3.5rem] items-center gap-2.5 px-3 py-1.5">
          <BackButton label={backLabel} onClick={onBack} />
          <div className="min-w-0 flex-1" />
          {actions && <div role="group" aria-label="Actions" className="flex h-11 shrink-0 items-center">{actions}</div>}
        </div>
      </header>
      <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain">{children}</div>
    </div>
  );
}
