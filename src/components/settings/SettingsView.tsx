import { useEffect, type ReactNode } from "react";
import { ChevronRight, Clock, CloudUpload, Download, Files, Fingerprint, Globe, Info, Keyboard, ListFilter, LockKeyhole, Palette, ShieldAlert, ShieldCheck, SunMoon, TextCursorInput, Upload, UsersRound, type LucideIcon } from "lucide-react";
import { plural } from "../../lib/format";
import { useLayout } from "../../lib/layout";
import { zoneLabel } from "../../lib/zones";
import { app } from "../../state/app";
import { autofillService, refreshAutofillService } from "../../state/autofillService";
import { backups, summarize } from "../../state/backup";
import { bridge, refreshBridge } from "../../state/bridge";
import { useBackHandler } from "../../state/back";
import { useBrandName } from "../../state/brand";
import { passkeyProvider, refreshPasskeyProvider } from "../../state/passkeyProvider";
import { useStore } from "../../state/store";
import { setSettingsPage, takeKeepSettingsPage, ui, type SettingsPageId } from "../../state/ui";
import { AppBar, Page } from "../shell/Page";
import { SETTINGS_CHILDREN } from "../shell/nav";
import { AboutPage } from "./AboutPage";
import { AccountsGroup } from "./Accounts";
import { AppLockGroup } from "./AppLock";
import { BrowsersPage } from "./BrowsersPage";
import { DateTimePage } from "./DateTimePage";
import { DisguiseGroup } from "./Disguise";
import { HelpPage } from "./HelpPage";
import { ListPage } from "./ListPage";
import { Group, LinkRow } from "./parts";
import { AutofillPage } from "./AutofillPage";
import { PasskeysPage } from "./PasskeysPage";
import { ReportPage } from "./ReportPage";
import { SecurityPage } from "./SecurityPage";
import { ThemePage } from "./ThemePage";
import { FrozenSettings } from "./FrozenSettings";

interface Category {
  id: SettingsPageId;
  title: string;
  icon: LucideIcon;
  /** One line under the title on the page itself. */
  about: string;
}

const CATEGORIES: Category[] = [
  { id: "security", title: "Security", icon: ShieldCheck, about: "Your master password, the clipboard and locking the vault." },
  { id: "report", title: "Password report", icon: ShieldAlert, about: "Passwords that are easy to guess, or used on more than one login." },
  { id: "list", title: "Vault list", icon: ListFilter, about: "Open straight into search, and how items are ordered." },
  { id: "applock", title: "App lock", icon: LockKeyhole, about: "A passcode before the account list, and when open vaults lock by themselves." },
  { id: "autofill", title: "Autofill", icon: TextCursorInput, about: "Fill saved logins into apps and browsers on this phone." },
  { id: "passkeys", title: "Passkeys", icon: Fingerprint, about: "Sign in to websites and apps with the passkeys in this vault." },
  { id: "browsers", title: "Browsers", icon: Globe, about: "Passkeys and saved logins in the browsers on this computer." },
  { id: "accounts", title: "Accounts", icon: UsersRound, about: "The vaults on this device." },
  { id: "time", title: "Date and time", icon: Clock, about: "Hexis saves every time in UTC and writes it in your zone. Changing the zone changes only how times look." },
  { id: "theme", title: "Theme", icon: SunMoon, about: "Light, dark, or the same as your device." },
  { id: "appearance", title: "App icon and name", icon: Palette, about: "Change how the app looks in your launcher." },
  { id: "data", title: "Backup and files", icon: CloudUpload, about: "Backups, encrypted files, import and export." },
  { id: "help", title: "Help and shortcuts", icon: Keyboard, about: "Keyboard shortcuts and common questions." },
  { id: "about", title: "About", icon: Info, about: "Version and how your data is protected." },
];

/** The phone's list, in groups: what protects the vault, the vault itself, filling, this device, and the rest. */
const GROUPS: { name: string; ids: SettingsPageId[] }[] = [
  { name: "Protection", ids: ["security", "applock", "report"] },
  { name: "Vault", ids: ["accounts", "data", "list"] },
  { name: "Filling and passkeys", ids: ["autofill", "passkeys", "browsers"] },
  { name: "This device", ids: ["theme", "time", "appearance"] },
  { name: "More", ids: ["help", "about"] },
];

