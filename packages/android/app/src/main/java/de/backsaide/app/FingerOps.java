package de.backsaide.app;

import java.security.Signature;
import java.util.concurrent.atomic.AtomicBoolean;
import org.json.JSONObject;

/**
 * 8.6.0: the bridge operations for the screen-lock key ({@link FingerKey}); the page asks, only this side talks to the
 * server's {@code /v3/me/finger} paths ({@link Net#requestOwn}) and to the Keystore. The page gets statuses and, for a
 * proof, the server's challenge with the signature; it can never make the key sign anything it chose itself: the
 * challenge is fetched here and must look exactly like the server's ({@link FingerKey#validChallenge}).
 *
 * Answers: {@code fingerInfo} {supported, local, available, enrolled, ready}; the others {status, error?}.
 */
final class FingerOps {
    interface Requester { Net.Resp send(String method, String path, String body); }

    /** The Keystore side (replaced in JVM tests). */
    interface Keys {
        boolean supported();
        boolean has();
        String create() throws Exception;
        void delete();
        Signature signer() throws Exception;
    }

    static final Keys PLATFORM = new Keys() {
        @Override public boolean supported() { return FingerKey.platformSupported(); }
        @Override public boolean has() { return FingerKey.hasKey(); }
        @Override public String create() throws Exception { return FingerKey.create(); }
        @Override public void delete() { FingerKey.delete(); }
        @Override public Signature signer() throws Exception { return FingerKey.signer(); }
    };

    private final Requester net;
    private final Bridge.Host host;
    private final Keys keys;
    /** One system prompt at a time. */
    private final AtomicBoolean prompting = new AtomicBoolean(false);

    FingerOps(Requester net, Bridge.Host host) {
        this(net, host, PLATFORM);
    }

    FingerOps(Requester net, Bridge.Host host, Keys keys) {
        this.net = net;
        this.host = host;
        this.keys = keys;
    }

    private boolean supported() {
        return keys.supported() && host.lockPossible();
    }

    private static JSONObject status(int code, String error) throws Exception {
        JSONObject r = new JSONObject().put("status", code);
        return error == null ? r : r.put("error", error);
    }

    /** Can this phone do it, does it hold a key, and does the server know it (a server before 8.6.0 answers 404)? */
    JSONObject info() throws Exception {
        boolean available = false;
        boolean enrolled = false;
        Net.Resp r = net.send("GET", "/v3/me/finger", null);
        if (r.code == 200) {
            try {
                JSONObject o = new JSONObject(r.body);
                available = o.optBoolean("available", false);
                enrolled = o.optBoolean("enrolled", false);
            } catch (Exception e) {
                // an answer we do not understand: not available
            }
        }
        boolean supported = supported();
        boolean local = keys.has();
        return new JSONObject().put("supported", supported).put("local", local).put("available", available).put("enrolled", enrolled)
                .put("ready", supported && local && available && enrolled);
    }

    /**
     * Makes a new key and registers its public key with one fresh authenticator code. On any refusal the new key goes
     * again (no key on the phone the server does not know). The server's error code is passed on.
     */
    JSONObject enrol(String code) throws Exception {
        if (!supported()) return status(409, "unsupported");
        String clean = code == null ? "" : code.replaceAll("\\s", "");
        if (!clean.matches("\\d{6}")) return status(400, "code_required");
        String pub;
        try {
            pub = keys.create();
        } catch (Exception e) {
            return status(409, "no_lock");
        }
        Net.Resp r = net.send("POST", "/v3/me/finger", new JSONObject().put("publicKey", pub).put("code", clean).toString());
        if (r.code == 200) return status(200, null);
        keys.delete();
        return status(r.code, errorOf(r.body));
    }

    /** Fetches a challenge, lets the person unlock the key and signs it: {status 200, challenge, signature} or why not. */
    JSONObject proof(String purpose) throws Exception {
        if (!"rechner".equals(purpose)) return status(400, "purpose");
        if (!supported() || !keys.has()) return status(409, "not_enrolled");
        Net.Resp r = net.send("POST", "/v3/me/finger/challenge", new JSONObject().put("purpose", purpose).toString());
        if (r.code != 200) return status(r.code, errorOf(r.body));
        String challenge;
        try {
            challenge = new JSONObject(r.body).optString("challenge", "");
        } catch (Exception e) {
            challenge = "";
        }
        if (!FingerKey.validChallenge(challenge, purpose)) return status(502, "challenge");
        Signature signer;
        try {
            signer = keys.signer();
        } catch (Exception e) {
            // The screen lock was removed or reset: the key can never sign again. It goes here and on the server.
            if ("KeyPermanentlyInvalidatedException".equals(e.getClass().getSimpleName())) {
                forget();
                return status(410, "invalidated");
            }
            return status(500, "key");
        }
        if (!prompting.compareAndSet(false, true)) return status(409, "busy");
        try {
            FingerKey.Result res = host.fingerPrompt(signer, challenge);
            if (res == null || res.signature == null) return status(401, res == null ? "cancelled" : res.error);
            return status(200, null).put("challenge", challenge).put("signature", res.signature);
        } finally {
            prompting.set(false);
        }
    }

    /** Removes the key on the phone and on the server (the server's answer does not stop the local removal). */
    JSONObject forget() throws Exception {
        keys.delete();
        return status(net.send("DELETE", "/v3/me/finger", null).code, null);
    }

    private static String errorOf(String body) {
        try {
            String e = new JSONObject(body).optString("error", "");
            return e.matches("[a-z_]{1,40}") ? e : "refused";
        } catch (Exception x) {
            return "refused";
        }
    }
}
