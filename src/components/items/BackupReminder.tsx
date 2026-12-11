import { CloudUpload, X } from "lucide-react";
import { app, setFilter } from "../../state/app";
import { backups } from "../../state/backup";
import { useStore } from "../../state/store";
import { hideBackupReminder, ui } from "../../state/ui";
import { IconButton } from "../ui/Button";

/**
 * A vault with something in it and no backup says so above its list. It can be put away until the app is next started;
 * the demo vault holds nothing real and never asks.
 */
export function BackupReminder() {
  const none = useStore(backups, (s) => s.targets?.length === 0);
  const profile = useStore(app, (s) => s.profile);
  const used = useStore(app, (s) => s.items.length > 0);
  const hidden = useStore(ui, (s) => s.backupReminderOff);
  if (!none || !used || !profile || profile.demo || hidden.includes(profile.id)) return null;
  return (
    <div role="note" aria-label="Backup reminder" className="mt-3 flex items-start gap-3 rounded-lg border border-hairline-strong bg-raised py-2.5 pr-1.5 pl-3">
      <CloudUpload className="mt-0.5 size-5 shrink-0 text-accent-ink" aria-hidden />
      <div className="min-w-0 flex-1">
        <p className="font-medium">Not backed up yet</p>
        <p className="text-small text-mist">If this device is lost, so are your passwords.</p>
        <button type="button" onClick={() => setFilter("backup")} className="pressable mt-1 inline-flex min-h-8 items-center rounded-sm text-small font-semibold text-accent-ink hover:text-accent-ink-hi hover:underline pointer-coarse:min-h-12">
          Set up a backup
        </button>
      </div>
      <IconButton label="Hide this reminder" size="sm" onClick={() => hideBackupReminder(profile.id)}>
        <X className="size-4" />
      </IconButton>
    </div>
  );
}
