package de.backsaide.app;

import static org.junit.Assert.assertArrayEquals;
import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNotEquals;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertTrue;
import static org.junit.Assert.fail;

import java.io.BufferedReader;
import java.io.File;
import java.io.InputStreamReader;
import java.io.OutputStream;
import java.net.ServerSocket;
import java.net.Socket;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.util.Collections;
import java.util.List;
import java.util.concurrent.CopyOnWriteArrayList;
import java.util.function.Function;
import org.json.JSONObject;
import org.junit.Test;

/**
 * 6.4 (review 6.3b M1 to M4, L1, L2, I2 and the offline queue) on the JVM: only a 200 drops an outbox, a refusal parks
 * it, the background skips parked notes, prunes what the person no longer sees without losing unsent changes, stops on
 * a revoked key; the installation identity survives a sign-out; config files are bound to their name (with migration).
 */
public class App64Test {
    static final String V = "0123456789abcdef", N = "fedcba9876543210", N2 = "aaaaaaaaaaaaaaaa";
    static final String EP = "0123456789abcdef0123456789abcdef";

    /** Answer of the fake server: status line and body per request path. */
    static final class Answer {
        final String status, body;
        Answer(String status, String body) { this.status = status; this.body = body; }
    }

    static final class Fake implements AutoCloseable {
        final ServerSocket s;
        final List<String> seen = new CopyOnWriteArrayList<>();
        volatile Function<String, Answer> answer = p -> new Answer("200 OK", "{\"m\":[]}");

        Fake() throws Exception {
            s = new ServerSocket(0);
            Thread t = new Thread(() -> {
                while (!s.isClosed()) {
                    try (Socket c = s.accept()) {
                        BufferedReader in = new BufferedReader(new InputStreamReader(c.getInputStream(), StandardCharsets.ISO_8859_1));
                        String first = in.readLine();
                        java.util.Map<String, String> h = new java.util.HashMap<>();
                        for (String line; (line = in.readLine()) != null && !line.isEmpty(); ) {
                            int i = line.indexOf(':');
                            h.put(line.substring(0, i).trim().toLowerCase(), line.substring(i + 1).trim());
                        }
                        int len = h.containsKey("content-length") ? Integer.parseInt(h.get("content-length")) : 0;
                        StringBuilder body = new StringBuilder();
                        for (int i = 0; i < len; i++) body.append((char) in.read());
                        String path = first.split(" ")[1];
                        seen.add(first.split(" ")[0] + " " + path + " | " + h.get("x-device-proof") + " | " + body);
                        Answer a = answer.apply(path);
                        byte[] b = a.body.getBytes(StandardCharsets.UTF_8);
                        OutputStream o = c.getOutputStream();
                        o.write(("HTTP/1.1 " + a.status + "\r\nContent-Type: application/json\r\nConnection: close\r\nContent-Length: " + b.length + "\r\n\r\n").getBytes(StandardCharsets.ISO_8859_1));
                        o.write(b);
                        o.flush();
                    } catch (Exception e) {
                        if (s.isClosed()) return;
                    }
                }
            });
            t.setDaemon(true);
            t.start();
        }

        Net net() { return new Net(() -> new Net.Cfg("http://127.0.0.1:" + s.getLocalPort(), "t", "ab".repeat(16), "", "", "PROOF"), x -> { }); }

        int count(String part) {
            int n = 0;
            for (String x : seen) if (x.contains(part)) n++;
            return n;
        }

        @Override public void close() throws Exception { s.close(); }
    }

    private static BlockStore newStore() throws Exception {
        return new BlockStore(Files.createTempDirectory("bsa-64").toFile(), new BlockStoreTest.MemSealer());
    }

    // ------------------------------------------------------------------ outbox: only a 200 drops, a refusal parks

    @Test
    public void onlyA200DropsTheOutboxEveryRefusalKeepsAndParksIt() throws Exception {
        for (String status : new String[]{"400 Bad", "402 Payment", "403 Forbidden", "404 Gone", "413 Large"}) {
            try (Fake f = new Fake()) {
                f.answer = p -> new Answer(status, "{\"error\":\"sync_refused\"}");
                BlockStore store = newStore();
                BlockSync sync = new BlockSync(f.net(), store);
                store.append("out:" + V + ":" + N, "AAEB");
                store.append("out:" + V + ":" + N, "AAEC");
                sync.round(V, N, EP, Collections.emptyList());
                assertEquals(status, 2, store.size("out:" + V + ":" + N));
                assertEquals(status, status.substring(0, 3), store.get("park:" + V + ":" + N));
            }
        }
        try (Fake f = new Fake()) {
            BlockStore store = newStore();
            BlockSync sync = new BlockSync(f.net(), store);
            store.append("out:" + V + ":" + N, "AAEB");
            assertEquals(200, sync.round(V, N, EP, Collections.emptyList()).code);
            assertEquals(0, store.size("out:" + V + ":" + N));
            assertNull(store.get("park:" + V + ":" + N));
        }
        // Not a refusal (rate limit, server trouble, offline): kept, not parked, sent again.
        try (Fake f = new Fake()) {
            f.answer = p -> new Answer("429 Slow", "{}");
            BlockStore store = newStore();
            BlockSync sync = new BlockSync(f.net(), store);
            store.append("out:" + V + ":" + N, "AAEB");
            sync.round(V, N, EP, Collections.emptyList());
            assertEquals(1, store.size("out:" + V + ":" + N));
            assertNull(store.get("park:" + V + ":" + N));
        }
    }

