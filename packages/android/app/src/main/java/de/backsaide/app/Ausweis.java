package de.backsaide.app;

import java.io.IOException;
import java.net.HttpURLConnection;
import java.nio.charset.StandardCharsets;
import java.security.KeyFactory;
import java.security.MessageDigest;
import java.security.PublicKey;
import java.security.SecureRandom;
import java.security.Signature;
import java.security.interfaces.ECPublicKey;
import java.security.spec.X509EncodedKeySpec;
import java.util.Base64;
import org.json.JSONObject;

/**
 * 8.5.0: the Server-Ausweis. The server signs a random nonce with its identity key (ECDSA P-256; Ed25519 only exists from
 * Android 13, the app supports Android 8); the app keeps the key's fingerprint from pairing. A server reached under the
 * same name (redirected DNS, a foreign Wi-Fi) may have a valid certificate, but not this key.
 *
 * Before the first request with the access key, {@link #ensure} checks the identity and remembers the TLS key the real
 * server showed during that check. Every later request only connects to exactly that TLS key ({@link Pinning#open} with
 * a guard), so a swap is refused in the handshake, before anything is sent. A renewed certificate of the real server
 * fails the guard once; then the identity is checked again and the new key taken only when the signature fits.
 * Plain Java, tested on the JVM.
 */
final class Ausweis {
    private Ausweis() {}

    /** v2 (security review 8.5.0, finding 1): the signed message also names the TLS key the phone sees. */
    static final String CONTEXT = "backsAIde-Ausweis v2\n";
    /** Status for the page: the server could not show the stored identity; nothing was sent. */
    static final int OTHER_SERVER = 498;

    enum Verdict { OK, OTHER_SERVER, BAD_ANSWER, OLD_SERVER, UNREACHABLE }

    static final class Result {
        final Verdict verdict;
        /** The fingerprint of the identity (only with OK). */
        final String fingerprint;
        /** The TLS key the server showed during the check (base64url SHA-256 over SPKI). */
        final String leaf;
        Result(Verdict verdict, String fingerprint, String leaf) { this.verdict = verdict; this.fingerprint = fingerprint; this.leaf = leaf; }
    }

    /** Thrown when a server cannot show the identity a request expects. Nothing was sent. */
    static final class OtherServer extends IOException {
        OtherServer() { super("server identity does not match"); }
    }

    /** The same form as the TLS pin (43 characters base64url). */
    static boolean valid(String fp) { return Pinning.valid(fp); }

    /**
     * Is {@code answer} a signature over CONTEXT + nonce by a P-256 key with the fingerprint {@code expected}? With an
     * empty {@code expected} (first contact) any correct signature counts and its fingerprint is answered.
     */
    static Result judge(String answer, String nonce, String tls, String expected) {
        try {
            JSONObject a = new JSONObject(answer);
            if (!"ES256".equals(a.optString("alg")) || !tls.equals(a.optString("tls"))) return new Result(Verdict.BAD_ANSWER, "", "");
            PublicKey key = KeyFactory.getInstance("EC").generatePublic(new X509EncodedKeySpec(Base64.getDecoder().decode(a.getString("key"))));
            if (!(key instanceof ECPublicKey) || ((ECPublicKey) key).getParams().getCurve().getField().getFieldSize() != 256) return new Result(Verdict.BAD_ANSWER, "", "");
            Signature s = Signature.getInstance("SHA256withECDSA");
            s.initVerify(key);
            s.update((CONTEXT + nonce + "\n" + tls).getBytes(StandardCharsets.UTF_8));
            if (!s.verify(Base64.getDecoder().decode(a.getString("sig")))) return new Result(Verdict.BAD_ANSWER, "", "");
            String fp = Pinning.pinOf(key);
            if (!expected.isEmpty() && !MessageDigest.isEqual(fp.getBytes(StandardCharsets.US_ASCII), expected.getBytes(StandardCharsets.US_ASCII))) return new Result(Verdict.OTHER_SERVER, "", "");
            return new Result(Verdict.OK, fp, "");
        } catch (Exception e) {
            return new Result(Verdict.BAD_ANSWER, "", "");
        }
    }

    /** Stands in for the TLS key over plain http (tests only; the app itself always uses https). */
    static final String NO_TLS = "-------------------------------------------";

    /** The TLS key the server shows: a request without any secret (the health check) that only records it. */
    static String leafOf(String server, String pin) throws IOException {
        if (pin != null && !pin.isEmpty()) return pin;
        if (!server.startsWith("https://")) return NO_TLS;
        String[] seen = new String[1];
        HttpURLConnection h = Pinning.open(server + "/v2/health", "", null, seen);
        try {
            h.setConnectTimeout(10_000);
            h.setReadTimeout(20_000);
            h.setInstanceFollowRedirects(false);
            h.getResponseCode();
        } finally {
            h.disconnect();
        }
        if (seen[0] == null) throw new IOException("no certificate");
        return seen[0];
    }

