import { useEffect, useState } from "react";
import { Cloud, CloudUpload, Crown, KeyRound, Pencil, Plus, RefreshCw, Snowflake, Trash2 } from "lucide-react";
import { BackendError, type BackupTargetInput, type BackupTargetView } from "../../backend";
import { copyText } from "../../lib/clipboard";
import { relativeTime } from "../../lib/format";
import { useLayout } from "../../lib/layout";
import { app, be, pushToast, syncAfterCoreLock } from "../../state/app";
import { backups, refreshBackups, rowState, setBackups, summarize, type RowState } from "../../state/backup";
import { useStore } from "../../state/store";
import { reprompt, withMaster } from "../reprompt/Reprompt";
import { Page } from "../shell/Page";
import type { MenuEntry } from "../ui/ActionMenu";
import { Button, IconButton } from "../ui/Button";
import { MoreMenu } from "../ui/MoreMenu";
import { Sheet } from "../ui/Sheet";
import { useBrandName } from "../../state/brand";
import { TargetForm } from "./TargetForm";

const STATE_LABEL: Record<RowState, string> = {
  untested: "Not tested yet",
  backing: "Backing up",
  healthy: "Up to date",
  lagging: "Catching up",
  failing: "Not reaching it",
  disabled: "Switched off",
};
const STATE_DOT: Record<RowState, string> = { untested: "bg-accent-ink", backing: "bg-accent-ink", healthy: "bg-verdigris", lagging: "bg-accent-ink", failing: "bg-ember", disabled: "bg-fog" };

const hostOf = (address: string) => { try { return new URL(address).host; } catch { return address; } };

/** The one line that says where a backup is. */
function where(t: BackupTargetView): string {
  if (t.kind === "folder") return t.endpoint ?? "";
  const place = t.kind === "webdav" ? [hostOf(t.endpoint ?? "")] : [t.endpoint ? hostOf(t.endpoint) : "Amazon S3", t.bucket];
  return [...place, t.prefix.replace(/\/$/, "")].filter(Boolean).join(" / ");
}

function Row({ t, onEdit, onRemove, busy, onRun, frozen }: { t: BackupTargetView; onEdit: () => void; onRemove: () => void; busy: boolean; onRun: () => void; frozen: boolean }) {
  const h = t.health;
  const state = busy ? "backing" : rowState(h);
  const secretName = t.kind === "webdav" ? "password" : "secret key";
  async function copySecret() {
    const clear = app.get().clipboardClear;
    try {
      const secret = await reprompt({ reason: `Copy the ${t.kind === "webdav" ? "password" : "secret access key"} of “${t.name}”.`, confirmLabel: "Copy", run: (pw) => be().revealBackupSecret(t.id, pw) });
      if (!secret) return;
      await copyText(secret, true);
      pushToast({ kind: "success", text: `The ${secretName} was copied. The clipboard clears in ${clear} seconds.` });
    } catch (e) {
      pushToast({ kind: "error", text: e instanceof Error ? e.message : `Could not copy the ${secretName}.` });
    }
  }
  async function makeMaster() {
    try {
      const done = await withMaster("Change which backup is the master.", () => be().setMasterBackup(t.id).then(() => true));
      if (!done) return;
      await refreshBackups(); pushToast({ kind: "success", text: `“${t.name}” is now the master backup.` });
    }
    catch (e) { pushToast({ kind: "error", text: e instanceof Error ? e.message : "Could not change the master backup." }); }
  }
  // A backup that works needs no button. One that is failing gets "Try again"; everything else sits behind "more".
  const more: MenuEntry[] = [];
  if (t.enabled) more.push({ id: "run", label: "Back up now", icon: RefreshCw, run: onRun });
  // Frozen Settings (D71): backups keep running, but a target cannot be changed, made master or removed until unfrozen.
  if (!frozen) more.push({ id: "edit", label: "Edit", icon: Pencil, run: onEdit });
  if (!frozen && !t.master) more.push({ id: "master", label: "Make master", icon: Crown, run: makeMaster });
  if (t.hasSecret) more.push({ id: "secret", label: `Copy ${secretName}`, icon: KeyRound, run: copySecret });
  if (!frozen) more.push({ id: "remove", label: "Remove", icon: Trash2, run: onRemove, tone: "danger", group: true });
  return (
    <li className="flex flex-col gap-3 border-b border-hairline px-4 py-4 last:border-b-0">
      <div className="flex items-start gap-3">
        <span className={`mt-[9px] size-2.5 shrink-0 rounded-full ${STATE_DOT[state]}`} aria-hidden />
        <div className="min-w-0 flex-1">
          <p className="flex flex-wrap items-center gap-x-2 gap-y-1 font-semibold">
            {t.name}
            {t.master && <span className="inline-flex items-center gap-1 rounded-full bg-accent/15 px-2 py-px text-small font-medium text-accent-ink-hi"><Crown className="size-3" aria-hidden />Master backup</span>}
            {t.shareInMaster && !t.master && <span className="rounded-full border border-hairline-strong px-2 py-px text-small font-medium text-mist">In the master backup</span>}
          </p>
          <p className="mt-0.5 truncate font-mono text-small text-mist" title={where(t)}>{where(t)}</p>
          <p className="mt-1.5">
            <span className={h.state === "failing" ? "text-ember" : "text-frost"}>{STATE_LABEL[state]}</span>
            {h.queued > 0 && <span className="text-mist">, {h.queued} {h.queued === 1 ? "change" : "changes"} waiting</span>}
            {h.lastSuccessAt && <span className="text-mist">, last backup {relativeTime(h.lastSuccessAt)}</span>}
          </p>
          {h.lastError && h.state !== "healthy" && <p className="mt-1 text-small text-ember">{h.lastError}</p>}
          {h.conditionalWrites === "weak" && t.kind !== "folder" && <p className="mt-1 text-small text-mist">This service cannot guarantee safe simultaneous writes. Use one device at a time.</p>}
        </div>
        <MoreMenu name={t.name} entries={more} className="-mr-2 -mt-1.5" />
      </div>
      {t.enabled && h.state === "failing" && (
        <div className="pl-[1.375rem]">
          <Button icon={<RefreshCw className="size-4" />} busy={busy} onClick={onRun}>Try again</Button>
        </div>
      )}
    </li>
  );
}

