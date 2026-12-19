package de.backsaide.app;

import android.net.Uri;
import android.os.Handler;
import android.os.Looper;
import android.webkit.WebView;
import androidx.webkit.JavaScriptReplyProxy;
import androidx.webkit.WebMessageCompat;
import androidx.webkit.WebViewCompat;
import java.io.ByteArrayOutputStream;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.List;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import org.json.JSONArray;
import org.json.JSONObject;

/**
 * The page's channel to the native side (6.3), replacing {@code addJavascriptInterface}: registered with
 * {@code WebViewCompat.addWebMessageListener} for the app's own origin only (see {@link BridgeGate}), and every message
 * from another origin or from a frame inside the page is dropped without an answer. Messages are JSON
 * {@code {id, op, ...}}; the answer carries the same id. Counterpart: packages/ui/src/native.ts.
 *
 * Store and sync operations run one after the other (an outbox entry is never sent while it is being written);
 * requests to the server run in parallel.
 */
final class Bridge implements WebViewCompat.WebMessageListener {
    interface Host {
        /** Pairing link of the last QR code (JSON), once. */
        String pendingPair();
        /** 9.1.15: the address of the server the app was downloaded from, or "". */
        String apkServer();
        /** Server and pin of a fresh QR link for pairing, or null. */
        String[] linkFor(String cleanedServer);
        void forgetLink();
        boolean lockOn();
        boolean lockPossible();
        void setLock(boolean on);
        void signedIn();
        void signedOut();
        /** 6.5: "export to PDF" of a note: the system print dialog for the page (only the note shows when printing). */
        default void print(String title) { }
        /** 6.8: an export of the page (checked by {@link ExportFile}) into the system's "save as" dialog; false: not possible. */
        default boolean saveFile(ExportFile f) { return false; }
        /**
         * 7.1: reads text aloud; {@link Speaker} statuses. 9.1.8: with the voice the person chose (name from
         * {@link #voices}); null: the voice set on the phone.
         */
        default int speak(String text, String lang, String voice, boolean online) { return Speaker.UNAVAILABLE; }
        /** 9.1.8: the voices for the language: name, country, quality, online; 9.1.9: online ones only when allowed. */
        default java.util.List<String[]> voices(String lang, boolean online) { return new java.util.ArrayList<>(); }
        default void stopSpeak() { }
        /**
         * 8.6.0: shows the system prompt (finger, face or the phone's PIN) that unlocks {@code signer} and signs the
         * challenge with it. Blocks until the person decided; never on the main thread.
         */
        default FingerKey.Result fingerPrompt(java.security.Signature signer, String challenge) { return FingerKey.Result.error("unavailable"); }
        /** 9.0.0: the page shows its dark (true) or light (false) design; the system bars follow it. */
        default void pageTheme(boolean dark) { }
        /** 9.0.0: the phone is in night mode. */
        default boolean night() { return false; }
    }

    private final LocalStore store;
    private final Host host;
    private final Handler main = new Handler(Looper.getMainLooper());
    private final ExecutorService serial = Executors.newSingleThreadExecutor();
    private final ExecutorService pool = Executors.newCachedThreadPool();
    /** The main frame's reply channel, for events (the background sync brought something). */
    private volatile JavaScriptReplyProxy events;

    /** 8.6.0: the screen-lock key instead of the authenticator code (see {@link FingerOps}). */
    private final FingerOps finger;

    Bridge(LocalStore store, Host host) {
        this.store = store;
        this.host = host;
        this.finger = new FingerOps(store.net::requestOwn, host);
    }

    @Override
    public void onPostMessage(WebView view, WebMessageCompat message, Uri sourceOrigin, boolean isMainFrame, JavaScriptReplyProxy reply) {
        if (!BridgeGate.allowed(sourceOrigin.toString(), isMainFrame)) return;
        String data = message.getData();
        if (data == null || data.length() > 40 * 1024 * 1024) return;
        events = reply;
        JSONObject m;
        int id;
        String op;
        try {
            m = new JSONObject(data);
            id = m.getInt("id");
            op = m.getString("op");
        } catch (Exception e) {
            return;
        }
        // 7.1: "speak" waits for the speech engine at its first use; it must not hold up the store's queue.
        boolean net = op.equals("request") || op.equals("login") || op.equals("pair") || op.equals("pairCode") || op.equals("shareUpload") || op.equals("speak") || op.equals("voices") || op.startsWith("finger");
        (net ? pool : serial).execute(() -> {
            JSONObject r;
            try {
                r = handle(op, m);
            } catch (Exception e) {
                r = new JSONObject();
                try { r.put("status", 500).put("error", "internal"); } catch (Exception ignored) { /* never */ }
            }
            try { r.put("id", id); } catch (Exception ignored) { /* never */ }
            String text = r.toString();
            main.post(() -> reply.postMessage(text));
        });
    }

