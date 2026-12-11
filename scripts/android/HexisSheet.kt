// Hexis: what the passkey sheet and the autofill sheet share. Installed by scripts/android_patch_manifest.py.
//
// Both are small dialogs opened by the system over another app: the screen cannot be captured (FLAG_SECURE), touches while
// another window covers it are ignored, the app lock is honoured, a locked vault is opened with the master password only, and
// the master password is wiped from its field as soon as it is sent.

package __PROVIDER_PACKAGE__

import android.os.Bundle
import android.text.InputType
import android.view.View
import android.view.ViewGroup
import android.view.WindowManager
import android.view.inputmethod.EditorInfo
import android.widget.EditText
import android.widget.LinearLayout
import android.widget.ScrollView
import android.widget.TextView
import androidx.appcompat.app.AppCompatActivity
import com.google.android.material.button.MaterialButton
import com.google.android.material.color.MaterialColors
import __PACKAGE__.R
import org.json.JSONObject
import java.util.concurrent.Executors

abstract class HexisSheet : AppCompatActivity() {
    protected val worker = Executors.newSingleThreadExecutor()
    private lateinit var content: LinearLayout
    /** The master password was typed in this sheet: that is the person's verification for this request. */
    protected var viaPassword = false
    protected var finished = false

    /** The title when the request cannot go on. */
    protected abstract val failedTitle: Int
    /** The words under "Unlock your vault". */
    protected abstract val unlockText: Int

    /** Close the sheet and tell the system that nothing was done. */
    protected abstract fun cancel()

