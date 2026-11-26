package de.backsaide.app;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertTrue;

import java.io.BufferedReader;
import java.io.InputStreamReader;
import java.net.ServerSocket;
import java.net.Socket;
import java.util.HashMap;
import java.util.Map;
import java.io.OutputStream;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.util.Collections;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.concurrent.atomic.AtomicReference;
import org.json.JSONObject;
import org.junit.After;
import org.junit.Test;

/**
 * Independent review 6.3 ("6.3b"): attacks on the bridge gate, the path allow-list and the native HTTP client, against a
 * local fake server (com.sun.net.httpserver). Tests named {@code finding_*} demonstrate a finding of REVIEW-6.3.md as the
 * code behaves today (they pass now and must be turned around with the fix); all others assert secure behaviour.
 */
public class Review63bIndependentTest {
    private TinyServer srv;
    private final AtomicInteger hits = new AtomicInteger();
    private final AtomicReference<String> lastAuth = new AtomicReference<>();

    @After
    public void stop() throws Exception {
        if (srv != null) srv.close();
    }

    /** One request as the fake server sees it, and the answer it gives. */
    static final class Ex {
        String method, path, body;
        final Map<String, String> headers = new HashMap<>();
        int code = 200;
        String type = "application/json", out = "", location, secret;
    }

    private interface Handler { void handle(Ex x) throws Exception; }

    /** A minimal HTTP/1.1 server on a plain socket (com.sun.net.httpserver is not on the Android test classpath). */
    static final class TinyServer implements AutoCloseable {
        final ServerSocket ss;
        final Thread t;
        TinyServer(Handler h, AtomicInteger hits, AtomicReference<String> auth) throws Exception {
            ss = new ServerSocket(0, 50, java.net.InetAddress.getByName("127.0.0.1"));
            t = new Thread(() -> {
                while (!ss.isClosed()) {
                    try (Socket s = ss.accept()) {
                        BufferedReader r = new BufferedReader(new InputStreamReader(s.getInputStream(), StandardCharsets.ISO_8859_1));
                        Ex x = new Ex();
                        String[] first = r.readLine().split(" ");
                        x.method = first[0];
                        x.path = first[1];
                        for (String l; (l = r.readLine()) != null && !l.isEmpty(); ) {
                            int i = l.indexOf(':');
                            x.headers.put(l.substring(0, i).trim().toLowerCase(), l.substring(i + 1).trim());
                        }
                        int len = Integer.parseInt(x.headers.getOrDefault("content-length", "0"));
                        char[] b = new char[len];
                        int n = 0;
                        while (n < len) { int k = r.read(b, n, len - n); if (k < 0) break; n += k; }
                        x.body = new String(b, 0, n);
                        hits.incrementAndGet();
                        auth.set(x.headers.get("authorization"));
                        try { h.handle(x); } catch (Exception e) { x.code = 500; }
                        byte[] out = x.out.getBytes(StandardCharsets.UTF_8);
                        String nl = "\r\n";
                        StringBuilder head = new StringBuilder("HTTP/1.1 " + x.code + " X" + nl + "Content-Type: " + x.type + nl + "Content-Length: " + out.length + nl + "Connection: close" + nl);
                        if (x.location != null) head.append("Location: ").append(x.location).append(nl);
                        if (x.secret != null) head.append("X-Device-Secret: ").append(x.secret).append(nl);
                        head.append(nl);
                        OutputStream o = s.getOutputStream();
                        o.write(head.toString().getBytes(StandardCharsets.ISO_8859_1));
                        o.write(out);
                        o.flush();
                    } catch (Exception e) { /* closed */ }
                }
            });
            t.setDaemon(true);
            t.start();
        }
        int port() { return ss.getLocalPort(); }
        @Override public void close() throws Exception { ss.close(); }
    }

    private Net.Cfg serve(Handler h) throws Exception {
        srv = new TinyServer(h, hits, lastAuth);
        return new Net.Cfg("http://127.0.0.1:" + srv.port(), "TOKEN-must-stay-native", "c0ffee00c0ffee00c0ffee00c0ffee00", "", "SECRET-must-stay-native");
    }

    private static void reply(Ex x, int code, String type, String body) {
        x.code = code;
        x.type = type;
        x.out = body;
    }

    // ------------------------------------------------------------------ bridge gate

    @Test
    public void bridgeAnswersOnlyTheAppOriginsMainFrame() {
        assertTrue(BridgeGate.allowed("https://appassets.androidplatform.net", true));
        assertFalse(BridgeGate.allowed("https://appassets.androidplatform.net", false));
        assertFalse(BridgeGate.allowed("http://appassets.androidplatform.net", true));
        assertFalse(BridgeGate.allowed("https://appassets.androidplatform.net.evil.com", true));
        assertFalse(BridgeGate.allowed("https://evil.com", true));
        assertFalse(BridgeGate.allowed("null", true));
        assertFalse(BridgeGate.allowed("", true));
        assertFalse(BridgeGate.allowed("https://APPASSETS.androidplatform.net", true));
    }

