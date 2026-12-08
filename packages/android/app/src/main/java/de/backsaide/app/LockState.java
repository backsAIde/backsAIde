package de.backsaide.app;

/**
 * 9.0.0: the app lock as a plain state machine (no Android types, unit-tested in LockStateTest). MainActivity feeds it
 * the lifecycle events and shows what it answers.
 *
 * <ul>
 *   <li>The app starts locked. Only a successful system unlock prompt opens it.</li>
 *   <li>Leaving the app for more than {@link #GRACE_MS} locks it again. Time spent inside the app's own unlock prompt is
 *   not "leaving" (the prompt is only ever shown while the app is locked anyway).</li>
 *   <li>Cancelling the prompt keeps the lock screen with its "Entsperren" button; the prompt is not shown again by itself
 *   until the person taps the button or leaves the app and comes back.</li>
 *   <li>Review 9.0.0 (L1): taps on the button while a prompt is outstanding are ignored (a double tap would stack two
 *   prompts), unless the prompt started more than {@link #STALE_MS} ago and its result may have been lost. Should two
 *   prompts be outstanding after all, each is counted: an OK of either opens, a cancel of one keeps waiting for the
 *   other. Nothing but a real OK of an outstanding prompt opens.</li>
 * </ul>
 * Times come from a monotonic clock (SystemClock.elapsedRealtime), so changing the phone's clock cannot shorten or skip
 * the grace check. Every unclear case ends locked.
 */
final class LockState {
    /** What the activity shows. */
    enum Show {
        /** The notes, no lock screen. */
        OPEN,
        /** The lock screen with its "Entsperren" button, no prompt. */
        COVER,
        /** The lock screen and, on top of it, the system unlock prompt (the activity must start it now). */
        PROMPT
    }

    static final long GRACE_MS = 30_000;
    /** A prompt older than this may have lost its result: the button may start a new one. */
    static final long STALE_MS = 60_000;

    private boolean locked = true;
    /** System unlock prompts started whose result has not come back yet (normally 0 or 1). */
    private int outstanding;
    /** When the last prompt was started (monotonic ms). */
    private long promptAt;
    /** The person cancelled the prompt: no automatic prompt until the button or a new return to the app. */
    private boolean declined;
    /** When the app went to the background while open (monotonic ms), or -1. */
    private long leftAt = -1;

    boolean locked() { return locked; }

    boolean prompting() { return outstanding > 0; }

    int outstanding() { return outstanding; }

    /** onPause. Starting the unlock prompt pauses the activity too; that does not count as leaving. */
    void paused(long now) {
        if (outstanding > 0) return;
        leftAt = now;
        declined = false; // a later return to the app may ask again by itself
    }

    /** onResume (after onActivityResult). {@code enabled}: the lock is switched on and the phone has a screen lock. */
    Show resumed(long now, boolean enabled) {
        // Away too long, or a clock that went backwards (never with a monotonic clock): lock.
        if (!locked && leftAt >= 0 && (now - leftAt > GRACE_MS || now < leftAt)) locked = true;
        leftAt = -1;
        return decide(now, enabled, false);
    }

    /** The "Entsperren" button of the lock screen. */
    Show unlockTapped(long now, boolean enabled) {
        declined = false;
        return decide(now, enabled, true);
    }

    /** The prompt could not be started (no intent, no activity): stay locked and show the button. */
    void promptFailed() {
        if (outstanding > 0) outstanding--;
        if (outstanding == 0) declined = true;
    }

    /**
     * Result of the system unlock prompt. Only a result the machine waits for can open the app; a stray result (none
     * pending, e.g. after the activity was recreated) changes nothing, so the next resume simply asks again.
     */
    Show result(boolean ok, boolean enabled) {
        if (outstanding == 0) return locked && enabled ? Show.COVER : decide(promptAt, enabled, false);
        outstanding--;
        if (ok) {
            locked = false;
            declined = false;
            leftAt = -1;
            // Any further result (another prompt still on screen) is stray from now on and changes nothing.
            outstanding = 0;
            return Show.OPEN;
        }
        // Another prompt is still outstanding: keep waiting for it (its OK opens).
        if (outstanding == 0) declined = true;
        return enabled ? Show.COVER : Show.OPEN;
    }

    private Show decide(long now, boolean enabled, boolean tapped) {
        if (!enabled || !locked) return Show.OPEN;
        if (outstanding > 0) {
            // A prompt is already open: no second one by itself, and none for a tap either (a double tap), unless the
            // prompt is so old that its result may have been lost; then the button must still lead to a prompt.
            boolean stale = now - promptAt > STALE_MS || now < promptAt;
            if (!tapped || !stale) return Show.COVER;
        } else if (declined && !tapped) {
            return Show.COVER;
        }
        outstanding++;
        promptAt = now;
        return Show.PROMPT;
    }
}
