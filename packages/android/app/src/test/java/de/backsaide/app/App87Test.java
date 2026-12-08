package de.backsaide.app;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;

import java.io.IOException;
import java.net.UnknownHostException;
import javax.net.ssl.SSLHandshakeException;
import org.junit.Test;

/** 8.7.0: screenshots only in the test app; the reason of a failed identity check goes to the log, nothing secret. */
public class App87Test {
    @Test
    public void theRealAppAlwaysKeepsFlagSecure() {
        assertTrue(MainActivity.secureWindow("de.backsaide.app"));
        // Anything that is not exactly the test app's id stays secure (fail closed).
        assertTrue(MainActivity.secureWindow(null));
        assertTrue(MainActivity.secureWindow(""));
        assertTrue(MainActivity.secureWindow("de.backsaide.app.test2"));
        assertTrue(MainActivity.secureWindow("de.backsaide.app.Test"));
        assertTrue(MainActivity.secureWindow("de.backsaide.app.test "));
        assertTrue(MainActivity.secureWindow("de.backsaide"));
        assertFalse(MainActivity.secureWindow("de.backsaide.app.test"));
        assertEquals("de.backsaide.app.test", MainActivity.TEST_APP_ID);
    }

    @Test
    public void theLogNamesTheCauseChainButNoSecret() {
        String nonce = "Qm9uY2UtMTIzNDU2Nzg5MGFiY2RlZmdoaWprbG1u";
        String tls = "ryBXlzl9plSPaXl4QN2RY_lFkyQBXh4eAHe_9KLQMzA";
        IOException e = new IOException("https://backsaide.example/v2/ausweis?nonce=" + nonce + "&tls=" + tls + " failed",
                new SSLHandshakeException("Bearer abcdefghijklmnopqrstuvwxyz0123456789 secret X-Device-Secret: " + tls + "\nnext line"));
        e.getCause().initCause(new UnknownHostException("Unable to resolve host \"backsaide.example\""));
        String d = Ausweis.describe(e);
        assertTrue(d, d.startsWith("java.io.IOException: https://backsaide.example/v2/ausweis?[...] failed <- javax.net.ssl.SSLHandshakeException: "));
        assertTrue(d, d.endsWith(" <- java.net.UnknownHostException: Unable to resolve host \"backsaide.example\""));
        assertFalse(d, d.contains(nonce));
        assertFalse(d, d.contains(tls));
        assertFalse(d, d.contains("abcdefghijklmnopqrstuvwxyz"));
        assertFalse(d, d.contains("\n"));
        // A message without anything to cut stays as it is; an exception without message is just its class.
        assertEquals("java.net.SocketTimeoutException: timeout", Ausweis.describe(new java.net.SocketTimeoutException("timeout")));
        assertEquals("java.io.IOException", Ausweis.describe(new IOException()));
    }

    @Test
    public void aLongOrSelfCausedChainStaysShort() {
        Exception top = new Exception("x".repeat(19) + " " + "y".repeat(5000).replaceAll("(.{10})", "$1 "));
        Exception c = top;
        for (int i = 0; i < 20; i++) { Exception n = new Exception("level " + i); c.initCause(n); c = n; }
        String d = Ausweis.describe(top);
        assertTrue(d.length() <= 603);
        String chain = Ausweis.describe(new Exception("a", new Exception("b", new Exception("c", new Exception("d", new Exception("e", new Exception("f")))))));
        assertEquals("java.lang.Exception: a <- java.lang.Exception: b <- java.lang.Exception: c <- java.lang.Exception: d <- java.lang.Exception: e", chain);
        assertEquals("de.backsaide.app.App87Test$SelfCaused", Ausweis.describe(new SelfCaused()));
    }

    private static final class SelfCaused extends Exception {
        @Override public synchronized Throwable getCause() { return this; }
    }
}
