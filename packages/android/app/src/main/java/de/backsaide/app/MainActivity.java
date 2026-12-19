package de.backsaide.app;

import android.annotation.TargetApi;
import android.app.Activity;
import android.app.KeyguardManager;
import android.content.ActivityNotFoundException;
import android.content.ClipData;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.ApplicationInfo;
import android.content.pm.PackageManager;
import android.content.res.Configuration;
import android.graphics.drawable.ColorDrawable;
import android.graphics.drawable.GradientDrawable;
import android.hardware.biometrics.BiometricManager;
import android.hardware.biometrics.BiometricPrompt;
import android.net.Uri;
import android.os.Bundle;
import android.os.CancellationSignal;
import android.os.SystemClock;
import android.provider.MediaStore;
import android.util.TypedValue;
import android.view.Gravity;
import android.view.View;
import android.view.ViewGroup;
import android.view.WindowInsetsController;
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
import android.widget.ImageView;
import android.widget.LinearLayout;
import android.widget.TextView;
import androidx.webkit.WebViewCompat;
import androidx.webkit.WebViewFeature;
import java.io.ByteArrayInputStream;
import java.io.IOException;
import java.io.InputStream;
import java.security.Signature;
import java.util.ArrayList;
import java.util.Collections;
import java.util.List;
import java.util.HashMap;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.TimeUnit;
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
    private static final int PICK = 1, UNLOCK = 3, SAVE = 4, PHOTO = 5;
    /** 6.8: the export waiting for the "save as" dialog (only in memory, at most one). */
    private volatile ExportFile pendingSave;
    /** The web UI's policy (packages/server/src/ui.ts UI_CSP), sent with every bundled file (6.6). */
    static final String CSP = "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; font-src 'self' data:; media-src 'self'; connect-src 'self'; worker-src 'self' blob:; object-src 'none'; frame-src 'none'; base-uri 'none'; form-action 'self'";

    private WebView web;
    private Bridge bridge;
    private ValueCallback<Uri[]> fileCb;
    private View lockView;
    /** 9.0.0: the app lock (see {@link LockState}: no endless prompt, time in the prompt does not count as away). */
    private final LockState lock = new LockState();
    /** 9.0.0: the theme the page reported over the bridge (op "theme"); null until it did. */
    private volatile Boolean pageDark;
    /** The phone's day/night mode seen last (onConfigurationChanged). */
    private boolean lastNight;
    /** Server and pairing code from the last QR link, handed to the sign-in page once (JSON), with the time it came. */
    private volatile String pendingPair = "";
    private volatile long pendingAt;
    /** Fingerprint of a home network server from the last QR link (native side only; the web page never sets it). */
    private volatile String linkServer = "", linkPin = "", linkAusweis = "";

    /** 8.7.0: the id of the test app (scripts/build-apk.mjs, BSA_APK_TEST_APP=1, only with the development key). */
    static final String TEST_APP_ID = "de.backsaide.app.test";

    /**
     * 8.7.0: FLAG_SECURE (no screenshots, no screen recording, no preview in the app switcher) for every app id except
     * exactly the test app's, so its owner can record a fault. Decided by the id the system installed the app under, not
     * by a build flag: a release can never lose it through a forgotten or stale setting, and the real app's id is fixed
     * by its signature (another id is another app with its own data and key).
     */
    static boolean secureWindow(String packageName) {
        return !TEST_APP_ID.equals(packageName);
    }

    @Override
    protected void onCreate(Bundle state) {
        super.onCreate(state);
        // No screenshots, no preview of the notes in the app switcher (8.7.0: except in the test app, see secureWindow)
        if (secureWindow(getPackageName())) getWindow().setFlags(WindowManager.LayoutParams.FLAG_SECURE, WindowManager.LayoutParams.FLAG_SECURE);
        if ((getApplicationInfo().flags & ApplicationInfo.FLAG_DEBUGGABLE) != 0) WebView.setWebContentsDebuggingEnabled(true);
        FrameLayout root = new FrameLayout(this);
        lastNight = phoneNight();
        applyBars(lastNight);
        lockView = buildLockView();
        // Without the message channel (WebView older than version 82) the app does not fall back to the old bridge.
        if (!WebViewFeature.isFeatureSupported(WebViewFeature.WEB_MESSAGE_LISTENER)) {
            root.addView(oldWebView(), new FrameLayout.LayoutParams(-1, -1));
            setContentView(root);
            return;
        }
        web = new WebView(this);
        // 9.0.0: no white flash before the page has painted (window background comes from the theme).
        web.setBackgroundColor(Palette.surface(lastNight));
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
            @Override
            public void onPageFinished(WebView v, String url) {
                // 9.0.0: the page learns the phone's day/night mode (its "Automatisch" follows it), see notifyTheme.
                if (ownPage(Uri.parse(url))) notifyTheme();
            }
        });
        web.setWebChromeClient(new WebChromeClient() {
            @Override
            public boolean onShowFileChooser(WebView v, ValueCallback<Uri[]> cb, FileChooserParams p) {
                if (fileCb != null) fileCb.onReceiveValue(null);
                fileCb = cb;
                // 9.1.0 (Text aus Foto): capture="environment" opens the camera app; it writes the photo into CameraFile.
                // Without a camera app the normal chooser (gallery, files) opens instead.
                if (p.isCaptureEnabled() && wantsImage(p.getAcceptTypes())) {
                    CameraFile.file(MainActivity.this, true);
                    Uri out = CameraFile.uri(MainActivity.this);
                    Intent cam = new Intent(MediaStore.ACTION_IMAGE_CAPTURE).putExtra(MediaStore.EXTRA_OUTPUT, out)
                        .addFlags(Intent.FLAG_GRANT_WRITE_URI_PERMISSION | Intent.FLAG_GRANT_READ_URI_PERMISSION);
                    cam.setClipData(ClipData.newRawUri("", out));
                    try { startActivityForResult(cam, PHOTO); return true; }
                    catch (ActivityNotFoundException | SecurityException e) { /* falls through to the chooser */ }
                }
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

        // 9.0.0: no notification question at the first start; it comes after a successful pairing or sign-in (signedIn).
        if (LocalStore.get(this).config() != null) { SyncService.start(this); ServerWatch.schedule(this); }
        web.loadUrl("https://" + HOST + "/assets/web/index.html");
    }

    /** 9.1.0: the chooser asks for pictures (accept="image/..." or nothing). */
    static boolean wantsImage(String[] accept) {
        if (accept == null || accept.length == 0) return true;
        for (String a : accept) if (a == null || a.isEmpty() || a.startsWith("image/")) return true;
        return false;
    }

    /** The app's own origin: exactly https://appassets.androidplatform.net (no other scheme, no port). */
    static boolean ownPage(Uri u) {
        return u != null && "https".equals(u.getScheme()) && HOST.equals(u.getHost()) && u.getPort() == -1;
    }

    private int dp(float v) { return Math.round(TypedValue.applyDimension(TypedValue.COMPLEX_UNIT_DIP, v, getResources().getDisplayMetrics())); }

    /** 9.0.0: a button in the accent colour (on the dark brand background), at least 48 dp high, rounded. */
    private Button brandButton(String text, View.OnClickListener click) {
        Button b = new Button(this);
        b.setText(text);
        b.setAllCaps(false);
        b.setTextSize(17);
        b.setTextColor(Palette.ON_ACCENT_DARK);
        GradientDrawable bg = new GradientDrawable();
        bg.setColor(Palette.ACCENT_DARK);
        bg.setCornerRadius(dp(24));
        b.setBackground(bg);
        b.setMinHeight(dp(48));
        b.setMinimumHeight(dp(48));
        b.setPadding(dp(24), 0, dp(24), 0);
        b.setOnClickListener(click);
        return b;
    }

    /** 9.0.0: brand screen with the app icon, a text and an optional button (lock screen, "WebView zu alt"). */
    private LinearLayout brandScreen(String text, Button button) { return brandScreen(text, button, false); }

    /**
     * 9.1.0 (owner, phone test 08.12.): `wordmark` adds the word mark of the website (font, colour gradient, underline)
     * below the big app icon; the text then follows below it ("ist gesperrt").
     */
    private LinearLayout brandScreen(String text, Button button, boolean wordmark) {
        LinearLayout l = new LinearLayout(this);
        l.setOrientation(LinearLayout.VERTICAL);
        l.setGravity(Gravity.CENTER);
        l.setBackgroundColor(Palette.BRAND_BG);
        l.setPadding(dp(32), dp(32), dp(32), dp(32));
        l.setClickable(true);
        ImageView icon = new ImageView(this);
        // 9.1.0 (owner): on the lock screen the head of the website logo with its thin lines, without the icon's box.
        icon.setImageResource(wordmark ? R.drawable.brand_head : R.mipmap.ic_launcher);
        icon.setContentDescription("backsAIde");
        if (wordmark) icon.setAdjustViewBounds(true);
        l.addView(icon, wordmark ? new LinearLayout.LayoutParams(dp(180), -2) : new LinearLayout.LayoutParams(dp(96), dp(96)));
        if (wordmark) {
            ImageView word = new ImageView(this);
            word.setImageResource(R.drawable.brand_wordmark);
            word.setAdjustViewBounds(true);
            word.setImportantForAccessibility(View.IMPORTANT_FOR_ACCESSIBILITY_NO);
            LinearLayout.LayoutParams wp = new LinearLayout.LayoutParams(dp(260), -2);
            wp.topMargin = dp(16);
            l.addView(word, wp);
        }
        TextView t = new TextView(this);
        t.setText(text);
        t.setTextColor(Palette.ON_BRAND);
        t.setTextSize(19);
        t.setGravity(Gravity.CENTER);
        LinearLayout.LayoutParams tp = new LinearLayout.LayoutParams(-2, -2);
        tp.topMargin = dp(20);
        l.addView(t, tp);
        if (button != null) {
            LinearLayout.LayoutParams bp = new LinearLayout.LayoutParams(-2, -2);
            bp.topMargin = dp(28);
            l.addView(button, bp);
        }
        return l;
    }

    /** 9.0.0 (P3.4): WebView older than 82: a way out instead of a dead end. */
    private View oldWebView() {
        return brandScreen("Die Android-WebView dieses Handys ist zu alt. Bitte „Android System WebView“ im Play Store aktualisieren.",
                brandButton("Im Play Store aktualisieren", v -> openStore("com.google.android.webview")));
    }

    /** The Play Store page of an app; the web address when no store app takes market: links. */
    private void openStore(String pkg) {
        try {
            startActivity(new Intent(Intent.ACTION_VIEW, Uri.parse("market://details?id=" + pkg)));
        } catch (ActivityNotFoundException e) {
            try { startActivity(new Intent(Intent.ACTION_VIEW, Uri.parse("https://play.google.com/store/apps/details?id=" + pkg))); }
            catch (ActivityNotFoundException ignored) { /* no browser either: the text says what to do */ }
        }
    }

    // ------------------------------------------------------------------ day/night, system bars

    private boolean phoneNight() {
        return (getResources().getConfiguration().uiMode & Configuration.UI_MODE_NIGHT_MASK) == Configuration.UI_MODE_NIGHT_YES;
    }

    /**
     * 9.0.0 (P2.1, P2.2): window background, status bar and navigation bar in the page's surface colour, with dark symbols
     * on the light surface and light symbols on the dark one. Android 8.0 cannot draw dark navigation symbols, so its
     * navigation bar stays dark.
     */
    @SuppressWarnings("deprecation")
    private void applyBars(boolean dark) {
        int surface = Palette.surface(dark);
        android.view.Window w = getWindow();
        w.setBackgroundDrawable(new ColorDrawable(surface));
        w.setStatusBarColor(surface);
        boolean lightNav = !dark && android.os.Build.VERSION.SDK_INT >= 27;
        w.setNavigationBarColor(dark || lightNav ? surface : Palette.SURFACE_DARK);
        if (android.os.Build.VERSION.SDK_INT >= 30) {
            // 9.0.0 (phone test 08.12.): called from onCreate before setContentView the window has no decor yet, and
            // getInsetsController() then throws (Android 15, Xiaomi). Asking for the decor view creates it first.
            w.getDecorView();
            WindowInsetsController c = w.getInsetsController();
            if (c != null) {
                int mask = WindowInsetsController.APPEARANCE_LIGHT_STATUS_BARS | WindowInsetsController.APPEARANCE_LIGHT_NAVIGATION_BARS;
                c.setSystemBarsAppearance(dark ? 0 : mask, mask);
            }
        } else {
            View d = w.getDecorView();
            int f = d.getSystemUiVisibility() & ~(View.SYSTEM_UI_FLAG_LIGHT_STATUS_BAR | View.SYSTEM_UI_FLAG_LIGHT_NAVIGATION_BAR);
            if (!dark) f |= View.SYSTEM_UI_FLAG_LIGHT_STATUS_BAR | (lightNav ? View.SYSTEM_UI_FLAG_LIGHT_NAVIGATION_BAR : 0);
            d.setSystemUiVisibility(f);
        }
        if (web != null) web.setBackgroundColor(surface);
    }

    /** Tells the page the phone's mode: {@code window.__bsaTheme('light'|'dark')}, only if the page defines it. */
    private void notifyTheme() {
        if (web != null) web.evaluateJavascript(Palette.themeScript(phoneNight()), null);
    }

    @Override
    public void onConfigurationChanged(Configuration c) {
        super.onConfigurationChanged(c);
        // uiMode is handled here (AndroidManifest configChanges), so the activity is not rebuilt and no edit is lost; the
        // theme from values-night does not apply by itself, so colours and the page are updated by hand.
        boolean night = phoneNight();
        if (night == lastNight) return;
        lastNight = night;
        // Until the page reported its own theme, the bars follow the phone; afterwards the page answers __bsaTheme with
        // its shown theme (op "theme") and the bars follow that.
        if (pageDark == null) applyBars(night);
        // Review 9.0.0 (I1): only the app's own page gets the script (same check as onPageFinished).
        String url = web == null ? null : web.getUrl();
        if (url != null && ownPage(Uri.parse(url))) notifyTheme();
    }

    /** Bridge op "theme": the page shows "light" or "dark" (also when the person chose it by hand). */
    @Override public void pageTheme(boolean dark) {
        runOnUiThread(() -> { pageDark = dark; applyBars(dark); });
    }

    @Override public boolean night() { return phoneNight(); }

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
            return new WebResourceResponse(mime, mime.startsWith("font/") || mime.startsWith("video/") ? null : "utf-8", 200, "OK", h, in);
        } catch (IOException e) {
            return new WebResourceResponse("text/plain", "utf-8", 404, "Not Found", new HashMap<>(), new ByteArrayInputStream(new byte[0]));
        }
    }

    /** 9.0.0 (P2.5): lock screen in the brand colours, app icon above the text, button in the accent colour. */
    private View buildLockView() {
        return brandScreen("ist gesperrt", brandButton("Entsperren", v -> show(lock.unlockTapped(SystemClock.elapsedRealtime(), lockEnabled()))), true);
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
        Intent i = km == null ? null : km.createConfirmDeviceCredentialIntent("Notizen entsperren", "Bestätige mit Finger, Gesicht oder der Displaysperre deines Handys.");
        // Fail closed: if the phone cannot ask for its credential the app stays locked, with the button.
        if (i == null) { lock.promptFailed(); return; }
        try { startActivityForResult(i, UNLOCK); } catch (ActivityNotFoundException | SecurityException e) { lock.promptFailed(); }
    }

    /** Shows what the lock state machine decided; the notes are only uncovered for OPEN. */
    private void show(LockState.Show s) {
        if (lockView == null) return;
        cover(s != LockState.Show.OPEN);
        if (s == LockState.Show.PROMPT) askUnlock();
    }

    /**
     * Covers or uncovers the notes. Review 9.0.0 (L6): while covered, the hidden page has no focus and is hidden from
     * accessibility services, so neither a hardware keyboard nor a screen reader reaches the note under the lock screen.
     */
    private void cover(boolean covered) {
        lockView.setVisibility(covered ? View.VISIBLE : View.GONE);
        if (web == null) return;
        if (covered) {
            web.clearFocus();
            // Security review 9.0.0: Tab or arrow keys of a hardware keyboard must not move the focus back into the page.
            web.setDescendantFocusability(ViewGroup.FOCUS_BLOCK_DESCENDANTS);
            web.setFocusable(false);
            lockView.setFocusable(true);
            lockView.setFocusableInTouchMode(true);
            lockView.requestFocus();
            web.setImportantForAccessibility(View.IMPORTANT_FOR_ACCESSIBILITY_NO_HIDE_DESCENDANTS);
        } else {
            web.setDescendantFocusability(ViewGroup.FOCUS_BEFORE_DESCENDANTS);
            web.setFocusable(true);
            // 9.0.0 (phone test 08.12.): setFocusable(false) above also cleared focus in touch mode, and setFocusable(true)
            // does not bring it back, so no text field could get the keyboard after the app had been covered once.
            web.setFocusableInTouchMode(true);
            lockView.setFocusable(false);
            lockView.setFocusableInTouchMode(false);
            web.setImportantForAccessibility(View.IMPORTANT_FOR_ACCESSIBILITY_AUTO);
        }
    }

    // ------------------------------------------------------------------ Bridge.Host

    /** 9.1.15: the address the server wrote into this app's file when it was downloaded ("" when none). */
    @Override public String apkServer() {
        return ApkAddress.read(getApplicationInfo().sourceDir);
    }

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
        boolean fresh = (!linkPin.isEmpty() || !linkAusweis.isEmpty()) && System.currentTimeMillis() - pendingAt < 600_000 && Bridge.cleanServer(linkServer).equals(cleanedServer);
        return fresh ? new String[]{linkServer, linkPin, linkAusweis} : null;
    }

    @Override public synchronized void forgetLink() { linkPin = ""; linkServer = ""; linkAusweis = ""; }

    /**
     * 8.6.0: the system prompt that unlocks the screen-lock key for one signature (platform BiometricPrompt, API 30+,
     * finger, face or the phone's PIN). Called from a bridge worker thread; waits at most three minutes.
     */
    @Override
    @TargetApi(30)
    public FingerKey.Result fingerPrompt(Signature signer, String challenge) {
        if (!FingerKey.platformSupported()) return FingerKey.Result.error("unsupported");
        CompletableFuture<FingerKey.Result> done = new CompletableFuture<>();
        CancellationSignal cancel = new CancellationSignal();
        runOnUiThread(() -> {
            try {
                BiometricPrompt p = new BiometricPrompt.Builder(this)
                        .setTitle("Claude auf deinem PC starten")
                        .setSubtitle("backsAIde")
                        .setDescription("Bestätige mit Finger, Gesicht oder der Displaysperre deines Handys. Claude kann dann auf deinem Rechner arbeiten.")
                        .setAllowedAuthenticators(BiometricManager.Authenticators.BIOMETRIC_STRONG
                                | BiometricManager.Authenticators.DEVICE_CREDENTIAL)
                        .build();
                p.authenticate(new BiometricPrompt.CryptoObject(signer), cancel, getMainExecutor(),
                        new BiometricPrompt.AuthenticationCallback() {
                            @Override public void onAuthenticationSucceeded(BiometricPrompt.AuthenticationResult r) {
                                try {
                                    BiometricPrompt.CryptoObject co = r.getCryptoObject();
                                    done.complete(co == null || co.getSignature() == null ? FingerKey.Result.error("key")
                                            : FingerKey.Result.ok(FingerKey.sign(co.getSignature(), challenge)));
                                } catch (Exception e) {
                                    done.complete(FingerKey.Result.error("key"));
                                }
                            }
                            @Override public void onAuthenticationError(int code, CharSequence msg) {
                                done.complete(FingerKey.Result.error(code == BiometricPrompt.BIOMETRIC_ERROR_USER_CANCELED
                                        || code == BiometricPrompt.BIOMETRIC_ERROR_CANCELED ? "cancelled"
                                        : code == BiometricPrompt.BIOMETRIC_ERROR_LOCKOUT
                                        || code == BiometricPrompt.BIOMETRIC_ERROR_LOCKOUT_PERMANENT ? "lockout" : "failed"));
                            }
                            // onAuthenticationFailed (one finger not recognised): the prompt stays open and asks again.
                        });
            } catch (Exception e) {
                done.complete(FingerKey.Result.error("unavailable"));
            }
        });
        try {
            return done.get(3, TimeUnit.MINUTES);
        } catch (Exception e) {
            cancel.cancel();
            return FingerKey.Result.error("cancelled");
        }
    }

    @Override public boolean lockOn() { return prefs().getBoolean("on", true); }

    @Override public boolean lockPossible() { return deviceSecure(); }

    @Override public void setLock(boolean on) { prefs().edit().putBoolean("on", on).apply(); }

    /**
     * After a successful pairing or sign-in: background sync, and only now (9.0.0, P1.5) the question for notifications,
     * so the sync notification can be seen. The page explains it beforehand.
     */
    @Override public void signedIn() {
        runOnUiThread(() -> {
            SyncService.start(this);
            ServerWatch.schedule(this);
            if (android.os.Build.VERSION.SDK_INT >= 33 && checkSelfPermission("android.permission.POST_NOTIFICATIONS") != PackageManager.PERMISSION_GRANTED)
                requestPermissions(new String[]{"android.permission.POST_NOTIFICATIONS"}, 2);
        });
    }

    @Override public void signedOut() { runOnUiThread(() -> { SyncService.stop(this); ServerWatch.cancel(this); }); }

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

    /** 7.1: reads aloud; 9.1.8: with the voice the person chose in the settings; 9.1.9: online voices only when allowed. */
    @Override public int speak(String text, String lang, String voice, boolean online) {
        return speakerNow().speak(text, lang, voice, online);
    }

    /** 9.1.8: the voices for the voice choice in the settings; 9.1.9: online ones only when allowed. */
    @Override public java.util.List<String[]> voices(String lang, boolean online) {
        return speakerNow().voices(lang, online);
    }

    private synchronized Speaker speakerNow() {
        if (speaker == null) speaker = new Speaker(this);
        return speaker;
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
            "mp4", "video/mp4", // 9.1.19: the help videos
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
        String ausweis = u.getQueryParameter("ausweis");
        if (server == null || code == null || server.length() > 200 || !server.matches("https?://[A-Za-z0-9.\\-\\[\\]:]+") || !code.matches("[A-Za-z0-9]{4,20}")) return false;
        if (pin != null && !Pinning.valid(pin)) return false;
        if (ausweis != null && !Ausweis.valid(ausweis)) return false;
        try {
            synchronized (this) {
                linkServer = server;
                linkPin = pin == null ? "" : pin;
                linkAusweis = ausweis == null ? "" : ausweis;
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
        show(lock.resumed(SystemClock.elapsedRealtime(), lockEnabled()));
        bridge.event("resumed");
    }

    @Override
    protected void onPause() {
        lock.paused(SystemClock.elapsedRealtime());
        LocalStore.get(this).foreground = false;
        if (web != null && lockEnabled()) cover(true); // cover the notes before the app switcher takes its picture
        super.onPause();
    }

    @Override
    protected void onActivityResult(int req, int res, Intent data) {
        if (req == PICK && fileCb != null) {
            fileCb.onReceiveValue(WebChromeClient.FileChooserParams.parseResult(res, data));
            fileCb = null;
        } else if (req == PHOTO && fileCb != null) {
            // 9.1.0: the photo is there only when the camera app said OK and wrote something.
            boolean ok = res == RESULT_OK && CameraFile.file(this, false).length() > 0;
            fileCb.onReceiveValue(ok ? new Uri[] { CameraFile.uri(this) } : null);
            fileCb = null;
        } else if (req == SAVE) {
            finishSave(res, data);
        } else if (req == UNLOCK) {
            // Only uncovers the notes for a successful prompt the lock was waiting for; onResume follows and asks nothing
            // again after a cancel (the lock screen with its button stays).
            LockState.Show s = lock.result(res == RESULT_OK, lockEnabled());
            if (lockView != null) cover(s != LockState.Show.OPEN);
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
