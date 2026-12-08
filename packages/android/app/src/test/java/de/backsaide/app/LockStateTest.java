package de.backsaide.app;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;

import org.junit.Test;

/**
 * 9.0.0 (design audit P1.6): the app lock. Each step is the lifecycle order Android really uses: starting the system
 * prompt pauses the activity, then onActivityResult, then onResume. The lock must never open by mistake.
 */
public class LockStateTest {
    private static final boolean ON = true;
    private static final LockState.Show OPEN = LockState.Show.OPEN, COVER = LockState.Show.COVER, PROMPT = LockState.Show.PROMPT;

    /** Fresh start, prompt shown and confirmed: open. */
    private static LockState unlocked(long t) {
        LockState l = new LockState();
        assertEquals(PROMPT, l.resumed(t, ON));
        l.paused(t + 1);
        assertEquals(OPEN, l.result(true, ON));
        assertEquals(OPEN, l.resumed(t + 2, ON));
        return l;
    }

    @Test
    public void startsLockedAndAsksOnce() {
        LockState l = new LockState();
        assertTrue(l.locked());
        assertEquals(PROMPT, l.resumed(0, ON));
        assertTrue(l.prompting());
        // a second resume while the prompt is open does not start another prompt
        assertEquals(COVER, l.resumed(1, ON));
    }

    @Test
    public void cancelKeepsTheLockScreenAndDoesNotAskAgainByItself() {
        LockState l = new LockState();
        assertEquals(PROMPT, l.resumed(0, ON));
        l.paused(1); // the prompt covers the activity
        assertEquals(COVER, l.result(false, ON));
        assertEquals(COVER, l.resumed(2, ON)); // before 9.0.0: the prompt came straight back (endless loop)
        assertEquals(COVER, l.resumed(3, ON));
        assertTrue(l.locked());
        // the button asks again
        assertEquals(PROMPT, l.unlockTapped(4, ON));
        l.paused(4);
        assertEquals(OPEN, l.result(true, ON));
        assertEquals(OPEN, l.resumed(5, ON));
        assertFalse(l.locked());
    }

    @Test
    public void leavingAfterACancelAsksAgainOnReturn() {
        LockState l = new LockState();
        l.resumed(0, ON);
        l.paused(1);
        l.result(false, ON);
        assertEquals(COVER, l.resumed(2, ON));
        l.paused(3); // home button
        assertEquals(PROMPT, l.resumed(100_000, ON));
        assertTrue(l.locked());
    }

    @Test
    public void timeInsideThePromptDoesNotCountAsAway() {
        LockState l = new LockState();
        assertEquals(PROMPT, l.resumed(0, ON));
        l.paused(10);
        // the person needs two minutes for the PIN
        assertEquals(OPEN, l.result(true, ON));
        assertEquals(OPEN, l.resumed(120_010, ON)); // before 9.0.0: locked again at once (30 s trap)
        assertFalse(l.locked());
    }

    @Test
    public void shortAbsenceStaysOpenLongAbsenceLocks() {
        LockState l = unlocked(0);
        l.paused(1_000);
        assertEquals(OPEN, l.resumed(1_000 + LockState.GRACE_MS, ON));
        l.paused(50_000);
        assertEquals(PROMPT, l.resumed(50_001 + LockState.GRACE_MS, ON));
        assertTrue(l.locked());
    }

    @Test
    public void aClockGoingBackwardsLocks() {
        LockState l = unlocked(1_000_000);
        l.paused(1_000_100);
        assertEquals(PROMPT, l.resumed(5, ON));
        assertTrue(l.locked());
    }

    @Test
    public void aStrayResultNeverOpens() {
        // e.g. the activity was recreated while the prompt was open: the new lock waits for nothing
        LockState l = new LockState();
        assertEquals(COVER, l.result(true, ON));
        assertTrue(l.locked());
        assertEquals(PROMPT, l.resumed(1, ON)); // simply asks again
        // and a second OK after the first was handled is also ignored
        l.paused(2);
        assertEquals(OPEN, l.result(true, ON));
        l.paused(3);
        assertEquals(PROMPT, l.resumed(3 + LockState.GRACE_MS + 1, ON));
        l.paused(4);
        assertEquals(COVER, l.result(false, ON));
        assertEquals(COVER, l.result(true, ON));
        assertTrue(l.locked());
    }

