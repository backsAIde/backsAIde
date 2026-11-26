package de.backsaide.app;

import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.SecureRandom;
import java.util.Base64;
import java.util.List;
import java.util.Locale;
import org.json.JSONArray;
import org.json.JSONObject;

/**
 * What was shared to the app (Android's share menu, ACTION_SEND) or a quick capture from the launcher shortcut (6.6).
 * Plain Java, tested on the JVM; {@link MainActivity} reads the intent, this class checks and keeps it.
 *
 * Shared data is untrusted: text is cut to {@link #MAX_TEXT} characters without control characters; pictures only as
 * PNG, JPEG, GIF or WebP, recognised by their first bytes (the type another app announces does not count), at most
 * {@link #MAX_IMAGES} of at most {@link #MAX_IMAGE_BYTES} each; only {@code content:} addresses are read, never
 * {@code file:} paths. Everything waits encrypted in the app's store (entry {@code share}, each picture in an entry
 * {@code share-img:<key>} of its own; the page can read none of them through the bridge) until the page saved it:
 * then {@link #clear} with the versions it saw. The page gets only text, names, types and sizes
 * ({@link #meta}); the bytes go to the server from here ({@link #image}).
 */
final class ShareInbox {
    static final int MAX_TEXT = 100_000;
    static final int MAX_SUBJECT = 300;
    static final int MAX_IMAGES = 4;
    static final int MAX_IMAGE_BYTES = 10 * 1024 * 1024;
    /** Shared addresses looked at, at most (an app may send thousands). */
    static final int MAX_URIS = 10;
    static final String ENTRY = "share";

    private final BlockStore store;

    ShareInbox(BlockStore store) { this.store = store; }

    /** Text without control characters (line breaks and tabs stay), at most {@code max} characters. */
    static String cleanText(CharSequence raw, int max) {
        if (raw == null) return "";
        StringBuilder b = new StringBuilder();
        for (int i = 0; i < raw.length() && b.length() < max; i++) {
            char c = raw.charAt(i);
            if (c == '\n' || c == '\t' || (c >= 0x20 && c != 0x7f && !(c >= 0x80 && c < 0xa0))) b.append(c);
            else if (c == '\r') continue;
        }
        return b.toString();
    }

    /** Only these pictures are taken (as the server and the page show them). */
    static boolean imageType(String mime) {
        return mime != null && mime.matches("image/(png|jpeg|gif|webp)");
    }

    /** The picture type by its first bytes, or null: what another app says about the type is not trusted. */
    static String sniff(byte[] b) {
        if (b == null || b.length < 12) return null;
        if ((b[0] & 0xff) == 0x89 && b[1] == 'P' && b[2] == 'N' && b[3] == 'G') return "image/png";
        if ((b[0] & 0xff) == 0xff && (b[1] & 0xff) == 0xd8 && (b[2] & 0xff) == 0xff) return "image/jpeg";
        if (b[0] == 'G' && b[1] == 'I' && b[2] == 'F' && b[3] == '8') return "image/gif";
        if (b[0] == 'R' && b[1] == 'I' && b[2] == 'F' && b[3] == 'F' && b[8] == 'W' && b[9] == 'E' && b[10] == 'B' && b[11] == 'P') return "image/webp";
        return null;
    }

    /** Only addresses a content provider grants (with the share's permission), never a file path. */
    static boolean readable(String scheme) {
        return "content".equals(scheme);
    }

    /** A file name for the attachment: the given one without path or control characters, with the right ending. */
    static String safeName(String given, String mime, long now) {
        String ext = mime.equals("image/jpeg") ? "jpg" : mime.substring("image/".length());
        String n = given == null ? "" : given.replaceAll("[\\p{Cntrl}/\\\\:*?\"<>|\\[\\]]", "").trim();
        if (n.length() > 100) n = n.substring(0, 100);
        String base = n.contains(".") ? n.substring(0, n.lastIndexOf('.')) : n;
        if (base.isEmpty() || base.startsWith(".")) base = "Geteilt-" + now;
        return base + "." + ext;
    }

