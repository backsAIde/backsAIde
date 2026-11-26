package de.backsaide.app;

import java.util.Base64;
import java.util.Set;

/**
 * 6.8: a file the page exports (picture, PDF, table, ZIP ...) on its way to the system's "save as" dialog. The page is
 * not trusted for this: the name is cut to its last part without control or reserved characters, the type must be one
 * of the export types, the bytes must be base64 and at most {@link #MAX_BYTES}. Nothing of it is kept by the app.
 */
final class ExportFile {
    static final int MAX_BYTES = 20 * 1024 * 1024;
    static final Set<String> TYPES = Set.of(
            "image/png", "image/svg+xml", "application/pdf", "application/json", "text/markdown", "text/plain", "text/csv",
            "text/html", "application/zip", "application/xml", "application/enex+xml",
            "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
            "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet");

    final String name;
    final String mime;
    final byte[] bytes;

    private ExportFile(String name, String mime, byte[] bytes) {
        this.name = name;
        this.mime = mime;
        this.bytes = bytes;
    }

    /** A clean file name: the last path part, no control or reserved characters, no leading dots, at most 120 chars. */
    static String cleanName(String raw) {
        String s = raw == null ? "" : raw;
        String[] parts = s.split("[\\\\/]");
        String last = "";
        for (String p : parts) if (!p.trim().isEmpty()) last = p;
        StringBuilder b = new StringBuilder();
        for (int i = 0; i < last.length(); ) {
            int c = last.codePointAt(i);
            i += Character.charCount(c);
            // Format controls (bidi overrides like U+202E, also beyond the BMP) would show another extension (R68-9).
            if (Character.getType(c) == Character.FORMAT) continue;
            boolean bad = c < 0x20 || c == 0x7f || ":*?\"<>|".indexOf(c) >= 0;
            if (bad) b.append(' ');
            else b.appendCodePoint(c);
        }
        String out = b.toString().replaceAll("\\s+", " ").trim().replaceAll("^\\.+", "");
        if (out.isEmpty()) out = "Export";
        return out.length() > 120 ? out.substring(0, 120) : out;
    }

    /** The checked file, or null when the page sent something the app does not save. */
    static ExportFile check(String name, String mime, String base64) {
        if (mime == null || !TYPES.contains(mime) || base64 == null) return null;
        // Base64 grows the data by a third: refuse before decoding anything too large.
        if (base64.length() > (MAX_BYTES / 3 + 1) * 4) return null;
        byte[] bytes;
        try {
            bytes = Base64.getDecoder().decode(base64);
        } catch (IllegalArgumentException e) {
            return null;
        }
        if (bytes.length == 0 || bytes.length > MAX_BYTES) return null;
        return new ExportFile(withExtension(cleanName(name), mime), mime, bytes);
    }

    /** The extension that belongs to each export type (R68-9: an ".apk" name with a text type is not saved as such). */
    static final java.util.Map<String, String> EXTENSIONS = java.util.Map.ofEntries(
            java.util.Map.entry("image/png", "png"), java.util.Map.entry("image/svg+xml", "svg"), java.util.Map.entry("application/pdf", "pdf"),
            java.util.Map.entry("application/json", "json"), java.util.Map.entry("text/markdown", "md"), java.util.Map.entry("text/plain", "txt"),
            java.util.Map.entry("text/csv", "csv"), java.util.Map.entry("text/html", "html"), java.util.Map.entry("application/zip", "zip"),
            java.util.Map.entry("application/xml", "xml"), java.util.Map.entry("application/enex+xml", "enex"),
            java.util.Map.entry("application/vnd.openxmlformats-officedocument.wordprocessingml.document", "docx"),
            java.util.Map.entry("application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", "xlsx"));
    /** Extensions that are fine for a type besides its own (a JSON Canvas or Pinnwand is JSON, a Markdown file text). */
    static final java.util.Map<String, Set<String>> ALSO = java.util.Map.of(
            "application/json", Set.of("canvas", "pinnwand", "ansicht"), "text/plain", Set.of("md", "base", "yaml"), "text/markdown", Set.of("txt"),
            "application/xml", Set.of("enex"));

    /** The name with the extension of its type: kept when it fits, else the type's own extension is added. */
    static String withExtension(String name, String mime) {
        String ext = EXTENSIONS.get(mime);
        if (ext == null) return name;
        int dot = name.lastIndexOf('.');
        String have = dot > 0 ? name.substring(dot + 1).toLowerCase(java.util.Locale.ROOT) : "";
        if (have.equals(ext) || ALSO.getOrDefault(mime, Set.of()).contains(have)) return name;
        String out = name + "." + ext;
        return out.length() > 125 ? name.substring(0, Math.max(1, 120 - ext.length())) + "." + ext : out;
    }
}
