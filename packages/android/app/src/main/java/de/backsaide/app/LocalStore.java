package de.backsaide.app;

import android.content.Context;
import java.io.File;
import java.nio.charset.StandardCharsets;
import org.json.JSONArray;
import org.json.JSONObject;

/**
 * The app's data on the phone (native only, never in the WebView), encrypted with keys of the Android Keystore:
 * the sign-in (server, key, device id, pin, device secret: {@code cfg2.bin}), the operator's public imprint
 * ({@code operator2.bin}) and the offline store of the page ({@link BlockStore} in {@code blocks/}). Since 6.3 there is
 * no note logic in Java any more; the old local copy of 5.x/6.2 ({@code notes2.bin}) is taken over once: notes that
 * were not sent yet go to the page as {@code legacy}, which sends them (packages/ui/src/app/App.tsx).
 */
final class LocalStore {
    /** AAD of the two config files (review 6.3b, I2): a swapped file no longer opens as the other one. */
    static final byte[] AAD_CFG = "bsa:cfg".getBytes(StandardCharsets.UTF_8);
    static final byte[] AAD_OPERATOR = "bsa:operator".getBytes(StandardCharsets.UTF_8);
    static final byte[] AAD_DEVICE = "bsa:device".getBytes(StandardCharsets.UTF_8);

    private static LocalStore inst;
    private final File cfgFile, operatorFile, legacyFile, deviceFile;
    private final Sealer sealer;
    private final Sealer deviceSealer;
    final BlockStore blocks;
    final Net net;
    final BlockSync sync;
    private Net.Cfg cfg;
    /** 8.5.0: MAC addresses to wake the server from standby (kept with the sign-in). */
    private String[] wakeMacs = new String[0];
    /** 8.5.0: the Weckposten the server named ("" for none). */
    private String weckposten = "";
    /** 8.5.0: the networks the phone was in when the server answered (wake packets go only there). */
    private String[] wakeNets = new String[0];
    /** The person the stored key belongs to (from /v3/me at sign-in; "" when unknown, e.g. a sign-in of 6.3). */
    private String user = "";
    /** The page is in front (the background sync then leaves the change lists to the page). */
    volatile boolean foreground;

    static synchronized LocalStore get(Context c) {
        if (inst == null) inst = new LocalStore(c.getApplicationContext());
        return inst;
    }

    private LocalStore(Context c) {
        this(c.getFilesDir(), new KeystoreSealer(), new KeystoreSealer(KeystoreSealer.DEVICE));
    }

    /** Also for the JVM tests (a sealer with a key in memory). */
    LocalStore(File dir, Sealer sealer, Sealer deviceSealer) {
        this.sealer = sealer;
        this.deviceSealer = deviceSealer;
        cfgFile = new File(dir, "cfg2.bin");
        operatorFile = new File(dir, "operator2.bin");
        legacyFile = new File(dir, "notes2.bin");
        deviceFile = new File(dir, "device.bin");
        blocks = new BlockStore(new File(dir, "blocks"), sealer);
        try {
            String t = read(cfgFile, AAD_CFG);
            if (t != null) {
                JSONObject o = new JSONObject(t);
                user = o.optString("user", "");
                org.json.JSONArray w = o.optJSONArray("wake");
                java.util.List<String> macs = new java.util.ArrayList<>();
                for (int i = 0; w != null && i < w.length() && macs.size() < 8; i++) if (Wake.validMac(w.optString(i))) macs.add(w.optString(i));
                wakeMacs = macs.toArray(new String[0]);
                weckposten = Wake.validPosten(o.optString("weckposten", "")) ? o.optString("weckposten", "") : "";
                org.json.JSONArray wn = o.optJSONArray("wakeNets");
                java.util.List<String> nets = new java.util.ArrayList<>();
                for (int i = 0; wn != null && i < wn.length() && nets.size() < 16; i++) if (wn.optString(i).matches("\\d{1,3}\\.\\d{1,3}\\.\\d{1,3}")) nets.add(wn.optString(i));
                wakeNets = nets.toArray(new String[0]);
                Net.Cfg base = new Net.Cfg(o.getString("server"), o.getString("token"), o.getString("dev"), o.optString("pin", ""), o.optString("secret", ""));
                cfg = base;
                // The installation proof goes with every request (made now for a sign-in of 6.3, with its device id).
                String[] id = installation();
                cfg = new Net.Cfg(base.server, base.token, base.dev, base.pin, base.secret, id[0].equals(base.dev) ? id[1] : "", o.optString("ausweis", ""));
            }
        } catch (Exception e) {
            cfg = null;
            quarantine(cfgFile);
        }
        net = new Net(this::config, this::keepSecret, new Wake(new Wake.Store() {
            @Override public String[] macs() { return wakeMacs(); }
            @Override public String posten() { return weckposten(); }
            @Override public String[] nets() { return wakeNets(); }
            @Override public void keep(String[] macs, String posten, String[] nets) { keepWake(macs, posten, nets); }
        }), this::keepAusweis);
        sync = new BlockSync(net, blocks);
        takeOverLegacy();
    }