    /** The vault is open: do what the sheet was opened for. Runs on a worker thread. */
    protected abstract fun proceed()

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        // No screenshots, no screen recording, no preview in the recent apps; and a window drawn over this one swallows touches.
        window.setFlags(WindowManager.LayoutParams.FLAG_SECURE, WindowManager.LayoutParams.FLAG_SECURE)
        setFinishOnTouchOutside(false)
        val scroll = ScrollView(this)
        content = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setPadding(dp(24), dp(22), dp(24), dp(20))
            filterTouchesWhenObscured = true
        }
        scroll.addView(content, ViewGroup.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT))
        scroll.filterTouchesWhenObscured = true
        setContentView(scroll)
    }

    override fun onDestroy() {
        worker.shutdown()
        super.onDestroy()
    }

    @Deprecated("Back cancels the request")
    override fun onBackPressed() {
        cancel()
    }

    // ------------------------------------------------------------------ small view helpers

    protected fun dp(v: Int): Int = (v * resources.displayMetrics.density).toInt()

    protected fun title(text: String) {
        content.addView(TextView(this).apply {
            this.text = text
            setTextAppearance(com.google.android.material.R.style.TextAppearance_Material3_TitleLarge)
        })
    }

    protected fun body(text: String, error: Boolean = false): TextView {
        val view = TextView(this).apply {
            this.text = text
            setTextAppearance(com.google.android.material.R.style.TextAppearance_Material3_BodyMedium)
            setPadding(0, dp(8), 0, 0)
            // AppCompat's attribute: Material 1.13 no longer has it in its own R, and asking Material crashed the sheet
            if (error) setTextColor(MaterialColors.getColor(this@HexisSheet, androidx.appcompat.R.attr.colorError, 0xFFB3261E.toInt()))
        }
        content.addView(view)
        return view
    }

    protected fun button(text: String, outlined: Boolean = false, onClick: () -> Unit): MaterialButton {
        val b = if (outlined) MaterialButton(this, null, com.google.android.material.R.attr.materialButtonOutlinedStyle) else MaterialButton(this)
        b.text = text
        b.isAllCaps = false
        b.setOnClickListener { onClick() }
        val lp = LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT)
        lp.topMargin = dp(10)
        content.addView(b, lp)
        return b
    }

    private fun passwordField(): EditText {
        val field = EditText(this).apply {
            hint = getString(R.string.hexis_passkey_master_password)
            inputType = InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_VARIATION_PASSWORD
            imeOptions = EditorInfo.IME_ACTION_DONE
            // the master password is never offered to any autofill service, ours included
            importantForAutofill = View.IMPORTANT_FOR_AUTOFILL_NO
            // no setSingleLine() here: it swaps out the password dots and shows what is typed. The input type is one line.
        }
        content.addView(field, LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT).apply { topMargin = dp(14) })
        return field
    }

    protected fun reset() {
        content.removeAllViews()
    }

    protected fun onMain(block: () -> Unit) {
        if (!isDestroyed) runOnUiThread(block)
    }

    // ------------------------------------------------------------------ shared screens

    protected fun fail(message: String) {
        onMain {
            reset()
            title(getString(failedTitle))
            body(message)
            button(getString(R.string.hexis_passkey_close)) { cancel() }
        }
    }

    /** Check the app lock and the vault, unlock if needed, then `proceed()`. */
    protected fun begin() {
        worker.execute {
            val state = Bridge.state(this)
            when {
                state.appLocked -> onMain { showAppLocked() }
                !state.hasAccounts -> fail(getString(R.string.hexis_passkey_no_vault))
                !state.unlocked -> onMain { showUnlock(state) }
                else -> proceed()
            }
        }
    }

    protected fun showAppLocked() {
        reset()
        title(getString(R.string.hexis_passkey_app_locked_title))
        body(getString(R.string.hexis_passkey_app_locked_text))
        button(getString(R.string.hexis_passkey_open_app_button)) {
            val launch = packageManager.getLaunchIntentForPackage(packageName)
            if (launch != null) startActivity(launch)
            cancel()
        }
        button(getString(R.string.hexis_passkey_close), outlined = true) { cancel() }
    }

    /** Ask for the master password and open the vault with it. */
    private fun showUnlock(state: VaultState, note: String? = null) {
        reset()
        title(getString(R.string.hexis_passkey_unlock_title))
        body(getString(unlockText))
        val account = state.selected ?: state.accounts.firstOrNull()?.first
        if (state.accounts.size > 1) {
            // Which account's vault to open: the one chosen now is filled in, the others are outlined.
            state.accounts.forEach { (id, name) ->
                button(name, outlined = id != account) { showUnlock(VaultState(false, state.accounts, id, false)) }
            }
        }
        val field = passwordField()
        val error = body(note ?: "", error = true)
        error.visibility = if (note == null) View.GONE else View.VISIBLE
        lateinit var unlockButton: MaterialButton
        val submit = {
            val password = field.text.toString()
            field.setText("") // gone from the field the moment it is sent
            unlockButton.isEnabled = false
            worker.execute {
                val reply = Bridge.call(this, "unlock", JSONObject().put("accountId", account).put("password", password))
                if (reply.ok) {
                    viaPassword = true
                    proceed()
                } else {
                    onMain { showUnlock(state, reply.message) }
                }
            }
        }
        field.setOnEditorActionListener { _, id, _ ->
            if (id == EditorInfo.IME_ACTION_DONE) { submit(); true } else false
        }
        unlockButton = button(getString(R.string.hexis_passkey_unlock_button)) { submit() }
        button(getString(R.string.hexis_passkey_close), outlined = true) { cancel() }
        field.requestFocus()
    }

    /** Ask for the master password for this one request. */
    protected fun askPassword(note: String?, then: (String) -> Unit) {
        reset()
        title(getString(R.string.hexis_passkey_password_title))
        body(getString(R.string.hexis_passkey_password_text))
        val field = passwordField()
        if (note != null) body(note, error = true)
        button(getString(R.string.hexis_passkey_continue)) {
            val password = field.text.toString()
            field.setText("")
            then(password)
        }
        button(getString(R.string.hexis_passkey_close), outlined = true) { cancel() }
        field.requestFocus()
    }
}