    /** An event for the page ("changed", "resumed"). */
    void event(String name) {
        JavaScriptReplyProxy p = events;
        if (p == null) return;
        try {
            String text = new JSONObject().put("event", name).toString();
            main.post(() -> p.postMessage(text));
        } catch (Exception ignored) { /* never */ }
    }

    private static String str(JSONObject m, String k) { return m.optString(k, ""); }

    private JSONObject handle(String op, JSONObject m) throws Exception {
        JSONObject r = new JSONObject();
        BlockStore b = store.blocks;
        switch (op) {
            case "request": {
                Net.Resp res = store.net.request(str(m, "method"), str(m, "path"), str(m, "body"));
                return r.put("status", res.code).put("body", res.body);
            }
            case "sync": {
                JSONArray f = m.optJSONArray("frames");
                List<String> frames = new ArrayList<>();
                if (f != null) for (int i = 0; i < f.length() && i < 64; i++) frames.add(f.getString(i));
                Net.Resp res = store.sync.round(str(m, "vault"), str(m, "note"), m.has("epoch") ? str(m, "epoch") : null, frames);
                return r.put("status", res.code).put("body", res.body);
            }
            case "get":
                if (!BridgeGate.entry(str(m, "key"))) return r.put("error", "name");
                return r.put("value", b.get(str(m, "key")) == null ? JSONObject.NULL : b.get(str(m, "key")));
            case "put":
                if (!BridgeGate.entry(str(m, "key"))) return r.put("error", "name");
                b.put(str(m, "key"), str(m, "value"));
                return r;
            case "del":
                if (!BridgeGate.entry(str(m, "key"))) return r.put("error", "name");
                b.del(str(m, "key"));
                return r;
            case "append":
                if (!BridgeGate.list(str(m, "list"))) return r.put("error", "name");
                // One change larger than the server takes live (1 MiB, base64) is not kept: the page saves over REST then.
                if (str(m, "value").length() > 1_500_000) return r.put("error", "too_large");
                b.append(str(m, "list"), str(m, "value"));
                return r;
            case "list": {
                if (!BridgeGate.list(str(m, "list"))) return r.put("error", "name");
                JSONArray items = new JSONArray();
                for (BlockStore.Item it : b.items(str(m, "list"))) items.put(it.value);
                return r.put("items", items);
            }
            case "clear":
                if (!BridgeGate.list(str(m, "list"))) return r.put("error", "name");
                // Not while a round of this list is in flight (review 6.3, A-4).
                synchronized (BlockSync.LOCK) { b.clear(str(m, "list")); }
                return r;
            case "parked": {
                // Notes whose outbox the server refused (6.4): the page saves their text as a copy and clears them.
                JSONArray items = new JSONArray();
                synchronized (BlockSync.LOCK) { for (String n : store.sync.parked()) items.put(n); }
                return r.put("items", items);
            }
            case "prune": {
                // What the person may no longer read goes from the phone: a whole vault (keep missing) or the notes of a
                // vault that are not in keep.
                String v = str(m, "vault");
                if (!v.matches(BlockSync.ID)) return r.put("error", "name");
                JSONArray keep = m.optJSONArray("keep");
                java.util.Set<String> ids = new java.util.HashSet<>();
                if (keep != null) for (int i = 0; i < keep.length(); i++) ids.add(keep.getString(i));
                synchronized (BlockSync.LOCK) { store.sync.prune(v, keep == null ? null : ids); }
                return r;
            }
            case "login":
                synchronized (this) { pending = null; } // a sign-in with a key ends a pairing that waited for a code
                return r.put("status", login(str(m, "server"), str(m, "token"), str(m, "code"), null, null, m.optBoolean("discard", false)));
            case "pair":
                return r.put("status", pair(str(m, "server"), str(m, "code"), m.optBoolean("discard", false)));
            case "pairCode":
                return r.put("status", pairCode(str(m, "code"), m.optBoolean("discard", false)));
            case "logout":
                synchronized (this) { pending = null; }
                store.logout();
                host.signedOut();
                return r;
            case "status": {
                Net.Cfg c = store.config();
                JSONObject s = new JSONObject().put("configured", c != null).put("online", store.net.online).put("pending", store.sync.pending())
                        .put("lock", host.lockOn()).put("lockPossible", host.lockPossible()).put("revoked", store.sync.revoked).put("night", host.night());
                return r.put("value", s.toString());
            }
            case "setLock":
                host.setLock(m.optBoolean("on", true));
                return r;
            case "operator":
                return r.put("value", store.operator());
            case "setOperator":
                if (str(m, "json").length() < 4000) store.setOperator(str(m, "json"));
                return r;
            case "pendingPair":
                return r.put("value", host.pendingPair());
            case "apkServer":
                return r.put("value", host.apkServer());
            case "pendingShare":
                // 6.6: what was shared or captured, without the pictures' bytes (those go to the server from here).
                return r.put("value", new ShareInbox(b).meta());
            case "shareUpload": {
                ShareInbox.Image img = new ShareInbox(b).image(m.optInt("index", -1));
                if (img == null) return r.put("status", 404).put("body", "{\"error\":\"not_found\"}");
                String path = ShareInbox.uploadPath(str(m, "vault"), str(m, "folder"), ShareInbox.sha256(img.bytes));
                if (path == null) return r.put("status", 400).put("body", "{\"error\":\"bad_path\"}");
                Net.Resp res = store.net.upload(path, img.bytes, img.name);
                return r.put("status", res.code).put("body", res.body);
            }
            case "clearShare":
                // Only the versions the page saw (review 6.6c, R66C-6); a page without them clears everything, as before.
                new ShareInbox(b).clear(m.has("v") ? str(m, "v") : null);
                return r;
            case "saveFile": {
                // 6.8: exports (Pinnwand picture, tables, notes, Umzug packages) leave only through "save as".
                ExportFile f = ExportFile.check(str(m, "name"), str(m, "mime"), str(m, "data"));
                if (f == null) return r.put("status", 400).put("error", "file");
                return r.put("status", host.saveFile(f) ? 200 : 503);
            }
            case "speak": {
                // 7.1: plain text only (no SSML), at most 100000 characters, a two-letter language.
                // Review 7.1 (finding 4): shorten first, then clean; no markup characters reach the engine.
                String text = str(m, "text");
                if (text.length() > 100_000) text = text.substring(0, 100_000);
                text = text.replaceAll("[\\p{Cntrl}&&[^\\n]]|[<>&]", " ");
                String lang = str(m, "lang").matches("[a-z]{2}") ? str(m, "lang") : "de";
                if (text.trim().isEmpty()) return r.put("status", 400).put("error", "text");
                // 9.1.8: the chosen voice, only a plain name; anything else reads with the best voice.
                String voice = Speaker.voiceNameOk(str(m, "voice")) ? str(m, "voice") : null;
                // 9.1.9: online voices only when the page says the person switched them on (exactly true).
                return r.put("status", host.speak(text, lang, voice, m.optBoolean("online", false)));
            }
            case "voices": {
                // 9.1.8: the voices for the voice choice in the settings (names only, nothing of the person).
                String lang = str(m, "lang").matches("[a-z]{2}") ? str(m, "lang") : "de";
                org.json.JSONArray list = new org.json.JSONArray();
                for (String[] v : host.voices(lang, m.optBoolean("online", false))) list.put(new JSONObject().put("name", v[0]).put("country", v[1]).put("quality", Integer.parseInt(v[2])).put("online", "1".equals(v[3])));
                return r.put("voices", list);
            }
            case "stopSpeak":
                host.stopSpeak();
                return r;
            case "fingerInfo":
                return finger.info();
            case "fingerEnrol":
                return finger.enrol(str(m, "code"));
            case "fingerProof":
                return finger.proof(str(m, "purpose"));
            case "print": {
                String title = str(m, "title").replaceAll("[\\p{Cntrl}]", " ").trim();
                host.print(title.isEmpty() ? "backsAIde" : title.substring(0, Math.min(120, title.length())));
                return r;
            }
            case "theme": {
                // 9.0.0: {op:"theme", mode:"light"|"dark"}: the theme the page shows now, for the system bars.
                Boolean dark = Palette.parseMode(str(m, "mode"));
                if (dark == null) return r.put("status", 400).put("error", "mode");
                host.pageTheme(dark);
                return r.put("status", 200);
            }
            default:
                return r.put("status", 400).put("error", "op");
        }
    }

