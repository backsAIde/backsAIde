package de.backsaide.app;

import static org.junit.Assert.assertArrayEquals;
import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNotNull;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertTrue;

import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.ServerSocket;
import java.net.Socket;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.Collections;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import org.json.JSONObject;
import org.junit.Test;

/**
 * 6.6: sharing to the app and quick capture. Shared data is untrusted: types by their bytes, sizes, content addresses
 * only, text without control characters; the bytes stay on the native side (encrypted, not readable through the
 * bridge) and go to the server from there, only to a vault's file route.
 */
public class ShareInboxTest {
    static byte[] png(int size) {
        byte[] b = new byte[size];
        byte[] head = {(byte) 0x89, 'P', 'N', 'G', 13, 10, 26, 10, 0, 0, 0, 13};
        System.arraycopy(head, 0, b, 0, head.length);
        return b;
    }

    @Test
    public void textIsCleanedAndCut() {
        assertEquals("a\nb\tc", ShareInbox.cleanText("a\r\nb\tc\u0000\u001b\u007f\u0085", 100));
        assertEquals(ShareInbox.MAX_TEXT, ShareInbox.cleanText("x".repeat(ShareInbox.MAX_TEXT + 50), ShareInbox.MAX_TEXT).length());
        assertEquals("", ShareInbox.cleanText(null, 10));
    }

    @Test
    public void picturesAreRecognisedByTheirBytesNotByTheAnnouncedType() {
        assertEquals("image/png", ShareInbox.sniff(png(20)));
        assertEquals("image/jpeg", ShareInbox.sniff(new byte[]{(byte) 0xff, (byte) 0xd8, (byte) 0xff, 0, 0, 0, 0, 0, 0, 0, 0, 0}));
        assertEquals("image/gif", ShareInbox.sniff("GIF89a......".getBytes(StandardCharsets.ISO_8859_1)));
        assertEquals("image/webp", ShareInbox.sniff("RIFF\0\0\0\0WEBPVP8 ".getBytes(StandardCharsets.ISO_8859_1)));
        for (String bad : new String[]{"<svg xmlns='http://www.w3.org/2000/svg'><script>alert(1)</script></svg>", "<html><script>x</script></html>", "%PDF-1.7 ........", "MZ.........."}) {
            assertNull(bad, ShareInbox.sniff(bad.getBytes(StandardCharsets.ISO_8859_1)));
            assertNull(bad, ShareInbox.image("x.png", bad.getBytes(StandardCharsets.ISO_8859_1), 1));
        }
        assertNull(ShareInbox.sniff(new byte[3]));
        assertTrue(ShareInbox.imageType("image/webp"));
        assertFalse(ShareInbox.imageType("image/svg+xml"));
        assertFalse(ShareInbox.imageType(null));
    }

    @Test
    public void onlyContentAddressesAndBoundedSizes() {
        assertTrue(ShareInbox.readable("content"));
        for (String s : new String[]{"file", "http", "https", "android.resource", "", null}) assertFalse(String.valueOf(s), ShareInbox.readable(s));
        assertNull("too large", ShareInbox.image("a.png", png(ShareInbox.MAX_IMAGE_BYTES + 1), 1));
        assertNull("empty", ShareInbox.image("a.png", new byte[0], 1));
        assertNotNull(ShareInbox.image("a.png", png(ShareInbox.MAX_IMAGE_BYTES), 1));
    }

    @Test
    public void namesLoseTheirPathAndGetTheRightEnding() {
        assertEquals("Urlaub.png", ShareInbox.safeName("Urlaub.jpg", "image/png", 5));
        assertEquals("Geteilt-5.jpg", ShareInbox.safeName("../../etc/passwd", "image/jpeg", 5));
        assertEquals("etcpasswd.jpg", ShareInbox.safeName("etc/passwd", "image/jpeg", 5));
        assertEquals("Geteilt-7.gif", ShareInbox.safeName(null, "image/gif", 7));
        assertEquals("Geteilt-7.webp", ShareInbox.safeName(".hidden", "image/webp", 7));
        assertFalse(ShareInbox.safeName("a\u0000b[[x]].png", "image/png", 1).matches(".*[\\[\\]\\u0000].*"));
    }

    @Test
    public void keptEncryptedThePageSeesNoBytesAndCannotReadTheEntry() throws Exception {
        File dir = Files.createTempDirectory("bsa-share").toFile();
        BlockStore store = new BlockStore(dir, new BlockStoreTest.MemSealer());
        ShareInbox in = new ShareInbox(store);
        assertEquals("", in.meta());
        byte[] pic = png(4000);
        List<ShareInbox.Image> imgs = new ArrayList<>();
        for (int i = 0; i < 6; i++) imgs.add(ShareInbox.image("Bild" + i + ".png", pic, 1));
        in.put("share", "Betreff\nzweite Zeile", "Text mit Link https://example.org", imgs);
        JSONObject meta = new JSONObject(in.meta());
        assertEquals("share", meta.getString("kind"));
        assertEquals("Betreff zweite Zeile", meta.getString("subject"));
        assertEquals(ShareInbox.MAX_IMAGES, meta.getJSONArray("images").length());
        assertFalse("no bytes for the page", in.meta().contains("data"));
        assertArrayEquals(pic, in.image(2).bytes);
        assertNull(in.image(9));
        // Not on disk in the clear, not reachable through the bridge's store operations.
        for (File f : dir.listFiles()) assertFalse(new String(Files.readAllBytes(f.toPath()), StandardCharsets.ISO_8859_1).contains("Betreff"));
        assertFalse(BridgeGate.entry(ShareInbox.ENTRY));
        in.clear();
        assertEquals("", in.meta());
        in.put("capture", null, null, Collections.emptyList());
        assertEquals("capture", new JSONObject(in.meta()).getString("kind"));
    }

