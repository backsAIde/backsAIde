package de.backsaide.app;

import android.app.Activity;
import android.app.KeyguardManager;
import android.content.ActivityNotFoundException;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.ApplicationInfo;
import android.graphics.Color;
import android.net.Uri;
import android.os.Bundle;
import android.view.Gravity;
import android.view.View;
import android.view.WindowManager;
import android.webkit.ValueCallback;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.Button;
import android.widget.FrameLayout;
import android.widget.LinearLayout;
import android.widget.TextView;
import androidx.webkit.WebViewCompat;
import androidx.webkit.WebViewFeature;
import java.io.ByteArrayInputStream;
import java.io.IOException;
import java.io.InputStream;
import java.util.ArrayList;
import java.util.Collections;
import java.util.List;
import java.util.HashMap;
import org.json.JSONObject;

/**
 * backsAIde for Android (6.3): the same web UI as in the browser runs from the APK. It talks to the native side over a
 * message channel ({@link Bridge}, androidx.webkit {@code addWebMessageListener}, only the app's own origin and main
 * frame); the native side holds key and device secret, sends the requests, keeps the encrypted offline store and syncs
 * in the background ({@link SyncService}). The app can be locked with the phone's PIN, pattern or fingerprint; no
 * screenshots, no preview in the app switcher.
 */
public class MainActivity extends Activity implements Bridge.Host {
    private static final String HOST = "appassets.androidplatform.net";
    private static final int PICK = 1, UNLOCK = 3, SAVE = 4;
    /** 6.8: the export waiting for the "save as" dialog (only in memory, at most one). */
    private volatile ExportFile pendingSave;
    private static final long GRACE_MS = 30_000;
    /** The web UI's policy (packages/server/src/ui.ts UI_CSP), sent with every bundled file (6.6). */
    static final String CSP = "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; media-src 'self'; connect-src 'self'; worker-src 'self' blob:; object-src 'none'; frame-src 'none'; base-uri 'none'; form-action 'self'";

    private WebView web;
    private Bridge bridge;
    private ValueCallback<Uri[]> fileCb;
    private View lockView;
    private boolean locked = true;
    private long leftAt;
    /** Server and pairing code from the last QR link, handed to the sign-in page once (JSON), with the time it came. */
    private volatile String pendingPair = "";
    private volatile long pendingAt;
    /** Fingerprint of a home network server from the last QR link (native side only; the web page never sets it). */
    private volatile String linkServer = "", linkPin = "";

    @Override
    protected void onCreate(Bundle state) {
        super.onCreate(state);
        // No screenshots, no preview of the notes in the app switcher
        getWindow().setFlags(WindowManager.LayoutParams.FLAG_SECURE, WindowManager.LayoutParams.FLAG_SECURE);
        if ((getApplicationInfo().flags & ApplicationInfo.FLAG_DEBUGGABLE) != 0) WebView.setWebContentsDebuggingEnabled(true);
        FrameLayout root = new FrameLayout(this);
        lockView = buildLockView();
        // Without the message channel (WebView older than version 82) the app does not fall back to the old bridge.
        if (!WebViewFeature.isFeatureSupported(WebViewFeature.WEB_MESSAGE_LISTENER)) {
            root.addView(message("Die Android-WebView dieses Handys ist zu alt. Bitte „Android System WebView“ im Play Store aktualisieren."), new FrameLayout.LayoutParams(-1, -1));
            setContentView(root);
            return;
        }
        web = new WebView(this);
        WebSettings s = web.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(false); // nothing is kept in the browser part: data lives only in the encrypted native store
        s.setAllowFileAccess(false);
        s.setAllowContentAccess(false);
        takeLink(getIntent());
        takeShare(getIntent());

        web.setWebViewClient(new WebViewClient() {
            @Override
            public WebResourceResponse shouldInterceptRequest(WebView v, WebResourceRequest r) {
                WebResourceResponse pic = attachment(r);
                return pic != null ? pic : asset(r.getUrl());
            }
            @Override
            public boolean shouldOverrideUrlLoading(WebView v, WebResourceRequest r) {
                Uri u = r.getUrl();
                // Only the app's own https origin loads in the WebView: http://appassets... would run the page under an
                // origin without the bridge (review 6.3b, I2).
                if (ownPage(u)) return false;
                if (HOST.equals(u.getHost())) return true;
                String sch = u.getScheme();
                // External links only after a tap of the person, never from script alone (I2).
                if (r.hasGesture() && ("https".equals(sch) || "http".equals(sch) || "mailto".equals(sch))) {
                    try { startActivity(new Intent(Intent.ACTION_VIEW, u)); } catch (ActivityNotFoundException e) { /* ignore */ }
                }
                return true;
            }
        });
        web.setWebChromeClient(new WebChromeClient() {
            @Override
            public boolean onShowFileChooser(WebView v, ValueCallback<Uri[]> cb, FileChooserParams p) {
                if (fileCb != null) fileCb.onReceiveValue(null);
                fileCb = cb;
                try { startActivityForResult(p.createIntent(), PICK); }
                catch (ActivityNotFoundException e) { fileCb = null; return false; }
                return true;
            }
        });
        bridge = new Bridge(LocalStore.get(this), this);
        WebViewCompat.addWebMessageListener(web, "bsaBridge", Collections.singleton(BridgeGate.ORIGIN), bridge);

        root.addView(web, new FrameLayout.LayoutParams(-1, -1));
        root.addView(lockView, new FrameLayout.LayoutParams(-1, -1));
        setContentView(root);

        if (android.os.Build.VERSION.SDK_INT >= 33 && checkSelfPermission("android.permission.POST_NOTIFICATIONS") != android.content.pm.PackageManager.PERMISSION_GRANTED)
            requestPermissions(new String[]{"android.permission.POST_NOTIFICATIONS"}, 2); // so the sync notification is visible
        if (LocalStore.get(this).config() != null) SyncService.start(this);
        web.loadUrl("https://" + HOST + "/assets/web/index.html");
    }

