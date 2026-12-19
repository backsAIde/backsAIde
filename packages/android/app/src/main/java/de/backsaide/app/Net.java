package de.backsaide.app;

import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.nio.charset.StandardCharsets;
import org.json.JSONObject;

/**
 * Requests to the server for the app's page and the background sync (6.3). Only here are the device key and the
 * device secret: every request carries {@code Authorization}, {@code X-Device}, {@code X-Device-Label} and
 * {@code X-Device-Secret}; a new secret the server hands out ({@code X-Device-Secret} in the answer, after a code or a
 * pairing) is kept and taken out of the body before it goes to the page. Home network servers are reached through
 * {@link Pinning}. Plain Java, tested on the JVM.
 */
final class Net {
    /**
     * Server address, key, device id, pin of a home network server ("" for a public certificate), device secret, and the
     * installation proof (6.4, review 6.3b M1: lets the server move this device to another key without a new device).
     */
    static final class Cfg {
        /** 8.5.0: ausweis is the fingerprint of the server's identity ("" for a sign-in from before 8.5.0, see {@link Ausweis}). */
        final String server, token, dev, pin, secret, proof, ausweis;
        Cfg(String server, String token, String dev, String pin, String secret) {
            this(server, token, dev, pin, secret, "", "");
        }
        Cfg(String server, String token, String dev, String pin, String secret, String proof) {
            this(server, token, dev, pin, secret, proof, "");
        }
        Cfg(String server, String token, String dev, String pin, String secret, String proof, String ausweis) {
            this.server = server.endsWith("/") ? server.substring(0, server.length() - 1) : server;
            this.token = token;
            this.dev = dev;
            this.pin = pin == null ? "" : pin;
            this.secret = secret == null ? "" : secret;
            this.proof = proof == null ? "" : proof;
            this.ausweis = Ausweis.valid(ausweis) ? ausweis : "";
        }
        Cfg withSecret(String s) { return new Cfg(server, token, dev, pin, s, proof, ausweis); }
    }

    interface CfgSource { Cfg get(); }
    /** Keeps a device secret the server handed out. */
    interface SecretSink { void secret(String secret); }

    static final class Resp {
        final int code;
        final String body;
        final String type;
        final byte[] bytes;
        Resp(int code, String body) { this(code, body, "application/json", null); }
        Resp(int code, String body, String type, byte[] bytes) { this.code = code; this.body = body; this.type = type; this.bytes = bytes; }
        boolean ok() { return code >= 200 && code < 300; }
    }

    static final int OFFLINE = 599;
    private static final int MAX_BODY = 64 * 1024 * 1024;

    private final CfgSource cfg;
    private final SecretSink sink;
    /** 8.5.0: wakes the server from standby when it does not answer (null in tests that do not need it). */
    private final Wake wake;
    /** 8.5.0 (review, finding 3): keeps the identity a sign-in from before 8.5.0 takes over. */
    interface AusweisSink { void adopt(String fingerprint); }
    private final AusweisSink adopt;
    private volatile boolean adoptTried;
    volatile boolean online;

    Net(CfgSource cfg, SecretSink sink) {
        this(cfg, sink, null);
    }

    Net(CfgSource cfg, SecretSink sink, Wake wake) {
        this(cfg, sink, wake, null);
    }

    Net(CfgSource cfg, SecretSink sink, Wake wake, AusweisSink adopt) {
        this.cfg = cfg;
        this.sink = sink;
        this.wake = wake;
        this.adopt = adopt;
    }

    /**
     * 8.5.0: a sign-in from before 8.5.0 has no identity yet. Once per run it is asked for (first contact, like the
     * Rechner agent); a server before 8.5.0 stays as it was. Answers the configuration to use, or null for another server.
     */
    private Cfg adopted(Cfg c) {
        if (!c.ausweis.isEmpty() || adopt == null || adoptTried) return c;
        Ausweis.Result r = Ausweis.check(c.server, c.pin, "");
        if (r.verdict == Ausweis.Verdict.UNREACHABLE) return c;
        adoptTried = true;
        if (r.verdict == Ausweis.Verdict.OTHER_SERVER) return null;
        if (r.verdict != Ausweis.Verdict.OK) return c;
        adopt.adopt(r.fingerprint);
        return new Cfg(c.server, c.token, c.dev, c.pin, c.secret, c.proof, r.fingerprint);
    }

    /** 8.5.0: after a request: the server answered (learn once how to wake it) or not (wake it, maybe say it is off). */
    private String afterFailure(Exception e) {
        boolean off = !(e instanceof Ausweis.OtherServer) && !Pinning.isCertProblem(e) && wake != null && wake.offline(System.currentTimeMillis());
        return off ? "{\"error\":\"offline\",\"off\":true}" : "{\"error\":\"offline\"}";
    }

