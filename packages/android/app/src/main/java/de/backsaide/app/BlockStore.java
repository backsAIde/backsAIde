package de.backsaide.app;

import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.List;
import java.util.TreeSet;

/**
 * The app's offline store (6.3): opaque entries and lists, encrypted, in the app's private folder. It never looks into
 * what it keeps: the page stores its offline copy of a vault, the Yjs documents of notes and their outboxes here (see
 * packages/ui/src/engine/native-link.ts); the background sync appends what it fetched. Plain Java, tested on the JVM.
 *
 * Layout: an entry is one file {@code e-<hmac(name)>}, a list is a folder {@code l-<hmac(name)>} with one file per item
 * ({@code <seq>}, 16 digits, so the names sort). Every file is sealed with AAD {@code bsa:e:<name>} or
 * {@code bsa:l:<name>:<seq>}, so a file copied to another name or another position does not open. The names themselves
 * live in an encrypted index (needed to find the lists of the background sync). Writes go to a temporary file, are
 * synced and then renamed.
 */
final class BlockStore {
    static final int MAX_NAME = 120;
    static final int MAX_VALUE = 32 * 1024 * 1024;
    static final int MAX_ITEMS = 10_000;

    /** One item of a list. */
    static final class Item {
        final long seq;
        final String value;
        Item(long seq, String value) { this.seq = seq; this.value = value; }
    }

    private final File dir;
    private final Sealer sealer;
    private final TreeSet<String> names = new TreeSet<>();
    /** Highest sequence number given per list in this process: a number is never given twice (review 6.3, A-4). */
    private final java.util.HashMap<String, Long> highest = new java.util.HashMap<>();
    private boolean indexRead;

    BlockStore(File dir, Sealer sealer) {
        this.dir = dir;
        this.sealer = sealer;
    }

    private static byte[] utf8(String s) { return s.getBytes(StandardCharsets.UTF_8); }

    private static void checkName(String name) {
        if (name == null || name.isEmpty() || name.length() > MAX_NAME || !name.matches("[A-Za-z0-9:_-]+")) throw new IllegalArgumentException("bad name");
    }

    private File entryFile(String name) throws Exception { return new File(dir, "e-" + sealer.name("e:" + name)); }

    private File listDir(String name) throws Exception { return new File(dir, "l-" + sealer.name("l:" + name)); }

    // ------------------------------------------------------------------ index of names

    private void readIndex() throws Exception {
        if (indexRead) return;
        indexRead = true;
        byte[] raw = readFile(new File(dir, "index"));
        if (raw == null) return;
        String text = new String(sealer.open(raw, utf8("bsa:index")), StandardCharsets.UTF_8);
        for (String n : text.split("\n")) if (!n.isEmpty()) names.add(n);
    }

    private void writeIndex() throws Exception {
        writeFile(new File(dir, "index"), sealer.seal(utf8(String.join("\n", names)), utf8("bsa:index")));
    }

    private void remember(String kindAndName) throws Exception {
        readIndex();
        if (names.add(kindAndName)) writeIndex();
    }

    private void forget(String kindAndName) throws Exception {
        readIndex();
        if (names.remove(kindAndName)) writeIndex();
    }

    /** Names of entries ({@code e}) or lists ({@code l}) starting with {@code prefix}. */
    synchronized List<String> names(char kind, String prefix) throws Exception {
        readIndex();
        List<String> out = new ArrayList<>();
        for (String n : names) if (n.charAt(0) == kind && n.startsWith(prefix, 2)) out.add(n.substring(2));
        return out;
    }

    // ------------------------------------------------------------------ entries

    synchronized String get(String name) throws Exception {
        checkName(name);
        byte[] raw = readFile(entryFile(name));
        return raw == null ? null : new String(sealer.open(raw, utf8("bsa:e:" + name)), StandardCharsets.UTF_8);
    }

    synchronized void put(String name, String value) throws Exception {
        checkName(name);
        byte[] v = utf8(value);
        if (v.length > MAX_VALUE) throw new IllegalArgumentException("value too large");
        ensureDir(dir);
        writeFile(entryFile(name), sealer.seal(v, utf8("bsa:e:" + name)));
        remember("e:" + name);
    }