    @Test
    public void theBackgroundNeverResendsAParkedOutbox() throws Exception {
        try (Fake f = new Fake()) {
            BlockStore store = newStore();
            BlockSync sync = new BlockSync(f.net(), store);
            store.append("out:" + V + ":" + N, "AAEB");
            store.put("ep:" + V + ":" + N, EP);
            store.put("park:" + V + ":" + N, "400");
            for (int i = 0; i < 3; i++) sync.background(false);
            assertEquals(0, f.count("/sync"));
            assertEquals(1, store.size("out:" + V + ":" + N));
            assertEquals(Collections.singletonList(V + ":" + N), sync.parked());
            // The page cleared the park mark when it opened the note: the outbox goes again.
            store.del("park:" + V + ":" + N);
            sync.background(false);
            assertEquals(1, f.count("/sync"));
            assertEquals(0, store.size("out:" + V + ":" + N));
        }
    }

    // ------------------------------------------------------------------ L1: what the person no longer sees

    @Test
    public void L1_aVaultTheBackgroundCannotReadAnyMoreLeavesThePhoneButNotItsUnsentChanges() throws Exception {
        try (Fake f = new Fake()) {
            f.answer = p -> p.contains("/changes") ? new Answer("404 Not Found", "{\"error\":\"not_found\"}") : new Answer("200 OK", "{\"m\":[]}");
            BlockStore store = newStore();
            BlockSync sync = new BlockSync(f.net(), store);
            store.put("cursor:" + V, "3");
            store.put("vault:" + V, "{\"rev\":3,\"notes\":[]}");
            store.put("y:" + V + ":" + N, "doc");
            store.put("s1:" + V + ":" + N, "sv");
            store.put("y:" + V + ":" + N2, "doc with unsent change");
            store.append("out:" + V + ":" + N2, "AAEB");
            store.put("ops:" + V, "[{\"kind\":\"create\",\"path\":\"Neu.md\"}]");
            sync.background(true);
            assertNull(store.get("vault:" + V));
            assertNull(store.get("cursor:" + V));
            assertNull(store.get("y:" + V + ":" + N));
            assertEquals("doc with unsent change", store.get("y:" + V + ":" + N2));
            assertEquals(1, store.size("out:" + V + ":" + N2));
            assertEquals("404", store.get("park:" + V + ":" + N2));
            assertTrue(store.get("ops:" + V).contains("Neu.md"));
        }
    }

    @Test
    public void L1_aNoteThatIsGoneLeavesThePhoneWhenNothingOfItIsUnsent() throws Exception {
        try (Fake f = new Fake()) {
            f.answer = p -> p.contains("/changes") ? new Answer("200 OK", "{\"rev\":9,\"changes\":[{\"id\":\"" + N + "\",\"path\":\"A.md\",\"content\":\"x\",\"rev\":9}]}") : new Answer("404 Not Found", "{\"error\":\"not_found\"}");
            BlockStore store = newStore();
            BlockSync sync = new BlockSync(f.net(), store);
            store.put("cursor:" + V, "3");
            store.put("y:" + V + ":" + N, "doc");
            store.put("s1:" + V + ":" + N, "sv");
            store.put("ep:" + V + ":" + N, EP);
            sync.background(true);
            assertNull(store.get("y:" + V + ":" + N));
            assertNull(store.get("s1:" + V + ":" + N));
            assertNull(store.get("ep:" + V + ":" + N));
        }
    }

    @Test
    public void L1_aRevokedKeyStopsTheBackground() throws Exception {
        try (Fake f = new Fake()) {
            f.answer = p -> new Answer("401 Unauthorized", "{\"error\":\"unauthorized\"}");
            BlockStore store = newStore();
            BlockSync sync = new BlockSync(f.net(), store);
            store.put("cursor:" + V, "3");
            store.put("cursor:" + "1111111111111111", "3");
            sync.background(true);
            assertTrue(sync.revoked);
            int asked = f.seen.size();
            assertEquals(1, asked);
            sync.background(true);
            assertEquals("no request after the key was refused", asked, f.seen.size());
        }
        // A second-factor question is not a revoked key.
        try (Fake f = new Fake()) {
            f.answer = p -> new Answer("401 Unauthorized", "{\"error\":\"totp_required\"}");
            BlockStore store = newStore();
            BlockSync sync = new BlockSync(f.net(), store);
            store.put("cursor:" + V, "3");
            sync.background(true);
            assertFalse(sync.revoked);
        }
    }