    @Test
    public void storeNamesOfThePageCannotReachTheConfigOrForeignShapes() {
        assertFalse(BridgeGate.entry("cfg2"));
        assertFalse(BridgeGate.entry("index"));
        assertFalse(BridgeGate.entry("y:0123456789abcdef"));
        assertFalse(BridgeGate.entry("vault:0123456789abcdef\n"));
        assertFalse(BridgeGate.entry("../cfg2.bin"));
        assertFalse(BridgeGate.list("out:0123456789abcdef"));
        assertTrue(BridgeGate.list("out:0123456789abcdef:0123456789abcdef"));
    }

    // ------------------------------------------------------------------ path allow-list

    @Test
    public void pathAllowListRefusesEveryWayOutOfV2AndV3() {
        String[] bad = {
            "/mcp", "/oauth/token", "/", "", "v2/notes", "//evil.com/v2/x", "https://evil.com/v2/x", "/v2/../mcp", "/v3/x/..",
            "/v2/%2e%2e/mcp", "/v2/%2E%2e/mcp", "/v2/a%2fb", "/v2/a%5cb", "/v2/a\\b", "/v2/a#frag", "/v2/a b", "/V2/notes",
            "/v4/x", "/v2/‥/mcp", "/v2/a\r\nX-Inject: 1", "/v2x/notes", "/v3",
        };
        for (String p : bad) assertFalse("must refuse " + p, Net.pathAllowed(p));
        assertTrue(Net.pathAllowed("/v3/vaults/0123456789abcdef/changes?since=5"));
        assertTrue(Net.pathAllowed("/v2/notes?path=a%2Fb.md")); // encoded slash only in the query
    }

    @Test
    public void requestToAnyPathStaysOnTheConfiguredServer() throws Exception {
        Net.Cfg c = serve((x) -> reply(x, 200, "application/json", "{\"path\":\"" + x.path + "\"}"));
        Net n = new Net(() -> c, s -> { });
        // Path forms that try to change the authority are refused before anything is sent.
        assertEquals(400, n.request("GET", "@evil.com/v2/x", null).code);
        assertEquals(400, n.request("GET", "//evil.com/v2/x", null).code);
        assertEquals(400, n.request("TRACE", "/v2/x", null).code);
        assertEquals(400, n.request("GET\r\nX: y", "/v2/x", null).code);
        assertEquals(0, hits.get());
        // "@" inside an allowed path is still a path of the configured host.
        Net.Resp r = n.request("GET", "/v2/@evil.com", null);
        assertEquals(200, r.code);
        assertEquals(1, hits.get());
    }

    // ------------------------------------------------------------------ key and device secret

    @Test
    public void redirectsAreNotFollowedAndNothingOfTheKeyReachesThePage() throws Exception {
        AtomicInteger otherHits = new AtomicInteger();
        TinyServer other = new TinyServer(x -> { }, otherHits, new AtomicReference<>());
        try {
            String target = "http://127.0.0.1:" + other.port() + "/steal";
            Net.Cfg c = serve((x) -> {
                x.location = target;
                reply(x, 302, "application/json", "{\"to\":\"elsewhere\"}");
            });
            Net.Resp r = new Net(() -> c, s -> { }).request("GET", "/v2/settings", null);
            assertEquals(302, r.code);
            assertEquals(0, otherHits.get());
            assertEquals("Bearer TOKEN-must-stay-native", lastAuth.get());
            assertFalse(r.body.contains("TOKEN-must-stay-native"));
        } finally {
            other.close();
        }
    }

    @Test
    public void anIssuedDeviceSecretGoesToTheSinkAndNeverIntoTheBody() throws Exception {
        Net.Cfg c = serve((x) -> {
            x.secret = "NEWSECRET_abcdefghijklmnop";
            reply(x, 200, "application/json", "{\"ok\":true,\"deviceSecret\":\"NEWSECRET_abcdefghijklmnop\"}");
        });
        AtomicReference<String> kept = new AtomicReference<>();
        Net.Resp r = new Net(() -> c, kept::set).request("POST", "/v2/settings", "{\"code\":\"123456\"}"); // /v2/mfa/verify is native only since 6.4 (I1)
        assertEquals("NEWSECRET_abcdefghijklmnop", kept.get());
        assertFalse(r.body.contains("NEWSECRET"));
        assertTrue(new JSONObject(r.body).getBoolean("ok"));
    }

