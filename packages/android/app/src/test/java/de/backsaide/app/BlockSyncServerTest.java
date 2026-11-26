package de.backsaide.app;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertTrue;
import static org.junit.Assume.assumeTrue;

import java.io.BufferedReader;
import java.io.File;
import java.io.InputStreamReader;
import java.net.ServerSocket;
import java.nio.file.Files;
import java.util.Arrays;
import java.util.Collections;
import org.json.JSONArray;
import org.json.JSONObject;
import org.junit.AfterClass;
import org.junit.BeforeClass;
import org.junit.Test;

/**
 * The native sync of the app (6.3) against a real backsAIde server (packages/server/test/support/engine-server.ts):
 * Java passes opaque Yjs messages and its outbox to the HTTP sync route, drops what the server took, keeps the outbox
 * when the server holds another document, and the background round fetches the change list and the note's answer.
 * The two messages below are fixed Yjs bytes (an insert "Vom Handy " by client 4242, and sync step 1 of an empty
 * document); Java never decodes them. Skipped when Node is not installed.
 */
public class BlockSyncServerTest {
    static final String UPDATE = "AAIYAQGSIQAEAQRib2R5ClZvbSBIYW5keSAA";
    static final String STEP1 = "AAABAA==";

    private static Process server;
    private static Net.Cfg cfg;

    @BeforeClass
    public static void start() throws Exception {
        File root = new File("../../..").getCanonicalFile();
        String npx = System.getProperty("os.name").toLowerCase().contains("win") ? "npx.cmd" : "npx";
        int port;
        try (ServerSocket s = new ServerSocket(0)) { port = s.getLocalPort(); }
        ProcessBuilder pb = new ProcessBuilder(npx, "tsx", "packages/server/test/support/engine-server.ts").directory(root).redirectErrorStream(true);
        pb.environment().put("BSA_DATA", Files.createTempDirectory("bsa-jvm").toString());
        pb.environment().put("BSA_PORT", String.valueOf(port));
        try {
            server = pb.start();
        } catch (Exception e) {
            assumeTrue("Node not installed", false);
            return;
        }
        BufferedReader r = new BufferedReader(new InputStreamReader(server.getInputStream()));
        String token = null;
        long end = System.currentTimeMillis() + 60_000;
        for (String line; token == null && System.currentTimeMillis() < end && (line = r.readLine()) != null; ) {
            String t = line.trim();
            if (t.matches("[0-9a-f]{16}\\.[A-Za-z0-9_-]{43}|[A-Za-z0-9_-]{43}")) token = t;
        }
        assumeTrue("server did not start", token != null);
        cfg = new Net.Cfg("http://127.0.0.1:" + port, token, "c0ffee00".repeat(4), "", "");
    }

    @AfterClass
    public static void stop() {
        if (server != null) server.destroy();
    }

    /** The epoch from the hello (message type 100, JSON) of a round's answer. */
    static String epochOf(String body) throws Exception {
        JSONArray m = new JSONObject(body).getJSONArray("m");
        for (int i = 0; i < m.length(); i++) {
            byte[] f = java.util.Base64.getDecoder().decode(m.getString(i));
            if (f.length > 2 && f[0] == 100) {
                String t = new String(f, java.nio.charset.StandardCharsets.UTF_8);
                return new JSONObject(t.substring(t.indexOf('{'), t.lastIndexOf('}') + 1)).getString("epoch");
            }
        }
        throw new AssertionError("no hello");
    }

    private static BlockStore newStore() throws Exception {
        return new BlockStore(Files.createTempDirectory("bsa-store").toFile(), new BlockStoreTest.MemSealer());
    }

    @Test
    public void outboxGoesToTheServerTheAnswerComesBackAndTheBackgroundRoundFetches() throws Exception {
        Net net = new Net(() -> cfg, s -> { });
        BlockStore store = newStore();
        BlockSync sync = new BlockSync(net, store);
        JSONObject me = new JSONObject(net.request("GET", "/v3/me", null).body);
        String vault = null;
        JSONArray vaults = me.getJSONArray("vaults");
        for (int i = 0; i < vaults.length(); i++) if ("personal".equals(vaults.getJSONObject(i).getString("kind"))) vault = vaults.getJSONObject(i).getString("id");
        Net.Resp made = net.request("PUT", "/v3/vaults/" + vault + "/notes", new JSONObject().put("path", "Handy.md").put("content", "Start").put("baseRev", JSONObject.NULL).toString());
        assertEquals(made.body, 200, made.code);
        String note = new JSONObject(made.body).getJSONObject("note").getString("id");
        String out = "out:" + vault + ":" + note;

        // Changes for another document (wrong epoch): refused with 409, the outbox stays.
        store.append(out, UPDATE);
        Net.Resp stale = sync.round(vault, note, "0".repeat(32), Collections.singletonList(STEP1));
        assertEquals(409, stale.code);
        assertEquals(1, store.size(out));

        // Without an epoch (first round): the outbox stays back, the hello tells the epoch.
        Net.Resp first = sync.round(vault, note, null, Collections.singletonList(STEP1));
        assertEquals(first.body, 200, first.code);
        assertEquals("no changes without their epoch", 1, store.size(out));
        String epoch = epochOf(first.body);
        // With the epoch: the outbox goes along, the server takes it, the outbox is empty.
        Net.Resp r = sync.round(vault, note, epoch, Collections.singletonList(STEP1));
        assertEquals(r.body, 200, r.code);
        assertEquals(0, store.size(out));
        assertTrue("hello, the server's step 1 and the step 2 answer come back", new JSONObject(r.body).getJSONArray("m").length() >= 3);
        String text = "";
        for (long end = System.currentTimeMillis() + 10_000; System.currentTimeMillis() < end; Thread.sleep(200)) {
            text = new JSONObject(net.request("GET", "/v3/vaults/" + vault + "/notes/" + note, null).body).getString("content");
            if (text.equals("Vom Handy Start")) break;
        }
        assertEquals("Vom Handy Start", text);

        // The background round with the app closed: the change list of the vault and the note's answer are kept.
        store.put("cursor:" + vault, "0");
        store.put("s1:" + vault + ":" + note, STEP1);
        assertTrue(sync.background(true));
        assertEquals(1, store.size("chg:" + vault));
        assertTrue(Long.parseLong(store.get("cursor:" + vault)) > 0);
        assertEquals(1, store.size("in:" + vault + ":" + note));
        assertTrue(store.items("in:" + vault + ":" + note).get(0).value.contains("\"m\""));
        // Nothing new: the next round brings no further change list.
        sync.background(true);
        assertEquals(1, store.size("chg:" + vault));
        assertEquals(Arrays.asList("in:" + vault + ":" + note), store.names('l', "in:"));
    }

    @Test
    public void offlineAndBadIds() throws Exception {
        Net net = new Net(() -> new Net.Cfg("http://127.0.0.1:1", "x", "0".repeat(32), "", ""), s -> { });
        BlockStore store = newStore();
        BlockSync sync = new BlockSync(net, store);
        store.append("out:0123456789abcdef:0123456789abcdef", UPDATE);
        assertEquals(Net.OFFLINE, sync.round("0123456789abcdef", "0123456789abcdef", null, Collections.singletonList(STEP1)).code);
        assertEquals("the outbox stays while offline", 1, store.size("out:0123456789abcdef:0123456789abcdef"));
        assertEquals(400, sync.round("../x", "0123456789abcdef", null, Collections.emptyList()).code);
        assertEquals(401, new Net(() -> null, s -> { }).request("GET", "/v3/me", null).code);
    }
}
