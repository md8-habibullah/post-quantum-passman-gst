// Hexis: the device secret behind an account PIN, kept in the Android Keystore.
//
// UNVERIFIED: written without an Android device, modelled on ClipboardPlugin.kt and the Android Keystore documentation. It has
// never been run on a phone. Whether it was only compiled is in ai-docs/CHANGELOG_AND_STATE.md.
//
// What it is for (ai-docs/ARCHITECTURE.md §5.2, decision D70): a PIN that opens an account after Hexis was closed seals the vault
// key under the PIN AND a random 32-byte secret. The core makes that secret and hands it here to be kept. The files hold the vault
// key sealed under both, so the files alone, or the files and the PIN, open nothing: the secret is only here.
//
// How it is kept: one AES-256-GCM key per account in the Android Keystore (alias "hexis.pinstart.<id>"). The key never leaves the
// Keystore (it is not exportable) and is usable only while the phone is unlocked (setUnlockedDeviceRequired). It asks for no
// fingerprint: the PIN is the person's part. It is hardware backed where the phone has the hardware (StrongBox when there is
// one, else the trusted environment). The secret is encrypted with that key, bound to the account id as associated data, and
// the sealed bytes (IV then ciphertext) sit in a private preferences file. That file is useless anywhere else: without the Keystore
// key it opens nothing, and the app turns Android's backup off. Deleting the account's key destroys the secret for good.
//
// Commands (called from src-tauri/src/keystore_android.rs, which registers this plugin as "hexis-keystore" with
// `api.register_android_plugin("dev.habibullah.hexis.keystore", "KeystorePlugin")`; scripts/android_patch_manifest.py copies this
// file into the generated project, like ClipboardPlugin.kt):
//   available()        -> { available: Boolean }   the Keystore can be used on this phone
//   store({id, secret}) -> ()                       keep `secret` (base64, 32 bytes) for the account, replacing an earlier one
//   load({id})         -> { secret?: String }       the secret, or no `secret` field when none is kept
//   remove({id})       -> ()                        forget it and delete the account's key; having none is not an error
//
// Every failure is a fixed sentence. Nothing from an exception goes back: the core only needs to know that it did not work, and
// then the PIN works as it did before D70 and the master password opens everything.

package dev.habibullah.hexis.keystore

import android.app.Activity
import android.content.Context
import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyProperties
import android.security.keystore.StrongBoxUnavailableException
import android.util.Base64
import app.tauri.annotation.Command
import app.tauri.annotation.InvokeArg
import app.tauri.annotation.TauriPlugin
import app.tauri.plugin.Invoke
import app.tauri.plugin.JSObject
import app.tauri.plugin.Plugin
import java.security.KeyStore
import javax.crypto.Cipher
import javax.crypto.KeyGenerator
import javax.crypto.SecretKey
import javax.crypto.spec.GCMParameterSpec

@InvokeArg
class StoreArgs {
    var id: String = ""
    var secret: String = ""
}

@InvokeArg
class IdArgs {
    var id: String = ""
}

@TauriPlugin
class KeystorePlugin(private val activity: Activity) : Plugin(activity) {

    private companion object {
        const val PROVIDER = "AndroidKeyStore"
        const val PREFS = "hexis_pin_start"
        const val SECRET_BYTES = 32
        const val IV_BYTES = 12
        const val TAG_BITS = 128
        const val FAILED = "The key store could not be used."
    }

    private fun prefs() = activity.getSharedPreferences(PREFS, Context.MODE_PRIVATE)

    private fun alias(id: String) = "hexis.pinstart.$id"

    /** Account ids are UUIDs made by the core. Anything else is refused before it becomes a Keystore alias. */
    private fun validId(id: String): Boolean =
        id.isNotEmpty() && id.length <= 64 && id.all { it in 'a'..'z' || it in 'A'..'Z' || it in '0'..'9' || it == '-' }

    private fun keyStore(): KeyStore = KeyStore.getInstance(PROVIDER).apply { load(null) }