    /** The app's own origin: exactly https://appassets.androidplatform.net (no other scheme, no port). */
    static boolean ownPage(Uri u) {
        return u != null && "https".equals(u.getScheme()) && HOST.equals(u.getHost()) && u.getPort() == -1;
    }

    private View message(String text) {
        TextView t = new TextView(this);
        t.setText(text);
        t.setTextSize(18);
        t.setPadding(48, 48, 48, 48);
        t.setGravity(Gravity.CENTER);
        return t;
    }

    /**
     * A picture of a note: the app fetches it with the key (the page cannot) and hands it to the WebView. Paths of REST
     * v3 ({@code /v3/vaults/<v>/files/<hash>}) and v2; only real pictures (and since 6.5 PDF files, for the PDF viewer) go through.
     */
    private WebResourceResponse attachment(WebResourceRequest r) {
        Uri u = r.getUrl();
        String p = u.getPath();
        if (!ownPage(u) || p == null || !"GET".equals(r.getMethod())) return null;
        if (!p.matches("/v3/vaults/[0-9a-f]{16}/files/[0-9a-f]{64}|/v2/files/[0-9a-f]{64}")) return null;
        Net.Resp res = LocalStore.get(this).net.request("GET", p, null);
        HashMap<String, String> h = new HashMap<>();
        h.put("Cache-Control", "no-store");
        h.put("X-Content-Type-Options", "nosniff");
        String type = res.type == null ? "" : res.type.split(";")[0].trim();
        boolean pic = res.code == 200 && passThrough(type);
        // WebResourceResponse takes no redirect status (it would throw): anything else than a picture is an error.
        int code = pic ? 200 : res.code == 200 ? 415 : res.code >= 400 && res.code <= 599 ? res.code : 502;
        return new WebResourceResponse(pic ? type : "text/plain", null, code, pic ? "OK" : "Error", h, new ByteArrayInputStream(pic && res.bytes != null ? res.bytes : new byte[0]));
    }

    /** Serves the bundled UI from the APK under https://appassets.androidplatform.net/assets/... (nothing else is ever loaded). */
    private WebResourceResponse asset(Uri u) {
        String p = u.getPath();
        if (!ownPage(u) || p == null || !p.startsWith("/assets/") || p.contains("..")) return null;
        try {
            InputStream in = getAssets().open(p.substring("/assets/".length()));
            String mime = assetMime(p);
            // The page's policy also for scripts loaded as workers (the PDF worker): a worker takes its policy from its own
            // answer, not from the page's meta tag (review 6.5c, R65C-10).
            HashMap<String, String> h = new HashMap<>();
            h.put("Content-Security-Policy", CSP);
            h.put("X-Content-Type-Options", "nosniff");
            return new WebResourceResponse(mime, mime.startsWith("font/") ? null : "utf-8", 200, "OK", h, in);
        } catch (IOException e) {
            return new WebResourceResponse("text/plain", "utf-8", 404, "Not Found", new HashMap<>(), new ByteArrayInputStream(new byte[0]));
        }
    }