    static String sha256(byte[] data) throws Exception {
        byte[] d = MessageDigest.getInstance("SHA-256").digest(data);
        StringBuilder b = new StringBuilder();
        for (byte x : d) b.append(String.format(Locale.ROOT, "%02x", x));
        return b.toString();
    }

    /** One checked picture. */
    static final class Image {
        final String name, mime;
        final byte[] bytes;
        Image(String name, String mime, byte[] bytes) { this.name = name; this.mime = mime; this.bytes = bytes; }
    }

    /**
     * A picture as read from its content address: null when it is not one of the allowed types by its bytes, or
     * empty, or too large ({@code bytes} may hold one byte more than the limit: that marks "too large").
     */
    static Image image(String givenName, byte[] bytes, long now) {
        if (bytes == null || bytes.length == 0 || bytes.length > MAX_IMAGE_BYTES) return null;
        String mime = sniff(bytes);
        if (mime == null) return null;
        return new Image(safeName(givenName, mime, now), mime, bytes);
    }

    /** Entries of the pictures' bytes, one per picture (review 6.6c, O-4: never all of them in one value). */
    static final String IMAGE_PREFIX = "share-img:";
    /** Shares kept apart at most; a later one is added to the last (with a new version, see {@link #clear}). */
    static final int MAX_PARTS = 20;
    /**
     * One lock for every instance (review 6.6c, R66C-6): instances are made per call, from the share thread and from the
     * bridge, so a lock per instance did not keep two read-modify-writes apart.
     */
    private static final Object LOCK = new Object();
    private static final SecureRandom RANDOM = new SecureRandom();

    private static String newId() {
        byte[] b = new byte[8];
        RANDOM.nextBytes(b);
        StringBuilder s = new StringBuilder();
        for (byte x : b) s.append(String.format(Locale.ROOT, "%02x", x));
        return s.toString();
    }

    /** The text of one part as the person sees it: the subject above, unless the text already holds it. */
    private static String partText(JSONObject p) throws Exception {
        JSONArray pieces = p.optJSONArray("pieces");
        if (pieces != null) {
            String all = "";
            for (int i = 0; i < pieces.length(); i++) all = join(all, pieces.getJSONObject(i).optString("text", ""));
            return all;
        }
        String sub = p.optString("subject", "");
        String text = p.optString("text", "");
        return sub.isEmpty() || text.contains(sub) ? text : text.isEmpty() ? sub : sub + "\n\n" + text;
    }

    private static String join(String a, String b) {
        return a.isEmpty() ? b : b.isEmpty() ? a : a + "\n\n" + b;
    }

    /**
     * Keeps a share. One that is still waiting is never replaced (review 6.6, O-2: another app could otherwise drop the
     * person's earlier share silently): each share is a part of its own with its own version, pictures up to the limit
     * in all. The page clears only the versions it saw ({@link #clear}). {@code kind}: "share" or "capture".
     */
    void put(String kind, CharSequence subject, CharSequence text, List<Image> images) throws Exception {
        synchronized (LOCK) {
            JSONArray parts = parts();
            int had = 0;
            for (int i = 0; i < parts.length(); i++) had += parts.getJSONObject(i).getJSONArray("images").length();
            JSONArray imgs = new JSONArray();
            for (int i = 0; i < images.size() && had + imgs.length() < MAX_IMAGES; i++) {
                Image im = images.get(i);
                String key = newId();
                // The bytes first: a part never names a picture that is not there.
                store.put(IMAGE_PREFIX + key, Base64.getEncoder().encodeToString(im.bytes));
                imgs.put(new JSONObject().put("name", im.name).put("mime", im.mime).put("size", im.bytes.length).put("key", key));
            }
            JSONObject part = new JSONObject().put("v", newId()).put("kind", "capture".equals(kind) ? "capture" : "share")
                    .put("subject", cleanText(subject, MAX_SUBJECT).replace('\n', ' ')).put("text", cleanText(text, MAX_TEXT))
                    .put("at", System.currentTimeMillis()).put("images", imgs);
            if (parts.length() >= MAX_PARTS) {
                // The last part takes the share as a piece with a version of its own (review 6.7c): the part keeps its
                // version, so a page that saved it can clear exactly what it saved, and the new piece stays.
                JSONObject last = parts.getJSONObject(parts.length() - 1);
                JSONArray pieces = last.optJSONArray("pieces");
                if (pieces == null) {
                    pieces = new JSONArray().put(new JSONObject().put("v", last.getString("v")).put("text", partText(last)));
                    last.put("pieces", pieces);
                }
                String v = part.getString("v");
                int room = Math.max(0, MAX_TEXT - partText(last).length());
                pieces.put(new JSONObject().put("v", v).put("text", cleanText(partText(part), room)));
                for (int i = 0; i < imgs.length(); i++) last.getJSONArray("images").put(imgs.getJSONObject(i).put("v", v));
            } else parts.put(part);
            store.put(ENTRY, new JSONObject().put("parts", parts).toString());
        }
    }

