// Hexis: the autofill service (ai-docs/AUTOFILL.md §7). Installed by scripts/android_patch_manifest.py.
//
// The system shows this service the boxes on the screen when a person taps one. The service only DESCRIBES them to the core,
// which decides whether anything may be offered (src-tauri/src/provider/screen.rs). The one thing it ever suggests is "Fill with
// Hexis": no login, no name, nothing from the vault. Tapping it opens AutofillActivity, which unlocks and lets the person choose.
// Nothing typed is ever saved from the screen (no SaveInfo).
//
// The service is switched off in the manifest; Settings in Hexis switches it on, and the person then chooses it in the
// system's settings.

package __PROVIDER_PACKAGE__

import android.annotation.SuppressLint
import android.app.PendingIntent
import android.app.assist.AssistStructure
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.os.Build
import android.os.CancellationSignal
import android.service.autofill.AutofillService
import android.service.autofill.Dataset
import android.service.autofill.FillCallback
import android.service.autofill.FillRequest
import android.service.autofill.FillResponse
import android.service.autofill.SaveCallback
import android.service.autofill.SaveRequest
import android.util.Base64
import android.view.View
import android.view.autofill.AutofillId
import android.widget.RemoteViews
import __PACKAGE__.R
import org.json.JSONArray
import org.json.JSONObject
import java.security.MessageDigest
import java.util.concurrent.Executors
import java.util.concurrent.atomic.AtomicInteger

/** The screen in the form the core takes, and the boxes' ids in the same order. */
class ScreenDescription(val app: String, val json: JSONObject, val ids: List<AutofillId>)

internal object Screens {
    private const val MAX_FIELDS = 400
    private const val MAX_DEPTH = 200

    // Seeded from the clock: a restarted process must not reuse the request codes of PendingIntents the system still holds.
    private val counter = AtomicInteger((System.currentTimeMillis() / 1000).toInt() and 0x3fffffff)

    fun nextCode(): Int = counter.getAndIncrement()

    /** The one row of the system's drop-down: the words "Fill with Hexis". */
    fun row(context: Context): RemoteViews = RemoteViews(context.packageName, android.R.layout.simple_list_item_1).apply {
        setTextViewText(android.R.id.text1, context.getString(R.string.hexis_fill_with))
    }

    /**
     * What is on the screen: the app, the certificate it is signed with, and every visible text box. `tapped` is the box the
     * system says the person is in (Android 10 and later). It is believed before a box's own "focused" mark, which the pages
     * inside a browser do not reliably carry.
     */
    fun describe(context: Context, structure: AssistStructure, tapped: AutofillId?): ScreenDescription? {
        val app = structure.activityComponent?.packageName ?: return null
        val fields = JSONArray()
        val ids = ArrayList<AutofillId>()
        for (i in 0 until structure.windowNodeCount) {
            walk(structure.getWindowNodeAt(i).rootViewNode, emptyList(), fields, ids, 0)
        }
        if (tapped != null && ids.contains(tapped)) {
            ids.forEachIndexed { i, id -> fields.getJSONObject(i).put("focused", id == tapped) }
        }
        val screen = JSONObject().put("package", app).put("fields", fields)
        certificate(context, app)?.let { screen.put("certSha256", it) }
        return ScreenDescription(app, screen, ids)
    }