    @Test
    public void aPromptThatCannotStartLeavesTheButton() {
        LockState l = new LockState();
        assertEquals(PROMPT, l.resumed(0, ON));
        l.promptFailed();
        assertFalse(l.prompting());
        assertEquals(COVER, l.resumed(1, ON));
        assertTrue(l.locked());
        assertEquals(PROMPT, l.unlockTapped(2, ON)); // the button may try again
    }

    @Test
    public void aLostPromptResultCannotStrandThePerson() {
        LockState l = new LockState();
        l.resumed(0, ON);
        // no result ever arrives; a tap soon after is a double tap and starts nothing (review 9.0.0, L1) ...
        assertEquals(COVER, l.unlockTapped(1_000, ON));
        assertEquals(1, l.outstanding());
        // ... but after a minute the cover's button works again and the lock stays closed until a real OK
        assertEquals(PROMPT, l.unlockTapped(LockState.STALE_MS + 1, ON));
        assertTrue(l.locked());
    }

    @Test
    public void aDoubleTapStartsOnePrompt() {
        // review 9.0.0 (L1): before, two taps stacked two prompts
        LockState l = new LockState();
        l.resumed(0, ON);
        l.paused(1);
        assertEquals(COVER, l.result(false, ON));
        assertEquals(COVER, l.resumed(2, ON));
        assertEquals(PROMPT, l.unlockTapped(3, ON));
        assertEquals(COVER, l.unlockTapped(4, ON));
        assertEquals(COVER, l.unlockTapped(LockState.STALE_MS, ON));
        assertEquals(1, l.outstanding());
        l.paused(5);
        assertEquals(OPEN, l.result(true, ON));
        assertFalse(l.locked());
    }

    @Test
    public void twoOutstandingPromptsCancelTopThenOkOpens() {
        // review 9.0.0 (L1): a second prompt after a lost-looking one; cancel the top one, the correct PIN in the other
        LockState l = new LockState();
        assertEquals(PROMPT, l.resumed(0, ON));
        assertEquals(PROMPT, l.unlockTapped(LockState.STALE_MS + 1, ON));
        assertEquals(2, l.outstanding());
        assertEquals(COVER, l.result(false, ON));
        assertTrue(l.locked());
        assertTrue(l.prompting());
        assertEquals(COVER, l.resumed(LockState.STALE_MS + 2, ON)); // still waiting, no third prompt by itself
        assertEquals(OPEN, l.result(true, ON));
        assertFalse(l.locked());
        // and only one OK per prompt: nothing outstanding is left, later results are stray
        assertEquals(0, l.outstanding());
        l.paused(LockState.STALE_MS + 3);
        assertEquals(PROMPT, l.resumed(2 * LockState.STALE_MS, ON));
        l.paused(2 * LockState.STALE_MS + 1);
        assertEquals(COVER, l.result(false, ON));
        assertEquals(COVER, l.result(true, ON));
        assertTrue(l.locked());
        // two cancels for two prompts: locked, and the button asks again
        LockState m = new LockState();
        m.resumed(0, ON);
        m.unlockTapped(LockState.STALE_MS + 1, ON);
        assertEquals(COVER, m.result(false, ON));
        assertEquals(COVER, m.result(false, ON));
        assertEquals(COVER, m.resumed(LockState.STALE_MS + 2, ON));
        assertTrue(m.locked());
        assertEquals(PROMPT, m.unlockTapped(LockState.STALE_MS + 3, ON));
    }

    @Test
    public void otherActivitiesCountAsAway() {
        // file picker, save dialog, finger prompt for Claude: not the unlock prompt, so their time counts
        LockState l = unlocked(0);
        l.paused(10);
        assertEquals(PROMPT, l.resumed(10 + LockState.GRACE_MS + 1, ON));
    }

    @Test
    public void lockSwitchedOffOpensButStaysLockedInside() {
        LockState l = new LockState();
        assertEquals(OPEN, l.resumed(0, false));
        assertTrue(l.locked()); // switching the lock on again asks at the next return
        l.paused(1);
        assertEquals(PROMPT, l.resumed(2, ON));
    }

    /** Time steps that cross the grace and stale limits, plus tiny ones (double taps). */
    private static final long[] STEPS = {1, 500, 1_000, LockState.GRACE_MS - 1, LockState.GRACE_MS, LockState.GRACE_MS + 1,
            LockState.STALE_MS, LockState.STALE_MS + 1, 3_600_000};
    private static final String[] EV = {"pause", "resume", "ok", "cancel", "tap", "fail"};