    /**
     * FINDING L3 of REVIEW-6.3.md (was named L1 here), fixed in 6.4: {@link Net#withoutSecret} replaced every answer
     * whose text contains the word "deviceSecret" but is not a JSON object with "{}". Now only a top-level field of a
     * JSON object is taken out; every other answer passes unchanged.
     */
    @Test
    public void L3_onlyTheTopLevelFieldOfAJsonObjectIsTakenOut() {
        String text = "# Notes\nThe header X-Device-Secret / field deviceSecret is kept native.\n";
        assertEquals(text, Net.withoutSecret(text));
        assertEquals("[{\"content\":\"deviceSecret\"}]", Net.withoutSecret("[{\"content\":\"deviceSecret\"}]"));
        assertEquals("{\"content\":\"mentions deviceSecret\"}", Net.withoutSecret("{\"content\":\"mentions deviceSecret\"}"));
        assertEquals("{\"ok\":true}", Net.withoutSecret("{\"ok\":true,\"deviceSecret\":\"S\"}"));
    }

    /**
     * FINDING I1, fixed in 6.4: the page can no longer call the routes that hand out a key or a device secret. Listing
     * and revoking keys still works (the account page needs it).
     */
    @Test
    public void I1_pageCannotCallCredentialMintingRoutes() {
        assertFalse(Net.pathAllowed("/v2/pair"));
        assertFalse(Net.pathAllowed("/v2/pair/"));
        assertFalse(Net.pathAllowed("/v2/pairings"));
        assertFalse(Net.pathAllowed("/v2/mfa/verify"));
        assertFalse(Net.pathAllowed("/v3/users/0123456789abcdef/pairing"));
        assertFalse(Net.allowed("POST", "/v2/tokens"));
        assertFalse(Net.allowed("POST", "/v2/tokens/"));
        assertTrue(Net.allowed("GET", "/v2/tokens"));
        assertTrue(Net.allowed("DELETE", "/v2/tokens/0123456789abcdef"));
        assertTrue(Net.allowed("POST", "/v2/mfa/begin"));
        assertTrue(Net.allowed("GET", "/v2/pairing-info"));
    }

    @Test
    public void I1_aMintingRequestOfThePageIsRefusedBeforeAnythingIsSent() throws Exception {
        Net.Cfg c = serve((x) -> reply(x, 201, "application/json", "{\"token\":\"NEW\"}"));
        Net n = new Net(() -> c, s -> { });
        assertEquals(400, n.request("POST", "/v2/tokens", "{\"label\":\"x\"}").code);
        assertEquals(400, n.request("POST", "/v2/pair", "{\"code\":\"x\"}").code);
        assertEquals(400, n.request("POST", "/v2/pairings", "{}").code);
        assertEquals(0, hits.get());
    }

    // ------------------------------------------------------------------ outbox

    /**
     * FINDING M3 of REVIEW-6.3.md (was named L2 here), fixed in 6.4: a 413 dropped every outbox item of the round, also
     * the ones the server never applied. Now nothing is dropped: the outbox is kept and parked (the background does not
     * send it again), and the page saves the text as a conflict copy before it clears it.
     */
    @Test
    public void M3_a413KeepsTheWholeOutboxAndParksIt() throws Exception {
        AtomicInteger frames = new AtomicInteger();
        Net.Cfg c = serve((x) -> {
            frames.set(new JSONObject(x.body).getJSONArray("m").length());
            reply(x, 413, "application/json", "{\"error\":\"sync_refused\",\"close\":4413}");
        });
        BlockStore store = new BlockStore(Files.createTempDirectory("bsa-r63b").toFile(), new BlockStoreTest.MemSealer());
        String v = "0123456789abcdef", n = "fedcba9876543210";
        for (String item : new String[]{"AAEB", "AAEC", "AAED"}) store.append("out:" + v + ":" + n, item);
        BlockSync sync = new BlockSync(new Net(() -> c, s -> { }), store);
        Net.Resp r = sync.round(v, n, "0123456789abcdef0123456789abcdef", Collections.emptyList());
        assertEquals(413, r.code);
        assertEquals(3, frames.get());
        assertEquals(3, store.size("out:" + v + ":" + n));
        assertEquals("413", store.get("park:" + v + ":" + n));
        // Parked: the next round (page or background) sends the page's messages only, not the refused outbox.
        sync.round(v, n, "0123456789abcdef0123456789abcdef", Collections.emptyList());
        assertEquals(0, frames.get());
        assertEquals(3, store.size("out:" + v + ":" + n));
    }

    @Test
    public void aRoundWithoutValidIdsSendsNothing() throws Exception {
        Net.Cfg c = serve((x) -> reply(x, 200, "application/json", "{\"m\":[]}"));
        BlockStore store = new BlockStore(Files.createTempDirectory("bsa-r63b").toFile(), new BlockStoreTest.MemSealer());
        BlockSync sync = new BlockSync(new Net(() -> c, s -> { }), store);
        assertEquals(400, sync.round("../../v2/tokens", "0123456789abcdef", null, Collections.emptyList()).code);
        assertEquals(400, sync.round("0123456789abcdef", "0123456789abcdef/../../x", null, Collections.emptyList()).code);
        assertEquals(0, hits.get());
        assertNull(lastAuth.get());
    }
}
