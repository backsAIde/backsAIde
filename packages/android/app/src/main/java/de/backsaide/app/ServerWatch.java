package de.backsaide.app;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.job.JobInfo;
import android.app.job.JobParameters;
import android.app.job.JobScheduler;
import android.app.job.JobService;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.os.Build;
import android.util.Log;

import org.json.JSONObject;

/**
 * 9.0.0: watches the server from the phone, also with the app closed and after the phone restarted (JobScheduler, about
 * every 15 minutes; Android may stretch that). A server that restarted stays locked until the first valid key of an admin
 * arrives, and the Rechner-Agent alone cannot open it. When the server says "locked", this job sends one signed-in request
 * with the app's key: an admin key opens the server again (as the background sync and the page would do anyway), and the
 * person gets a short notice. When the key cannot open it, the notice asks to open it in the browser.
 * Only the public health answer and one request with the app's own key; nothing new is stored.
 */
public class ServerWatch extends JobService {
    static final int JOB_ID = 9001;
    private static final String CH = "backsaide-server";
    private static final int NOTE_ID = 9002;
    private static final long EVERY_MS = 15 * 60_000L;

    /** What the job tells the person. */
    enum Notice { NONE, REOPENED, STILL_LOCKED }

    /**
     * The decision, plain Java (tested on the JVM): nothing while the server was open or out of reach; "reopened" when it
     * was locked and the signed-in request opened it; "still locked" when it stays locked (a key without admin rights).
     */
    static Notice decide(Boolean lockedBefore, int signedInCode, Boolean lockedAfter) {
        if (lockedBefore == null || !lockedBefore) return Notice.NONE;
        if (lockedAfter != null && !lockedAfter && signedInCode >= 200 && signedInCode < 300) return Notice.REOPENED;
        if (signedInCode == Net.OFFLINE || lockedAfter == null) return Notice.NONE;
        return Boolean.TRUE.equals(lockedAfter) ? Notice.STILL_LOCKED : Notice.NONE;
    }

    /**
     * The "locked" field of the public health answer, or null when the server did not answer. Review 9.0.0 (L2): a server
     * whose move to 6.0 stopped always says "locked", and no key opens it; that is no case for this notice (null).
     */
    static Boolean lockedOf(Net.Resp r) {
        if (r == null || r.code != 200) return null;
        try {
            JSONObject o = new JSONObject(r.body);
            return o.optBoolean("migrationBlocked", false) ? null : o.optBoolean("locked", false);
        } catch (Exception e) { return null; }
    }

    /** Plans the periodic check (kept across a restart of the phone); a second call changes nothing. */
    static void schedule(Context c) {
        try {
            JobScheduler js = (JobScheduler) c.getSystemService(Context.JOB_SCHEDULER_SERVICE);
            if (js == null || js.getPendingJob(JOB_ID) != null) return;
            js.schedule(new JobInfo.Builder(JOB_ID, new ComponentName(c, ServerWatch.class))
                    .setRequiredNetworkType(JobInfo.NETWORK_TYPE_ANY)
                    .setPeriodic(EVERY_MS)
                    .setPersisted(true)
                    .build());
        } catch (Exception e) { Log.w("BSA", "server watch not planned: " + e); }
    }

    /** After signing out: no more checks. */
    static void cancel(Context c) {
        try {
            JobScheduler js = (JobScheduler) c.getSystemService(Context.JOB_SCHEDULER_SERVICE);
            if (js != null) js.cancel(JOB_ID);
            NotificationManager nm = (NotificationManager) c.getSystemService(Context.NOTIFICATION_SERVICE);
            if (nm != null) nm.cancel(NOTE_ID);
        } catch (Exception e) { Log.w("BSA", "server watch not cancelled: " + e); }
    }

    @Override
    public boolean onStartJob(JobParameters p) {
        new Thread(() -> {
            try { check(); } catch (Exception e) { Log.w("BSA", "server watch failed: " + e); }
            jobFinished(p, false);
        }, "bsa-watch").start();
        return true;
    }

    @Override public boolean onStopJob(JobParameters p) { return false; }

    private void check() {
        LocalStore s = LocalStore.get(this);
        Net.Cfg c = s.config();
        // Review 9.0.0 (L3): a revoked key stops the checks, as it stops the background sync.
        if (c == null || s.sync.revoked) { cancel(this); return; }
        if (s.foreground) return; // the open app talks to the server itself
        Boolean before = lockedOf(quiet(s, "/v2/health"));
        Notice n = Notice.NONE;
        if (Boolean.TRUE.equals(before)) {
            Net.Resp me = quiet(s, "/v3/me");
            n = decide(before, me == null ? Net.OFFLINE : me.code, lockedOf(quiet(s, "/v2/health")));
        }
        NotificationManager nm = (NotificationManager) getSystemService(Context.NOTIFICATION_SERVICE);
        if (nm == null) return;
        if (Boolean.FALSE.equals(before) || n == Notice.REOPENED) nm.cancel(NOTE_ID);
        if (n == Notice.NONE) return;
        if (Build.VERSION.SDK_INT >= 26) nm.createNotificationChannel(new NotificationChannel(CH, "Server", NotificationManager.IMPORTANCE_DEFAULT));
        String text = n == Notice.REOPENED
                ? "Der Server war nach einem Neustart gesperrt. Die App hat ihn wieder geöffnet; der Rechner-Agent verbindet sich von selbst."
                : "Der Server ist nach einem Neustart gesperrt. Öffne backsAIde mit dem Schlüssel eines Admins, dann verbindet sich auch der Rechner-Agent wieder.";
        Intent open = new Intent(this, MainActivity.class).setFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_CLEAR_TOP);
        PendingIntent pi = PendingIntent.getActivity(this, 0, open, PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT);
        Notification.Builder b = Build.VERSION.SDK_INT >= 26 ? new Notification.Builder(this, CH) : new Notification.Builder(this);
        nm.notify(NOTE_ID, b.setContentTitle(n == Notice.REOPENED ? "backsAIde-Server wieder offen" : "backsAIde-Server gesperrt")
                .setContentText(text).setStyle(new Notification.BigTextStyle().bigText(text))
                .setSmallIcon(R.drawable.ic_stat_bsa).setContentIntent(pi).setAutoCancel(true)
                // Review 9.0.0 (L2): the same notice again 15 minutes later makes no sound.
                .setOnlyAlertOnce(true).build());
    }

    /**
     * One GET through the app's own connection (identity check, pinning, a device secret the server hands out is kept);
     * null when there was no answer from this server. Review 9.0.0 (L1).
     */
    private static Net.Resp quiet(LocalStore s, String path) {
        try {
            Net.Resp r = s.net.request("GET", path, null);
            return r == null || r.code >= 495 ? null : r;
        } catch (Exception e) { return null; }
    }
}