    /** Never overwrite an unreadable file: set it aside so nothing is lost for good. */
    private static void quarantine(File f) {
        if (f.exists()) f.renameTo(new File(f.getPath() + ".defekt-" + System.currentTimeMillis()));
    }

    /**
     * Opens a config file bound to its name (AAD). The sign-in of 6.3 (cfg2.bin, sealed without AAD) opens once without
     * and is written again with its AAD at once (the migration of review 6.3b, I2). Only that file and only when it is
     * a sign-in (server and key): a blob without AAD never opens as the operator file or anything else, so an old cfg
     * blob put in its place cannot hand the key to the page (review 6.4b, R64B-11). The operator's imprint of 6.3 is
     * fetched again from the server.
     */
    private String read(File f, byte[] aad) throws Exception {
        byte[] raw = BlockStore.readFile(f);
        if (raw == null) return null;
        try {
            return new String(sealer.open(raw, aad), StandardCharsets.UTF_8);
        } catch (Exception bound) {
            if (aad != AAD_CFG) throw bound;
            String old = new String(sealer.open(raw, null), StandardCharsets.UTF_8);
            JSONObject o = new JSONObject(old);
            if (!o.has("server") || !o.has("token")) throw bound;
            write(f, old, aad);
            return old;
        }
    }

    private void write(File f, String text, byte[] aad) throws Exception {
        BlockStore.writeFile(f, sealer.seal(text.getBytes(StandardCharsets.UTF_8), aad));
    }

    /**
     * Device id and installation proof of this app installation (6.4, review 6.3b M1). Made once, kept across sign-outs
     * and sign-ins with other keys (the server moves the device to the new key when the proof matches, so no new device).
     * An installation of 6.3 takes the device id of its stored sign-in over.
     */
    synchronized String[] installation() {
        try {
            byte[] raw = BlockStore.readFile(deviceFile);
            if (raw != null) {
                JSONObject o = new JSONObject(new String(deviceSealer.open(raw, AAD_DEVICE), StandardCharsets.UTF_8));
                String dev = o.getString("dev"), proof = o.getString("proof");
                if (dev.matches("[0-9a-f]{32}") && proof.matches("[A-Za-z0-9_-]{43}")) return new String[]{dev, proof};
            }
        } catch (Exception e) {
            quarantine(deviceFile);
        }
        Net.Cfg c = cfg;
        return newInstallation(c != null && c.dev.matches("[0-9a-f]{32}") ? c.dev : null);
    }

    /** A fresh installation identity (or the given device id with a fresh proof), stored at once. */
    synchronized String[] newInstallation(String dev) {
        String[] id = makeInstallation(dev);
        keepInstallation(id);
        return id;
    }

    /** A fresh identity that is not stored yet: kept only once the server accepted it (review 6.4b, R64B-5). */
    synchronized String[] freshInstallation() {
        return makeInstallation(null);
    }

    private static String[] makeInstallation(String dev) {
        String id = dev != null ? dev : java.util.UUID.randomUUID().toString().replace("-", "");
        byte[] p = new byte[32];
        new java.security.SecureRandom().nextBytes(p);
        return new String[]{id, java.util.Base64.getUrlEncoder().withoutPadding().encodeToString(p)};
    }

    synchronized void keepInstallation(String[] id) {
        try {
            BlockStore.writeFile(deviceFile, deviceSealer.seal(new JSONObject().put("dev", id[0]).put("proof", id[1]).toString().getBytes(StandardCharsets.UTF_8), AAD_DEVICE));
        } catch (Exception e) {
            android.util.Log.e("BSA", "device identity not kept: " + e);
        }
    }

    /** The notes the old app (before 6.3) had not sent yet, handed to the page once; the old copy is then deleted. */
    private void takeOverLegacy() {
        if (!legacyFile.exists()) return;
        try {
            byte[] rawLegacy = BlockStore.readFile(legacyFile);
            String t = rawLegacy == null ? null : new String(sealer.open(rawLegacy, null), StandardCharsets.UTF_8);
            JSONArray out = new JSONArray();
            if (t != null) {
                JSONArray notes = new JSONObject(t).optJSONArray("notes");
                if (notes != null) {
                    for (int i = 0; i < notes.length(); i++) {
                        JSONObject n = notes.getJSONObject(i);
                        if (n.optBoolean("dirty")) out.put(new JSONObject().put("path", n.getString("path")).put("content", n.optString("content", "")).put("srev", n.optLong("srev", -1)).put("deleted", n.optBoolean("deleted")));
                    }
                }
            }
            if (out.length() > 0) blocks.put("legacy", out.toString());
            if (!legacyFile.delete()) quarantine(legacyFile);
        } catch (Exception e) {
            android.util.Log.w("BSA", "old notes not taken over: " + e);
            quarantine(legacyFile);
        }
    }