    /**
     * Asks the server to sign a fresh nonce together with the TLS key this phone sees, over a connection that accepts only
     * that key (security review 8.5.0, finding 1: a server under the same name that passes the question on to the real one
     * gets a refusal, 409, or an answer that fits no connection of the phone). Sends nothing secret. Never throws.
     */
    static Result check(String server, String pin, String expected) {
        byte[] raw = new byte[24];
        new SecureRandom().nextBytes(raw);
        String nonce = Base64.getUrlEncoder().withoutPadding().encodeToString(raw);
        HttpURLConnection h = null;
        try {
            String leaf = leafOf(server, pin);
            boolean pinned = pin != null && !pin.isEmpty();
            h = Pinning.open(server + "/v2/ausweis?nonce=" + nonce + "&tls=" + leaf, pin, pinned || leaf.equals(NO_TLS) ? null : leaf, null);
            h.setConnectTimeout(10_000);
            h.setReadTimeout(20_000);
            h.setUseCaches(false);
            h.setInstanceFollowRedirects(false);
            int code = h.getResponseCode();
            if (code == 409) return new Result(Verdict.OTHER_SERVER, "", "");
            if (isOldServer(code)) return new Result(Verdict.OLD_SERVER, "", leaf);
            // A proxy's error page is no verdict; only a valid other identity is (review 8.5.0, finding 8).
            if (code != 200) {
                log("identity check: HTTP " + code);
                return new Result(code == 400 ? Verdict.BAD_ANSWER : Verdict.UNREACHABLE, "", "");
            }
            Result r = judge(new String(Net.readAll(h.getInputStream(), 16384), StandardCharsets.UTF_8), nonce, leaf, expected == null ? "" : expected);
            return r.verdict == Verdict.OK ? new Result(Verdict.OK, r.fingerprint, leaf) : r;
        } catch (Exception e) {
            // 8.7.0: the reason goes to the Android log (class and message of the whole cause chain, nothing secret).
            log("identity check failed: " + describe(e));
            // A pinned TLS key that changed in between is another server or a renewal: the next request asks again.
            return new Result(Pinning.isKeyChanged(e) ? Verdict.UNREACHABLE : pin != null && !pin.isEmpty() && Pinning.isCertProblem(e) ? Verdict.OTHER_SERVER : Verdict.UNREACHABLE, "", "");
        } finally {
            if (h != null) h.disconnect();
        }
    }

    /**
     * 8.7.0: class and message of an exception and its causes, for the Android log. Query strings (the nonce) and every
     * long run of key-like characters (keys, tokens, device secrets, nonces, fingerprints) are cut out, control characters
     * become spaces, at most 5 causes and 600 characters.
     */
    static String describe(Throwable e) {
        StringBuilder b = new StringBuilder();
        int depth = 0;
        for (Throwable t = e; t != null && depth < 5; t = t.getCause() == t ? null : t.getCause(), depth++) {
            if (depth > 0) b.append(" <- ");
            b.append(t.getClass().getName());
            String m = t.getMessage();
            if (m != null && !m.isEmpty()) b.append(": ").append(clean(m));
        }
        return b.length() > 600 ? b.substring(0, 600) + "..." : b.toString();
    }

    private static String clean(String m) {
        return m.replaceAll("\\?[^\\s\"']*", "?[...]")
                .replaceAll("[A-Za-z0-9_+/=\\-]{20,}", "[...]")
                .replaceAll("\\p{Cntrl}", " ");
    }

    /** Android log, tag BSA (adb logcat -s BSA); silent where there is no Android (the JVM tests). */
    private static void log(String msg) {
        try {
            android.util.Log.w("BSA", msg);
        } catch (Throwable ignored) {
            // no Android log here
        }
    }

    /** 8.5.1: a server before 8.5.0 answers an unknown /v2 path with 401 (8.3.0 on the Pi), not 404. */
    static boolean isOldServer(int code) {
        return code == 404 || code == 401;
    }

    private static String cServer = "", cFp = "", cLeaf = "";

    /**
     * The TLS key every request to {@code c.server} must show, after a check of the identity when none is known yet.
     * Throws {@link OtherServer} when the server cannot show the identity, IOException when it is out of reach.
     */
    static String ensure(Net.Cfg c) throws IOException {
        synchronized (Ausweis.class) {
            if (cServer.equals(c.server) && cFp.equals(c.ausweis) && !cLeaf.isEmpty()) return cLeaf;
        }
        Result r = check(c.server, c.pin, c.ausweis);
        if (r.verdict == Verdict.UNREACHABLE) throw new IOException("server not reachable");
        if (r.verdict != Verdict.OK || r.leaf.isEmpty()) throw new OtherServer();
        synchronized (Ausweis.class) {
            cServer = c.server;
            cFp = c.ausweis;
            cLeaf = r.leaf;
        }
        return r.leaf;
    }

    /** After the TLS key changed (renewal, or somebody else): the next request checks the identity again. */
    static synchronized void forget() {
        cServer = "";
        cFp = "";
        cLeaf = "";
    }
}
