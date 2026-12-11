// Hexis: the sheet behind "Fill with Hexis" (ai-docs/AUTOFILL.md §7). Installed by scripts/android_patch_manifest.py.
//
// It opens only from the autofill service's PendingIntent (not exported). It unlocks the vault if needed, shows the logins the
// core allows for this screen, and when one is tapped hands the system that username and password for those boxes. The core
// checks everything again at that moment. Rules shared with the passkey sheet are in HexisSheet.kt.

package __PROVIDER_PACKAGE__

import android.app.assist.AssistStructure
import android.content.Intent
import android.os.Bundle
import android.service.autofill.Dataset
import android.view.autofill.AutofillId
import android.view.autofill.AutofillManager
import android.view.autofill.AutofillValue
import __PACKAGE__.R
import org.json.JSONArray
import org.json.JSONObject

class AutofillActivity : HexisSheet() {
    companion object {
        /** The box the person was in, as the autofill service was told. */
        const val EXTRA_TAPPED = "hexis.tapped"
        /** A choice ignores a tap this soon after it appears: it was meant for what stood there before. */
        private const val ARM_MS = 700L
    }

    private var screen: ScreenDescription? = null
    override val failedTitle = R.string.hexis_fill_failed
    override val unlockText = R.string.hexis_fill_unlock_text

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        @Suppress("DEPRECATION")
        val structure = intent.getParcelableExtra<AssistStructure>(AutofillManager.EXTRA_ASSIST_STRUCTURE)
        @Suppress("DEPRECATION")
        val tapped = intent.getParcelableExtra<AutofillId>(EXTRA_TAPPED)
        screen = structure?.let { Screens.describe(this, it, tapped) }
        if (screen == null) fail(getString(R.string.hexis_fill_no_boxes)) else begin()
    }

    override fun cancel() {
        if (finished) return
        finished = true
        setResult(RESULT_CANCELED)
        finish()
    }

    /** The vault is open: ask the core which logins this screen may get. Runs on a worker thread. */
    override fun proceed() {
        val screen = screen ?: return fail(getString(R.string.hexis_fill_no_boxes))
        onMain {
            reset()
            title(getString(R.string.hexis_fill_title))
            body(getString(R.string.hexis_fill_checking))
            button(getString(R.string.hexis_passkey_close), outlined = true) { cancel() }
        }
        val reply = Bridge.call(this, "autofillList", JSONObject().put("screen", screen.json))
        if (!reply.ok) return fail(reply.message)
        onMain { choose(reply.data) }
    }

    /** The app's own name next to its package: a name alone can be copied by anyone. */
    private fun appName(app: String): String = try {
        val label = packageManager.getApplicationLabel(packageManager.getApplicationInfo(app, 0)).toString()
        "$label ($app)"
    } catch (e: Exception) {
        app
    }

    private fun choose(data: JSONObject) {
        reset()
        title(getString(R.string.hexis_fill_title))
        val app = data.optBoolean("app")
        val site = data.getString("site")
        body(if (app) getString(R.string.hexis_fill_in_app, appName(site)) else getString(R.string.hexis_fill_on_site, site))
        val matches = data.optJSONArray("matches") ?: JSONArray()
        val rows = (0 until matches.length()).map { matches.getJSONObject(it) }
        if (rows.isEmpty()) {
            body(getString(if (app) R.string.hexis_fill_none_app else R.string.hexis_fill_none_web))
        } else if (rows.none { it.optBoolean("exact") }) {
            body(getString(R.string.hexis_fill_only_same_site), error = true)
        }
        rows.forEach { match ->
            val exact = match.optBoolean("exact")
            val lines = mutableListOf(match.getString("title"))
            if (!match.isNull("username")) lines.add(match.getString("username"))
            if (!exact) lines.add(getString(R.string.hexis_fill_saved_for, match.getString("savedFor")))
            val choice = button(lines.joinToString("\n"), outlined = !exact) { fill(match, null) }
            choice.isEnabled = false
            choice.postDelayed({ choice.isEnabled = true }, ARM_MS)
        }
        button(getString(R.string.hexis_passkey_close), outlined = true) { cancel() }
    }

    private fun fill(match: JSONObject, password: String?) {
        val screen = screen ?: return
        reset()
        title(getString(R.string.hexis_fill_title))
        worker.execute {
            val args = JSONObject()
                .put("screen", screen.json)
                .put("itemId", match.getString("itemId"))
                .put("slot", match.getInt("slot"))
            if (!match.isNull("host")) args.put("host", match.getString("host"))
            if (password != null) args.put("password", password)
            val reply = Bridge.call(this, "autofillFill", args)
            when {
                reply.ok -> onMain { answer(screen, reply.data) }
                reply.code == "password_required" -> onMain { askPassword(null) { fill(match, it) } }
                reply.code == "wrong_password" -> onMain { askPassword(reply.message) { fill(match, it) } }
                else -> fail(reply.message)
            }
        }
    }

    /** Hand the system the values for the boxes the core named; it types them in. */
    @Suppress("DEPRECATION")
    private fun answer(screen: ScreenDescription, data: JSONObject) {
        val dataset = Dataset.Builder(Screens.row(this))
        listOf("username" to "usernameField", "password" to "passwordField").forEach { (value, box) ->
            if (!data.isNull(value) && !data.isNull(box)) {
                dataset.setValue(screen.ids[data.getInt(box)], AutofillValue.forText(data.getString(value)))
            }
        }
        finished = true
        setResult(RESULT_OK, Intent().putExtra(AutofillManager.EXTRA_AUTHENTICATION_RESULT, dataset.build()))
        finish()
    }
}