    @Test
    public void aWaitingShareIsNeverReplacedOnlyAddedTo() throws Exception {
        // Review 6.6, O-2: another app sharing later cannot drop what the person shared first.
        BlockStore store = new BlockStore(Files.createTempDirectory("bsa-share2").toFile(), new BlockStoreTest.MemSealer());
        ShareInbox in = new ShareInbox(store);
        in.put("share", "Erstes", "Mein Text", Collections.singletonList(ShareInbox.image("eins.png", png(100), 1)));
        List<ShareInbox.Image> four = new ArrayList<>();
        for (int i = 0; i < 4; i++) four.add(ShareInbox.image("x" + i + ".png", png(50), 1));
        in.put("share", null, "Fremder Text", four);
        JSONObject m = new JSONObject(in.meta());
        assertEquals("Erstes\n\nMein Text\n\nFremder Text", m.getString("text"));
        assertEquals(ShareInbox.MAX_IMAGES, m.getJSONArray("images").length());
        assertEquals("eins.png", m.getJSONArray("images").getJSONObject(0).getString("name"));
        assertEquals(100, in.image(0).bytes.length);
        assertEquals(3, m.getJSONArray("images").getJSONObject(3).getInt("index"));
        assertTrue(ShareInbox.MAX_URIS <= 10);
    }

    @Test
    public void uploadPathOnlyToAVaultsFileRoute() {
        String hash = "a".repeat(64);
        assertEquals("/v3/vaults/0123456789abcdef/files/" + hash, ShareInbox.uploadPath("0123456789abcdef", "", hash));
        assertEquals("/v3/vaults/0123456789abcdef/files/" + hash + "?folder=K%C3%BCche%2FEinkauf", ShareInbox.uploadPath("0123456789abcdef", "Küche/Einkauf", hash));
        for (String[] bad : new String[][]{{"x", ""}, {"0123456789abcdef", "../a"}, {"0123456789abcdef", "/abs"}, {"0123456789abcdef", "a\\b"}, {"0123456789ABCDEF", ""}}) assertNull(Arrays.toString(bad), ShareInbox.uploadPath(bad[0], bad[1], hash));
        assertNull(ShareInbox.uploadPath("0123456789abcdef", "", "zz"));
    }

    @Test
    public void uploadSendsTheBytesWithNameAndKeyOnlyToTheFileRoute() throws Exception {
        List<Map<String, String>> seen = new ArrayList<>();
        List<byte[]> bodies = new ArrayList<>();
        ServerSocket s = new ServerSocket(0);
        Thread t = new Thread(() -> {
            while (!s.isClosed()) {
                try (Socket c = s.accept()) {
                    InputStream in = c.getInputStream();
                    ByteArrayOutputStream head = new ByteArrayOutputStream();
                    int last4 = 0;
                    while (true) {
                        int x = in.read();
                        if (x < 0) break;
                        head.write(x);
                        last4 = (last4 << 8) | x;
                        if (last4 == 0x0d0a0d0a) break;
                    }
                    String[] lines = head.toString("ISO-8859-1").split("\r\n");
                    Map<String, String> h = new HashMap<>();
                    h.put(":line", lines[0]);
                    for (int i = 1; i < lines.length; i++) {
                        int k = lines[i].indexOf(':');
                        if (k > 0) h.put(lines[i].substring(0, k).trim().toLowerCase(), lines[i].substring(k + 1).trim());
                    }
                    int len = Integer.parseInt(h.getOrDefault("content-length", "0"));
                    byte[] body = new byte[len];
                    int got = 0;
                    while (got < len) got += in.read(body, got, len - got);
                    seen.add(h);
                    bodies.add(body);
                    byte[] out = "{\"file\":{\"hash\":\"h\",\"name\":\"n\"}}".getBytes(StandardCharsets.UTF_8);
                    OutputStream o = c.getOutputStream();
                    o.write(("HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nConnection: close\r\nContent-Length: " + out.length + "\r\n\r\n").getBytes(StandardCharsets.ISO_8859_1));
                    o.write(out);
                    o.flush();
                } catch (Exception e) {
                    return;
                }
            }
        });
        t.start();
        try {
            Net.Cfg cfg = new Net.Cfg("http://127.0.0.1:" + s.getLocalPort(), "schluessel", "ab".repeat(16), "", "geheim");
            Net net = new Net(() -> cfg, x -> { });
            byte[] pic = png(300);
            String path = ShareInbox.uploadPath("0123456789abcdef", "Eingang", ShareInbox.sha256(pic));
            Net.Resp r = net.upload(path, pic, "Mein Bild.png");
            assertEquals(200, r.code);
            Map<String, String> h = seen.get(0);
            assertTrue(h.get(":line").startsWith("PUT /v3/vaults/0123456789abcdef/files/" + ShareInbox.sha256(pic) + "?folder=Eingang "));
            assertEquals("application/octet-stream", h.get("content-type"));
            assertEquals("Mein%20Bild.png", h.get("x-file-name"));
            assertEquals("Bearer schluessel", h.get("authorization"));
            assertEquals("geheim", h.get("x-device-secret"));
            assertArrayEquals(pic, bodies.get(0));
            // Anything else than a vault's file route is refused before it leaves the phone.
            for (String bad : new String[]{"/v3/vaults/0123456789abcdef/notes", "/v2/files/" + "a".repeat(64), "/mcp", "/v3/vaults/0123456789abcdef/files/" + "a".repeat(64) + "?folder=../x&y=1"})
                assertEquals(bad, 400, net.upload(bad, pic, "x").code);
            assertEquals(1, seen.size());
        } finally {
            s.close();
        }
    }
}
