package de.backsaide.app;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;

/** Startet den Sync-Dienst nach dem Hochfahren des Handys, wenn ein Konto eingerichtet ist (neue Android-Versionen können das verweigern). */
public class BootReceiver extends BroadcastReceiver {
    @Override
    public void onReceive(Context c, Intent i) {
        if (Intent.ACTION_BOOT_COMPLETED.equals(i.getAction()) && LocalStore.get(c).config() != null) SyncService.start(c);
    }
}
