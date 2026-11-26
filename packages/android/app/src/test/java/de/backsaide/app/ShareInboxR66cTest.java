package de.backsaide.app;

import static org.junit.Assert.assertArrayEquals;
import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertTrue;

import java.nio.file.Files;
import java.util.ArrayList;
import java.util.Base64;
import java.util.Collections;
import java.util.List;
import java.util.concurrent.CountDownLatch;
import org.json.JSONObject;
import org.junit.Test;

/**
 * Review 6.6c: R66C-6 (shares taken at the same moment from several threads, each with its own ShareInbox instance,
 * are all kept; the page clears only the versions it saw) and O-4 (pictures are kept and read one at a time, never all
 * of them in one value).
 */
public class ShareInboxR66cTest {
    static BlockStore store(String name) throws Exception {
        return new BlockStore(Files.createTempDirectory(name).toFile(), new BlockStoreTest.MemSealer());
    }

    @Test
    public void sharesFromManyThreadsAtOnceAreAllKept() throws Exception {
        BlockStore b = store("bsa-r66c-1");
        int n = 12;
        CountDownLatch go = new CountDownLatch(1);
        List<Thread> threads = new ArrayList<>();
        List<Throwable> errors = Collections.synchronizedList(new ArrayList<>());
        for (int i = 0; i < n; i++) {
            final int k = i;
            Thread t = new Thread(() -> {
                try {
                    go.await();
                    // A new instance per share, as MainActivity and the bridge make them.
                    new ShareInbox(b).put("share", null, "Teil-" + k, Collections.emptyList());
                } catch (Throwable e) {
                    errors.add(e);
                }
            });
            threads.add(t);
            t.start();
        }
        go.countDown();
        for (Thread t : threads) t.join();
        assertTrue(errors.toString(), errors.isEmpty());
        String text = new JSONObject(new ShareInbox(b).meta()).getString("text");
        for (int i = 0; i < n; i++) assertTrue("lost: Teil-" + i + " in " + text, text.contains("Teil-" + i + "\n") || text.endsWith("Teil-" + i));
    }

    @Test
    public void theBridgeClearsOnlyWhatThePageSaw() throws Exception {
        BlockStore b = store("bsa-r66c-2");
        new ShareInbox(b).put("share", "Erstes", "Mein Text", Collections.singletonList(ShareInbox.image("eins.png", ShareInboxTest.png(100), 1)));
        String seen = new JSONObject(new ShareInbox(b).meta()).getString("v");
        // A second share arrives while the page is saving the first one.
        new ShareInbox(b).put("share", null, "Danach geteilt", Collections.singletonList(ShareInbox.image("zwei.png", ShareInboxTest.png(200), 1)));
        new ShareInbox(b).clear(seen);
        JSONObject left = new JSONObject(new ShareInbox(b).meta());
        assertEquals("Danach geteilt", left.getString("text"));
        assertEquals(1, left.getJSONArray("images").length());
        assertEquals("zwei.png", left.getJSONArray("images").getJSONObject(0).getString("name"));
        assertEquals(200, new ShareInbox(b).image(0).bytes.length);
        assertFalse(seen.equals(left.getString("v")));
        // A stale version clears nothing; the right one clears the rest, pictures included.
        new ShareInbox(b).clear(seen);
        assertEquals("Danach geteilt", new JSONObject(new ShareInbox(b).meta()).getString("text"));
        new ShareInbox(b).clear(left.getString("v"));
        assertEquals("", new ShareInbox(b).meta());
        assertTrue(b.names('e', ShareInbox.IMAGE_PREFIX).isEmpty());
        assertNull(b.get(ShareInbox.ENTRY));
    }

    @Test
    public void aClearRacingAShareNeverLosesTheNewOne() throws Exception {
        for (int round = 0; round < 20; round++) {
            BlockStore b = store("bsa-r66c-3");
            new ShareInbox(b).put("share", null, "alt", Collections.emptyList());
            String seen = new JSONObject(new ShareInbox(b).meta()).getString("v");
            CountDownLatch go = new CountDownLatch(1);
            Thread share = new Thread(() -> {
                try {
                    go.await();
                    new ShareInbox(b).put("share", null, "neu", Collections.emptyList());
                } catch (Exception e) {
                    throw new RuntimeException(e);
                }
            });
            Thread clear = new Thread(() -> {
                try {
                    go.await();
                    new ShareInbox(b).clear(seen);
                } catch (Exception e) {
                    throw new RuntimeException(e);
                }
            });
            share.start();
            clear.start();
            go.countDown();
            share.join();
            clear.join();
            assertEquals("neu", new JSONObject(new ShareInbox(b).meta()).getString("text"));
        }
    }

    @Test
    public void picturesAreKeptOneByOneNotInsideTheShareEntry() throws Exception {
        BlockStore b = store("bsa-r66c-4");
        byte[] pic = ShareInboxTest.png(300_000);
        List<ShareInbox.Image> imgs = new ArrayList<>();
        for (int i = 0; i < 6; i++) imgs.add(ShareInbox.image("Bild" + i + ".png", pic, 1));
        new ShareInbox(b).put("share", null, "Bilder", imgs);
        assertTrue("the share entry holds no picture bytes", b.get(ShareInbox.ENTRY).length() < 5_000);
        assertEquals(ShareInbox.MAX_IMAGES, b.names('e', ShareInbox.IMAGE_PREFIX).size());
        assertArrayEquals(pic, new ShareInbox(b).image(3).bytes);
        assertNull(new ShareInbox(b).image(4));
        assertFalse(BridgeGate.entry(b.names('e', ShareInbox.IMAGE_PREFIX).get(0)));
        // More pictures later: still at most MAX_IMAGES in all.
        new ShareInbox(b).put("share", null, "mehr", Collections.singletonList(ShareInbox.image("x.png", pic, 1)));
        assertEquals(ShareInbox.MAX_IMAGES, new JSONObject(new ShareInbox(b).meta()).getJSONArray("images").length());
        new ShareInbox(b).clear();
        assertTrue(b.names('e', ShareInbox.IMAGE_PREFIX).isEmpty());
    }

    @Test
    public void aShareWaitingFromVersion66IsTakenOver() throws Exception {
        BlockStore b = store("bsa-r66c-5");
        byte[] pic = ShareInboxTest.png(500);
        String old = new JSONObject().put("kind", "share").put("subject", "Alt").put("text", "Von 6.6").put("at", 1)
                .put("images", new org.json.JSONArray().put(new JSONObject().put("index", 0).put("name", "a.png").put("mime", "image/png").put("size", 500)
                        .put("data", Base64.getEncoder().encodeToString(pic)))).toString();
        b.put(ShareInbox.ENTRY, old);
        JSONObject m = new JSONObject(new ShareInbox(b).meta());
        assertEquals("Alt", m.getString("subject"));
        assertEquals("Von 6.6", m.getString("text"));
        assertArrayEquals(pic, new ShareInbox(b).image(0).bytes);
        assertFalse(b.get(ShareInbox.ENTRY).contains("data"));
    }
}