    static String cleanServer(String server) {
        String s = server == null ? "" : server.trim();
        if (s.startsWith("http://")) s = "https://" + s.substring(7);
        if (!s.startsWith("https://")) s = "https://" + s;
        return s.endsWith("/") ? s.substring(0, s.length() - 1) : s;
    }

    /** The pin of an earlier sign-in to the same server ("" for a server with a public certificate). */
    private String storedPin(String cleanedServer) {
        Net.Cfg old = store.config();
        return old != null && old.server.equals(cleanedServer) ? old.pin : "";
    }

    /** 8.5.0: the identity of an earlier sign-in to the same server ("" when none is known). */
    private String storedAusweis(String cleanedServer) {
        Net.Cfg old = store.config();
        return old != null && old.server.equals(cleanedServer) ? old.ausweis : "";
    }

    /**
     * 8.5.0: the server shows its identity before the key leaves the phone. With {@code expected} ("" = first contact) it
     * must be exactly that one. Answers the identity to keep, "" for a server before 8.5.0 (no identity yet), or null when
     * the sign-in must stop: then {@code status[0]} says why (498 another server, 599 out of reach).
     */
    static String identify(String server, String pin, String expected, int[] status) {
        return identify(server, pin, expected, status, new String[1]);
    }

    /** As above; {@code leaf[0]} gets the TLS key the check saw (the pairing code goes only there). */
    static String identify(String server, String pin, String expected, int[] status, String[] leaf) {
        Ausweis.Result r = Ausweis.check(server, pin, expected);
        leaf[0] = r.leaf;
        switch (r.verdict) {
            case OK: return r.fingerprint;
            case OLD_SERVER:
                if (expected.isEmpty()) return "";
                status[0] = Ausweis.OTHER_SERVER;
                return null;
            case UNREACHABLE: status[0] = Net.OFFLINE; return null;
            default: status[0] = Ausweis.OTHER_SERVER; return null;
        }
    }

