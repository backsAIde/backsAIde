package de.backsaide.app;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;
import static org.junit.Assert.fail;
import static org.junit.Assume.assumeTrue;

import java.io.BufferedReader;
import java.io.File;
import java.io.InputStreamReader;
import java.net.HttpURLConnection;
import org.junit.Test;

/**
 * {@link Pinning} against a real HTTPS server with the server's own home network certificate
 * (packages/server/test/support/pin-server.ts): the right pin connects, a wrong certificate (another key) is refused
 * inside the TLS handshake before anything is sent, no pin means the normal system check (which refuses the own
 * certificate), and a pin never goes over plain HTTP. Skipped when Node is not installed. (Was PinningCheck, a main
 * method run by hand, before 6.3.)
 */
public class PinningTest {
    @Test
    public void pinningRefusesAWrongCertificate() throws Exception {
        File root = new File("../../..").getCanonicalFile();
        String npx = System.getProperty("os.name").toLowerCase().contains("win") ? "npx.cmd" : "npx";
        Process p;
        try {
            p = new ProcessBuilder(npx, "tsx", "packages/server/test/support/pin-server.ts").directory(root).redirectErrorStream(true).start();
        } catch (Exception e) {
            assumeTrue("Node not installed", false);
            return;
        }
        try {
            String line = new BufferedReader(new InputStreamReader(p.getInputStream())).readLine();
            assumeTrue("pin server did not start", line != null && line.startsWith("PORT "));
            String[] f = line.trim().split(" ");
            String url = "https://127.0.0.1:" + f[1] + "/x", pin = f[3], other = f[5];

            HttpURLConnection h = Pinning.open(url, pin);
            h.setRequestProperty("Authorization", "Bearer geheim");
            assertEquals("right pin connects", 200, h.getResponseCode());
            h.disconnect();

            try { Pinning.open(url, other).getResponseCode(); fail("a wrong certificate must be refused"); }
            catch (Exception e) { assertTrue("refused in the TLS handshake", Pinning.isCertProblem(e)); }

            try { Pinning.open(url, "").getResponseCode(); fail("system trust must refuse the own certificate"); }
            catch (Exception e) { assertTrue(Pinning.isCertProblem(e)); }

            try { Pinning.open("http://127.0.0.1:" + f[1] + "/x", pin); fail("a pin with plain http must be refused"); }
            catch (java.io.IOException expected) { /* refused */ }

            assertFalse(Pinning.valid("abc"));
            assertFalse(Pinning.valid(pin + "x"));
            assertTrue(Pinning.valid(pin));
        } finally {
            p.destroy();
        }
    }
}
