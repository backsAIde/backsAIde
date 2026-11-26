package de.backsaide.app;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;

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
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.TimeUnit;
import org.junit.Test;

/**
 * Independent review 6.3 (Android side). Every test asserts the SECURE behaviour: a failing test is an open finding,
 * a passing one is a check that holds. No product code is changed.
 */
public class Review63Test {
    static final String V = "0123456789abcdef", N = "fedcba9876543210";
    /** Since the fix of A-4 the outbox goes only with the epoch of its document (taken over: the rounds now pass one). */
    static final String EP = "0123456789abcdef0123456789abcdef";

    /** A minimal HTTP server: records "METHOD path | authorization | body", answers with {@code answer}, may wait on a latch first. */
    static final class Mini implements AutoCloseable {
        final ServerSocket s;
        final List<String> seen = new CopyOnWriteArrayList<>();
        final CountDownLatch arrived = new CountDownLatch(1);
        volatile CountDownLatch hold;
        volatile String status = "200 OK", extraHeaders = "";
        volatile java.util.function.Function<String, String> answer = p -> "{}";

        Mini() throws Exception {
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
                        seen.add(first.split(" ")[0] + " " + path + " | " + h.get("authorization") + " | " + body);
                        arrived.countDown();
                        CountDownLatch l = hold;
                        if (l != null) l.await(10, TimeUnit.SECONDS);
                        byte[] b = answer.apply(path).getBytes(StandardCharsets.UTF_8);
                        OutputStream o = c.getOutputStream();
                        o.write(("HTTP/1.1 " + status + "\r\nContent-Type: application/json\r\n" + extraHeaders + "Connection: close\r\nContent-Length: " + b.length + "\r\n\r\n").getBytes(StandardCharsets.ISO_8859_1));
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

        String base() { return "http://127.0.0.1:" + s.getLocalPort(); }

        @Override public void close() throws Exception { s.close(); }
    }

    private static BlockStore newStore() throws Exception {
        return new BlockStore(Files.createTempDirectory("bsa-r63").toFile(), new BlockStoreTest.MemSealer());
    }

    private static boolean emptyTree(File d) {
        File[] k = d.listFiles();
        if (k == null) return true;
        for (File f : k) if (f.isFile() || !emptyTree(f)) return false;
        return true;
    }

    // ------------------------------------------------------------------ A-1 path allow-list

    /**
     * A-1: Net.pathAllowed only refuses a literal "..". The server routes with WHATWG URL parsing, which treats "%2e%2e",
     * ".%2e" and "%2e." as ".." (node: new URL('/v2/%2e%2e/mcp','http://local').pathname === '/mcp'); OkHttp on Android
     * normalises them the same way before sending. So the page can reach /mcp, /oauth/... and the setup pages with the
     * device key and device secret, which the allow-list is meant to forbid.
     */
    @Test
    public void a1_percentEncodedDotSegmentsAreRefused() {
        for (String bad : new String[]{"/v2/%2e%2e/mcp", "/v3/.%2E/oauth/authorize", "/v2/%2E./setup", "/v3/%2e%2e/%2e%2e/oauth/token"})
            assertFalse(bad + " leaves /v2 and /v3 on the server", Net.pathAllowed(bad));
    }

    // ------------------------------------------------------------------ A-2 logout during a background round

    /**
     * A-2: LocalStore.logout wipes the BlockStore (and deletes the Keystore keys) without waiting for a background round
     * that is in flight. The round then writes the vault's change list and cursor (and a note's inbox) back into the
     * freshly wiped store, sealed with a newly made key: data of the signed-out person stays on the phone, and its
     * cursor makes the next person's background sync ask for that vault.
     */
    @Test
    public void a2_logoutDuringBackgroundRoundLeavesNothingBehind() throws Exception {
        try (Mini m = new Mini()) {
            m.hold = new CountDownLatch(1);
            m.answer = p -> p.contains("/changes") ? "{\"rev\":7,\"changes\":[{\"id\":\"" + N + "\",\"path\":\"Geheim.md\",\"content\":\"Inhalt von Person A\",\"rev\":7}]}" : "{\"m\":[]}";
            Net.Cfg[] cfg = {new Net.Cfg(m.base(), "token-A", "ab".repeat(16), "", "")};
            Net net = new Net(() -> cfg[0], s -> { });
            File dir = Files.createTempDirectory("bsa-r63").toFile();
            BlockStore store = new BlockStore(dir, new BlockStoreTest.MemSealer());
            BlockSync sync = new BlockSync(net, store);
            store.put("cursor:" + V, "0");
            store.put("vault:" + V, "{\"rev\":0,\"notes\":[]}");
            Thread bg = new Thread(() -> { try { sync.background(true); } catch (Exception ignored) { } });
            bg.start();
            assertTrue(m.arrived.await(10, TimeUnit.SECONDS));
            // Sign-out as LocalStore.logout does it (cfg = null, blocks.wipe(); the keys would go too).
            cfg[0] = null;
            store.wipe();
            m.hold.countDown();
            bg.join(10_000);
            assertTrue("after sign-out no offline data of the person is left (found entries " + store.names('e', "") + ", lists " + store.names('l', "") + ")", emptyTree(dir));
        }
    }

