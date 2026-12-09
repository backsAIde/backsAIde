package de.backsaide.app;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertTrue;

import org.junit.Test;

/** 9.0.0: the server watch tells the person only what really happened after a restart of the server. */
public class ServerWatchTest {
    private static final ServerWatch.Notice NONE = ServerWatch.Notice.NONE, REOPENED = ServerWatch.Notice.REOPENED, LOCKED = ServerWatch.Notice.STILL_LOCKED;

    @Test
    public void openServerOrNoAnswerSaysNothing() {
        assertEquals(NONE, ServerWatch.decide(false, 0, null));
        assertEquals(NONE, ServerWatch.decide(null, 0, null));
    }

    @Test
    public void adminKeyOpenedTheServer() {
        assertEquals(REOPENED, ServerWatch.decide(true, 200, false));
    }

    @Test
    public void keyWithoutAdminRightsLeavesItLocked() {
        assertEquals(LOCKED, ServerWatch.decide(true, 503, true));
        assertEquals(LOCKED, ServerWatch.decide(true, 401, true));
    }

    @Test
    public void networkGoneMeanwhileSaysNothing() {
        assertEquals(NONE, ServerWatch.decide(true, Net.OFFLINE, true));
        assertEquals(NONE, ServerWatch.decide(true, 200, null));
    }

    @Test
    public void healthAnswerIsRead() {
        assertTrue(ServerWatch.lockedOf(new Net.Resp(200, "{\"ok\":true,\"locked\":true}")));
        assertFalse(ServerWatch.lockedOf(new Net.Resp(200, "{\"ok\":true,\"locked\":false}")));
        assertNull(ServerWatch.lockedOf(new Net.Resp(Net.OFFLINE, "")));
        assertNull(ServerWatch.lockedOf(new Net.Resp(200, "kein json")));
        assertNull(ServerWatch.lockedOf(null));
        // an older server without the field counts as open; a stopped move to 6.0 is no case for the notice
        assertFalse(ServerWatch.lockedOf(new Net.Resp(200, "{\"ok\":true}")));
        assertNull(ServerWatch.lockedOf(new Net.Resp(200, "{\"ok\":true,\"locked\":true,\"migrationBlocked\":true}")));
    }

    @Test
    public void reviewCases() {
        // admin key, but the server stays locked: still locked
        assertEquals(LOCKED, ServerWatch.decide(true, 200, true));
        // the key opened it although the device still waits for approval: nothing to say
        assertEquals(NONE, ServerWatch.decide(true, 401, false));
    }

    @Test
    public void agentMissingTwiceInARowGivesOneNotice() {
        Net.Resp away = new Net.Resp(200, "{\"rechner\":null,\"paired\":true,\"claudeStarts\":\"none\",\"running\":0}");
        Net.Resp there = new Net.Resp(200, "{\"rechner\":{\"name\":\"PC\"},\"paired\":true}");
        int c = ServerWatch.nextMissing(0, away);
        assertEquals(1, c);
        c = ServerWatch.nextMissing(c, away);
        assertEquals(ServerWatch.AGENT_NOTICE_AFTER, c);
        // a third and fourth check: the count goes past the notice, so it does not come again
        c = ServerWatch.nextMissing(ServerWatch.nextMissing(c, away), away);
        assertEquals(4, c);
        // back: 0, a later outage gives a new notice
        assertEquals(0, ServerWatch.nextMissing(c, there));
    }

    @Test
    public void noAgentPairedOrNoAnswerGivesNoNotice() {
        // nobody paired a computer: never a notice
        assertEquals(0, ServerWatch.nextMissing(1, new Net.Resp(200, "{\"rechner\":null,\"paired\":false}")));
        // no answer, cockpit off, damaged answer or an older server without `paired`: the count stays
        assertEquals(1, ServerWatch.nextMissing(1, null));
        assertEquals(1, ServerWatch.nextMissing(1, new Net.Resp(Net.OFFLINE, "")));
        assertEquals(1, ServerWatch.nextMissing(1, new Net.Resp(404, "{\"error\":\"module_off\"}")));
        assertEquals(1, ServerWatch.nextMissing(1, new Net.Resp(200, "kein json")));
        assertEquals(1, ServerWatch.nextMissing(1, new Net.Resp(200, "{\"rechner\":null}")));
    }
}