    private View buildLockView() {
        LinearLayout l = new LinearLayout(this);
        l.setOrientation(LinearLayout.VERTICAL);
        l.setGravity(Gravity.CENTER);
        l.setBackgroundColor(Color.parseColor("#1F1A16"));
        l.setClickable(true);
        TextView t = new TextView(this);
        t.setText("backsAIde ist gesperrt");
        t.setTextColor(Color.parseColor("#E9DFD2"));
        t.setTextSize(20);
        t.setGravity(Gravity.CENTER);
        Button b = new Button(this);
        b.setText("Entsperren");
        b.setOnClickListener(v -> askUnlock());
        l.addView(t);
        l.addView(b);
        return l;
    }

    private SharedPreferences prefs() { return getSharedPreferences("lock", Context.MODE_PRIVATE); }

    private boolean deviceSecure() {
        KeyguardManager km = (KeyguardManager) getSystemService(Context.KEYGUARD_SERVICE);
        return km != null && km.isDeviceSecure();
    }

    /** Lock is on by default as soon as the phone itself has a PIN, pattern or fingerprint. */
    private boolean lockEnabled() { return prefs().getBoolean("on", true) && deviceSecure(); }

    @SuppressWarnings("deprecation")
    private void askUnlock() {
        KeyguardManager km = (KeyguardManager) getSystemService(Context.KEYGUARD_SERVICE);
        Intent i = km.createConfirmDeviceCredentialIntent("backsAIde", "Zum Öffnen der Notizen entsperren");
        if (i == null) return; // fail closed: stay locked if the phone cannot ask for its credential
        try { startActivityForResult(i, UNLOCK); } catch (ActivityNotFoundException e) { /* stay locked */ }
    }

    private void unlock() { locked = false; lockView.setVisibility(View.GONE); }

    private void applyLock() {
        if (lockEnabled() && locked) { lockView.setVisibility(View.VISIBLE); askUnlock(); }
        else lockView.setVisibility(View.GONE);
    }

    // ------------------------------------------------------------------ Bridge.Host

    /** The QR link, once and only for 10 minutes (the pairing code expires anyway). */
    @Override public String pendingPair() {
        String v = System.currentTimeMillis() - pendingAt < 600_000 ? pendingPair : "";
        pendingPair = "";
        return v;
    }

    /**
     * The pin of the QR link: only for exactly that server and only within the 10 minutes of the pairing code. It is given
     * up after a successful pairing or a wrong key, not after a network hiccup or a mistyped code.
     */
    @Override public synchronized String[] linkFor(String cleanedServer) {
        boolean fresh = !linkPin.isEmpty() && System.currentTimeMillis() - pendingAt < 600_000 && Bridge.cleanServer(linkServer).equals(cleanedServer);
        return fresh ? new String[]{linkServer, linkPin} : null;
    }

    @Override public synchronized void forgetLink() { linkPin = ""; linkServer = ""; }

    @Override public boolean lockOn() { return prefs().getBoolean("on", true); }

    @Override public boolean lockPossible() { return deviceSecure(); }

    @Override public void setLock(boolean on) { prefs().edit().putBoolean("on", on).apply(); }

    @Override public void signedIn() { runOnUiThread(() -> SyncService.start(this)); }

    @Override public void signedOut() { runOnUiThread(() -> SyncService.stop(this)); }

    /** 6.5: "export to PDF" of a note: Android's print service prints the page (the page shows only the note then). */
    @Override public void print(String title) {
        runOnUiThread(() -> {
            android.print.PrintManager pm = (android.print.PrintManager) getSystemService(Context.PRINT_SERVICE);
            if (pm == null || web == null) return;
            pm.print(title, web.createPrintDocumentAdapter(title), new android.print.PrintAttributes.Builder().build());
        });
    }

    /** 7.1: reading aloud; the engine starts with the first use. */
    private Speaker speaker;

    @Override public int speak(String text, String lang) {
        Speaker s;
        synchronized (this) {
            if (speaker == null) speaker = new Speaker(this);
            s = speaker;
        }
        return s.speak(text, lang);
    }

    @Override public synchronized void stopSpeak() {
        if (speaker != null) speaker.stop();
    }

    @Override
    protected void onDestroy() {
        synchronized (this) {
            if (speaker != null) speaker.shutdown();
            speaker = null;
        }
        super.onDestroy();
    }

    @Override public boolean saveFile(ExportFile f) {
        // One dialog at a time (review 6.8, observation): a second export while one waits would land in the first's file.
        synchronized (this) {
            if (pendingSave != null) return false;
            pendingSave = f;
        }
        runOnUiThread(() -> {
            Intent i = new Intent(Intent.ACTION_CREATE_DOCUMENT).addCategory(Intent.CATEGORY_OPENABLE).setType(f.mime).putExtra(Intent.EXTRA_TITLE, f.name);
            try { startActivityForResult(i, SAVE); } catch (ActivityNotFoundException e) { pendingSave = null; }
        });
        return true;
    }