    /** The waiting parts (an entry of 6.6, one object with the pictures inside, is converted once). */
    private JSONArray parts() throws Exception {
        String raw = store.get(ENTRY);
        if (raw == null) return new JSONArray();
        JSONObject o = new JSONObject(raw);
        JSONArray parts = o.optJSONArray("parts");
        if (parts != null) return parts;
        JSONArray imgs = new JSONArray();
        JSONArray old = o.optJSONArray("images");
        if (old != null) for (int i = 0; i < old.length() && imgs.length() < MAX_IMAGES; i++) {
            JSONObject m = old.getJSONObject(i);
            String key = newId();
            store.put(IMAGE_PREFIX + key, m.getString("data"));
            imgs.put(new JSONObject().put("name", m.getString("name")).put("mime", m.getString("mime")).put("size", m.getInt("size")).put("key", key));
        }
        parts = new JSONArray().put(new JSONObject().put("v", newId()).put("kind", o.optString("kind", "share")).put("subject", o.optString("subject", ""))
                .put("text", o.optString("text", "")).put("at", o.optLong("at", 0)).put("images", imgs));
        store.put(ENTRY, new JSONObject().put("parts", parts).toString());
        return parts;
    }

    /**
     * What the page sees: text, the pictures' index, name, type and size, never their bytes, and {@code v}, the versions
     * of the parts shown (to hand back to {@link #clear}). "" when nothing waits.
     */
    String meta() throws Exception {
        synchronized (LOCK) {
            JSONArray parts = parts();
            if (parts.length() == 0) return "";
            JSONObject first = parts.getJSONObject(0);
            String text = "";
            StringBuilder v = new StringBuilder();
            JSONArray out = new JSONArray();
            for (int i = 0; i < parts.length(); i++) {
                JSONObject p = parts.getJSONObject(i);
                if (parts.length() > 1 || p.has("pieces")) text = join(text, partText(p));
                JSONArray pieces = p.optJSONArray("pieces");
                if (pieces == null) v.append(v.length() == 0 ? "" : ",").append(p.getString("v"));
                else for (int k = 0; k < pieces.length(); k++) v.append(v.length() == 0 ? "" : ",").append(pieces.getJSONObject(k).getString("v"));
                JSONArray imgs = p.getJSONArray("images");
                for (int k = 0; k < imgs.length(); k++) {
                    JSONObject m = imgs.getJSONObject(k);
                    out.put(new JSONObject().put("index", out.length()).put("name", m.getString("name")).put("mime", m.getString("mime")).put("size", m.getInt("size")));
                }
            }
            boolean one = parts.length() == 1 && !first.has("pieces");
            return new JSONObject().put("kind", first.optString("kind", "share")).put("subject", one ? first.optString("subject", "") : "")
                    .put("text", one ? first.optString("text", "") : cleanText(text, MAX_TEXT)).put("images", out).put("v", v.toString()).toString();
        }
    }

