package de.backsaide.app;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.Service;
import android.content.Context;
import android.content.Intent;
import android.content.pm.ServiceInfo;
import android.os.Build;
import android.os.IBinder;
import android.util.Log;

/**
 * Background sync with a visible notification (6.3), also with the app closed: every minute the changes waiting in the
 * outboxes go to the server, and with the app not in front the changes of the vaults and of the notes kept offline are
 * fetched ({@link BlockSync#background}). It only stores and forwards opaque Yjs messages; the page merges them when
 * the note is opened again.
 */
public class SyncService extends Service {
    private static final String CH = "backsaide-sync";
    private static final long EVERY_MS = 60_000;
    private volatile boolean run;
    private Thread worker;

    static void start(Context c) {
        Intent i = new Intent(c, SyncService.class);
        try { if (Build.VERSION.SDK_INT >= 26) c.startForegroundService(i); else c.startService(i); }
        catch (Exception e) { Log.w("BSA", "service start refused: " + e); }
    }

    static void stop(Context c) { c.stopService(new Intent(c, SyncService.class)); }

    @Override public IBinder onBind(Intent i) { return null; }

    @Override
    public int onStartCommand(Intent intent, int flags, int startId) {
        NotificationManager nm = (NotificationManager) getSystemService(Context.NOTIFICATION_SERVICE);
        if (Build.VERSION.SDK_INT >= 26) nm.createNotificationChannel(new NotificationChannel(CH, "Synchronisation", NotificationManager.IMPORTANCE_LOW));
        Notification.Builder b = Build.VERSION.SDK_INT >= 26 ? new Notification.Builder(this, CH) : new Notification.Builder(this);
        Notification n = b.setContentTitle("backsAIde").setContentText("Notizen werden im Hintergrund abgeglichen")
                .setSmallIcon(android.R.drawable.stat_notify_sync).setOngoing(true).build();
        try { if (Build.VERSION.SDK_INT >= 29) startForeground(1, n, ServiceInfo.FOREGROUND_SERVICE_TYPE_DATA_SYNC); else startForeground(1, n); }
        catch (Exception e) { Log.w("BSA", "foreground refused: " + e); stopSelf(); return START_NOT_STICKY; } // e.g. restart from the background on Android 12+
        if (LocalStore.get(this).config() == null) { stopSelf(); return START_NOT_STICKY; }
        if (worker == null || !worker.isAlive()) {
            run = true;
            worker = new Thread(this::loop, "bsa-sync");
            worker.start();
        }
        return START_STICKY;
    }

    private void loop() {
        while (run) {
            LocalStore s = LocalStore.get(this);
            if (s.config() == null) { stopSelf(); return; }
            try {
                // In front, the page fetches the changes itself; the outboxes go in any case.
                s.sync.background(!s.foreground);
            } catch (Exception e) {
                Log.w("BSA", "background sync failed: " + e);
            }
            // The key was revoked: no more polling (review 6.3b, L1); the next sign-in starts the service again.
            if (s.sync.revoked) { stopSelf(); return; }
            try { Thread.sleep(EVERY_MS); } catch (InterruptedException e) { return; }
        }
    }

    @Override public void onDestroy() { run = false; if (worker != null) worker.interrupt(); super.onDestroy(); }
}