    /** Writes the waiting export where the person chose; the bytes are dropped either way. */
    private void finishSave(int res, Intent data) {
        ExportFile f = pendingSave;
        pendingSave = null;
        if (f == null || res != RESULT_OK || data == null || data.getData() == null) return;
        new Thread(() -> {
            try (java.io.OutputStream out = getContentResolver().openOutputStream(data.getData(), "w")) {
                if (out != null) out.write(f.bytes);
            } catch (java.io.IOException | SecurityException e) {
                runOnUiThread(() -> android.widget.Toast.makeText(this, "Speichern nicht möglich", android.widget.Toast.LENGTH_LONG).show());
            }
        }).start();
    }

    /** Files of a vault the page may load through the app: pictures, and since 6.5 PDF files (for the PDF viewer). */
    static boolean passThrough(String type) {
        return type != null && (type.matches("image/(png|jpeg|gif|webp)") || type.equals("application/pdf"));
    }

    /** Types of the files of the bundled UI by extension. The answer carries nosniff, so an unknown type breaks the file
     *  (8.2.4: logo.svg and icon.svg were served as octet-stream and showed as broken pictures). */
    static final HashMap<String, String> ASSET_TYPES = new HashMap<>();
    static {
        String[] t = {
            "js", "text/javascript", "css", "text/css", "html", "text/html", "md", "text/plain", "txt", "text/plain",
            "json", "application/json", "webmanifest", "application/manifest+json", "png", "image/png", "svg", "image/svg+xml",
            "webp", "image/webp", "jpg", "image/jpeg", "ico", "image/x-icon", "woff2", "font/woff2", "woff", "font/woff",
        };
        for (int i = 0; i < t.length; i += 2) ASSET_TYPES.put(t[i], t[i + 1]);
    }

    /** Type of a file of the bundled UI (6.5: fonts of the math view, the PDF worker). */
    static String assetMime(String p) {
        String type = ASSET_TYPES.get(p.substring(p.lastIndexOf('.') + 1).toLowerCase(java.util.Locale.ROOT));
        return type != null ? type : "application/octet-stream";
    }

    // ------------------------------------------------------------------ lifecycle

    @Override
    protected void onNewIntent(Intent i) {
        super.onNewIntent(i);
        setIntent(i);
        // A QR link while the app is open: only an open sign-in page takes it at once (nothing is reloaded, no edit is lost).
        if (web != null && takeLink(i)) web.post(() -> web.evaluateJavascript("window.__bsaLinked && window.__bsaLinked()", null));
        takeShare(i);
    }

    /** The launcher shortcut "Schnell erfassen" (res/xml/shortcuts.xml). */
    static final String CAPTURE = "de.backsaide.app.CAPTURE";

    /**
     * 6.6: text, a link or pictures shared to the app (ACTION_SEND, ACTION_SEND_MULTIPLE), or the quick capture shortcut.
     * Read off the main thread, checked by {@link ShareInbox} (types by their bytes, sizes, only content: addresses the
     * share granted), kept encrypted until the page saved it in a vault of the person's choice, rights checked there.
     */
    @SuppressWarnings("deprecation")
    private void takeShare(Intent i) {
        String a = i == null ? null : i.getAction();
        if (!Intent.ACTION_SEND.equals(a) && !Intent.ACTION_SEND_MULTIPLE.equals(a) && !CAPTURE.equals(a)) return;
        final Intent copy = new Intent(i);
        // Taken once: a later restart of the activity with the same intent does not share it again.
        setIntent(new Intent(Intent.ACTION_MAIN));
        new Thread(() -> {
            try {
                List<ShareInbox.Image> images = new ArrayList<>();
                CharSequence text = null;
                String subject = null;
                if (!CAPTURE.equals(a)) {
                    text = copy.getCharSequenceExtra(Intent.EXTRA_TEXT);
                    subject = copy.getStringExtra(Intent.EXTRA_SUBJECT);
                    List<Uri> uris = new ArrayList<>();
                    if (Intent.ACTION_SEND.equals(a)) {
                        Uri u = copy.getParcelableExtra(Intent.EXTRA_STREAM);
                        if (u != null) uris.add(u);
                    } else {
                        ArrayList<Uri> l = copy.getParcelableArrayListExtra(Intent.EXTRA_STREAM);
                        if (l != null) uris.addAll(l);
                    }
                    // At most MAX_URIS addresses are looked at, however many a sharing app sends (review 6.6, O-1).
                    for (int k = 0; k < uris.size() && k < ShareInbox.MAX_URIS; k++) {
                        Uri u = uris.get(k);
                        if (images.size() >= ShareInbox.MAX_IMAGES) break;
                        ShareInbox.Image im = readImage(u);
                        if (im != null) images.add(im);
                    }
                    if ((text == null || text.length() == 0) && images.isEmpty()) return;
                }
                new ShareInbox(LocalStore.get(this).blocks).put(CAPTURE.equals(a) ? "capture" : "share", subject, text, images);
                if (bridge != null) bridge.event("share");
            } catch (Exception e) {
                // Nothing is kept from a share that could not be read.
            }
        }).start();
    }