    /** The bytes of one waiting picture (index as in {@link #meta}), or null. Only this picture is read. */
    Image image(int index) throws Exception {
        synchronized (LOCK) {
            JSONArray parts = parts();
            int n = 0;
            for (int i = 0; i < parts.length(); i++) {
                JSONArray imgs = parts.getJSONObject(i).getJSONArray("images");
                for (int k = 0; k < imgs.length(); k++, n++) {
                    if (n != index) continue;
                    JSONObject m = imgs.getJSONObject(k);
                    String data = store.get(IMAGE_PREFIX + m.getString("key"));
                    return data == null ? null : new Image(m.getString("name"), m.getString("mime"), Base64.getDecoder().decode(data));
                }
            }
            return null;
        }
    }

    /**
     * Clears what the page saw and saved (review 6.6c, R66C-6): only the parts whose version is in {@code seen} (as
     * {@link #meta} gave it, comma separated). A share that came in after the page read, or was added to a part it saw,
     * has another version and stays. {@code seen} null (a page from before 6.7 that sends none): everything, as before.
     */
    void clear(String seen) throws Exception {
        synchronized (LOCK) {
            JSONArray parts = parts();
            java.util.Set<String> saw = seen == null ? null : new java.util.HashSet<>(java.util.Arrays.asList(seen.split(",")));
            JSONArray keep = new JSONArray();
            for (int i = 0; i < parts.length(); i++) {
                JSONObject p = parts.getJSONObject(i);
                JSONArray pieces = p.optJSONArray("pieces");
                if (saw != null && pieces != null) {
                    // A merged part (review 6.7c): only the pieces the page saw go, with their pictures.
                    JSONArray left = new JSONArray();
                    for (int k = 0; k < pieces.length(); k++) if (!saw.contains(pieces.getJSONObject(k).getString("v"))) left.put(pieces.getJSONObject(k));
                    JSONArray imgs = p.getJSONArray("images");
                    JSONArray keptImgs = new JSONArray();
                    for (int k = 0; k < imgs.length(); k++) {
                        JSONObject m = imgs.getJSONObject(k);
                        if (saw.contains(m.optString("v", p.getString("v")))) store.del(IMAGE_PREFIX + m.getString("key"));
                        else keptImgs.put(m);
                    }
                    if (left.length() > 0) keep.put(p.put("pieces", left).put("images", keptImgs).put("v", left.getJSONObject(0).getString("v")));
                    continue;
                }
                if (saw != null && !saw.contains(p.getString("v"))) {
                    keep.put(p);
                    continue;
                }
                JSONArray imgs = p.getJSONArray("images");
                for (int k = 0; k < imgs.length(); k++) store.del(IMAGE_PREFIX + imgs.getJSONObject(k).getString("key"));
            }
            if (keep.length() > 0) {
                store.put(ENTRY, new JSONObject().put("parts", keep).toString());
                return;
            }
            store.del(ENTRY);
            // Pictures no part names (an interrupted share) go as well.
            for (String n : store.names('e', IMAGE_PREFIX)) store.del(n);
        }
    }

    /** Clears everything waiting. */
    void clear() throws Exception { clear(null); }

    /** The upload path of a picture into a vault folder, or null when vault or folder are not acceptable. */
    static String uploadPath(String vault, String folder, String hash) {
        if (vault == null || !vault.matches("[0-9a-f]{16}") || hash == null || !hash.matches("[0-9a-f]{64}")) return null;
        String f = folder == null ? "" : folder.trim();
        if (f.length() > 300 || f.contains("..") || f.startsWith("/") || f.matches(".*[\\p{Cntrl}\\\\].*")) return null;
        StringBuilder enc = new StringBuilder();
        for (byte b : f.getBytes(StandardCharsets.UTF_8)) {
            int c = b & 0xff;
            if ((c >= 'a' && c <= 'z') || (c >= 'A' && c <= 'Z') || (c >= '0' && c <= '9') || c == '-' || c == '_' || c == '.' || c == '~') enc.append((char) c);
            else enc.append(String.format(Locale.ROOT, "%%%02X", c));
        }
        return "/v3/vaults/" + vault + "/files/" + hash + (f.isEmpty() ? "" : "?folder=" + enc);
    }

}
