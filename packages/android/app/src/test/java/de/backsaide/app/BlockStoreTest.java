package de.backsaide.app;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertTrue;
import static org.junit.Assert.fail;

import java.io.File;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.security.SecureRandom;
import java.util.Arrays;
import java.util.List;
import javax.crypto.Cipher;
import javax.crypto.Mac;
import javax.crypto.spec.GCMParameterSpec;
import javax.crypto.spec.SecretKeySpec;
import org.junit.Before;
import org.junit.Test;

/**
 * The app's offline store (6.3) on the JVM, with an AES-GCM key in memory in place of the Android Keystore: entries and
 * lists, nothing readable on disk, tampering and moved files refused, another key opens nothing, sign-out wipes.
 */
public class BlockStoreTest {
    /** The same block format as {@link KeystoreSealer}, with a key in memory. */
    static final class MemSealer implements Sealer {
        final byte[] key = new byte[32], mac = new byte[32];
        MemSealer() { new SecureRandom().nextBytes(key); new SecureRandom().nextBytes(mac); }
        @Override public byte[] seal(byte[] plain, byte[] aad) throws Exception {
            byte[] iv = new byte[12];
            new SecureRandom().nextBytes(iv);
            Cipher c = Cipher.getInstance("AES/GCM/NoPadding");
            c.init(Cipher.ENCRYPT_MODE, new SecretKeySpec(key, "AES"), new GCMParameterSpec(128, iv));
            if (aad != null) c.updateAAD(aad);
            byte[] ct = c.doFinal(plain);
            byte[] out = new byte[1 + iv.length + ct.length];
            out[0] = (byte) iv.length;
            System.arraycopy(iv, 0, out, 1, iv.length);
            System.arraycopy(ct, 0, out, 1 + iv.length, ct.length);
            return out;
        }
        @Override public byte[] open(byte[] sealed, byte[] aad) throws Exception {
            int il = sealed[0] & 255;
            Cipher c = Cipher.getInstance("AES/GCM/NoPadding");
            c.init(Cipher.DECRYPT_MODE, new SecretKeySpec(key, "AES"), new GCMParameterSpec(128, sealed, 1, il));
            if (aad != null) c.updateAAD(aad);
            return c.doFinal(sealed, 1 + il, sealed.length - 1 - il);
        }
        @Override public String name(String plain) throws Exception {
            Mac m = Mac.getInstance("HmacSHA256");
            m.init(new SecretKeySpec(mac, "HmacSHA256"));
            StringBuilder sb = new StringBuilder();
            for (byte b : m.doFinal(plain.getBytes(StandardCharsets.UTF_8))) sb.append(String.format("%02x", b & 255));
            return sb.toString();
        }
    }

    private File dir;
    private MemSealer sealer;
    private BlockStore store;

    @Before
    public void setUp() throws Exception {
        dir = Files.createTempDirectory("bsa-blocks").toFile();
        sealer = new MemSealer();
        store = new BlockStore(dir, sealer);
    }

    private static boolean anyFileContains(File d, String text) throws Exception {
        File[] files = d.listFiles();
        if (files == null) return false;
        for (File f : files) {
            if (f.isDirectory()) { if (anyFileContains(f, text)) return true; continue; }
            if (f.getName().contains(text)) return true;
            if (new String(Files.readAllBytes(f.toPath()), StandardCharsets.ISO_8859_1).contains(text)) return true;
        }
        return false;
    }

    @Test
    public void entriesAndListsRoundTrip() throws Exception {
        assertNull(store.get("vault:0123456789abcdef"));
        store.put("vault:0123456789abcdef", "{\"notes\":[\"Geheimer Plan\"]}");
        assertEquals("{\"notes\":[\"Geheimer Plan\"]}", store.get("vault:0123456789abcdef"));
        store.put("vault:0123456789abcdef", "neu");
        assertEquals("neu", store.get("vault:0123456789abcdef"));
        String out = "out:0123456789abcdef:fedcba9876543210";
        long s1 = store.append(out, "AAA=");
        long s2 = store.append(out, "BBB=");
        assertTrue(s2 > s1);
        store.append(out, "CCC=");
        List<BlockStore.Item> items = store.items(out);
        assertEquals(3, items.size());
        assertEquals("BBB=", items.get(1).value);
        store.dropUpTo(out, s2);
        assertEquals(1, store.size(out));
        assertEquals("CCC=", store.items(out).get(0).value);
        assertTrue("a number is never given twice", store.append(out, "DDD=") > s2);
        assertEquals(Arrays.asList(out), store.names('l', "out:"));
        assertEquals(Arrays.asList("vault:0123456789abcdef"), store.names('e', "vault:"));
        store.clear(out);
        assertEquals(0, store.size(out));
        assertTrue(store.names('l', "out:").isEmpty());
        store.del("vault:0123456789abcdef");
        assertNull(store.get("vault:0123456789abcdef"));
    }

