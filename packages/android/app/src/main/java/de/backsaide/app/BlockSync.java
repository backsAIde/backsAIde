package de.backsaide.app;

import java.util.ArrayList;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Set;
import org.json.JSONArray;
import org.json.JSONObject;

/**
 * The app's sync of live documents (6.3), in the foreground for the page and in the background for the sync service.
 * Java never understands a Yjs document: it passes opaque messages (base64 text) to
 * {@code POST /v3/vaults/<v>/notes/<n>/sync} and keeps what comes back. There is no merge logic here; Yjs changes can
 * be applied in any order and more than once, the page merges when it opens the note.
 *
 * Store entries (written by the page, see packages/ui/src/engine/native-link.ts): {@code out:<v>:<n>} own changes not
 * yet on the server, {@code s1:<v>:<n>} the document's state vector as a sync message, {@code ep:<v>:<n>} its epoch,
 * {@code cursor:<v>} the change number of the vault's offline copy. Written here: {@code in:<v>:<n>} what the server
 * sent for a note while the app was closed (only the newest answer: each one holds everything since the state vector),
 * {@code chg:<v>} change lists of the vault, {@code park:<v>:<n>} the status of a refused outbox (6.4). Plain Java,
 * tested on the JVM.
 *
 * Since 6.4 (review 6.3b, M2 to M4, L1) unsent changes never leave the phone because of an answer: only a 200 drops
 * what was sent. A refusal (400, 402 from servers before 7.0, 403, 404, 413) parks the outbox: it is kept, the background stops sending it, and
 * the page decides when it opens the note (it saves the text as a copy once, then clears). Data the person can no
 * longer see goes, except unsent changes and the queue of offline creates ({@code ops:}), which wait for the page.
 */
final class BlockSync {
    static final String ID = "[0-9a-f]{16}";
    /** Notes fetched per background round at most, and change lists kept at most (the page catches up when opened). */
    static final int MAX_NOTES = 50;
    static final int MAX_FEEDS = 200;

    /** One round at a time, page or background, so an outbox is never sent twice at once. */
    static final Object LOCK = new Object();

    /** The key was refused (401, not a second-factor question): the background stops until the next sign-in (L1). */
    volatile boolean revoked;

    private final Net net;
    private final BlockStore store;

    BlockSync(Net net, BlockStore store) {
        this.net = net;
        this.store = store;
    }

    /** Answers that refuse the changes of a round for good (the page decides what happens with them). */
    static boolean refusal(int code) {
        return code == 400 || code == 402 || code == 403 || code == 404 || code == 413;
    }

    /**
     * One round: the given messages plus the note's outbox. Only a 200 drops the sent outbox items. 409 (the server holds
     * another document) keeps them; a refusal keeps them and parks the outbox (it is not sent again until the page clears
     * the park mark when it opens the note). The page decides in both cases.
     */
    Net.Resp round(String vault, String note, String epoch, List<String> frames) throws Exception {
        return round(vault, note, epoch, frames, false);
    }