    private void afterSuccess(Cfg c) {
        if (wake == null || !wake.online()) return;
        Thread t = new Thread(() -> {
            try {
                Resp r = send(c, "GET", "/v3/me/server-wake", null, null);
                if (r.code == 200) wake.learn(r.body);
            } catch (Exception e) {
                // asked again on the next run
            }
        }, "bsa-wake-info");
        t.setDaemon(true);
        t.start();
    }

    /**
     * What the page may ask for: the REST API v2 and v3, nothing else (not /mcp, /oauth or the setup pages), and none of
     * the routes that hand out a key or a device secret (review 6.3b, I1): pairing ({@code /v2/pair}, which the native
     * "pair" op does), pairing codes ({@code /v2/pairings}, {@code /v3/users/<id>/pairing}) and the device approval
     * ({@code /v2/mfa/verify}, done by the native "login" op). New keys ({@code POST /v2/tokens}) see {@link #allowed}.
     */
    static boolean pathAllowed(String path) {
        if (path == null || path.length() >= 2048 || !path.matches("/v[23]/[A-Za-z0-9/_.~%:@!$&'()*+,;=?\\-]*") || path.contains("..")) return false;
        // Encoded dots, slashes and backslashes in the path (not the query) would be decoded by the server into ".." or
        // another path: refused (review 6.3, A-1).
        int q = path.indexOf('?');
        String p = (q < 0 ? path : path.substring(0, q)).toLowerCase(java.util.Locale.ROOT);
        if (p.contains("%2e") || p.contains("%2f") || p.contains("%5c")) return false;
        // Security review 8.6.0 (H1): "." segments and empty segments are folded away by the server and the HTTP stack
        // (/v2/./tokens is /v2/tokens), so the checks below would see another path than the one sent: refused.
        if (p.contains("//") || p.contains("/./") || p.endsWith("/.") || p.contains("\\")) return false;
        String clean = p.endsWith("/") ? p.substring(0, p.length() - 1) : p;
        // 8.6.0: the screen-lock key ({@link FingerKey}) is enrolled and used only by the native side, never by the page.
        return !clean.equals("/v2/pair") && !clean.startsWith("/v2/pairings") && !clean.startsWith("/v2/mfa/verify") && !clean.matches("/v3/users/[^/]+/pairing.*")
                && !clean.startsWith("/v3/me/finger");
    }

    /** 8.6.0: the paths only the native side calls for the screen-lock key (never the page, see {@link #pathAllowed}). */
    static boolean ownPath(String method, String path) {
        return ("GET".equals(method) || "POST".equals(method) || "DELETE".equals(method)) && "/v3/me/finger".equals(path)
                || "POST".equals(method) && "/v3/me/finger/challenge".equals(path);
    }

    /** 8.6.0: a request of the native side itself to one of {@link #ownPath}. Same sending as {@link #request}; never throws. */
    Resp requestOwn(String method, String path, String body) {
        Cfg c = cfg.get();
        if (c == null) return new Resp(401, "{\"error\":\"unauthorized\"}");
        if (!ownPath(method, path)) return new Resp(400, "{\"error\":\"bad_path\"}");
        return exchange(c, method, path, body, true);
    }

    /** {@link #pathAllowed} and the method: the page may list and revoke keys, but never mint one (I1). */
    static boolean allowed(String method, String path) {
        if (method == null || !method.matches("GET|PUT|POST|PATCH|DELETE") || !pathAllowed(path)) return false;
        int q = path.indexOf('?');
        String p = q < 0 ? path : path.substring(0, q);
        if (p.endsWith("/")) p = p.substring(0, p.length() - 1);
        // New keys, and the owner's reserve key (it signs in without the second factor; review 6.4b, R64B-4).
        return !(method.equals("POST") && (p.equals("/v2/tokens") || p.equals("/v2/reserve") || p.equals("/v2/reserve/confirm")));
    }

    /** A request with the device key. 599 when the server is out of reach, 401 without sign-in. Never throws. */
    Resp request(String method, String path, String body) {
        Cfg c = cfg.get();
        if (c == null) return new Resp(401, "{\"error\":\"unauthorized\"}");
        if (!allowed(method, path)) return new Resp(400, "{\"error\":\"bad_path\"}");
        return exchange(c, method, path, body, false);
    }