    /** `above` is every web address on the way down to this node: the core needs the whole chain to spot a foreign frame. */
    private fun walk(node: AssistStructure.ViewNode, above: List<Pair<String?, String>>, fields: JSONArray, ids: MutableList<AutofillId>, depth: Int) {
        if (node.visibility != View.VISIBLE || depth > MAX_DEPTH || ids.size >= MAX_FIELDS) return
        val domain = node.webDomain
        val web = if (domain.isNullOrEmpty()) above else above + Pair(node.webScheme, domain)
        val id = node.autofillId
        if (id != null && node.autofillType == View.AUTOFILL_TYPE_TEXT) {
            val html = HashMap<String, String>()
            node.htmlInfo?.attributes?.forEach { attribute -> html[attribute.first.lowercase()] = attribute.second ?: "" }
            val names = listOfNotNull(html["name"], html["id"], node.idEntry, node.hint)
            val chain = JSONArray()
            web.forEach { (scheme, host) -> chain.put(JSONObject().put("scheme", scheme).put("domain", host)) }
            fields.put(
                JSONObject()
                    .put("inputType", node.inputType)
                    .put("focused", node.isFocused)
                    .put("hints", JSONArray(node.autofillHints?.toList() ?: emptyList<String>()))
                    .put("htmlType", html["type"])
                    .put("autocomplete", html["autocomplete"])
                    .put("names", JSONArray(names))
                    .put("web", chain)
            )
            ids.add(id)
        }
        for (i in 0 until node.childCount) walk(node.getChildAt(i), web, fields, ids, depth + 1)
    }

    /** SHA-256 of the app's signing certificate; `null` when it cannot be read or there are several (then nothing is offered). */
    private fun certificate(context: Context, app: String): String? = try {
        @Suppress("DEPRECATION")
        val signers = context.packageManager.getPackageInfo(app, PackageManager.GET_SIGNING_CERTIFICATES).signingInfo?.apkContentsSigners
        if (signers == null || signers.size != 1) {
            null
        } else {
            val digest = MessageDigest.getInstance("SHA-256").digest(signers[0].toByteArray())
            Base64.encodeToString(digest, Base64.URL_SAFE or Base64.NO_PADDING or Base64.NO_WRAP)
        }
    } catch (e: Exception) {
        null
    }
}

class HexisAutofillService : AutofillService() {
    private val worker = Executors.newSingleThreadExecutor()

    override fun onDestroy() {
        worker.shutdown()
        super.onDestroy()
    }

    override fun onFillRequest(request: FillRequest, cancellationSignal: CancellationSignal, callback: FillCallback) {
        // The first call into the core opens its files: never on the thread the system calls us on.
        worker.execute {
            if (cancellationSignal.isCanceled) return@execute
            val response = try {
                offer(request)
            } catch (e: Exception) {
                null // the system shows no Hexis entry
            }
            callback.onSuccess(response)
        }
    }

    @SuppressLint("InlinedApi")
    @Suppress("DEPRECATION")
    private fun offer(request: FillRequest): FillResponse? {
        val latest = request.fillContexts.lastOrNull() ?: return null
        val tapped = if (Build.VERSION.SDK_INT >= 29) latest.focusedId else null
        val screen = Screens.describe(this, latest.structure, tapped) ?: return null
        if (screen.app == packageName) return null // never into Hexis itself
        val look = Bridge.call(this, "autofillLook", JSONObject().put("screen", screen.json))
        if (!look.ok || !look.data.optBoolean("offer")) return null
        val boxes = listOf("usernameField", "passwordField")
            .filter { !look.data.isNull(it) }
            .map { screen.ids[look.data.getInt(it)] }
        if (boxes.isEmpty()) return null

        // The system adds the screen to this intent, so it must be mutable; it names its target and cannot be redirected.
        val open = Intent(this, AutofillActivity::class.java).setPackage(packageName).putExtra(AutofillActivity.EXTRA_TAPPED, tapped)
        val pending = PendingIntent.getActivity(this, Screens.nextCode(), open, PendingIntent.FLAG_MUTABLE or PendingIntent.FLAG_CANCEL_CURRENT)
        val dataset = Dataset.Builder(Screens.row(this))
        boxes.forEach { dataset.setValue(it, null) } // no value yet: choosing the row opens the sheet first
        dataset.setAuthentication(pending.intentSender)
        return FillResponse.Builder().addDataset(dataset.build()).build()
    }

    override fun onSaveRequest(request: SaveRequest, callback: SaveCallback) {
        callback.onSuccess() // never asked for: Hexis saves nothing from the screen
    }
}