    /**
     * One event against a model of the outstanding prompts. Review 9.0.0 (L2): every change from locked to open must be
     * an OK result while a prompt is outstanding; OPEN (with the lock on) only while unlocked; okSeen is reset whenever
     * the lock closes again.
     */
    private static final class Walk {
        final LockState l = new LockState();
        int pending;
        boolean okSeen;
        long t;

        void step(String e, long dt, String where) {
            t += dt;
            boolean wasLocked = l.locked();
            int pendingBefore = pending;
            LockState.Show s = null;
            switch (e) {
                case "pause": l.paused(t); break;
                case "resume": s = l.resumed(t, ON); break;
                case "ok": s = l.result(true, ON); break;
                case "cancel": s = l.result(false, ON); break;
                case "tap": s = l.unlockTapped(t, ON); break;
                default: l.promptFailed(); break;
            }
            if (e.equals("ok") && pending > 0) { okSeen = true; pending = 0; }
            if ((e.equals("cancel") || e.equals("fail")) && pending > 0) pending--;
            if (s == PROMPT) pending++;
            assertEquals("model of outstanding prompts " + where, pending, l.outstanding());
            if (wasLocked && !l.locked()) assertTrue("opened without an OK of an outstanding prompt: " + where, e.equals("ok") && pendingBefore > 0);
            if (l.locked()) okSeen = false;
            if (s == OPEN) {
                assertFalse("OPEN while locked: " + where, l.locked());
                assertTrue("opened without an OK: " + where, okSeen);
            }
        }
    }

    @Test
    public void openOnlyAfterOk() {
        // exhaustive walk over short event sequences, each with several time patterns
        int n = EV.length;
        for (int len = 1; len <= 6; len++) {
            int total = (int) Math.pow(n, len);
            for (int code = 0; code < total; code++) {
                for (int pattern = 0; pattern < STEPS.length; pattern++) {
                    Walk w = new Walk();
                    int c = code;
                    for (int i = 0; i < len; i++, c /= n) w.step(EV[c % n], STEPS[(pattern + i * 7) % STEPS.length], code + "/" + len + "/" + pattern);
                }
            }
        }
    }

    @Test
    public void openOnlyAfterOkRandomLongWalks() {
        java.util.Random r = new java.util.Random(90_0_0L);
        for (int run = 0; run < 20_000; run++) {
            Walk w = new Walk();
            int len = 1 + r.nextInt(30);
            for (int i = 0; i < len; i++) {
                long dt = r.nextBoolean() ? STEPS[r.nextInt(STEPS.length)] : 1 + (long) r.nextInt(200_000);
                w.step(EV[r.nextInt(EV.length)], dt, "run " + run + " step " + i);
            }
        }
    }

    @Test
    public void theLockScreenTakesFocusAndHidesThePage() throws Exception {
        // review 9.0.0 (L6, I1): no JVM view here, so the source is checked for the calls that keep a hardware keyboard
        // and accessibility services away from the covered note, and for the own-page check before the theme script.
        String src = new String(java.nio.file.Files.readAllBytes(java.nio.file.Paths.get("src/main/java/de/backsaide/app/MainActivity.java")), java.nio.charset.StandardCharsets.UTF_8).replace("\r\n", "\n");
        int at = src.indexOf("private void cover(boolean covered)");
        assertTrue("cover helper", at > 0);
        String cover = src.substring(at, src.indexOf("\n    }\n", at));
        for (String call : new String[] {"web.clearFocus()", "lockView.setFocusable(true)", "lockView.requestFocus()",
                "IMPORTANT_FOR_ACCESSIBILITY_NO_HIDE_DESCENDANTS", "IMPORTANT_FOR_ACCESSIBILITY_AUTO"}) {
            assertTrue(call, cover.contains(call));
        }
        // every place that shows the lock screen goes through cover()
        assertEquals("lockView visibility only in cover()", 1, src.split("lockView\\.setVisibility", -1).length - 1);
        int cfg = src.indexOf("public void onConfigurationChanged(Configuration c)");
        String body = src.substring(cfg, src.indexOf("\n    }\n", cfg));
        assertTrue("theme only for the own page", body.contains("ownPage(Uri.parse(url))) notifyTheme();"));
        assertFalse("no unchecked notifyTheme", body.replace("ownPage(Uri.parse(url))) notifyTheme();", "").contains("notifyTheme();"));
    }
}