    /**
     * One JSON request after its path was checked; {@code own} marks the native side's own requests ({@link #send}).
     * 8.6.0: both kinds count alike for waking the server ({@link #afterSuccess}, {@link #afterFailure}).
     */
    private Resp exchange(Cfg c, String method, String path, String body, boolean own) {
        c = adopted(c);
        if (c == null) return new Resp(Ausweis.OTHER_SERVER, "{\"error\":\"other_server\"}");
        try {
            Resp r = send(c, method, path, body == null || body.isEmpty() ? null : body.getBytes(StandardCharsets.UTF_8), sink, "application/json", null, own);
            online = true;
            afterSuccess(c);
            return r;
        } catch (Exception e) {
            online = false;
            return new Resp(failure(c, e), afterFailure(e));
        }
    }

    /** The status for a failed request: 498 another server (8.5.0), 495/496 certificate, 599 out of reach. */
    static int failure(Cfg c, Exception e) {
        if (e instanceof Ausweis.OtherServer) return Ausweis.OTHER_SERVER;
        return Pinning.isCertProblem(e) ? (c.pin.isEmpty() ? 495 : 496) : OFFLINE;
    }

    /**
     * 6.6: a file for a vault (a picture shared to the app): PUT with the raw bytes and the file name. Same rules as
     * {@link #request}; never throws.
     */
    Resp upload(String path, byte[] bytes, String fileName) {
        Cfg c = cfg.get();
        if (c == null) return new Resp(401, "{\"error\":\"unauthorized\"}");
        if (bytes == null || !allowed("PUT", path) || !path.matches("/v3/vaults/[0-9a-f]{16}/files/[0-9a-f]{64}(\\?folder=[A-Za-z0-9%._~-]*)?")) return new Resp(400, "{\"error\":\"bad_path\"}");
        try {
            String name = java.net.URLEncoder.encode(fileName == null ? "Datei" : fileName, "UTF-8").replace("+", "%20");
            Resp r = send(c, "PUT", path, bytes, sink, "application/octet-stream", name);
            online = true;
            afterSuccess(c);
            return r;
        } catch (Exception e) {
            online = false;
            return new Resp(failure(c, e), afterFailure(e));
        }
    }

    /** One request with the configuration {@code c}. Throws on network trouble. */
    static Resp send(Cfg c, String method, String path, byte[] body, SecretSink sink) throws IOException {
        return send(c, method, path, body, sink, "application/json", null);
    }

    /**
     * 8.5.0: with a known identity the request goes only to the TLS key the identity check saw ({@link Ausweis#ensure}).
     * A changed key (renewal) makes one new check; another server throws {@link Ausweis.OtherServer} and gets nothing.
     */
    static Resp send(Cfg c, String method, String path, byte[] body, SecretSink sink, String contentType, String fileName) throws IOException {
        return send(c, method, path, body, sink, contentType, fileName, false);
    }

    /**
     * {@code own}: a request of the native side itself ({@link #requestOwn}); it carries {@code X-BSA-Native: 1}, which
     * the server's screen-lock routes require (review 8.6.0, hardening). A page request never gets it: the page names
     * only method, path and body.
     */
    static Resp send(Cfg c, String method, String path, byte[] body, SecretSink sink, String contentType, String fileName, boolean own) throws IOException {
        if (c.ausweis.isEmpty()) return sendTo(c, null, method, path, body, sink, contentType, fileName, own);
        try {
            return sendTo(c, Ausweis.ensure(c), method, path, body, sink, contentType, fileName, own);
        } catch (IOException e) {
            if (!Pinning.isKeyChanged(e)) throw e;
            Ausweis.forget();
            return sendTo(c, Ausweis.ensure(c), method, path, body, sink, contentType, fileName, own);
        }
    }

    private static Resp sendTo(Cfg c, String guard, String method, String path, byte[] body, SecretSink sink, String contentType, String fileName, boolean own) throws IOException {
        HttpURLConnection h = Pinning.open(c.server + path, c.pin, c.pin.isEmpty() ? guard : null, null);
        try {
            h.setConnectTimeout(10_000);
            h.setReadTimeout(30_000);
            h.setRequestMethod(method);
            h.setUseCaches(false);
            h.setInstanceFollowRedirects(false);
            h.setRequestProperty("Authorization", "Bearer " + c.token);
            h.setRequestProperty("X-Device", c.dev);
            h.setRequestProperty("X-Device-Label", "Android-App");
            if (!c.secret.isEmpty()) h.setRequestProperty("X-Device-Secret", c.secret);
            if (!c.proof.isEmpty()) h.setRequestProperty("X-Device-Proof", c.proof);
            if (fileName != null) h.setRequestProperty("X-File-Name", fileName);
            if (own) h.setRequestProperty("X-BSA-Native", "1");
            if (body != null) {
                h.setRequestProperty("Content-Type", contentType);
                h.setDoOutput(true);
                try (OutputStream o = h.getOutputStream()) { o.write(body); }
            }
            int code = h.getResponseCode();
            String issued = h.getHeaderField("X-Device-Secret");
            if (issued != null && issued.matches("[A-Za-z0-9_-]{16,128}") && sink != null) sink.secret(issued);
            String type = h.getContentType() == null ? "" : h.getContentType();
            byte[] bytes = readAll(code >= 400 ? h.getErrorStream() : h.getInputStream());
            String text = type.startsWith("application/json") || type.startsWith("text/") || type.isEmpty() ? new String(bytes, StandardCharsets.UTF_8) : "";
            return new Resp(code, withoutSecret(text), type, bytes);
        } finally {
            h.disconnect();
        }
    }

