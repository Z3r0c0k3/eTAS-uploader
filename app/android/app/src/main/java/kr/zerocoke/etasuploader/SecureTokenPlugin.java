package kr.zerocoke.etasuploader;

import android.content.Context;
import android.content.SharedPreferences;
import android.security.keystore.KeyGenParameterSpec;
import android.security.keystore.KeyProperties;
import android.util.Base64;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.io.IOException;
import java.nio.ByteBuffer;
import java.nio.charset.StandardCharsets;
import java.security.KeyStore;
import javax.crypto.Cipher;
import javax.crypto.KeyGenerator;
import javax.crypto.SecretKey;
import javax.crypto.spec.GCMParameterSpec;

@CapacitorPlugin(name = "SecureToken")
public class SecureTokenPlugin extends Plugin {
    private static final String KEY_ALIAS = "etas_device_token_v1";
    private static final String PREFERENCES = "etas_secure_storage";
    private static final String TOKEN = "device_token";

    @PluginMethod
    public void get(PluginCall call) {
        try {
            JSObject result = new JSObject();
            result.put("value", readToken(getContext()));
            call.resolve(result);
        } catch (Exception error) {
            call.reject("보안 저장소에서 기기 인증을 읽을 수 없습니다", "SECURE_TOKEN_READ_FAILED", error);
        }
    }

    @PluginMethod
    public void set(PluginCall call) {
        String value = call.getString("value");
        if (value == null || value.isEmpty()) {
            call.reject("저장할 기기 인증 값이 없습니다", "SECURE_TOKEN_REQUIRED");
            return;
        }
        try {
            saveToken(getContext(), value);
            call.resolve();
        } catch (Exception error) {
            call.reject("기기 인증을 Android Keystore로 보호할 수 없습니다", "SECURE_TOKEN_WRITE_FAILED", error);
        }
    }

    @PluginMethod
    public void remove(PluginCall call) {
        if (clearToken(getContext())) call.resolve();
        else call.reject("기기 인증을 삭제할 수 없습니다", "SECURE_TOKEN_DELETE_FAILED");
    }

    static void saveToken(Context context, String value) throws Exception {
        synchronized (ResultNotifications.class) {
            String previous;
            try {
                previous = readToken(context);
            } catch (Exception unavailable) {
                previous = "";
            }
            // Ordinary settings saves rewrite this same token. Only a new login changes ownership.
            if (value.equals(previous)) return;
            String encrypted = encrypt(value);
            ResultNotifications.reset(context);
            if (!preferences(context).edit().putString(TOKEN, encrypted).commit()) {
                throw new IOException("Credential write failed");
            }
        }
    }

    static boolean clearToken(Context context) {
        synchronized (ResultNotifications.class) {
            boolean removed = preferences(context).edit().remove(TOKEN).commit();
            ResultNotifications.reset(context);
            return removed;
        }
    }

    private static SharedPreferences preferences(Context context) {
        return context.getSharedPreferences(PREFERENCES, Context.MODE_PRIVATE);
    }

    static String readToken(Context context) throws Exception {
        String encoded = preferences(context).getString(TOKEN, "");
        return encoded.isEmpty() ? "" : decrypt(encoded);
    }

    private static String encrypt(String value) throws Exception {
        Cipher cipher = Cipher.getInstance("AES/GCM/NoPadding");
        cipher.init(Cipher.ENCRYPT_MODE, key());
        byte[] encrypted = cipher.doFinal(value.getBytes(StandardCharsets.UTF_8));
        byte[] iv = cipher.getIV();
        ByteBuffer packed = ByteBuffer.allocate(4 + iv.length + encrypted.length);
        packed.putInt(iv.length).put(iv).put(encrypted);
        return Base64.encodeToString(packed.array(), Base64.NO_WRAP);
    }

    private static String decrypt(String encoded) throws Exception {
        ByteBuffer packed = ByteBuffer.wrap(Base64.decode(encoded, Base64.NO_WRAP));
        int ivLength = packed.getInt();
        if (ivLength < 12 || ivLength > 32 || packed.remaining() <= ivLength) {
            throw new IllegalArgumentException("보안 저장소 데이터가 올바르지 않습니다");
        }
        byte[] iv = new byte[ivLength];
        packed.get(iv);
        byte[] encrypted = new byte[packed.remaining()];
        packed.get(encrypted);
        Cipher cipher = Cipher.getInstance("AES/GCM/NoPadding");
        cipher.init(Cipher.DECRYPT_MODE, key(), new GCMParameterSpec(128, iv));
        return new String(cipher.doFinal(encrypted), StandardCharsets.UTF_8);
    }

    private static SecretKey key() throws Exception {
        KeyStore keyStore = KeyStore.getInstance("AndroidKeyStore");
        keyStore.load(null);
        KeyStore.Entry existing = keyStore.getEntry(KEY_ALIAS, null);
        if (existing instanceof KeyStore.SecretKeyEntry) {
            return ((KeyStore.SecretKeyEntry) existing).getSecretKey();
        }
        KeyGenerator generator = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, "AndroidKeyStore");
        generator.init(new KeyGenParameterSpec.Builder(
            KEY_ALIAS,
            KeyProperties.PURPOSE_ENCRYPT | KeyProperties.PURPOSE_DECRYPT
        ).setBlockModes(KeyProperties.BLOCK_MODE_GCM)
         .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
         .setRandomizedEncryptionRequired(true)
         .build());
        return generator.generateKey();
    }
}
