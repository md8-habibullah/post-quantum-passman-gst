// Hexis: the sheet that answers a passkey request. Installed by scripts/android_patch_manifest.py.
//
// It opens when a person taps a Hexis entry in the system's passkey sheet. It is not exported: only the PendingIntents the
// provider service made can start it. What it does:
//
//   unlock       the vault is locked: ask for the master password (a fingerprint never opens a vault), then hand the system the
//                passkeys that fit. This is what the "Unlock" action in the system sheet leads to.
//   get          sign in: a fresh fingerprint or screen lock, then the core signs the website's request.
//   create       save a new passkey: pick the login it belongs on (the ones that fit are listed first) or make a new one, then
//                a fresh fingerprint or screen lock, then the core makes and stores the passkey BEFORE the answer is returned.
//   app locked   the app lock is closed: say so; nothing about the vault is shown.
//
// Rules kept here (the core enforces the rest): everything HexisSheet.kt does for both sheets (no capture, no covered touches,
// master password only), and every sign-in or new passkey on an open vault needs a fresh biometric or screen-lock check
// unless the master password was typed in this very sheet.

package __PROVIDER_PACKAGE__

import android.content.Intent
import android.os.Build
import android.os.Bundle
import androidx.biometric.BiometricManager
import androidx.biometric.BiometricPrompt
import androidx.core.content.ContextCompat
import androidx.credentials.CreatePublicKeyCredentialRequest
import androidx.credentials.CreatePublicKeyCredentialResponse
import androidx.credentials.GetCredentialResponse
import androidx.credentials.GetPublicKeyCredentialOption
import androidx.credentials.PublicKeyCredential
import androidx.credentials.exceptions.CreateCredentialCancellationException
import androidx.credentials.exceptions.CreateCredentialUnknownException
import androidx.credentials.exceptions.GetCredentialCancellationException
import androidx.credentials.exceptions.GetCredentialUnknownException
import androidx.credentials.provider.PendingIntentHandler
import __PACKAGE__.R
import org.json.JSONArray
import org.json.JSONObject

class PasskeyActivity : HexisSheet() {
    companion object {
        const val EXTRA_MODE = "hexis.mode"
        const val EXTRA_ITEM_ID = "hexis.itemId"
        const val EXTRA_KEY = "hexis.key"
        const val EXTRA_RP = "hexis.rp"
        const val EXTRA_USER = "hexis.user"
        const val MODE_GET = "get"
        const val MODE_CREATE = "create"
        const val MODE_UNLOCK = "unlock"
        const val MODE_APP_LOCKED = "appLocked"
    }