    @Test
    public void nothingIsReadableOnDiskAndNamesSayNothing() throws Exception {
        store.put("vault:0123456789abcdef", "Geheimer Plan für den Urlaub");
        store.append("out:0123456789abcdef:fedcba9876543210", "Geheimer Plan");
        assertFalse("contents are encrypted", anyFileContains(dir, "Geheimer"));
        assertFalse("file names do not show vault or note ids", anyFileContains(dir, "0123456789abcdef"));
        assertFalse(anyFileContains(dir, "vault"));
    }

    @Test
    public void anotherKeyOpensNothing() throws Exception {
        store.put("boot", "{\"me\":1}");
        BlockStore other = new BlockStore(dir, new MemSealer());
        // The name hash differs (nothing found) or the block does not open: either way nothing is read.
        try { assertNull(other.get("boot")); } catch (Exception expected) { /* refused */ }
        try { other.names('e', ""); fail("the index opened with another key"); } catch (Exception expected) { /* refused */ }
    }

    @Test
    public void changedOrMovedFilesAreRefused() throws Exception {
        store.put("y:0123456789abcdef:fedcba9876543210", "A");
        store.put("y:0123456789abcdef:1111111111111111", "B");
        File a = new File(dir, "e-" + sealer.name("e:y:0123456789abcdef:fedcba9876543210"));
        File b = new File(dir, "e-" + sealer.name("e:y:0123456789abcdef:1111111111111111"));
        // A file copied over another name does not open (the name is bound into the block).
        Files.copy(a.toPath(), b.toPath(), java.nio.file.StandardCopyOption.REPLACE_EXISTING);
        try { store.get("y:0123456789abcdef:1111111111111111"); fail("moved block opened"); } catch (Exception expected) { /* refused */ }
        // A changed byte does not open.
        byte[] raw = Files.readAllBytes(a.toPath());
        raw[raw.length - 1] ^= 1;
        Files.write(a.toPath(), raw);
        try { store.get("y:0123456789abcdef:fedcba9876543210"); fail("changed block opened"); } catch (Exception expected) { /* refused */ }
    }

    @Test
    public void pruneRemovesWhatThePersonNoLongerSees() throws Exception {
        String v = "0123456789abcdef", w = "1111111111111111", seen = "aaaaaaaaaaaaaaaa", hidden = "bbbbbbbbbbbbbbbb", sent = "cccccccccccccccc";
        for (String n : new String[]{seen, hidden, sent}) {
            store.put("y:" + v + ":" + n, "doc");
            store.put("s1:" + v + ":" + n, "sv");
            store.append("in:" + v + ":" + n, "answer");
        }
        store.append("out:" + v + ":" + seen, "change");
        store.append("out:" + v + ":" + hidden, "change");
        store.put("vault:" + v, "copy");
        store.put("ops:" + v, "[{\"kind\":\"create\"}]");
        store.put("vault:" + w, "other copy");
        store.put("y:" + w + ":" + seen, "doc of another vault");
        BlockSync sync = new BlockSync(null, store);
        sync.prune(v, new java.util.HashSet<>(Arrays.asList(seen)));
        assertEquals("doc", store.get("y:" + v + ":" + seen));
        assertEquals(1, store.size("out:" + v + ":" + seen));
        // A hidden note without unsent changes goes completely.
        assertNull(store.get("y:" + v + ":" + sent));
        assertNull(store.get("s1:" + v + ":" + sent));
        assertEquals(0, store.size("in:" + v + ":" + sent));
        // A hidden note with unsent changes (6.4): document and outbox stay, parked, for the page to save as a copy.
        assertEquals("doc", store.get("y:" + v + ":" + hidden));
        assertEquals(1, store.size("out:" + v + ":" + hidden));
        assertEquals("404", store.get("park:" + v + ":" + hidden));
        assertNull(store.get("s1:" + v + ":" + hidden));
        assertEquals(0, store.size("in:" + v + ":" + hidden));
        assertEquals("copy", store.get("vault:" + v));
        // A whole vault the person left: the copy goes, unsent changes and the offline queue stay.
        sync.prune(v, null);
        assertNull(store.get("vault:" + v));
        assertEquals("doc", store.get("y:" + v + ":" + seen));
        assertEquals(1, store.size("out:" + v + ":" + seen));
        assertEquals("404", store.get("park:" + v + ":" + seen));
        assertEquals("[{\"kind\":\"create\"}]", store.get("ops:" + v));
        assertEquals("other copy", store.get("vault:" + w));
        assertEquals("doc of another vault", store.get("y:" + w + ":" + seen));
    }

    @Test
    public void badNamesAndWipe() throws Exception {
        for (String bad : new String[]{"", "../x", "a/b", "x".repeat(200), "e:\n"}) {
            try { store.put(bad, "x"); fail("name accepted: " + bad); } catch (IllegalArgumentException expected) { /* refused */ }
        }
        store.put("boot", "x");
        store.append("chg:0123456789abcdef", "y");
        store.wipe();
        assertFalse(dir.exists());
        assertNull(new BlockStore(dir, sealer).get("boot"));
    }
}
