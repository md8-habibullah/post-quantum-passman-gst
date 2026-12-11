import { useEffect, useState } from "react";
import { ExternalLink } from "lucide-react";
import { app, be, pushToast, setPasskeyAppCheck } from "../../state/app";
import { autofillService, refreshAutofillService, setAutofillService } from "../../state/autofillService";
import { useStore } from "../../state/store";
import { withMaster } from "../reprompt/Reprompt";
import { Button } from "../ui/Button";
import { Switch } from "../ui/Inputs";
import { Group, Row, SampleVaultNote } from "./parts";

/** Plain words; each line is something the code keeps, or a limit it has. */
const RULES = [
  "Tap a sign-in box, then Fill with Hexis. Choose the login and it is filled. Nothing is submitted, and nothing you type is saved from the screen.",
  "In a browser, only logins saved for that website are offered. In Chrome or Brave, also turn on “Autofill using another service” in the browser's own settings.",
  "In an app, a login is offered only when the app's website says the app is its own. Many websites do not say so.",
  "A locked vault opens with the master password only. While the app lock is closed, Hexis shows nothing.",
  "Some browsers, Brave among them, do not tell Hexis when a box belongs to another site inside the page. Fill only on pages you trust.",
  "The suggestion says Hexis, even when the app's icon and name are disguised.",
];

/** Android: let Hexis fill saved usernames and passwords into apps and browsers. */
export function AutofillPage() {
  const status = useStore(autofillService, (s) => s);
  const appCheck = useStore(app, (s) => s.device?.passkeyAppCheck !== false);
  const [busy, setBusy] = useState(false);
  const enabled = status?.enabled === true;

  // The choice is made on Android's own screen, so look again when the person comes back from it.
  useEffect(() => {
    const look = () => { if (document.visibilityState === "visible") void refreshAutofillService(); };
    look();
    document.addEventListener("visibilitychange", look);
    return () => document.removeEventListener("visibilitychange", look);
  }, []);

  async function change(on: boolean) {
    if (busy) return;
    setBusy(true);
    try {
      const done = await withMaster("Use your master password to change the autofill switch.", () => setAutofillService(on));
      if (done) pushToast({ kind: "success", text: on ? "Autofill is on. Now choose Hexis in Android too." : "Autofill is off." });
    } catch (e) {
      pushToast({ kind: "error", text: e instanceof Error ? e.message : "Could not change the autofill switch." });
    } finally {
      setBusy(false);
    }
  }

  async function openSystem() {
    try {
      await be().autofillServiceOpenSettings();
      await refreshAutofillService();
    } catch (e) {
      pushToast({ kind: "error", text: e instanceof Error ? e.message : "Could not open Android's settings." });
    }
  }

  return (
    <div className="flex flex-col gap-4">
      <Group title="Autofill on this phone" heading={false}>
        <SampleVaultNote />
        <Row title="Fill logins in apps and browsers" description="Hexis can then put a saved username and password into a sign-in screen, after you choose it. It stays off until you turn it on.">
          <Switch checked={enabled} onChange={(on) => void change(on)} label="Fill logins in apps and browsers" />
        </Row>
        <Row
          title="Choose Hexis in Android"
          description={!enabled ? "Turn the switch on first. Then Hexis can be picked in Android's list." : status?.chosen ? "Android uses Hexis for autofill." : "Android is not using Hexis yet. An app cannot choose itself: open the list and pick Hexis."}
        >
          <Button icon={<ExternalLink className="size-4" aria-hidden />} onClick={() => void openSystem()} disabled={!enabled}>Open Android settings</Button>
        </Row>
        <Row title="Check an app with its website" description="To fill a login in an app, Hexis asks the app's website whether the app is its own. Nothing from your vault is sent. Off, no request is made and apps get nothing; browsers work either way. Passkeys use the same switch.">
          <Switch checked={appCheck} onChange={(on) => void setPasskeyAppCheck(on)} label="Check an app with its website" />
        </Row>
      </Group>
      <Group title="How it behaves">
        <ul className="flex list-disc flex-col gap-2.5 py-3.5 pr-4 pl-9 text-mist marker:text-fog">
          {RULES.map((rule) => <li key={rule}>{rule}</li>)}
        </ul>
      </Group>
    </div>
  );
}