    synchronized void del(String name) throws Exception {
        checkName(name);
        File f = entryFile(name);
        if (f.exists() && !f.delete()) throw new IOException("delete failed");
        forget("e:" + name);
    }

    // ------------------------------------------------------------------ lists

    synchronized long append(String list, String value) throws Exception {
        checkName(list);
        byte[] v = utf8(value);
        if (v.length > MAX_VALUE) throw new IllegalArgumentException("value too large");
        File d = listDir(list);
        ensureDir(d);
        long[] seqs = seqs(d);
        if (seqs.length >= MAX_ITEMS) throw new IllegalStateException("list full");
        // Never again a number of an item that was dropped or cleared: a round in flight drops "up to" its last number.
        long seq = Math.max(seqs.length == 0 ? 1 : seqs[seqs.length - 1] + 1, Math.max(highest.getOrDefault(list, 0L) + 1, System.currentTimeMillis() * 1000));
        highest.put(list, seq);
        writeFile(new File(d, String.format("%016d", seq)), sealer.seal(v, utf8("bsa:l:" + list + ":" + seq)));
        remember("l:" + list);
        return seq;
    }

    synchronized List<Item> items(String list) throws Exception {
        checkName(list);
        File d = listDir(list);
        List<Item> out = new ArrayList<>();
        for (long seq : seqs(d)) {
            byte[] raw = readFile(new File(d, String.format("%016d", seq)));
            if (raw != null) out.add(new Item(seq, new String(sealer.open(raw, utf8("bsa:l:" + list + ":" + seq)), StandardCharsets.UTF_8)));
        }
        return out;
    }

    synchronized int size(String list) throws Exception {
        checkName(list);
        return seqs(listDir(list)).length;
    }

    /** Drops the items up to and including {@code upTo} (what a sync round sent and the server took). */
    synchronized void dropUpTo(String list, long upTo) throws Exception {
        checkName(list);
        File d = listDir(list);
        for (long seq : seqs(d)) if (seq <= upTo && !new File(d, String.format("%016d", seq)).delete()) throw new IOException("delete failed");
    }

    synchronized void clear(String list) throws Exception {
        checkName(list);
        File d = listDir(list);
        for (long seq : seqs(d)) new File(d, String.format("%016d", seq)).delete();
        d.delete();
        forget("l:" + list);
    }

    /** Counts sign-outs: a background round that began before one writes nothing after it (review 6.3, A-2). */
    private volatile long generation;

    long generation() { return generation; }

    /** Everything goes (sign-out). */
    synchronized void wipe() {
        generation++;
        deleteTree(dir);
        names.clear();
        indexRead = true;
    }

    // ------------------------------------------------------------------ files

    private static long[] seqs(File d) {
        String[] files = d.list();
        if (files == null) return new long[0];
        long[] out = new long[files.length];
        int n = 0;
        for (String f : files) if (f.matches("\\d{16}")) out[n++] = Long.parseLong(f);
        long[] r = Arrays.copyOf(out, n);
        Arrays.sort(r);
        return r;
    }

    private static void ensureDir(File d) throws IOException {
        if (!d.isDirectory() && !d.mkdirs()) throw new IOException("mkdir failed");
    }

    static byte[] readFile(File f) throws IOException {
        if (!f.isFile()) return null;
        long len = f.length();
        if (len > MAX_VALUE + 1024) throw new IOException("file too large");
        byte[] all = new byte[(int) len];
        try (FileInputStream in = new FileInputStream(f)) {
            int n = 0;
            while (n < all.length) {
                int r = in.read(all, n, all.length - n);
                if (r < 0) break;
                n += r;
            }
        }
        return all;
    }

    static void writeFile(File f, byte[] data) throws IOException {
        File tmp = new File(f.getPath() + ".tmp");
        try (FileOutputStream o = new FileOutputStream(tmp)) {
            o.write(data);
            o.getFD().sync();
        }
        if (!tmp.renameTo(f)) {
            f.delete();
            if (!tmp.renameTo(f)) throw new IOException("rename failed");
        }
    }

    private static void deleteTree(File f) {
        File[] kids = f.listFiles();
        if (kids != null) for (File k : kids) deleteTree(k);
        f.delete();
    }
}
