package de.backsaide.app;

import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;

import org.junit.Test;

/**
 * Who may use the bridge (6.3): only the main frame of the app's own origin. An iframe of the page (same origin or not),
 * another site, a file or data URL, an opaque ("null") origin of a sandboxed frame: no answer. And which store names
 * and server paths the page may use.
 */
public class BridgeGateTest {
    @Test
    public void onlyTheMainFrameOfTheAppsOwnOrigin() {
        assertTrue(BridgeGate.allowed("https://appassets.androidplatform.net", true));
        assertFalse("iframe of the same origin", BridgeGate.allowed("https://appassets.androidplatform.net", false));
        for (String o : new String[]{"null", "", "http://appassets.androidplatform.net", "https://appassets.androidplatform.net.evil.example", "https://evil.example", "file://", "data:", "https://appassets.androidplatform.net:444"}) {
            assertFalse(o, BridgeGate.allowed(o, true));
            assertFalse(o, BridgeGate.allowed(o, false));
        }
    }

    @Test
    public void storeNamesOfThePage() {
        String v = "0123456789abcdef", n = "fedcba9876543210";
        for (String ok : new String[]{"boot", "legacy", "vault:" + v, "cursor:" + v, "ops:" + v, "y:" + v + ":" + n, "s1:" + v + ":" + n, "ep:" + v + ":" + n, "park:" + v + ":" + n}) assertTrue(ok, BridgeGate.entry(ok));
        for (String bad : new String[]{"cfg", "operator", "index", "vault:x", "y:" + v, "vault:" + v + "\n", "out:" + v + ":" + n, "ops:" + v + ":" + n, "ops:x", "park:" + v, "device", null}) assertFalse(String.valueOf(bad), BridgeGate.entry(bad));
        for (String ok : new String[]{"out:" + v + ":" + n, "in:" + v + ":" + n, "chg:" + v}) assertTrue(ok, BridgeGate.list(ok));
        for (String bad : new String[]{"out:" + v, "chg:" + v + ":" + n, "boot", null}) assertFalse(String.valueOf(bad), BridgeGate.list(bad));
    }

    @Test
    public void serverPathsOfThePage() {
        for (String ok : new String[]{"/v3/me", "/v2/settings", "/v3/vaults/0123456789abcdef/changes?since=5", "/v3/vaults/0123456789abcdef/versions?path=a%20b.md&rev=3"}) assertTrue(ok, Net.pathAllowed(ok));
        for (String bad : new String[]{"/mcp", "/oauth/token", "/v4/x", "v3/me", "/v3/../mcp", "//evil.example/v3", "/v3/me\r\nX: y", "/v3/me#x", null}) assertFalse(String.valueOf(bad), Net.pathAllowed(bad));
    }
}