    /**
     * The device secret never reaches the page: a top-level field {@code deviceSecret} of a JSON object answer is taken
     * out (the only place the server puts it). Every other answer, also one that merely mentions the word (a note as
     * text, a JSON array), passes unchanged (review 6.3b, L3).
     */
    static String withoutSecret(String body) {
        if (body == null || !body.contains("deviceSecret")) return body;
        String t = body.trim();
        if (!t.startsWith("{")) return body;
        try {
            JSONObject o = new JSONObject(t);
            if (!o.has("deviceSecret")) return body;
            o.remove("deviceSecret");
            return o.toString();
        } catch (Exception e) {
            // A body that starts like an object but is not one: it could hide the field, so nothing of it goes.
            return "{}";
        }
    }

    static byte[] readAll(InputStream in) throws IOException {
        return readAll(in, MAX_BODY);
    }

    /** Reads an answer up to {@code max} bytes (more is an error). */
    static byte[] readAll(InputStream in, int max) throws IOException {
        ByteArrayOutputStream b = new ByteArrayOutputStream();
        if (in == null) return b.toByteArray();
        try (InputStream i = in) {
            byte[] buf = new byte[8192];
            int n;
            while ((n = i.read(buf)) > 0) {
                b.write(buf, 0, n);
                if (b.size() > max) throw new IOException("answer too large");
            }
        }
        return b.toByteArray();
    }

    static final int MFA_SETUP = 462;
    static final int REFUSED = 463;

    /**
     * Checks server address and key with a first request: 200 ok, 402 device locked (servers before 7.0 only), 401 wrong key, 460 the server asks
     * for a second-factor code, 462 the person must set up the second factor first (the key is good), 463 the server refused
     * for another reason, 495 certificate not trusted, 496 another key than the pinned one, 599 not reachable.
     */
    static int probe(Cfg c, SecretSink sink) {
        try {
            Resp r = send(c, "GET", "/v2/changes?since=999999999999", null, sink);
            // Only "unproven" (a device of 6.3 without a proof, bound to another key) may cost the phone its device id;
            // any other bad_device (key bound elsewhere, too many devices) keeps it (review 6.4b, R64B-5).
            if (r.code == 400 && r.body.contains("bad_device") && r.body.contains("unproven")) return 497;
            // 9.1.14: a 403 is not "too many devices". A new person on a server reachable from outside sets up the second
            // factor before anything else; the app signs in and shows that setup (it was refused as a device limit before).
            if (r.code == 403) return r.body.contains("mfa_setup_required") ? MFA_SETUP : r.body.contains("reserve_key") ? 403 : REFUSED;
            return r.code == 401 && r.body.contains("totp_required") ? 460 : r.code;
        } catch (Exception e) {
            return failure(c, e);
        }
    }

    /** The id of the person the key belongs to ({@code GET /v3/me}), or "" when it cannot be read. */
    static String userOf(Cfg c) {
        try {
            Resp r = send(c, "GET", "/v3/me", null, null);
            if (r.code != 200) return "";
            JSONObject u = new JSONObject(r.body).optJSONObject("user");
            return u == null ? "" : u.optString("id", "");
        } catch (Exception e) {
            return "";
        }
    }

    /** Approves this device with a one-time code (POST /v2/mfa/verify). 200 ok (the secret came), 401 wrong code, 429 wait. */
    static int verify(Cfg c, String code, SecretSink sink) {
        try {
            byte[] body = new JSONObject().put("code", code == null ? "" : code.trim()).toString().getBytes(StandardCharsets.UTF_8);
            return send(c, "POST", "/v2/mfa/verify", body, sink).code;
        } catch (Exception e) {
            return failure(c, e);
        }
    }
}
