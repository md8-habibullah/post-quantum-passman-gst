import { KeyRound, Snowflake } from "lucide-react";
import { app, unfreezeSettings } from "../../state/app";
import { useStore } from "../../state/store";
import { reprompt } from "../reprompt/Reprompt";
import { Page } from "../shell/Page";
import { Button } from "../ui/Button";

/** Ask for the master password and unfreeze Settings. Resolves `true` when they are unfrozen, `false` when the person cancels. */
export async function askUnfreeze(): Promise<boolean> {
  const done = await reprompt<boolean>({
    reason: "Unfreeze Settings so they can be changed again.",
    because: "While Settings are frozen, only your master password can change them. The PIN is not enough.",
    confirmLabel: "Unfreeze",
    run: (password) => unfreezeSettings(password),
  });
  return done === true;
}

/**
 * What Settings show while they are frozen: one calm page in place of every setting. Nothing behind it is hidden by this
 * screen alone: the core refuses each change too (`frozen`), so another screen or a script gets the same answer.
 */
export function FrozenSettings() {
  const demo = useStore(app, (s) => s.profile?.demo === true);
  return (
    <Page title="Settings" subtitle="Frozen. Everything you set up keeps working.">
      <div className="surface flex flex-col items-center gap-4 rounded-lg px-5 py-9 text-center">
        <span className="grid size-14 place-items-center rounded-lg bg-marine text-accent-ink"><Snowflake className="size-7" aria-hidden /></span>
        <div className="flex max-w-[26rem] flex-col gap-1.5">
          <h3 className="font-display text-heading leading-6 font-semibold">Settings are frozen</h3>
          <p className="text-mist">Your vault, sync, autofill and locks work as before. Nothing here can be changed until you unfreeze.</p>
        </div>
        {demo ? (
          <p className="max-w-[26rem] text-small text-fog">Open one of your own accounts to unfreeze. The demo vault cannot.</p>
        ) : (
          <>
            <Button variant="key" icon={<KeyRound className="size-4" />} onClick={() => void askUnfreeze()}>Unfreeze with master password</Button>
            <p className="max-w-[26rem] text-small text-fog">Locking or logging out does not unfreeze. Freeze again when you are done.</p>
          </>
        )}
      </div>
    </Page>
  );
}