/** Backup management: any number of targets (S3, WebDAV or a folder), one of which can be the master. */
export function BackupView() {
  const brandName = useBrandName();
  const targets = useStore(backups, (s) => s.targets);
  const old = useStore(app, (s) => s.backupOld);
  const folders = useStore(app, (s) => s.device?.folderBackups !== false);
  const frozen = useStore(app, (s) => s.device?.settingsFrozen === true);
  const [accepting, setAccepting] = useState(false);
  const [sheet, setSheet] = useState<{ kind: "add" } | { kind: "edit"; t: BackupTargetView } | { kind: "remove"; t: BackupTargetView } | null>(null);
  const [running, setRunning] = useState<string | "all" | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const summary = summarize(targets);
  const compact = useLayout() === "compact";

  useEffect(() => {
    let alive = true;
    const load = () => refreshBackups().then(() => alive && setLoadError(null)).catch((e: unknown) => alive && setLoadError(e instanceof Error ? e.message : "Could not read the backup list."));
    void load();
    const t = setInterval(load, 8000);
    return () => { alive = false; clearInterval(t); };
  }, []);

  async function run(id: string | null) {
    setRunning(id ?? "all");
    try {
      setBackups(await be().runBackup(id));
      // The run compared the bucket with this device first: show what it pulled (and any objects it refused) at once.
      void syncAfterCoreLock().catch(() => undefined);
    } catch (e) {
      pushToast({ kind: "error", text: e instanceof Error ? e.message : "The backup could not run." });
      void refreshBackups().catch(() => undefined);
    } finally {
      setRunning(null);
    }
  }

  async function accept() {
    setAccepting(true);
    try {
      const views = await withMaster("Accept the backup as it is now.", () => be().acceptBackup());
      if (!views) return;
      setBackups(views);
      await syncAfterCoreLock();
    } catch (e) {
      pushToast({ kind: "error", text: e instanceof Error ? e.message : "Could not read the backup." });
    } finally {
      setAccepting(false);
    }
  }

  async function save(input: BackupTargetInput, existing?: BackupTargetView) {
    const t = await withMaster(existing ? "Save the changes to this backup." : "Add a backup.", () => (existing ? be().updateBackup(existing.id, input) : be().addBackup(input)));
    if (!t) return; // the password sheet was cancelled: the form stays as it is
    await refreshBackups();
    setSheet(null);
    pushToast({ kind: "success", text: existing ? `“${t.name}” saved.` : `“${t.name}” added. Backing up now.` });
    if (!existing) void run(t.id);
  }

  async function remove(t: BackupTargetView) {
    try {
      const done = await withMaster("Remove this backup.", () => be().removeBackup(t.id).then(() => true));
      if (!done) return;
      await refreshBackups();
      setSheet(null);
      pushToast({ kind: "info", text: `“${t.name}” was removed. Files already stored there are left untouched.` });
    } catch (e) {
      pushToast({ kind: "error", text: e instanceof BackendError ? e.message : "Could not remove the backup." });
    }
  }

  return (
    <Page
      title="Backup"
      back
      subtitle="Your vault is encrypted before anything leaves this device. Backups store only that encrypted data, in places you control."
      actions={frozen ? undefined : compact
        ? <IconButton label="Add backup" size="bar" tone="key" onClick={() => setSheet({ kind: "add" })}><Plus className="size-5" /></IconButton>
        : <Button variant="key" icon={<Plus className="size-4" />} onClick={() => setSheet({ kind: "add" })}>Add backup</Button>}
    >

      {frozen && (
        <p className="flex items-start gap-2.5 rounded-lg bg-pane/70 px-4 py-3 text-mist shadow-e1">
          <Snowflake className="mt-0.5 size-4 shrink-0 text-accent-ink" aria-hidden />
          <span>Settings are frozen. Your backups keep running, but they cannot be added, changed or removed. Unfreeze from the account menu to change them.</span>
        </p>
      )}

      {loadError && <p role="alert" className="rounded-lg border border-ember/40 bg-danger/10 px-4 py-3">{loadError}</p>}

      {old !== null && (
        <div role="alert" className="rounded-lg border border-ember/40 bg-danger/10 px-4 py-3.5">
          <p className="font-semibold">Your backup is showing older data</p>
          <p className="mt-1">
            {old === 0 ? "It went back to an earlier state." : old === 1 ? "One item is missing or older there than before." : `${old} items are missing or older there than before.`}{" "}
            Nothing on this device changed, and what this device still has is uploaded again. If another device saved the rest, open {brandName} there and press Back up now.
          </p>
          <div className="mt-3 flex flex-wrap items-center gap-x-3 gap-y-2">
            <Button busy={accepting} onClick={() => void accept()}>That’s expected</Button>
            <p className="min-w-0 flex-1 basis-48 text-small text-mist">Choose this if you changed or restored the backup yourself.</p>
          </div>
        </div>
      )}

      {targets === null ? (
        <p className="text-mist" aria-busy>Loading.</p>
      ) : targets.length === 0 ? (
        <div className="surface rounded-lg px-6 py-10 text-center">
          <Cloud className="mx-auto size-9 text-fog" aria-hidden strokeWidth={1.4} />
          <p className="mt-3 font-display text-heading">No backups yet</p>
          <p className="mx-auto mt-2 max-w-md text-mist">Your vault lives on this device only. Add S3 storage, a WebDAV folder such as Nextcloud{folders ? ", or a folder on this computer" : ""}, and every change is copied there, already encrypted.</p>
          {!frozen && <Button variant="key" className="mt-5" icon={<Plus className="size-4" />} onClick={() => setSheet({ kind: "add" })}>Add your first backup</Button>}
        </div>
      ) : (
        <>
          <div className="flex flex-wrap items-center gap-3 rounded-lg bg-pane/70 px-4 py-3 shadow-e1">
            <CloudUpload className="size-5 shrink-0 text-accent-ink" aria-hidden />
            <div className="min-w-0 flex-1 basis-48">
              <p className="font-semibold">{summary.title}</p>
              <p className="text-mist">{summary.detail}</p>
            </div>
            <Button icon={<RefreshCw className="size-4" />} busy={running === "all"} onClick={() => void run(null)}>Back up everything now</Button>
          </div>
          <ul className="surface overflow-hidden rounded-lg" aria-label="Backup targets">
            {targets.map((t) => (
              <Row key={t.id} t={t} busy={running === t.id || running === "all"} onRun={() => void run(t.id)} onEdit={() => setSheet({ kind: "edit", t })} onRemove={() => setSheet({ kind: "remove", t })} frozen={frozen} />
            ))}
          </ul>
          <div className="rounded-lg bg-pane/70 px-4 py-3.5 text-mist shadow-e1">
            <p className="font-medium text-frost">How the master backup works</p>
            <p className="mt-1">On a new device, choose Restore from a backup and give the details of the master backup only. {brandName} downloads your vault, you unlock it with your master password, and every other backup that was ticked “Also keep these credentials in the master backup” is already set up inside it.</p>
          </div>
        </>
      )}

      <Sheet open={sheet?.kind === "add"} onClose={() => setSheet(null)} title="Add a backup" variant="form" size="md">
        {sheet?.kind === "add" && <TargetForm mode="add" submitLabel="Add backup" defaultMaster={(targets?.length ?? 0) === 0} onSubmit={(i) => save(i)} onCancel={() => setSheet(null)} />}
      </Sheet>
      <Sheet open={sheet?.kind === "edit"} onClose={() => setSheet(null)} title={sheet?.kind === "edit" ? `Edit ${sheet.t.name}` : "Edit backup"} variant="form" size="md">
        {sheet?.kind === "edit" && <TargetForm mode="edit" initial={sheet.t} submitLabel="Save changes" onSubmit={(i) => save(i, sheet.t)} onCancel={() => setSheet(null)} />}
      </Sheet>
      <Sheet open={sheet?.kind === "remove"} onClose={() => setSheet(null)} title="Remove this backup?" variant="dialog" size="sm">
        {sheet?.kind === "remove" && (
          <div className="flex flex-col gap-4 pt-1">
            <p>“{sheet.t.name}” will stop receiving changes and its settings are deleted from this vault. {sheet.t.kind === "folder" ? "Files already in the folder stay there; delete them yourself if you no longer want them." : "Files already stored there stay; delete them with your provider if you no longer want them."}</p>
            {sheet.t.master && <p className="text-accent-ink-hi">This is your master backup. Choose another one afterwards so a fresh install knows where to restore from.</p>}
            <div className="flex justify-end gap-2">
              <Button variant="ghost" onClick={() => setSheet(null)}>Keep it</Button>
              <Button variant="danger" icon={<Trash2 className="size-4" />} onClick={() => void remove(sheet.t)}>Remove backup</Button>
            </div>
          </div>
        )}
      </Sheet>
    </Page>
  );
}
