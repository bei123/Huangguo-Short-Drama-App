package uts.sdk.modules.hgEdge

import android.content.Context
import android.content.SharedPreferences
import android.os.Build
import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyProperties
import android.util.Base64
import java.security.KeyStore
import javax.crypto.Cipher
import javax.crypto.KeyGenerator
import javax.crypto.SecretKey
import javax.crypto.spec.GCMParameterSpec

/**
 * 登录令牌等敏感字符串：Android Keystore AES-GCM 加密后写入私有 SharedPreferences。
 * API 23 以下没有 Keystore AES，退回应用私有明文存储，避免老机器无法登录。
 * 读取失败与数据不存在必须分开：缺失返回空串，解密/Keystore 异常向上抛出。
 */
object SecureStore {
    private const val PREF = "hg_secure_store"
    private const val ALIAS = "hg_session_aes"
    private const val GCM_TAG_BITS = 128

    class SecureStoreException(message: String, cause: Throwable? = null) : Exception(message, cause)

    fun get(context: Context, key: String): String {
        val raw = prefs(context).getString(key, "") ?: ""
        if (raw.isEmpty()) {
            return ""
        }
        if (!raw.startsWith("v1:")) {
            return raw
        }
        return try {
            decrypt(raw.substring(3))
        } catch (e: Exception) {
            throw SecureStoreException("secure store read failed", e)
        }
    }

    fun set(context: Context, key: String, value: String) {
        setPair(context, key, value, null, null)
    }

    /** 同一 Editor 提交两项，避免进程在两次写入之间被杀后出现 Token 与用户信息不一致。 */
    fun setPair(context: Context, key1: String, value1: String, key2: String?, value2: String?) {
        val editor = prefs(context).edit()
        putEncrypted(editor, key1, value1)
        if (key2 != null && value2 != null) {
            putEncrypted(editor, key2, value2)
        }
        if (!editor.commit()) {
            throw SecureStoreException("secure store write failed")
        }
    }

    private fun putEncrypted(editor: SharedPreferences.Editor, key: String, value: String) {
        if (value.isEmpty()) {
            editor.remove(key)
        } else if (Build.VERSION.SDK_INT >= 23) {
            editor.putString(key, "v1:" + encrypt(value))
        } else {
            editor.putString(key, value)
        }
    }

    fun remove(context: Context, key: String) {
        if (!prefs(context).edit().remove(key).commit()) {
            throw SecureStoreException("secure store remove failed")
        }
    }

    private fun prefs(context: Context): SharedPreferences {
        return context.applicationContext.getSharedPreferences(PREF, Context.MODE_PRIVATE)
    }

    private fun encrypt(plain: String): String {
        val cipher = Cipher.getInstance("AES/GCM/NoPadding")
        cipher.init(Cipher.ENCRYPT_MODE, secretKey())
        val iv = cipher.iv
        val encrypted = cipher.doFinal(plain.toByteArray(Charsets.UTF_8))
        val packed = ByteArray(iv.size + encrypted.size)
        System.arraycopy(iv, 0, packed, 0, iv.size)
        System.arraycopy(encrypted, 0, packed, iv.size, encrypted.size)
        return Base64.encodeToString(packed, Base64.NO_WRAP)
    }

    private fun decrypt(payload: String): String {
        val packed = Base64.decode(payload, Base64.NO_WRAP)
        if (packed.size <= 12) {
            throw SecureStoreException("secure store payload invalid")
        }
        val iv = packed.copyOfRange(0, 12)
        val encrypted = packed.copyOfRange(12, packed.size)
        val cipher = Cipher.getInstance("AES/GCM/NoPadding")
        cipher.init(Cipher.DECRYPT_MODE, secretKey(), GCMParameterSpec(GCM_TAG_BITS, iv))
        return String(cipher.doFinal(encrypted), Charsets.UTF_8)
    }

    private fun secretKey(): SecretKey {
        val store = KeyStore.getInstance("AndroidKeyStore")
        store.load(null)
        val existing = store.getEntry(ALIAS, null) as? KeyStore.SecretKeyEntry
        if (existing != null) {
            return existing.secretKey
        }
        val generator = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, "AndroidKeyStore")
        generator.init(
            KeyGenParameterSpec.Builder(
                ALIAS,
                KeyProperties.PURPOSE_ENCRYPT or KeyProperties.PURPOSE_DECRYPT
            )
                .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
                .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
                .build()
        )
        return generator.generateKey()
    }
}
