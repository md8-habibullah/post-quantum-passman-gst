import { copyText } from "../../lib/clipboard";
import { app, pushToast } from "../../state/app";
import { PasswordGenerator } from "../items/PasswordGenerator";
import { Page } from "../shell/Page";

const SAID = "Made on this device and never saved. Your last settings sync inside your encrypted vault.";

/** The standalone generator (bottom bar and side bar). Uses the same code as the one inside the editor. */
export function GeneratorView() {
  return (
    <Page title="Generator" subtitle={SAID} hideSubtitleOnPhone>
      <PasswordGenerator
        plain
        actionLabel="Copy password"
        onUse={async (pw) => {
          const clear = app.get().clipboardClear;
          try {
            await copyText(pw, true);
            pushToast({ kind: "success", text: `Password copied. The clipboard clears in ${clear} seconds.` });
          } catch {
            pushToast({ kind: "error", text: "Copying was blocked. Select the password and copy it by hand." });
          }
        }}
      />
      {/* On a phone the controls come first and the explanation after them. */}
      <p className="text-small text-fog min-[720px]:hidden">{SAID}</p>
    </Page>
  );
}
