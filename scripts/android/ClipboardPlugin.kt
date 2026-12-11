// Hexis: copying on Android, so that a copied secret is marked as sensitive and can be taken off again.
//
// UNVERIFIED: written without an Android device, modelled on SecureScreenPlugin.kt. It has never been run.
//
// What it does: the `clipboard_copy` command (src-tauri/src/clipboard.rs) calls `put({ text, secret })`. A secret carries
// the "sensitive" flag, so Android 13 and newer hide it in the copy preview and keyboards are asked not to keep it. After
// the chosen time the core calls `clearIfHolds({ text })`. Android lets an app read the clipboard only while it is in
// front: when it cannot be read, it is emptied anyway. The timer runs in the app's process, so it can be late when Android
// has paused that process in the background.
//
// How it is wired: `clipboard::android::init()` registers a Tauri plugin named "hexis-clipboard" whose setup calls
// `api.register_android_plugin("dev.habibullah.hexis.clipboard", "ClipboardPlugin")`; `scripts/android_patch_manifest.py`
// copies this file into the generated project. No permission and no manifest entry are needed.

package dev.habibullah.hexis.clipboard

import android.app.Activity
import android.content.ClipData
import android.content.ClipboardManager
import android.content.Context
import android.os.Build
import android.os.PersistableBundle
import app.tauri.annotation.Command
import app.tauri.annotation.InvokeArg
import app.tauri.annotation.TauriPlugin
import app.tauri.plugin.Invoke
import app.tauri.plugin.Plugin

@InvokeArg
class PutArgs {
    var text: String = ""
    var secret: Boolean = false
}

@InvokeArg
class HeldArgs {
    var text: String = ""
}

@TauriPlugin
class ClipboardPlugin(private val activity: Activity) : Plugin(activity) {

    private fun manager() = activity.getSystemService(Context.CLIPBOARD_SERVICE) as ClipboardManager

    @Command
    fun put(invoke: Invoke) {
        val args = invoke.parseArgs(PutArgs::class.java)
        try {
            val clip = ClipData.newPlainText("", args.text)
            if (args.secret) {
                // ClipDescription.EXTRA_IS_SENSITIVE, written out because the constant only exists from API 33.
                clip.description.extras = PersistableBundle().apply {
                    putBoolean("android.content.extra.IS_SENSITIVE", true)
                }
            }
            manager().setPrimaryClip(clip)
            invoke.resolve()
        } catch (e: Exception) {
            // A fixed sentence: nothing from the exception goes back, it could quote the text.
            invoke.reject("The clipboard could not be used.")
        }
    }

    @Command
    fun clearIfHolds(invoke: Invoke) {
        val args = invoke.parseArgs(HeldArgs::class.java)
        try {
            val manager = manager()
            val now = manager.primaryClip?.takeIf { it.itemCount > 0 }?.getItemAt(0)?.text?.toString()
            if (now == null || now == args.text) {
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
                    manager.clearPrimaryClip()
                } else {
                    manager.setPrimaryClip(ClipData.newPlainText("", ""))
                }
            }
            invoke.resolve()
        } catch (e: Exception) {
            invoke.reject("The clipboard could not be used.")
        }
    }
}
