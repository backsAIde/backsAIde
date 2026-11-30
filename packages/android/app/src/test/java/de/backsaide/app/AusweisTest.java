package de.backsaide.app;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;
import static org.junit.Assert.fail;
import static org.junit.Assume.assumeTrue;

import java.io.BufferedReader;
import java.io.File;
import java.io.FileInputStream;
import java.io.InputStreamReader;
import java.net.HttpURLConnection;
import java.nio.charset.StandardCharsets;
import java.security.cert.CertificateFactory;
import java.security.cert.X509Certificate;
import javax.net.ssl.X509TrustManager;
import org.junit.Test;

/**
 * 8.5.0, the Server-Ausweis (owner, 30.11.2026: "stell dir vor, ich bin außerhalb und die App schickt irgendwas an einen
 * anderen Server"). Against two real HTTPS servers (packages/server/test/support/ausweis-server.ts): the real one signs
 * with identity A, a second one with a valid TLS key of its own signs with B. The app sends its key only to the server
 * that shows A; the other one gets nothing but the identity question. Skipped when Node is not installed.
 */
public class AusweisTest {
    private static String seen(String port, String pin) throws Exception {
        HttpURLConnection h = Pinning.open("https://127.0.0.1:" + port + "/seen", pin);
        try (java.io.InputStream in = h.getInputStream()) { return new String(in.readAllBytes(), StandardCharsets.UTF_8); }
        finally { h.disconnect(); }
    }

    @Test
    public void theKeyGoesOnlyToTheServerWithTheStoredIdentity() throws Exception {
        File root = new File("../../..").getCanonicalFile();
        String npx = System.getProperty("os.name").toLowerCase().contains("win") ? "npx.cmd" : "npx";
        Process p;
        try {
            p = new ProcessBuilder(npx, "tsx", "packages/server/test/support/ausweis-server.ts").directory(root).redirectErrorStream(true).start();
        } catch (Exception e) {
            assumeTrue("Node not installed", false);
            return;
        }
        try {
            String line = new BufferedReader(new InputStreamReader(p.getInputStream())).readLine();
            assumeTrue("ausweis server did not start: " + line, line != null && line.startsWith("REAL "));
            String[] f = line.trim().split(" ");
            String realPort = f[1], realPin = f[2], fakePort = f[4], fakePin = f[5], fp = f[7], certPath = f[9];
            String real = "https://127.0.0.1:" + realPort, fake = "https://127.0.0.1:" + fakePort;

            // First contact: the identity comes from a correct signature.
            int[] why = {0};
            assertEquals(fp, Bridge.identify(real, realPin, "", why));
            assertEquals(fp, Bridge.identify(real, realPin, fp, why));
            // Another server under the address: refused, also when it has a valid TLS key of its own.
            assertEquals(null, Bridge.identify(fake, fakePin, fp, why));
            assertEquals(Ausweis.OTHER_SERVER, why[0]);

            // A request with the key: only to the server that shows A.
            Ausweis.forget();
            Net.Cfg toFake = new Net.Cfg(fake, "schluessel-des-handys", "dev1", fakePin, "geraete-geheimnis", "", fp);
            try { Net.send(toFake, "GET", "/v2/changes?since=1", null, null); fail("another server must be refused"); }
            catch (Ausweis.OtherServer expected) { /* refused */ }
            assertEquals(Ausweis.OTHER_SERVER, Net.probe(toFake, null));
            String gotFake = seen(fakePort, fakePin);
            assertFalse("the other server got no key: " + gotFake, gotFake.contains("Bearer"));

            Ausweis.forget();
            Net.Cfg toReal = new Net.Cfg(real, "schluessel-des-handys", "dev1", realPin, "geraete-geheimnis", "", fp);
            assertEquals(200, Net.send(toReal, "GET", "/v2/changes?since=1", null, null).code);
            assertTrue(seen(realPort, realPin).contains("Bearer schluessel-des-handys"));

            // A sign-in from before 8.5.0 (no identity stored) keeps working as before.
            Net.Cfg legacy = new Net.Cfg(real, "t", "dev1", realPin, "", "", "");
            assertEquals("", legacy.ausweis);
            assertEquals(200, Net.send(legacy, "GET", "/v2/changes?since=1", null, null).code);

            // The TLS guard (servers with a public certificate): another TLS key is refused in the handshake as a change.
            X509Certificate cert;
            try (FileInputStream in = new FileInputStream(certPath)) { cert = (X509Certificate) CertificateFactory.getInstance("X.509").generateCertificate(in); }
            X509TrustManager all = new X509TrustManager() {
                @Override public void checkClientTrusted(X509Certificate[] c, String a) {}
                @Override public void checkServerTrusted(X509Certificate[] c, String a) {}
                @Override public X509Certificate[] getAcceptedIssuers() { return new X509Certificate[0]; }
            };
            String[] seenKey = new String[1];
            new Pinning.GuardTrust(all, null, seenKey).checkServerTrusted(new X509Certificate[]{cert}, "ECDHE_ECDSA");
            assertEquals(Pinning.pinOf(cert), seenKey[0]);
            new Pinning.GuardTrust(all, seenKey[0], null).checkServerTrusted(new X509Certificate[]{cert}, "ECDHE_ECDSA");
            try {
                new Pinning.GuardTrust(all, realPin, null).checkServerTrusted(new X509Certificate[]{cert}, "ECDHE_ECDSA");
                fail("another TLS key must be refused");
            } catch (Pinning.KeyChanged expected) {
                assertTrue(Pinning.isKeyChanged(expected));
            }
        } finally {
            p.destroy();
            Ausweis.forget();
        }
    }

    @Test
    public void onlyACorrectSignatureCounts() {
        assertEquals(Ausweis.Verdict.BAD_ANSWER, Ausweis.judge("{}", "nonce", Ausweis.NO_TLS, "").verdict);
        assertEquals(Ausweis.Verdict.BAD_ANSWER, Ausweis.judge("kein json", "nonce", Ausweis.NO_TLS, "").verdict);
        assertEquals(Ausweis.Verdict.BAD_ANSWER, Ausweis.judge("{\"alg\":\"ES256\",\"key\":\"AAAA\",\"sig\":\"AAAA\"}", "nonce", Ausweis.NO_TLS, "").verdict);
        assertFalse(Ausweis.valid("kurz"));
        assertTrue(Ausweis.valid("A".repeat(43)));
        assertEquals("", new Net.Cfg("https://x", "t", "d", "", "", "", "falsch").ausweis);
    }

    /** 8.5.1: the Pi on 8.3.0 answers /v2/ausweis with 401; that is an old server, not one out of reach. */
    @Test
    public void a401IsAnOldServer() {
        assertTrue(Ausweis.isOldServer(401));
        assertTrue(Ausweis.isOldServer(404));
        assertFalse(Ausweis.isOldServer(502));
        assertFalse(Ausweis.isOldServer(200));
    }
}