    synchronized Net.Cfg config() { return cfg; }

    /** The person of the stored sign-in ("" when unknown). */
    synchronized String user() { return user; }

    /** The device id stays the same for this installation (the server's device list knows it by it, see {@link #installation}). */
    synchronized void setConfig(Net.Cfg c) { setConfig(c, user); }

    synchronized void setConfig(Net.Cfg c, String person) {
        try {
            write(cfgFile, new JSONObject().put("server", c.server).put("token", c.token).put("dev", c.dev).put("pin", c.pin).put("secret", c.secret).put("ausweis", c.ausweis).put("wake", new JSONArray(java.util.Arrays.asList(wakeMacs))).put("weckposten", weckposten).put("wakeNets", new JSONArray(java.util.Arrays.asList(wakeNets))).put("user", person == null ? "" : person).toString(), AAD_CFG);
            cfg = c;
            user = person == null ? "" : person;
        } catch (Exception e) {
            android.util.Log.e("BSA", "cfg write failed: " + e);
        }
    }

    synchronized String[] wakeMacs() { return wakeMacs.clone(); }

    synchronized String weckposten() { return weckposten; }

    /** 8.5.0: what the server said about waking it (addresses and Weckposten); written once with the sign-in when it changed. */
    synchronized String[] wakeNets() { return wakeNets.clone(); }

    synchronized void keepWake(String[] macs, String posten, String[] nets) {
        if (java.util.Arrays.equals(macs, wakeMacs) && posten.equals(weckposten) && java.util.Arrays.equals(nets, wakeNets)) return;
        wakeMacs = macs.clone();
        weckposten = posten;
        wakeNets = nets.clone();
        if (cfg != null) setConfig(cfg);
    }

    /** 8.5.0: the identity a sign-in from before 8.5.0 took over at its first contact. */
    private synchronized void keepAusweis(String fp) {
        if (cfg != null && cfg.ausweis.isEmpty()) setConfig(new Net.Cfg(cfg.server, cfg.token, cfg.dev, cfg.pin, cfg.secret, cfg.proof, fp));
    }

    /** A device secret from the server (approval with a code or pairing): kept with the sign-in. */
    private synchronized void keepSecret(String s) {
        if (cfg != null && !s.equals(cfg.secret)) setConfig(cfg.withSecret(s));
    }

    synchronized String operator() {
        try {
            String t = read(operatorFile, AAD_OPERATOR);
            return t == null ? "" : t;
        } catch (Exception e) {
            return "";
        }
    }

    synchronized void setOperator(String json) {
        try {
            new JSONObject(json); // only well-formed JSON is stored
            write(operatorFile, json, AAD_OPERATOR);
        } catch (Exception e) {
            android.util.Log.e("BSA", "operator write failed: " + e);
        }
    }

    /** Sign-out: sign-in, imprint and offline store go, and with the Keystore keys nothing left can be opened. */
    synchronized void logout() {
        // Waits for a background round in flight, so it cannot write into the emptied store (review 6.3, A-2).
        synchronized (BlockSync.LOCK) {
            cfg = null;
            user = "";
            cfgFile.delete();
            operatorFile.delete();
            blocks.wipe();
            if (sealer instanceof KeystoreSealer) {
                KeystoreSealer.deleteKeys();
                // 8.6.0: the screen-lock key belongs to this sign-in too (the server forgets it with the device).
                FingerKey.delete();
            }
        }
    }

    /**
     * Changes made on this phone that the server does not have yet: an outbox of a note, the queue of offline creates,
     * renames and deletes, or notes of the app before 6.3. A sign-in as another person deletes them only after the
     * person confirmed it (review 6.3b, L2).
     */
    synchronized boolean hasUnsent() {
        try {
            for (String l : blocks.names('l', "out:")) if (blocks.size(l) > 0) return true;
            for (String e : blocks.names('e', "ops:")) {
                String v = blocks.get(e);
                if (v != null && !v.trim().equals("[]") && !v.trim().isEmpty()) return true;
            }
            return blocks.get("legacy") != null;
        } catch (Exception e) {
            return true;
        }
    }

    /**
     * Before a sign-in as another person or to another server (checked first, see Bridge.login): everything of the
     * previous sign-in goes, offline copy, outboxes and unsent notes of the old app included, so nothing of one person is
     * shown to or sent for another (review 6.3, A-5). The Keystore keys go too; new ones are made for the new sign-in.
     * The installation identity stays.
     */
    synchronized void forgetOther() {
        Net.Cfg c = cfg;
        boolean hadData;
        try { hadData = c != null || !blocks.names('e', "").isEmpty() || !blocks.names('l', "").isEmpty(); } catch (Exception e) { hadData = true; }
        if (hadData) logout();
    }
}