    /**
     * {@code background}: a 409 (another document on the server) parks the outbox too, so the background does not send
     * it again every minute (review 6.4b, R64B-10). In the page's rounds a 409 is the page's to handle (it learns the
     * new epoch and starts over), so it parks nothing there.
     */
    private Net.Resp round(String vault, String note, String epoch, List<String> frames, boolean background) throws Exception {
        if (!vault.matches(ID) || !note.matches(ID)) return new Net.Resp(400, "{\"error\":\"bad_id\"}");
        synchronized (LOCK) {
            String out = "out:" + vault + ":" + note;
            String park = "park:" + vault + ":" + note;
            boolean withEpoch = epoch != null && epoch.matches("[0-9a-f]{32}");
            // Without the epoch of the document they belong to, changes never go (the server refuses them, 409): the page
            // learns the epoch in its first round. A parked outbox waits for the page.
            List<BlockStore.Item> items = withEpoch && store.get(park) == null ? store.items(out) : java.util.Collections.emptyList();
            JSONArray m = new JSONArray();
            for (String f : frames) m.put(f);
            long last = 0;
            int bytes = 0;
            for (BlockStore.Item it : items) {
                // A round carries at most 64 messages and 4 MiB (the server's limits); the rest goes with the next one. The
                // first item always goes, even a large one, so one item can never hold up the others (review 6.3, A-3).
                if (last > 0 && (m.length() >= 60 || bytes + it.value.length() > 3 * 1024 * 1024)) break;
                m.put(it.value);
                bytes += it.value.length();
                last = it.seq;
            }
            JSONObject body = new JSONObject().put("m", m);
            if (withEpoch) body.put("epoch", epoch);
            Net.Resp r = net.request("POST", "/v3/vaults/" + vault + "/notes/" + note + "/sync", body.toString());
            if (r.code == 200 && last > 0) store.dropUpTo(out, last);
            // Refused (also 413, review 6.3b M3: the server applies nothing after the refused message), or another
            // document on the server in the background (409, review 6.4b R64B-10): everything stays, parked for the page.
            else if (last > 0 && (refusal(r.code) || (background && r.code == 409))) store.put(park, String.valueOf(r.code));
            if (r.code == 401 && !r.body.contains("totp_required")) revoked = true;
            return r;
        }
    }

    /** Notes with a parked outbox, as "vault:note" (the page saves their text as a copy, see packages/ui/src/workspace/offline.ts). */
    List<String> parked() throws Exception {
        List<String> r = new ArrayList<>();
        for (String n : store.names('e', "park:")) {
            String[] p = n.split(":");
            if (p.length == 3 && p[1].matches(ID) && p[2].matches(ID)) r.add(p[1] + ":" + p[2]);
        }
        return r;
    }

    /** Notes with changes waiting to be sent (for the status line). */
    int pending() throws Exception {
        int n = 0;
        for (String list : store.names('l', "out:")) if (store.size(list) > 0) n++;
        return n;
    }

    /**
     * The background round with the app closed: first every outbox, then for each vault with an offline copy the changes
     * since its change number, and the live state of the changed notes the app keeps a document of. Returns true when
     * something new arrived.
     */
    boolean background(boolean feeds) throws Exception {
        // One round at a time, and never across a sign-out (LocalStore.logout takes the same lock; review 6.3, A-2).
        synchronized (LOCK) {
            return backgroundLocked(feeds);
        }
    }

    private boolean backgroundLocked(boolean feeds) throws Exception {
        final long gen = store.generation();
        boolean got = false;
        Set<String> done = new LinkedHashSet<>();
        if (revoked) return false;
        for (String list : store.names('l', "out:")) {
            String[] p = list.split(":");
            if (p.length != 3 || store.size(list) == 0 || store.get("park:" + p[1] + ":" + p[2]) != null) continue;
            if (pull(p[1], p[2])) got = true;
            if (revoked) return got;
            done.add(p[1] + ":" + p[2]);
        }
        if (!feeds) return got;
        for (String key : store.names('e', "cursor:")) {
            String vault = key.substring("cursor:".length());
            if (!vault.matches(ID)) continue;
            String feed = "chg:" + vault;
            if (store.size(feed) >= MAX_FEEDS) continue;
            long since;
            try { since = Long.parseLong(store.get(key)); } catch (Exception e) { continue; }
            Net.Resp r = net.request("GET", "/v3/vaults/" + vault + "/changes?since=" + since, null);
            if (r.code != 200) {
                if (r.code == Net.OFFLINE) return got;
                if (r.code == 401 && !r.body.contains("totp_required")) {
                    revoked = true;
                    return got;
                }
                // The person no longer sees the vault: its copy leaves the phone (unsent changes wait for the page; L1).
                // Only an answer about the vault: a 403 for another reason (second factor to set up, reserve key) keeps
                // the offline copies (review 6.4b, R64B-9).
                if (noAccess(r) && store.generation() == gen) prune(vault, null);
                continue;
            }
            // Signed out meanwhile: nothing of the answer is kept.
            if (store.generation() != gen) return got;
            JSONObject o = new JSONObject(r.body);
            long rev = o.getLong("rev");
            JSONArray changes = o.optJSONArray("changes");
            if (changes == null || changes.length() == 0) {
                if (rev > since) store.put(key, String.valueOf(rev));
                continue;
            }
            store.append(feed, r.body);
            store.put(key, String.valueOf(rev));
            got = true;
            int fetched = 0;
            for (int i = 0; i < changes.length() && fetched < MAX_NOTES; i++) {
                String id = changes.getJSONObject(i).optString("id", "");
                if (store.generation() != gen) return got;
                if (!id.matches(ID) || done.contains(vault + ":" + id) || store.get("s1:" + vault + ":" + id) == null || store.get("park:" + vault + ":" + id) != null) continue;
                done.add(vault + ":" + id);
                fetched++;
                pull(vault, id);
            }
        }
        return got;
    }