    // ------------------------------------------------------------------ M1: one installation, one device id

    @Test
    public void M1_theInstallationIdentitySurvivesASignOutAndGoesWithEveryRequest() throws Exception {
        File dir = Files.createTempDirectory("bsa-64ls").toFile();
        BlockStoreTest.MemSealer s = new BlockStoreTest.MemSealer(), d = new BlockStoreTest.MemSealer();
        LocalStore ls = new LocalStore(dir, s, d);
        String[] id = ls.installation();
        assertTrue(id[0].matches("[0-9a-f]{32}"));
        assertTrue(id[1].matches("[A-Za-z0-9_-]{43}"));
        ls.setConfig(new Net.Cfg("https://example.org", "key-A", id[0], "", "", id[1]), "user-a");
        ls.logout();
        assertNull(ls.config());
        assertArrayEquals("the same id after a sign-out", id, ls.installation());
        // A new start of the app (same files) keeps it too.
        assertArrayEquals(id, new LocalStore(dir, s, d).installation());
        // The proof is sent as X-Device-Proof.
        try (Fake f = new Fake()) {
            f.net().request("GET", "/v3/me", null);
            assertTrue(f.seen.get(0).contains("| PROOF |"));
        }
    }

    @Test
    public void M1_aSignInOf63KeepsItsDeviceId() throws Exception {
        File dir = Files.createTempDirectory("bsa-64ls").toFile();
        BlockStoreTest.MemSealer s = new BlockStoreTest.MemSealer(), d = new BlockStoreTest.MemSealer();
        // cfg2.bin of 6.3: no AAD, no user, no device file.
        String old = new JSONObject().put("server", "https://example.org").put("token", "k").put("dev", "ab".repeat(16)).put("pin", "").put("secret", "").toString();
        BlockStore.writeFile(new File(dir, "cfg2.bin"), s.seal(old.getBytes(StandardCharsets.UTF_8), null));
        LocalStore ls = new LocalStore(dir, s, d);
        assertEquals("ab".repeat(16), ls.config().dev);
        assertEquals("ab".repeat(16), ls.installation()[0]);
        assertFalse(ls.config().proof.isEmpty());
    }

    // ------------------------------------------------------------------ I2: config files bound to their name

    @Test
    public void I2_configFilesAreBoundToTheirNameAndOldFilesAreMigrated() throws Exception {
        File dir = Files.createTempDirectory("bsa-64ls").toFile();
        BlockStoreTest.MemSealer s = new BlockStoreTest.MemSealer(), d = new BlockStoreTest.MemSealer();
        String old = new JSONObject().put("server", "https://example.org").put("token", "k").put("dev", "ab".repeat(16)).toString();
        File cfg = new File(dir, "cfg2.bin");
        BlockStore.writeFile(cfg, s.seal(old.getBytes(StandardCharsets.UTF_8), null));
        LocalStore ls = new LocalStore(dir, s, d);
        assertEquals("k", ls.config().token);
        // Written again with its AAD: it no longer opens without it, and not as the operator file.
        byte[] raw = BlockStore.readFile(cfg);
        try { s.open(raw, null); fail("cfg still opens without AAD"); } catch (Exception expected) { /* bound now */ }
        try { s.open(raw, LocalStore.AAD_OPERATOR); fail("cfg opens as operator"); } catch (Exception expected) { /* bound now */ }
        assertNotEquals(0, s.open(raw, LocalStore.AAD_CFG).length);
        // Swapping cfg and operator (root needed) no longer hands the key to the page through the "operator" op.
        ls.setOperator("{\"name\":\"Betreiber\"}");
        File op = new File(dir, "operator2.bin");
        byte[] cfgBytes = BlockStore.readFile(cfg);
        BlockStore.writeFile(op, cfgBytes);
        assertEquals("", ls.operator());
    }

    // ------------------------------------------------------------------ L2: unsent changes before another sign-in

    @Test
    public void L2_unsentChangesAreKnownBeforeASignInWipesThem() throws Exception {
        File dir = Files.createTempDirectory("bsa-64ls").toFile();
        LocalStore ls = new LocalStore(dir, new BlockStoreTest.MemSealer(), new BlockStoreTest.MemSealer());
        assertFalse(ls.hasUnsent());
        ls.blocks.put("ops:" + V, "[]");
        assertFalse(ls.hasUnsent());
        ls.blocks.put("ops:" + V, "[{\"kind\":\"create\"}]");
        assertTrue(ls.hasUnsent());
        ls.blocks.put("ops:" + V, "[]");
        ls.blocks.append("out:" + V + ":" + N, "AAEB");
        assertTrue(ls.hasUnsent());
    }
}