    private var mode = ""
    override val failedTitle = R.string.hexis_passkey_failed
    override val unlockText = R.string.hexis_passkey_unlock_text

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        mode = intent.getStringExtra(EXTRA_MODE) ?: ""
        if (mode == MODE_APP_LOCKED) showAppLocked() else begin()
    }

    // ------------------------------------------------------------------ results

    override fun cancel() {
        if (finished) return
        finished = true
        val result = Intent()
        when (mode) {
            MODE_CREATE -> PendingIntentHandler.setCreateCredentialException(result, CreateCredentialCancellationException())
            MODE_GET -> PendingIntentHandler.setGetCredentialException(result, GetCredentialCancellationException())
            else -> {}
        }
        setResult(RESULT_OK, result)
        finish()
    }

    /** The vault is open: do what the mode asks. Runs on a worker thread. */
    override fun proceed() {
        when (mode) {
            MODE_UNLOCK -> answerUnlock()
            MODE_GET -> startGet()
            MODE_CREATE -> startCreate()
            else -> fail(getString(R.string.hexis_passkey_unknown_request))
        }
    }

    // ------------------------------------------------------------------ unlock action

    private fun answerUnlock() {
        try {
            val request = PendingIntentHandler.retrieveBeginGetCredentialRequest(intent)
            if (request == null) return fail(getString(R.string.hexis_passkey_unknown_request))
            val response = if (Build.VERSION.SDK_INT >= 34) ProviderEntries.getResponse(this, request) else null
            if (response == null) return fail(getString(R.string.hexis_passkey_unknown_request))
            val result = Intent()
            PendingIntentHandler.setBeginGetCredentialResponse(result, response)
            finished = true
            setResult(RESULT_OK, result)
            finish()
        } catch (e: Exception) {
            fail(getString(R.string.hexis_passkey_unknown_request))
        }
    }

    // ------------------------------------------------------------------ sign in

    private fun startGet() {
        val request = PendingIntentHandler.retrieveProviderGetCredentialRequest(intent)
        val option = request?.credentialOptions?.filterIsInstance<GetPublicKeyCredentialOption>()?.firstOrNull()
        val info = request?.callingAppInfo
        if (request == null || option == null || info == null || Build.VERSION.SDK_INT < 34) return fail(getString(R.string.hexis_passkey_unknown_request))
        val caller = ProviderEntries.caller(this, info, option.clientDataHash) ?: return fail(getString(R.string.hexis_passkey_unknown_caller))
        val itemId = intent.getStringExtra(EXTRA_ITEM_ID) ?: return fail(getString(R.string.hexis_passkey_unknown_request))
        val key = intent.getStringExtra(EXTRA_KEY) ?: return fail(getString(R.string.hexis_passkey_unknown_request))
        val site = intent.getStringExtra(EXTRA_RP) ?: ""
        val user = intent.getStringExtra(EXTRA_USER) ?: ""
        onMain {
            reset()
            title(getString(R.string.hexis_passkey_sign_in_title, site))
            if (user.isNotEmpty()) body(user)
            button(getString(R.string.hexis_passkey_close), outlined = true) { cancel() }
        }
        val answer: (JSONObject) -> Unit = { data ->
            val response = GetCredentialResponse(PublicKeyCredential(data.getString("responseJson")))
            val result = Intent()
            PendingIntentHandler.setGetCredentialResponse(result, response)
            finished = true
            setResult(RESULT_OK, result)
            finish()
        }
        verifyUser(site) { verified ->
            val args = JSONObject().put("request", option.requestJson).put("caller", caller).put("itemId", itemId).put("key", key).put("userVerified", verified)
            if (verified) callWithPassword("sign", args, site, user, answer) else askWithoutLock("sign", args, site, user, answer)
        }
    }

    // ------------------------------------------------------------------ new passkey

    private fun startCreate() {
        val request = PendingIntentHandler.retrieveProviderCreateCredentialRequest(intent)
        val calling = request?.callingRequest as? CreatePublicKeyCredentialRequest
        val info = request?.callingAppInfo
        if (request == null || calling == null || info == null || Build.VERSION.SDK_INT < 34) return fail(getString(R.string.hexis_passkey_unknown_request))
        val caller = ProviderEntries.caller(this, info, calling.clientDataHash) ?: return fail(getString(R.string.hexis_passkey_unknown_caller))
        val options = Bridge.call(this, "createOptions", JSONObject().put("request", calling.requestJson).put("caller", caller))
        if (!options.ok) return fail(options.message)
        onMain { showCreateChoice(calling.requestJson, caller, options.data) }
    }

    private fun showCreateChoice(requestJson: String, caller: JSONObject, o: JSONObject) {
        reset()
        // The address, not the name the site gives itself: the passkey is tied to the address, and a site can call itself anything.
        val site = o.getString("rpId")
        val user = o.optString("userName").ifEmpty { o.optString("displayName") }
        title(getString(R.string.hexis_passkey_save_title, site))
        if (user.isNotEmpty()) body(getString(R.string.hexis_passkey_save_for, user))
        val suggestions = o.optJSONArray("suggestions") ?: JSONArray()
        if (suggestions.length() > 0) {
            body(getString(R.string.hexis_passkey_save_where))
            for (i in 0 until suggestions.length()) {
                val s = suggestions.getJSONObject(i)
                val sub = s.text("subtitle")
                val label = if (sub != null) "${s.getString("title")}\n$sub" else s.getString("title")
                val full = s.optBoolean("full", false)
                button(label, outlined = i > 0) { choose(requestJson, caller, JSONObject().put("existing", s.getString("id")), site, user) }.isEnabled = !full
            }
        }
        button(getString(R.string.hexis_passkey_new_login), outlined = suggestions.length() > 0) { choose(requestJson, caller, JSONObject().put("new", JSONObject().put("title", JSONObject.NULL)), site, user) }
        val others = o.optJSONArray("others") ?: JSONArray()
        if (others.length() > 0) {
            var open = false
            button(getString(R.string.hexis_passkey_other_login), outlined = true) {
                if (open) return@button
                open = true
                for (i in 0 until others.length()) {
                    val l = others.getJSONObject(i)
                    val sub = l.text("subtitle")
                    val label = if (sub != null) "${l.getString("title")}\n$sub" else l.getString("title")
                    button(label, outlined = true) { choose(requestJson, caller, JSONObject().put("existing", l.getString("id")), site, user) }
                }
            }
        }
        button(getString(R.string.hexis_passkey_close), outlined = true) { cancel() }
    }

    private fun choose(requestJson: String, caller: JSONObject, target: JSONObject, site: String, user: String) {
        reset()
        title(getString(R.string.hexis_passkey_save_title, site))
        if (user.isNotEmpty()) body(user)
        worker.execute {
            val answer: (JSONObject) -> Unit = { data ->
                val response = CreatePublicKeyCredentialResponse(data.getString("responseJson"))
                val result = Intent()
                PendingIntentHandler.setCreateCredentialResponse(result, response)
                finished = true
                setResult(RESULT_OK, result)
                finish()
            }
            verifyUser(site) { verified ->
                val args = JSONObject().put("request", requestJson).put("caller", caller).put("target", target).put("userVerified", verified)
                if (verified) callWithPassword("create", args, site, user, answer) else askWithoutLock("create", args, site, user, answer)
            }
        }
    }

    // ------------------------------------------------------------------ shared steps

    /**
     * Call the core; when it answers `password_required` (a login that asks for the master password, or any login while the
     * vault was opened with the PIN) ask for the master password and call again with it.
     */
    private fun callWithPassword(op: String, args: JSONObject, site: String, user: String, done: (JSONObject) -> Unit) {
        worker.execute {
            val reply = Bridge.call(this, op, args)
            when {
                reply.ok -> onMain { done(reply.data) }
                reply.code == "password_required" || reply.code == "wrong_password" -> onMain { askForPassword(op, args, site, user, if (reply.code == "wrong_password") reply.message else null, done) }
                else -> fail(reply.message)
            }
        }
    }

    /**
     * The phone has no fingerprint and no screen lock, so there is nothing to verify the person with. Fail closed: the master password
     * is asked for this request, exactly as for a login that asks for it, and counts as the verification.
     */
    private fun askWithoutLock(op: String, args: JSONObject, site: String, user: String, done: (JSONObject) -> Unit) {
        onMain { askForPassword(op, args, site, user, getString(R.string.hexis_passkey_no_lock), done) }
    }

    private fun askForPassword(op: String, args: JSONObject, site: String, user: String, note: String?, done: (JSONObject) -> Unit) {
        askPassword(note) { password ->
            // the password counts as the user's verification for this request, so a request that requires it is not refused for lack of a fingerprint
            args.put("password", password).put("userVerified", true)
            callWithPassword(op, args, site, user, done)
        }
    }

    /**
     * A fresh fingerprint or screen-lock check for this one request. A master password typed in this sheet counts instead.
     * `then(false)` when the phone has neither; the callers then ask for the master password instead of going on unverified.
     */
    private fun verifyUser(site: String, then: (Boolean) -> Unit) {
        if (viaPassword) return then(true)
        val allowed = BiometricManager.Authenticators.BIOMETRIC_STRONG or BiometricManager.Authenticators.DEVICE_CREDENTIAL
        if (BiometricManager.from(this).canAuthenticate(allowed) != BiometricManager.BIOMETRIC_SUCCESS) return then(false)
        onMain {
            val prompt = BiometricPrompt(this, ContextCompat.getMainExecutor(this), object : BiometricPrompt.AuthenticationCallback() {
                override fun onAuthenticationSucceeded(result: BiometricPrompt.AuthenticationResult) {
                    worker.execute { then(true) }
                }

                override fun onAuthenticationError(errorCode: Int, errString: CharSequence) {
                    cancel()
                }
            })
            prompt.authenticate(
                BiometricPrompt.PromptInfo.Builder()
                    .setTitle(getString(R.string.hexis_passkey_verify_title))
                    .setSubtitle(site)
                    .setAllowedAuthenticators(allowed)
                    .build()
            )
        }
    }
}
