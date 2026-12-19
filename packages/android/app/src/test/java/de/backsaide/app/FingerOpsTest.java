package de.backsaide.app;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;

import java.security.KeyPair;
import java.security.KeyPairGenerator;
import java.security.Signature;
import java.security.spec.ECGenParameterSpec;
import java.util.ArrayList;
import java.util.Base64;
import java.util.List;
import org.json.JSONObject;
import org.junit.Test;

/**
 * 8.6.0: the screen-lock key instead of the authenticator code. The page never reaches the finger paths, only the
 * native side; only a challenge in the server's exact form is signed; a refused enrolment leaves no key; an invalidated
 * key goes on the phone and on the server.
 */
public class FingerOpsTest {
    /** A JVM EC key stands in for the Keystore key. */
    static final class FakeKeys implements FingerOps.Keys {
        KeyPair pair;
        boolean invalidated;
        @Override public boolean supported() { return true; }
        @Override public boolean has() { return pair != null; }
        @Override public String create() throws Exception {
            KeyPairGenerator g = KeyPairGenerator.getInstance("EC");
            g.initialize(new ECGenParameterSpec("secp256r1"));
            pair = g.generateKeyPair();
            return Base64.getEncoder().encodeToString(pair.getPublic().getEncoded());
        }
        @Override public void delete() { pair = null; }
        @Override public Signature signer() throws Exception {
            if (invalidated) throw new KeyPermanentlyInvalidatedException();
            Signature s = Signature.getInstance("SHA256withECDSA");
            s.initSign(pair.getPrivate());
            return s;
        }
    }

    /** Same simple name as android.security.keystore.KeyPermanentlyInvalidatedException (not on the JVM test path). */
    static final class KeyPermanentlyInvalidatedException extends Exception { }

    static final class FakeHost implements Bridge.Host {
        boolean secure = true;
        String answer = "sign";
        int prompts;
        @Override public String pendingPair() { return ""; }
        @Override public String apkServer() { return ""; }
        @Override public String[] linkFor(String s) { return null; }
        @Override public void forgetLink() { }
        @Override public boolean lockOn() { return true; }
        @Override public boolean lockPossible() { return secure; }
        @Override public void setLock(boolean on) { }
        @Override public void signedIn() { }
        @Override public void signedOut() { }
        @Override public FingerKey.Result fingerPrompt(Signature signer, String challenge) {
            prompts++;
            if (!answer.equals("sign")) return FingerKey.Result.error(answer);
            try {
                return FingerKey.Result.ok(FingerKey.sign(signer, challenge));
            } catch (Exception e) {
                return FingerKey.Result.error("key");
            }
        }
    }

    static final String CHALLENGE = "v1.rechner." + "Ab_-".repeat(10) + "xyz";

    /** A scripted server: answers per "METHOD path", records what was sent. */
    static final class FakeServer implements FingerOps.Requester {
        final List<String> sent = new ArrayList<>();
        int enrolStatus = 200;
        String challenge = CHALLENGE;
        @Override public Net.Resp send(String method, String path, String body) {
            sent.add(method + " " + path + " " + (body == null ? "" : body));
            if (method.equals("GET")) return new Net.Resp(200, "{\"available\":true,\"enrolled\":true}");
            if (path.endsWith("/challenge")) return new Net.Resp(200, "{\"challenge\":\"" + challenge + "\"}");
            if (method.equals("POST")) return new Net.Resp(enrolStatus, enrolStatus == 200 ? "{\"enrolled\":true}" : "{\"error\":\"code_invalid\"}");
            return new Net.Resp(200, "{\"enrolled\":false}");
        }
    }

    @Test
    public void thePageCannotReachTheFingerPaths() {
        for (String p : new String[]{"/v3/me/finger", "/v3/me/finger/challenge", "/v3/me/FINGER", "/v3/me/finger/", "/v3/me/finger?x=1"}) {
            assertFalse(p, Net.allowed("POST", p));
            assertFalse(p, Net.allowed("GET", p));
        }
        assertTrue(Net.allowed("GET", "/v3/me"));
        assertTrue(Net.ownPath("POST", "/v3/me/finger/challenge"));
        assertTrue(Net.ownPath("DELETE", "/v3/me/finger"));
        assertFalse(Net.ownPath("POST", "/v3/me"));
        assertFalse(Net.ownPath("GET", "/v3/me/finger/challenge"));
    }