    /** Status of a sign-in that would delete changes not sent yet (the page asks the person, then signs in with discard). */
    static final int UNSENT = 470;

    /**
     * Checks server and key (with a code from the authenticator app when the server asks for one), keeps the device
     * secret the server hands out, stores everything encrypted and starts the background sync. Statuses as
     * {@link Net#probe}; 461 a wrong code; 470 the sign-in is for another person or server and changes made on this
     * phone are not sent yet ({@code discard} confirms deleting them).
     *
     * Since 6.4 nothing of the previous sign-in is touched before the new key is checked (review 6.3b, L2). The device
     * id and its proof belong to the installation and stay (M1); the device secret stays for the same server (the server
     * accepts it only for the person it approved, so another person is asked for a code).
     */
    private int login(String server, String token, String code, String pinFromLink, String ausweisKnown, boolean discard) {
        String s = cleanServer(server);
        String t = token.trim();
        String pin = pinFromLink != null ? pinFromLink : storedPin(s);
        Net.Cfg old = store.config();
        String[] id = store.installation();
        String keepSecret = old != null && old.server.equals(s) ? old.secret : "";
        final String[] got = {keepSecret};
        // 8.5.0: who answers here, before the key is sent (a pairing checked it already).
        String ausweis = ausweisKnown;
        if (ausweis == null) {
            int[] why = {0};
            ausweis = identify(s, pin, storedAusweis(s), why);
            if (ausweis == null) return why[0];
        }
        Net.Cfg c = new Net.Cfg(s, t, id[0], pin, keepSecret, id[1], ausweis);
        if (!code.trim().isEmpty()) {
            int v = Net.verify(c, code, x -> got[0] = x);
            if (v != 200) return v == 401 ? 461 : v;
        }
        int status = Net.probe(c.withSecret(got[0]), x -> got[0] = x);
        boolean renewed = false;
        if (status == 497) {
            // The device id is bound to another key and has no proof on the server yet (a sign-in of 6.3 that never ran
            // with 6.4): only here a fresh device id, as 6.3 did. Kept only once the server took it (R64B-5).
            id = store.freshInstallation();
            renewed = true;
            got[0] = "";
            c = new Net.Cfg(s, t, id[0], pin, "", id[1], ausweis);
            status = Net.probe(c, x -> got[0] = x);
        }
        // 9.1.14: MFA_SETUP means the key is good and the person sets up the second factor next: sign in, the page shows it.
        if (status != 200 && status != 402 && status != Net.MFA_SETUP) return status;
        if (renewed) store.keepInstallation(id);
        Net.Cfg ok = c.withSecret(got[0]);
        String person = Net.userOf(ok);
        boolean sameServer = old != null && old.server.equals(s);
        boolean samePerson = sameServer && (old.token.equals(t) || (!person.isEmpty() && person.equals(store.user())));
        if (!samePerson) {
            // Another person or server: the previous data goes, but changes not sent yet only after a confirmation.
            if (!discard && store.hasUnsent()) return UNSENT;
            store.forgetOther();
        }
        store.setConfig(ok, person);
        store.sync.revoked = false;
        host.signedIn();
        return status == Net.MFA_SETUP ? 200 : status;
    }

