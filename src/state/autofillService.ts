import type { AutofillServiceStatus } from "../backend";
import { be } from "./app";
import { createStore } from "./store";

const NOT_SUPPORTED: AutofillServiceStatus = { supported: false, enabled: false, chosen: false };

/** Android's autofill service: `null` until the core has answered. Settings shows the Autofill page only where it exists. */
export const autofillService = createStore<AutofillServiceStatus | null>(null);

export async function refreshAutofillService(): Promise<void> {
  try {
    autofillService.set(await be().autofillServiceStatus());
  } catch {
    // An older core without the command: the page stays hidden.
    autofillService.set(NOT_SUPPORTED);
  }
}

export async function setAutofillService(on: boolean): Promise<AutofillServiceStatus> {
  const status = await be().autofillServiceSet(on);
  autofillService.set(status);
  return status;
}