    // ------------------------------------------------------------------ A-3 an oversized outbox item

    /**
     * A-3: BlockSync.round stops at the first outbox item that does not fit into 3 MiB and sends nothing of the outbox
     * then. One oversized change (BlockStore takes up to 32 MiB per item) blocks every later change of that note for
     * good: the page's round still gets 200, so nobody notices.
     */
    @Test
    public void a3_oneOversizedOutboxItemDoesNotBlockLaterChanges() throws Exception {
        try (Mini m = new Mini()) {
            m.answer = p -> "{\"m\":[]}";
            Net net = new Net(() -> new Net.Cfg(m.base(), "t", "ab".repeat(16), "", ""), s -> { });
            BlockStore store = newStore();
            BlockSync sync = new BlockSync(net, store);
            String out = "out:" + V + ":" + N;
            char[] big = new char[3 * 1024 * 1024 + 10];
            java.util.Arrays.fill(big, 'A');
            store.append(out, new String(big));
            store.append(out, "U01BTExfTEFURVJfRURJVA==");
            for (int i = 0; i < 3; i++) assertEquals(200, sync.round(V, N, EP, Collections.singletonList("AAABAA==")).code);
            boolean laterSent = false;
            for (String s : m.seen) if (s.contains("U01BTExfTEFURVJfRURJVA==")) laterSent = true;
            assertTrue("a later change of the note reaches the server (outbox still holds " + store.size(out) + " items)", laterSent);
        }
    }

    // ------------------------------------------------------------------ A-4 clear while a round is in flight

    /**
     * A-4: list sequence numbers restart at 1 after a list was emptied, and Bridge "clear" (page restart after a new
     * epoch, prune) does not take BlockSync.LOCK. When the page clears the outbox and queues a new change while a
     * background round is in flight, the round's dropUpTo(last) deletes the NEW change, which was never sent.
     */
    @Test
    public void a4_clearDuringAroundNeverDeletesAnUnsentChange() throws Exception {
        try (Mini m = new Mini()) {
            m.hold = new CountDownLatch(1);
            m.answer = p -> "{\"m\":[]}";
            Net net = new Net(() -> new Net.Cfg(m.base(), "t", "ab".repeat(16), "", ""), s -> { });
            BlockStore store = newStore();
            BlockSync sync = new BlockSync(net, store);
            String out = "out:" + V + ":" + N;
            store.append(out, "T0xEMQ==");
            store.append(out, "T0xEMg==");
            Thread bg = new Thread(() -> { try { sync.round(V, N, EP, Collections.emptyList()); } catch (Exception ignored) { } });
            bg.start();
            assertTrue(m.arrived.await(10, TimeUnit.SECONDS));
            // The page (Bridge serial thread, no LOCK): clear the outbox, queue a fresh change.
            store.clear(out);
            store.append(out, "TkVVRVI=");
            m.hold.countDown();
            bg.join(10_000);
            assertEquals("the new, unsent change is still in the outbox", 1, store.size(out));
        }
    }

    // ------------------------------------------------------------------ checks that hold

    /** Holds: the native layer never follows a redirect, so key and device secret never go to another host or path. */
    @Test
    public void holds_noRedirectCarriesTheKeyAway() throws Exception {
        try (Mini other = new Mini(); Mini m = new Mini()) {
            m.status = "302 Found";
            m.extraHeaders = "Location: " + other.base() + "/steal\r\n";
            Net net = new Net(() -> new Net.Cfg(m.base(), "token-A", "ab".repeat(16), "", "s".repeat(20)), s -> { });
            assertEquals(302, net.request("GET", "/v3/me", null).code);
            assertEquals(0, other.seen.size());
        }
    }

    /** Holds: headers cannot be injected through method or path; methods outside the list are refused before sending. */
    @Test
    public void holds_methodAndPathCannotInjectHeaders() {
        Net net = new Net(() -> new Net.Cfg("http://127.0.0.1:1", "t", "ab".repeat(16), "", ""), s -> { });
        assertEquals(400, net.request("GET\r\nX-Evil: 1", "/v3/me", null).code);
        assertEquals(400, net.request("GET", "/v3/me\r\nX-Evil: 1", null).code);
        assertEquals(400, net.request("HEAD", "/v3/me", null).code);
        assertFalse(Net.pathAllowed("/v3@evil.example/x"));
    }

    /** Holds: the store names the page may use never include the sign-in, the index or names with path characters. */
    @Test
    public void holds_storeNamesAreClosed() {
        for (String bad : new String[]{"cfg2", "index", "../cfg2.bin", "y:" + V + ":" + N + ":x", "vault:" + V.toUpperCase(), "boot\n"})
            assertFalse(bad, BridgeGate.entry(bad) || BridgeGate.list(bad));
    }
}
