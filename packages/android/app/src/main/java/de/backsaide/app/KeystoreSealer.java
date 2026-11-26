package de.backsaide.app;

import android.security.keystore.KeyGenParameterSpec;
import android.security.keystore.KeyProperties;
import java.nio.charset.StandardCharsets;
import java.security.KeyStore;
import javax.crypto.Cipher;
import javax.crypto.KeyGenerator;
import javax.crypto.Mac;
import javax.crypto.SecretKey;
import javax.crypto.spec.GCMParameterSpec;

/**
 * The keys of the app's offline store in the Android Keystore: AES-256-GCM for the contents (the same key as the
 * stored sign-in since 2.x) and HMAC-SHA-256 for file names. Both are made inside the Keystore and can never be read
 * out; without this app on this phone the files cannot be opened. Signing out deletes both keys.
 * Block format: nonce length (1 byte), nonce, ciphertext with tag.
 */
final class KeystoreSealer implements Sealer {
    static final String AES = "backsaide-local-v1";
    static final String HMAC = "backsaide-names-v1";
    /**
     * The key of the installation identity (device id and proof, 6.4): kept across sign-outs, so the server sees
     * this phone as one device whoever signs in (review 6.3b, M1). It seals nothing else.
     */
    static final String DEVICE = "backsaide-device-v1";

    private final String aesAlias;

    KeystoreSealer() { this(AES); }

    KeystoreSealer(String aesAlias) { this.aesAlias = aesAlias; }

    private static KeyStore ks() throws Exception {
        KeyStore ks = KeyStore.getInstance("AndroidKeyStore");
        ks.load(null);
        return ks;
    }

    private static synchronized SecretKey aes(String alias) throws Exception {
        KeyStore ks = ks();
        if (!ks.containsAlias(alias)) {
            KeyGenerator g = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, "AndroidKeyStore");
            g.init(new KeyGenParameterSpec.Builder(alias, KeyProperties.PURPOSE_ENCRYPT | KeyProperties.PURPOSE_DECRYPT)
                    .setBlockModes(KeyProperties.BLOCK_MODE_GCM).setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
                    .setKeySize(256).build());
            g.generateKey();
        }
        return (SecretKey) ks.getKey(alias, null);
    }

    private static synchronized SecretKey hmac() throws Exception {
        KeyStore ks = ks();
        if (!ks.containsAlias(HMAC)) {
            KeyGenerator g = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_HMAC_SHA256, "AndroidKeyStore");
            g.init(new KeyGenParameterSpec.Builder(HMAC, KeyProperties.PURPOSE_SIGN).build());
            g.generateKey();
        }
        return (SecretKey) ks.getKey(HMAC, null);
    }

    @Override
    public byte[] seal(byte[] plain, byte[] aad) throws Exception {
        Cipher c = Cipher.getInstance("AES/GCM/NoPadding");
        c.init(Cipher.ENCRYPT_MODE, aes(aesAlias));
        if (aad != null) c.updateAAD(aad);
        byte[] iv = c.getIV(), ct = c.doFinal(plain);
        byte[] out = new byte[1 + iv.length + ct.length];
        out[0] = (byte) iv.length;
        System.arraycopy(iv, 0, out, 1, iv.length);
        System.arraycopy(ct, 0, out, 1 + iv.length, ct.length);
        return out;
    }

    @Override
    public byte[] open(byte[] sealed, byte[] aad) throws Exception {
        int il = sealed[0] & 255;
        Cipher c = Cipher.getInstance("AES/GCM/NoPadding");
        c.init(Cipher.DECRYPT_MODE, aes(aesAlias), new GCMParameterSpec(128, sealed, 1, il));
        if (aad != null) c.updateAAD(aad);
        return c.doFinal(sealed, 1 + il, sealed.length - 1 - il);
    }

    @Override
    public String name(String plain) throws Exception {
        Mac m = Mac.getInstance("HmacSHA256");
        m.init(hmac());
        byte[] d = m.doFinal(plain.getBytes(StandardCharsets.UTF_8));
        StringBuilder sb = new StringBuilder();
        for (byte b : d) sb.append(String.format("%02x", b & 255));
        return sb.toString();
    }

    /** Sign-out: both keys go, so nothing left on the phone can be opened again (the installation identity stays). */
    static void deleteKeys() {
        try {
            KeyStore ks = ks();
            ks.deleteEntry(AES);
            ks.deleteEntry(HMAC);
        } catch (Exception e) {
            android.util.Log.w("BSA", "key delete failed: " + e);
        }
    }
}
