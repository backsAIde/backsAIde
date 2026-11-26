package de.backsaide.app;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;

import java.util.Collections;
import org.json.JSONObject;
import org.junit.Test;

/**
 * Review 6.7c, observation on ShareInbox: with all {@link ShareInbox#MAX_PARTS} parts taken, a new share was merged
 * into the last part and that part got a new version, so a page that had saved the old last part could not clear it
 * and the person was offered the already saved text again.
 */
public class ShareInboxR67cTest {
    @Test
    public void aSavedPartIsNotOfferedAgainAfterTheTwentiethShare() throws Exception {
        BlockStore b = ShareInboxR66cTest.store("bsa-r67c-1");
        for (int i = 0; i < ShareInbox.MAX_PARTS; i++) new ShareInbox(b).put("share", null, "Teil-" + i, Collections.emptyList());
        String seen = new JSONObject(new ShareInbox(b).meta()).getString("v");
        // The page saves these 20 parts; meanwhile one more share arrives (merged into the last part).
        new ShareInbox(b).put("share", null, "Danach", Collections.singletonList(ShareInbox.image("neu.png", ShareInboxTest.png(50), 1)));
        new ShareInbox(b).clear(seen);
        JSONObject left = new JSONObject(new ShareInbox(b).meta());
        assertEquals("only the new share waits", "Danach", left.getString("text"));
        assertFalse("the saved last part is not offered again", left.getString("text").contains("Teil-19"));
        assertEquals(1, left.getJSONArray("images").length());
        assertEquals(50, new ShareInbox(b).image(0).bytes.length);
        new ShareInbox(b).clear(left.getString("v"));
        assertEquals("", new ShareInbox(b).meta());
        assertTrue(b.names('e', ShareInbox.IMAGE_PREFIX).isEmpty());
    }

    @Test
    public void mergedSharesStayCompleteUntilSaved() throws Exception {
        BlockStore b = ShareInboxR66cTest.store("bsa-r67c-2");
        for (int i = 0; i < ShareInbox.MAX_PARTS + 3; i++) new ShareInbox(b).put("share", null, "T" + i, Collections.emptyList());
        String text = new JSONObject(new ShareInbox(b).meta()).getString("text");
        for (int i = 0; i < ShareInbox.MAX_PARTS + 3; i++) assertTrue("T" + i, text.contains("T" + i));
        new ShareInbox(b).clear(new JSONObject(new ShareInbox(b).meta()).getString("v"));
        assertEquals("", new ShareInbox(b).meta());
    }
}
