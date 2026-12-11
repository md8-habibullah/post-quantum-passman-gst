import { useEffect, useState } from "react";
import { ChevronRight } from "lucide-react";
import { BackendError, type PasswordReport, type ReportLogin, type Weakness } from "../../backend";
import { plural } from "../../lib/format";
import { app, be } from "../../state/app";
import { useStore } from "../../state/store";
import { keepSettingsPage } from "../../state/ui";
import { viewItem } from "../items/actions";
import { reprompt } from "../reprompt/Reprompt";
import { Button } from "../ui/Button";
import { ItemAvatar } from "../ui/ItemAvatar";
import { Group, Row } from "./parts";

const REASON: Record<Weakness, string> = {
  common: "A very common password",
  short: "Shorter than 8 characters",
  personal: "Made from its own name or username",
  guessable: "Easy to guess",
};

type State =
  | { kind: "checking" }
  | { kind: "needsPassword" }
  | { kind: "failed"; message: string }
  | { kind: "done"; report: PasswordReport };

/** One sign-in of the report. A tap opens its login, where the password can be changed. */
function LoginRow({ login, note }: { login: ReportLogin; note?: string }) {
  const item = useStore(app, (s) => s.items.find((i) => i.id === login.itemId));
  return (
    <li className="border-b border-hairline last:border-b-0">
      <button
        type="button"
        onClick={() => {
          if (!item) return;
          keepSettingsPage(); // coming back to Settings lands on the report again
          viewItem(item);
        }}
        className="pressable flex min-h-14 w-full items-center gap-3 px-4 py-2.5 text-left hover:bg-raised/60"
      >
        <ItemAvatar title={login.title} site={item?.site} own={item?.icon} size={32} />
        <span className="min-w-0 flex-1">
          <span className="block truncate font-medium">{login.title}</span>
          <span className="block truncate text-small text-mist">{login.username ?? "No username"}</span>
          {note && <span className="block text-small text-ember">{note}</span>}
        </span>
        <ChevronRight className="size-4 shrink-0 text-fog" aria-hidden />
      </button>
    </li>
  );
}

function summary(report: PasswordReport): string {
  if (report.checked === 0) return "There are no passwords to check yet.";
  if (!report.weak.length && !report.reused.length) return "No weak or repeated passwords.";
  const repeated = report.reused.reduce((n, group) => n + group.length, 0);
  return [report.weak.length && `${report.weak.length} weak`, repeated && `${repeated} repeated`].filter(Boolean).join(" and ") + ".";
}

/** Which passwords are easy to guess or used twice. The core does the looking; this page never sees a password. */
export function ReportPage() {
  const [state, setState] = useState<State>({ kind: "checking" });

  useEffect(() => {
    let left = false;
    be().passwordReport().then(
      (report) => { if (!left) setState({ kind: "done", report }); },
      (e: unknown) => {
        if (left) return;
        setState(e instanceof BackendError && e.code === "password_required"
          ? { kind: "needsPassword" }
          : { kind: "failed", message: e instanceof Error ? e.message : "Could not check your passwords." });
      },
    );
    return () => { left = true; };
  }, []);

  async function checkEverything(reason: string) {
    const report = await reprompt({ reason, confirmLabel: "Check", run: (password) => be().passwordReport(password) });
    if (report) setState({ kind: "done", report });
  }

  if (state.kind === "checking") return <p role="status" className="text-mist">Checking your passwords…</p>;
  if (state.kind === "failed") return <p role="alert" className="text-ember">{state.message}</p>;
  if (state.kind === "needsPassword") {
    return (
      <Group title="Master password needed" heading={false}>
        <Row title="This vault was opened with its PIN" description="Checking passwords needs the master password.">
          <Button onClick={() => void checkEverything("Check the passwords in this vault.")}>Check passwords</Button>
        </Row>
      </Group>
    );
  }

  const { report } = state;
  return (
    <div className="flex flex-col gap-5">
      <Group title="Result" heading={false}>
        <div role="status" className="border-b border-hairline last:border-b-0">
          <Row
            title={summary(report)}
            description={`${plural(report.checked, "password")} checked on this device. Nothing was sent anywhere. Archive and Trash are left out.`}
          />
        </div>
        {report.skipped > 0 && (
          <Row
            title={`${plural(report.skipped, "login")} not checked`}
            description="Logins that ask for your master password are checked only when you give it."
          >
            <Button onClick={() => void checkEverything("Check the logins that ask for your master password too.")}>Check them too</Button>
          </Row>
        )}
      </Group>

      {report.reused.length > 0 && (
        <section aria-label="Repeated passwords" className="flex flex-col gap-2">
          <h3 className="px-1 font-semibold">Repeated passwords</h3>
          <p className="px-1 text-mist">If one of these sites is broken into, the others can be opened with the same password.</p>
          {report.reused.map((group) => (
            <div key={`${group[0]!.itemId}-${group[0]!.slot}`} className="surface overflow-hidden rounded-lg">
              <p className="border-b border-hairline px-4 py-2 text-small text-mist">These {group.length} share one password</p>
              <ul>{group.map((login) => <LoginRow key={`${login.itemId}-${login.slot}`} login={login} />)}</ul>
            </div>
          ))}
        </section>
      )}

      {report.weak.length > 0 && (
        <Group title="Weak passwords">
          <ul>{report.weak.map((login) => <LoginRow key={`${login.itemId}-${login.slot}`} login={login} note={REASON[login.reason]} />)}</ul>
        </Group>
      )}
    </div>
  );
}