/** What each category says about its current state: the full line for the computer's list, and a word or two for the phone's row. */
function useSummaries(): { full: Record<SettingsPageId, string>; short: Record<SettingsPageId, string> } {
  const gate = useStore(app, (s) => s.gate);
  const profiles = useStore(app, (s) => s.profiles);
  const device = useStore(app, (s) => s.device);
  const clipboardClear = useStore(app, (s) => s.clipboardClear);
  const backup = summarize(useStore(backups, (s) => s.targets));
  const name = useBrandName();
  const passkeys = useStore(passkeyProvider, (s) => s);
  const browsers = useStore(bridge, (s) => s.status);
  const autofill = useStore(autofillService, (s) => s);
  const zone = device?.timeZone ? zoneLabel(device.timeZone) : "Not chosen";
  const full: Record<SettingsPageId, string> = {
    security: `Clipboard clears after ${clipboardClear} seconds`,
    report: "Weak and repeated passwords",
    list: device?.openInSearch ? "Opens in search" : "Opens at the list",
    applock: gate?.enabled ? "Passcode on" : "Passcode off",
    autofill: !autofill?.enabled ? "Off" : autofill.chosen ? "On" : "Not chosen in Android yet",
    passkeys: !passkeys?.enabled ? "Off" : passkeys.chosen ? "On" : "Not chosen in Android yet",
    browsers: browsers?.enabled ? "On" : "Off",
    accounts: plural(profiles.length, "account"),
    time: zone,
    theme: device?.theme === "light" ? "Light" : device?.theme === "dark" ? "Dark" : "Same as your device",
    appearance: `Shown as ${name}`,
    data: backup.title,
    help: "Press ? for shortcuts",
    about: `Version ${typeof __APP_VERSION__ === "string" ? __APP_VERSION__ : "dev"}`,
  };
  const short: Record<SettingsPageId, string> = {
    security: `Clears in ${clipboardClear} s`,
    report: "",
    list: device?.openInSearch ? "Search" : "List",
    applock: gate?.enabled ? "On" : "Off",
    autofill: !autofill?.enabled ? "Off" : autofill.chosen ? "On" : "Not chosen",
    passkeys: !passkeys?.enabled ? "Off" : passkeys.chosen ? "On" : "Not chosen",
    browsers: browsers?.enabled ? "On" : "Off",
    accounts: plural(profiles.length, "account"),
    time: zone,
    theme: device?.theme === "light" ? "Light" : device?.theme === "dark" ? "Dark" : "System",
    appearance: name,
    data: backup.title,
    help: "",
    about: typeof __APP_VERSION__ === "string" ? __APP_VERSION__ : "dev",
  };
  return { full, short };
}

function BackupPage() {
  const backup = summarize(useStore(backups, (s) => s.targets));
  const remember = () => setSettingsPage("data"); // coming back from Backup, Files, Import or Export lands here
  return (
    <Group title="Backup and files" heading={false}>
      <LinkRow before={remember} title="Backup" description={`${backup.title}. ${backup.detail}`} filter="backup" icon={<CloudUpload className="size-4" />} />
      <LinkRow before={remember} title="Files" description="Encrypted storage for images, PDFs and documents, up to 50 MB each." filter="files" icon={<Files className="size-4" />} />
      <LinkRow before={remember} title="Import" description="Bring in passwords from Bitwarden or a CSV file." filter="import" icon={<Download className="size-4" />} />
      <LinkRow before={remember} title="Export" description="Save an encrypted copy of this vault as a file." filter="export" icon={<Upload className="size-4" />} />
    </Group>
  );
}

function PageContent({ id }: { id: SettingsPageId }): ReactNode {
  switch (id) {
    case "security": return <SecurityPage />;
    case "report": return <ReportPage />;
    case "list": return <ListPage />;
    case "applock": return <AppLockGroup heading={false} />;
    case "autofill": return <AutofillPage />;
    case "passkeys": return <PasskeysPage />;
    case "browsers": return <BrowsersPage />;
    case "accounts": return <AccountsGroup heading={false} />;
    case "time": return <DateTimePage />;
    case "theme": return <ThemePage />;
    case "appearance": return <DisguiseGroup heading={false} />;
    case "data": return <BackupPage />;
    case "help": return <HelpPage />;
    case "about": return <AboutPage />;
  }
}

/** One settings page. On a phone it has the app bar with a way back; on a computer the title and its one line sit above it. */
function PageBox({ category, back, onBack }: { category: Category; back: boolean; onBack: () => void }) {
  return (
    <Page title={category.title} subtitle={back ? undefined : category.about} back={back ? onBack : false} left>
      <PageContent id={category.id} />
    </Page>
  );
}

/**
 * Settings, layer by layer. On a phone the categories are a list; a tap opens one full page and Back returns to the list.
 * On a tablet or desktop the categories sit on the left and the chosen page on the right, so there is no long scroll
 * and nothing to hunt for.
 */