    private fun newKey(alias: String, strongBox: Boolean): SecretKey {
        val spec = KeyGenParameterSpec.Builder(alias, KeyProperties.PURPOSE_ENCRYPT or KeyProperties.PURPOSE_DECRYPT)
            .setKeySize(256)
            .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
            .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
            .setRandomizedEncryptionRequired(true)
            .setUnlockedDeviceRequired(true) // API 28, the app's minimum
            .setIsStrongBoxBacked(strongBox) // API 28
            .build()
        val generator = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, PROVIDER)
        generator.init(spec)
        return generator.generateKey()
    }

    /** A fresh key for the account: StrongBox where the phone has it, the trusted environment otherwise. */
    private fun freshKey(id: String): SecretKey {
        val ks = keyStore()
        val alias = alias(id)
        if (ks.containsAlias(alias)) ks.deleteEntry(alias)
        return try {
            newKey(alias, true)
        } catch (e: StrongBoxUnavailableException) {
            newKey(alias, false)
        }
    }

    @Command
    fun available(invoke: Invoke) {
        try {
            keyStore()
            invoke.resolve(JSObject().put("available", true))
        } catch (e: Exception) {
            invoke.resolve(JSObject().put("available", false))
        }
    }

    @Command
    fun store(invoke: Invoke) {
        val args = invoke.parseArgs(StoreArgs::class.java)
        var secret: ByteArray? = null
        try {
            if (!validId(args.id)) throw IllegalArgumentException()
            secret = Base64.decode(args.secret, Base64.NO_WRAP)
            if (secret.size != SECRET_BYTES) throw IllegalArgumentException()
            val key = freshKey(args.id)
            val cipher = Cipher.getInstance("AES/GCM/NoPadding")
            cipher.init(Cipher.ENCRYPT_MODE, key)
            cipher.updateAAD(args.id.toByteArray(Charsets.UTF_8)) // bound to the account
            val sealed = cipher.iv + cipher.doFinal(secret)
            // commit(), not apply(): the secret is not kept until this has been written
            if (!prefs().edit().putString(args.id, Base64.encodeToString(sealed, Base64.NO_WRAP)).commit()) {
                throw IllegalStateException()
            }
            invoke.resolve()
        } catch (e: Exception) {
            // Do not leave a key with nothing sealed under it, or the other way round.
            try { forget(args.id) } catch (_: Exception) {}
            invoke.reject(FAILED)
        } finally {
            secret?.fill(0)
        }
    }

    @Command
    fun load(invoke: Invoke) {
        val args = invoke.parseArgs(IdArgs::class.java)
        var plain: ByteArray? = null
        try {
            if (!validId(args.id)) throw IllegalArgumentException()
            val stored = prefs().getString(args.id, null)
            if (stored == null) {
                invoke.resolve(JSObject()) // none kept: no `secret` field
                return
            }
            val sealed = Base64.decode(stored, Base64.NO_WRAP)
            if (sealed.size <= IV_BYTES) throw IllegalStateException()
            val key = keyStore().getKey(alias(args.id), null) as? SecretKey ?: throw IllegalStateException()
            val cipher = Cipher.getInstance("AES/GCM/NoPadding")
            cipher.init(Cipher.DECRYPT_MODE, key, GCMParameterSpec(TAG_BITS, sealed, 0, IV_BYTES))
            cipher.updateAAD(args.id.toByteArray(Charsets.UTF_8))
            plain = cipher.doFinal(sealed, IV_BYTES, sealed.size - IV_BYTES)
            if (plain.size != SECRET_BYTES) throw IllegalStateException()
            invoke.resolve(JSObject().put("secret", Base64.encodeToString(plain, Base64.NO_WRAP)))
        } catch (e: Exception) {
            // The phone is locked, the key was removed (a new screen lock, a reset), or the entry is damaged: the core
            // treats all of them the same way and falls back to the master password.
            invoke.reject(FAILED)
        } finally {
            plain?.fill(0)
        }
    }

    @Command
    fun remove(invoke: Invoke) {
        val args = invoke.parseArgs(IdArgs::class.java)
        try {
            if (!validId(args.id)) throw IllegalArgumentException()
            forget(args.id)
            invoke.resolve()
        } catch (e: Exception) {
            invoke.reject(FAILED)
        }
    }

    private fun forget(id: String) {
        if (!validId(id)) return
        prefs().edit().remove(id).commit()
        val ks = keyStore()
        if (ks.containsAlias(alias(id))) ks.deleteEntry(alias(id))
    }
}