    /** One round for a note with its stored state vector; the answer replaces the note's inbox. */
    private boolean pull(String vault, String note) throws Exception {
        final long gen = store.generation();
        String s1 = store.get("s1:" + vault + ":" + note);
        List<String> frames = new ArrayList<>();
        if (s1 != null) frames.add(s1);
        Net.Resp r = round(vault, note, store.get("ep:" + vault + ":" + note), frames, true);
        // The note is gone or no longer readable: its document leaves the phone unless it holds unsent changes (L1).
        if (noAccess(r) && store.generation() == gen && store.size("out:" + vault + ":" + note) == 0) forget(vault, note);
        if (r.code != 200 || s1 == null || store.generation() != gen) return false;
        String in = "in:" + vault + ":" + note;
        store.clear(in);
        store.append(in, r.body);
        return true;
    }

    /** The answer says the person has no access to the vault or note (not a 403 for another reason). */
    static boolean noAccess(Net.Resp r) {
        return r.code == 404 || (r.code == 403 && (r.body.contains("\"forbidden\"") || r.body.contains("\"not_found\"")));
    }

    /** Every entry and list of one note. */
    void forget(String vault, String note) throws Exception {
        for (String p : new String[]{"y:", "s1:", "ep:", "park:"}) store.del(p + vault + ":" + note);
        for (String p : new String[]{"out:", "in:"}) store.clear(p + vault + ":" + note);
    }

    /**
     * Deletes the offline data of a vault (keep == null), or only of its notes not in {@code keep}. Never silently what
     * the person has not sent yet (6.4): a note with an outbox keeps its document and outbox and is parked (the page
     * saves its text as a copy where the person may still write, then clears it), and the queue of offline creates and
     * renames ({@code ops:<v>}) stays for the page, which rescues the creates before deleting it.
     */
    void prune(String vault, java.util.Set<String> keep) throws Exception {
        BlockStore b = store;
        if (keep == null) {
            b.del("vault:" + vault);
            b.del("cursor:" + vault);
            b.clear("chg:" + vault);
        }
        java.util.Set<String> notes = new java.util.TreeSet<>();
        for (String p : new String[]{"y:", "s1:", "ep:", "park:"})
            for (String n : b.names('e', p + vault + ":")) notes.add(n.substring(n.lastIndexOf(':') + 1));
        for (String p : new String[]{"out:", "in:"})
            for (String n : b.names('l', p + vault + ":")) notes.add(n.substring(n.lastIndexOf(':') + 1));
        for (String n : notes) {
            if (keep != null && keep.contains(n)) continue;
            if (b.size("out:" + vault + ":" + n) > 0 && b.get("y:" + vault + ":" + n) != null) {
                if (b.get("park:" + vault + ":" + n) == null) b.put("park:" + vault + ":" + n, "404");
                b.del("s1:" + vault + ":" + n);
                b.clear("in:" + vault + ":" + n);
            } else forget(vault, n);
        }
    }
}