export function SettingsView() {
  const layout = useLayout();
  const compact = layout === "compact";
  const page = useStore(ui, (s) => s.settingsPage);
  const summaries = useSummaries();
  // The Passkeys page exists only on a phone that can use Hexis as a passkey provider (Android 14 and later).
  const passkeysSupported = useStore(passkeyProvider, (s) => s?.supported === true);
  // The Browsers page exists only on a Linux computer, where browsers can reach Hexis through its extension.
  const browsersSupported = useStore(bridge, (s) => s.status?.supported === true);
  // The Autofill page exists only on an Android phone (on a computer, filling lives under Browsers).
  const autofillSupported = useStore(autofillService, (s) => s?.supported === true);
  useEffect(() => { void refreshPasskeyProvider(); void refreshBridge(); void refreshAutofillService(); }, []);
  const categories = CATEGORIES.filter((c) => (c.id !== "passkeys" || passkeysSupported) && (c.id !== "browsers" || browsersSupported) && (c.id !== "autofill" || autofillSupported));
  const active = categories.find((c) => c.id === (page ?? (compact ? null : "security"))) ?? null;
  // Frozen (D71): one calm page in place of every setting. The hooks above and below still run, so Back works the same.
  const frozen = useStore(app, (s) => s.device?.settingsFrozen === true);

  // The Back button closes an open page before it leaves Settings.
  useBackHandler(compact && page !== null, () => setSettingsPage(null));
  // Leaving Settings for anywhere but one of its own sub-pages starts the next visit from the list. The filter is still
  // "settings" when React only remounts this view (development), and then nothing is reset.
  useEffect(() => () => {
    const to = app.get().filter;
    if (!takeKeepSettingsPage() && to !== "settings" && !SETTINGS_CHILDREN.has(to)) setSettingsPage(null);
  }, []);

  if (frozen) return <FrozenSettings />;

  if (compact) {
    if (active) return <PageBox category={active} back onBack={() => setSettingsPage(null)} />;
    const byId = new Map(categories.map((c) => [c.id, c]));
    return (
      <section aria-label="Settings" className="flex min-h-0 flex-1 flex-col">
        <AppBar title="Settings" />
        <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain">
          <div className="mx-auto flex w-full max-w-[40rem] flex-col gap-3 px-4 pt-2.5 pb-5">
            {GROUPS.map((g) => {
              const rows = g.ids.map((id) => byId.get(id)).filter((c): c is Category => c !== undefined);
              if (rows.length === 0) return null;
              return (
                <section key={g.name} aria-label={g.name} className="flex flex-col gap-0.5">
                  <h3 className="px-1 text-small leading-5 font-medium text-fog">{g.name}</h3>
                  <ul className="surface overflow-hidden rounded-lg">
                    {rows.map((c) => (
                      <li key={c.id} className="border-b border-hairline last:border-b-0">
                        <button type="button" onClick={() => setSettingsPage(c.id)} className="pressable flex min-h-11 w-full items-center gap-3 px-3 text-left hover:bg-raised/60">
                          <span className="grid size-7 shrink-0 place-items-center rounded-sm bg-raised text-accent-ink"><c.icon className="size-4" aria-hidden /></span>
                          <span className="shrink-0 font-medium">{c.title}</span>
                          <span className="min-w-0 flex-1 truncate text-right text-small text-mist">{summaries.short[c.id]}</span>
                          <ChevronRight className="size-4 shrink-0 text-fog" aria-hidden />
                        </button>
                      </li>
                    ))}
                  </ul>
                </section>
              );
            })}
          </div>
        </div>
      </section>
    );
  }

  const current = active ?? categories[0]!;
  return (
    <div className="flex min-h-0 flex-1" role="region" aria-label="Settings">
      <nav aria-label="Settings categories" className="float-panel w-[13.5rem] shrink-0 overflow-y-auto overscroll-contain px-3 pt-4 pb-6 min-[1100px]:w-[17rem]">
        <h2 className="mb-3 px-3 font-display text-title leading-none font-medium">Settings</h2>
        <ul className="flex flex-col gap-0.5">
          {categories.map((c) => {
            const on = c.id === current.id;
            return (
              <li key={c.id}>
                <button
                  type="button" onClick={() => setSettingsPage(c.id)} aria-current={on ? "page" : undefined}
                  className={`pressable flex min-h-11 w-full items-center gap-3 rounded-sm px-3 text-left ${on ? "bg-raised text-frost" : "text-mist hover:bg-raised/60 hover:text-frost"}`}
                >
                  <c.icon className={`size-5 shrink-0 ${on ? "text-accent-ink" : ""}`} aria-hidden />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate font-medium">{c.title}</span>
                    <span className="hidden truncate text-small text-fog min-[1100px]:block">{summaries.full[c.id]}</span>
                  </span>
                </button>
              </li>
            );
          })}
        </ul>
      </nav>
      <PageBox key={current.id} category={current} back={false} onBack={() => undefined} />
    </div>
  );
}
