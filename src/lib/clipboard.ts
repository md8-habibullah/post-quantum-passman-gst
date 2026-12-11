// Copying goes through the core (`clipboard_copy`, src-tauri/src/clipboard.rs). It marks a secret so that clipboard
// history leaves it out, and takes it off again after the time set under Settings > Security and when the app closes.
// The page does not do this itself: its timer would die with it.
import { getBackend } from "../backend";

/** Copies text. A `secret` is marked and leaves the clipboard again. */
export async function copyText(text: string, secret = false): Promise<void> {
  await (await getBackend()).clipboardCopy(text, secret);
}