    @Test
    public void onlyTheServersChallengeFormIsSigned() {
        assertTrue(FingerKey.validChallenge(CHALLENGE, "rechner"));
        assertFalse(FingerKey.validChallenge(CHALLENGE, "pairing"));
        assertFalse(FingerKey.validChallenge(CHALLENGE + "a", "rechner"));
        assertFalse(FingerKey.validChallenge("v1.rechner.abc", "rechner"));
        assertFalse(FingerKey.validChallenge("anything the page wants", "rechner"));
        assertFalse(FingerKey.validChallenge(null, "rechner"));
    }

    @Test
    public void enrolSendsThePublicKeyWithTheCodeAndARefusalLeavesNoKey() throws Exception {
        FakeKeys keys = new FakeKeys();
        FakeServer srv = new FakeServer();
        FingerOps ops = new FingerOps(srv, new FakeHost(), keys);
        assertEquals("code_required", ops.enrol("12 34").getString("error"));
        assertFalse(keys.has());
        srv.enrolStatus = 403;
        JSONObject refused = ops.enrol("123456");
        assertEquals(403, refused.getInt("status"));
        assertEquals("code_invalid", refused.getString("error"));
        assertFalse("no key the server does not know", keys.has());
        srv.enrolStatus = 200;
        assertEquals(200, ops.enrol("123 456").getInt("status"));
        assertTrue(keys.has());
        String last = srv.sent.get(srv.sent.size() - 1);
        assertTrue(last.startsWith("POST /v3/me/finger {"));
        JSONObject body = new JSONObject(last.substring("POST /v3/me/finger ".length()));
        assertEquals("123456", body.getString("code"));
        assertEquals(Base64.getEncoder().encodeToString(keys.pair.getPublic().getEncoded()), body.getString("publicKey"));
    }

    @Test
    public void proofSignsTheFetchedChallengeWithThePrefix() throws Exception {
        FakeKeys keys = new FakeKeys();
        keys.create();
        FakeHost host = new FakeHost();
        FakeServer srv = new FakeServer();
        FingerOps ops = new FingerOps(srv, host, keys);
        assertTrue(ops.info().getBoolean("ready"));
        JSONObject p = ops.proof("rechner");
        assertEquals(200, p.getInt("status"));
        assertEquals(CHALLENGE, p.getString("challenge"));
        Signature v = Signature.getInstance("SHA256withECDSA");
        v.initVerify(keys.pair.getPublic());
        v.update(("backsAIde-finger-v1\n" + CHALLENGE).getBytes(java.nio.charset.StandardCharsets.UTF_8));
        assertTrue(v.verify(Base64.getDecoder().decode(p.getString("signature"))));
        // Another purpose, a malformed challenge, a cancelled prompt: nothing signed.
        assertEquals("purpose", ops.proof("pairing").getString("error"));
        srv.challenge = "v1.rechner.short";
        int before = host.prompts;
        assertEquals("challenge", ops.proof("rechner").getString("error"));
        assertEquals("no prompt for a bad challenge", before, host.prompts);
        srv.challenge = CHALLENGE;
        host.answer = "cancelled";
        JSONObject c = ops.proof("rechner");
        assertEquals("cancelled", c.getString("error"));
        assertFalse(c.has("signature"));
    }

    @Test
    public void noScreenLockMeansNotReadyAndAnInvalidatedKeyGoesEverywhere() throws Exception {
        FakeKeys keys = new FakeKeys();
        keys.create();
        FakeHost host = new FakeHost();
        FakeServer srv = new FakeServer();
        FingerOps ops = new FingerOps(srv, host, keys);
        host.secure = false;
        assertFalse(ops.info().getBoolean("ready"));
        assertEquals("unsupported", ops.enrol("123456").getString("error"));
        host.secure = true;
        keys.invalidated = true;
        JSONObject r = ops.proof("rechner");
        assertEquals(410, r.getInt("status"));
        assertFalse(keys.has());
        assertTrue(srv.sent.contains("DELETE /v3/me/finger "));
    }

    /**
     * Security review 8.6.0: the Keystore key is made so it signs only on an unlocked phone. The Keystore is not in the
     * JVM tests (android.jar stubs), so this reads the key's build spec in the source; on a phone it is the platform's job.
     */
    @Test
    public void keystoreKeyNeedsAnUnlockedPhoneAndEveryUse() throws Exception {
        String src = new String(java.nio.file.Files.readAllBytes(java.nio.file.Paths.get("src/main/java/de/backsaide/app/FingerKey.java")), java.nio.charset.StandardCharsets.UTF_8);
        assertTrue(src.contains(".setUnlockedDeviceRequired(true)"));
        assertTrue(src.contains(".setUserAuthenticationParameters(0, KeyProperties.AUTH_BIOMETRIC_STRONG | KeyProperties.AUTH_DEVICE_CREDENTIAL)"));
    }
}