    /** One shared picture: only content: addresses, at most the size limit (one byte more marks it too large). */
    private ShareInbox.Image readImage(Uri u) {
        if (u == null || !ShareInbox.readable(u.getScheme())) return null;
        String name = null;
        try (android.database.Cursor c = getContentResolver().query(u, new String[]{android.provider.OpenableColumns.DISPLAY_NAME}, null, null, null)) {
            if (c != null && c.moveToFirst()) name = c.getString(0);
        } catch (Exception e) { /* no name: one is made up */ }
        try (InputStream in = getContentResolver().openInputStream(u)) {
            if (in == null) return null;
            java.io.ByteArrayOutputStream b = new java.io.ByteArrayOutputStream();
            byte[] buf = new byte[65536];
            int n;
            while ((n = in.read(buf)) > 0) {
                b.write(buf, 0, n);
                if (b.size() > ShareInbox.MAX_IMAGE_BYTES) return null;
                // Not a picture by its first bytes: stop reading at once (O-1).
                if (b.size() >= 12 && b.size() - n < 12 && ShareInbox.sniff(java.util.Arrays.copyOf(b.toByteArray(), 12)) == null) return null;
            }
            return ShareInbox.image(name, b.toByteArray(), System.currentTimeMillis());
        } catch (Exception e) {
            return null;
        }
    }

    /** Takes server, code and (home network) pin from backsaide://pair?server=...&code=...&pin=... after a strict check. */
    private boolean takeLink(Intent i) {
        Uri u = i == null ? null : i.getData();
        if (u == null || !"backsaide".equals(u.getScheme()) || !"pair".equals(u.getHost())) return false;
        String server = u.getQueryParameter("server");
        String code = u.getQueryParameter("code");
        String pin = u.getQueryParameter("pin");
        if (server == null || code == null || server.length() > 200 || !server.matches("https?://[A-Za-z0-9.\\-\\[\\]:]+") || !code.matches("[A-Za-z0-9]{4,20}")) return false;
        if (pin != null && !Pinning.valid(pin)) return false;
        try {
            synchronized (this) {
                linkServer = server;
                linkPin = pin == null ? "" : pin;
                // The pin goes to the page only for display, so the owner can compare it with the PC; the app uses its own copy.
                pendingPair = new JSONObject().put("server", server).put("code", code).put("pin", linkPin).toString();
                pendingAt = System.currentTimeMillis();
            }
            return true;
        } catch (Exception e) {
            return false;
        }
    }

    @Override
    protected void onResume() {
        super.onResume();
        LocalStore.get(this).foreground = true;
        if (web == null) return;
        web.onResume();
        if (!locked && System.currentTimeMillis() - leftAt > GRACE_MS) locked = true;
        applyLock();
        bridge.event("resumed");
    }

    @Override
    protected void onPause() {
        leftAt = System.currentTimeMillis();
        LocalStore.get(this).foreground = false;
        if (web != null && lockEnabled()) lockView.setVisibility(View.VISIBLE); // cover the notes before the app switcher takes its picture
        super.onPause();
    }

    @Override
    protected void onActivityResult(int req, int res, Intent data) {
        if (req == PICK && fileCb != null) {
            fileCb.onReceiveValue(WebChromeClient.FileChooserParams.parseResult(res, data));
            fileCb = null;
        } else if (req == SAVE) {
            finishSave(res, data);
        } else if (req == UNLOCK) {
            if (res == RESULT_OK) unlock();
            else lockView.setVisibility(View.VISIBLE);
        }
    }

    @Override
    @SuppressWarnings("deprecation")
    public void onBackPressed() {
        if (web == null) { super.onBackPressed(); return; }
        // the page goes back by itself (note -> list, page -> notes); only when it cannot, the app closes
        web.evaluateJavascript("window.__bsaBack?String(window.__bsaBack()):'false'", v -> { if (!"\"true\"".equals(v)) MainActivity.super.onBackPressed(); });
    }
}