    /** Trades a pairing code for an own key (POST /v2/pair), then signs in with it. */
    private int pair(String server, String code, boolean discard) {
        // Unsent changes on the phone: ask before the code is spent (the key it brings may be another person's).
        if (!discard && store.config() != null && store.hasUnsent()) return UNSENT;
        String s = cleanServer(server);
        String[] link = host.linkFor(s);
        String pin = link != null ? link[1] : storedPin(s);
        // 8.5.0: the identity from the QR link (seen by the owner's PC), else the one of an earlier sign-in, else first
        // contact. The pairing code leaves the phone only for a server that shows it.
        String expected = link != null && link.length > 2 && !link[2].isEmpty() ? link[2] : storedAusweis(s);
        int[] why = {0};
        String[] leaf = new String[1];
        String ausweis = identify(s, pin, expected, why, leaf);
        if (ausweis == null) {
            if (why[0] == Ausweis.OTHER_SERVER) host.forgetLink();
            return why[0];
        }
        String key;
        try {
            // Review 8.5.0 (finding 1): the code goes only to the TLS key the identity check saw.
            boolean guard = (pin == null || pin.isEmpty()) && !ausweis.isEmpty() && Pinning.valid(leaf[0]);
            HttpURLConnection h = Pinning.open(s + "/v2/pair", pin, guard ? leaf[0] : null, null);
            h.setConnectTimeout(10_000);
            h.setReadTimeout(30_000);
            h.setRequestMethod("POST");
            h.setUseCaches(false);
            h.setInstanceFollowRedirects(false);
            h.setRequestProperty("Content-Type", "application/json");
            h.setDoOutput(true);
            byte[] req = new JSONObject().put("code", code.trim()).put("label", "Android-App").toString().getBytes(StandardCharsets.UTF_8);
            try (OutputStream o = h.getOutputStream()) { o.write(req); }
            int st = h.getResponseCode();
            InputStream in = st >= 400 ? h.getErrorStream() : h.getInputStream();
            ByteArrayOutputStream buf = new ByteArrayOutputStream();
            if (in != null) try (InputStream i = in) { byte[] chunk = new byte[4096]; int n; while ((n = i.read(chunk)) > 0 && buf.size() < 65536) buf.write(chunk, 0, n); }
            h.disconnect();
            if (st != 201) return st;
            key = new JSONObject(new String(buf.toByteArray(), StandardCharsets.UTF_8)).optString("token", "");
        } catch (Exception e) {
            // 496: a pin was given and the server has a different key (the link is spent); 495: no pin, no public certificate.
            boolean cert = Pinning.isCertProblem(e);
            if (cert && !pin.isEmpty()) host.forgetLink();
            return cert ? (pin.isEmpty() ? 495 : 496) : Net.OFFLINE;
        }
        if (key.isEmpty()) return Net.OFFLINE;
        host.forgetLink();
        int st = login(s, key, "", pin, ausweis, discard);
        // 9.1.14: the code is spent and the key is good, but this new device needs a code of the authenticator app (a code
        // made by an admin). The key waits here, in memory only, for that code (pairCode); before, it was lost.
        synchronized (this) { pending = st == 460 ? new String[] {s, key, pin, ausweis} : null; }
        return st;
    }

    /** The key of a pairing that waits for an authenticator code (server, key, pin, identity); never leaves the app. */
    private String[] pending;

    /** Finishes a pairing that answered 460 with the code of the authenticator app (or a backup code). */
    private int pairCode(String code, boolean discard) {
        String[] p;
        synchronized (this) { p = pending; }
        if (p == null) return 401;
        int st = login(p[0], p[1], code, p[2], p[3], discard);
        // The pairing code is spent: keep the key for another try after a wrong code, a wait, a gap in the network or a busy server.
        boolean retry = st == 460 || st == 461 || st == 429 || st == UNSENT || st == Net.OFFLINE || st == 503;
        synchronized (this) { if (!retry) pending = null; }
        return st;
    }
}
