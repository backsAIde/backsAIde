package de.backsaide.app;

import android.annotation.TargetApi;
import android.os.Build;
import android.security.keystore.KeyGenParameterSpec;
import android.security.keystore.KeyProperties;
import java.nio.charset.StandardCharsets;
import java.security.KeyPair;
import java.security.KeyPairGenerator;
import java.security.PrivateKey;
import java.security.Signature;
import java.security.spec.ECGenParameterSpec;
import java.util.Base64;

/**
 * 8.6.0: the phone's screen lock instead of the authenticator code when Claude starts on the person's computer (server
 * side: packages/server/src/finger.ts).
 *
 * An EC P-256 key in the Android Keystore that signs only right after the person unlocked it for that very use (finger,
 * face or the phone's PIN/pattern/password: {@code setUserAuthenticationParameters(0, BIOMETRIC_STRONG |
 * DEVICE_CREDENTIAL)}). The private key never leaves the Keystore; the page never sees it, it only learns "signed" or
 * why not. Only Android 11 (API 30) and newer: before that, a per-use key unlocked by the device credential through
 * {@code BiometricPrompt} is not possible (CryptoObject with DEVICE_CREDENTIAL needs API 30), and the app keeps asking
 * for the authenticator code there.
 *
 * Note (developer.android.com, KeyGenParameterSpec.Builder): with AUTH_DEVICE_CREDENTIAL allowed, enrolling a new
 * fingerprint does not invalidate the key; the key is invalidated when the screen lock is removed or reset. Someone who
 * knows the phone's PIN can therefore use it; that is the owner's decision ("Finger, sonst Gesicht/PIN").
 */
final class FingerKey {
    static final String ALIAS = "bsa-finger";
    /** Must match MESSAGE_PREFIX in finger.ts. */
    static final String PREFIX = "backsAIde-finger-v1\n";

    private FingerKey() { }

    /** The outcome of one signing: the signature (base64 DER) or a short error code for the page. */
    static final class Result {
        final String signature;
        final String error;
        private Result(String signature, String error) { this.signature = signature; this.error = error; }
        static Result ok(String signature) { return new Result(signature, null); }
        static Result error(String code) { return new Result(null, code); }
    }

    /** A challenge exactly as the server makes it for this purpose; nothing else is ever signed. */
    static boolean validChallenge(String challenge, String purpose) {
        return "rechner".equals(purpose) && challenge != null && challenge.matches("v1\\.rechner\\.[A-Za-z0-9_-]{43}");
    }

    /** The bytes the key signs: the fixed prefix and the challenge (domain separation, see finger.ts). */
    static byte[] message(String challenge) {
        return (PREFIX + challenge).getBytes(StandardCharsets.UTF_8);
    }

    /** Android 11 or newer. */
    static boolean platformSupported() {
        return Build.VERSION.SDK_INT >= 30;
    }

    static boolean hasKey() {
        if (!platformSupported()) return false;
        try {
            return KeystoreSealer.ks().containsAlias(ALIAS);
        } catch (Exception e) {
            return false;
        }
    }

    static void delete() {
        try {
            KeystoreSealer.ks().deleteEntry(ALIAS);
        } catch (Exception e) {
            android.util.Log.w("BSA", "finger key delete failed: " + e);
        }
    }

    /** Makes a new key (an earlier one goes) and answers its public key as base64 SPKI DER. Throws without a screen lock. */
    @TargetApi(30)
    static String create() throws Exception {
        delete();
        KeyPairGenerator g = KeyPairGenerator.getInstance(KeyProperties.KEY_ALGORITHM_EC, "AndroidKeyStore");
        g.initialize(new KeyGenParameterSpec.Builder(ALIAS, KeyProperties.PURPOSE_SIGN)
                .setAlgorithmParameterSpec(new ECGenParameterSpec("secp256r1"))
                .setDigests(KeyProperties.DIGEST_SHA256)
                .setUserAuthenticationRequired(true)
                // 0: the person must unlock the key for every single signature.
                .setUserAuthenticationParameters(0, KeyProperties.AUTH_BIOMETRIC_STRONG | KeyProperties.AUTH_DEVICE_CREDENTIAL)
                // Security review 8.6.0: the key also refuses to sign while the phone is locked (API 28+).
                .setUnlockedDeviceRequired(true)
                .build());
        KeyPair kp = g.generateKeyPair();
        return Base64.getEncoder().encodeToString(kp.getPublic().getEncoded());
    }

    /**
     * A signer bound to the key, to be unlocked by the system prompt. Throws
     * {@link android.security.keystore.KeyPermanentlyInvalidatedException} when the screen lock was removed or reset.
     */
    static Signature signer() throws Exception {
        PrivateKey k = (PrivateKey) KeystoreSealer.ks().getKey(ALIAS, null);
        if (k == null) throw new IllegalStateException("no finger key");
        Signature s = Signature.getInstance("SHA256withECDSA");
        s.initSign(k);
        return s;
    }

    /** Signs with a signer the prompt unlocked. */
    static String sign(Signature unlocked, String challenge) throws Exception {
        unlocked.update(message(challenge));
        return Base64.getEncoder().encodeToString(unlocked.sign());
    }
}
