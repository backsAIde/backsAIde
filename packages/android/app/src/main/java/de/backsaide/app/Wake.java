package de.backsaide.app;

import java.net.DatagramPacket;
import java.net.DatagramSocket;
import java.net.InetAddress;

/**
 * 8.5.0 (owner, 30.11.2026): a server in standby is woken by the devices that write to it. When the server does not
 * answer, the app sends a Wake-on-LAN magic packet (6 × 0xFF and 16 × the MAC address, UDP broadcast, port 9) to the
 * addresses the server named while it was awake (none for a Raspberry Pi, which cannot sleep). It only reaches the home
 * Wi-Fi; from outside only the router can wake the server. When it still does not answer after 90 seconds, the page
 * gets the hint to say the server is probably off or without network; changes wait on the phone. Plain Java, JVM-tested.
 */
final class Wake {
    /** Where the addresses are kept (with the sign-in). */
    interface Store {
        String[] macs();
        /** The Weckposten the server named (another backsAIde that may wake it), or "". */
        String posten();
        /** The networks the phone was in when the server answered (first three IPv4 parts). */
        String[] nets();
        /** Keeps all at once (one write of the sign-in). */
        void keep(String[] macs, String posten, String[] nets);
    }

    /**
     * The networks the phone is in now ("192.168.1"). Security review 8.5.0 (finding 11): wake packets go only into a
     * network where the server answered before, never into a hotel's Wi-Fi (they would tell its network card to strangers).
     */
    static String[] localNets() {
        java.util.Set<String> out = new java.util.LinkedHashSet<>();
        try {
            for (java.net.NetworkInterface i : java.util.Collections.list(java.net.NetworkInterface.getNetworkInterfaces())) {
                if (!i.isUp() || i.isLoopback()) continue;
                for (java.net.InetAddress a : java.util.Collections.list(i.getInetAddresses())) {
                    if (!(a instanceof java.net.Inet4Address)) continue;
                    byte[] b = a.getAddress();
                    out.add((b[0] & 0xff) + "." + (b[1] & 0xff) + "." + (b[2] & 0xff));
                }
            }
        } catch (Exception e) {
            // no answer: no network known
        }
        return out.toArray(new String[0]);
    }

    /** Where the phone is now (tests replace it). */
    java.util.function.Supplier<String[]> netsNow = Wake::localNets;

    private static boolean overlap(String[] a, String[] b) {
        if (a == null || b == null) return false;
        for (String x : a) for (String y : b) if (x.equals(y)) return true;
        return false;
    }

    static final long RESEND_MS = 30_000;
    static final long GIVE_UP_MS = 90_000;

    private final Store store;
    private final String target;
    private final int port;
    private long wokeAt, lastSend;
    private boolean learned;

    Wake(Store store) { this(store, "255.255.255.255", 9); }

    Wake(Store store, String target, int port) {
        this.store = store;
        this.target = target;
        this.port = port;
    }

    static boolean validMac(String m) { return m != null && m.toLowerCase(java.util.Locale.ROOT).matches("[0-9a-f]{2}(:[0-9a-f]{2}){5}"); }

    static byte[] packet(String mac) {
        if (!validMac(mac)) throw new IllegalArgumentException("bad MAC address");
        String[] h = mac.split(":");
        byte[] p = new byte[102];
        for (int i = 0; i < 6; i++) p[i] = (byte) 0xff;
        for (int r = 0; r < 16; r++) for (int i = 0; i < 6; i++) p[6 + r * 6 + i] = (byte) Integer.parseInt(h[i], 16);
        return p;
    }

    /** Sends the packets; answers how many went out. Never throws. */
    static int send(String[] macs, String target, int port) {
        int sent = 0;
        try (DatagramSocket s = new DatagramSocket()) {
            s.setBroadcast(true);
            InetAddress to = InetAddress.getByName(target);
            for (String m : macs) {
                if (!validMac(m)) continue;
                byte[] p = packet(m.toLowerCase(java.util.Locale.ROOT));
                s.send(new DatagramPacket(p, p.length, to, port));
                sent++;
            }
        } catch (Exception e) {
            // no network: nothing to do
        }
        return sent;
    }

    /** The server answered: reset. Answers true when the addresses should be asked for (once per run). */
    synchronized boolean online() {
        wokeAt = 0;
        lastSend = 0;
        if (learned) return false;
        learned = true;
        return true;
    }

    /**
     * The server did not answer at {@code now}: a magic packet (at most every 30 s, in the background). Answers true once
     * GIVE_UP_MS passed since the first packet of this time away (the server is probably off).
     */
    boolean offline(long now) {
        final String[] macs;
        final boolean home;
        boolean off;
        synchronized (this) {
            macs = store.macs();
            if (macs == null || macs.length == 0) return false;
            home = overlap(store.nets(), netsNow.get());
            if (wokeAt == 0) wokeAt = now;
            boolean due = now - lastSend >= RESEND_MS;
            if (due) lastSend = now;
            off = now - wokeAt >= GIVE_UP_MS;
            if (!due) return off;
        }
        final String posten = store.posten();
        Thread t = new Thread(() -> {
            // In the home network the broadcast; on the way only the Weckposten (nothing goes into a stranger's network).
            if (home) send(macs, target, port);
            // On the way the broadcast reaches nothing; the Weckposten in the home network wakes the server.
            if (posten != null && !posten.isEmpty()) for (String m : macs) askPosten(posten, m);
        }, "bsa-wake");
        t.setDaemon(true);
        t.start();
        return off;
    }

    /** A Weckposten address: https only, no path. */
    static boolean validPosten(String u) { return u != null && u.matches("https://[A-Za-z0-9.-]{1,253}(:\\d{1,5})?"); }

    /** Asks the Weckposten to wake one address. Sends nothing but the MAC address; never throws. */
    static boolean askPosten(String posten, String mac) {
        if (!validPosten(posten) || !validMac(mac)) return false;
        java.net.HttpURLConnection h = null;
        try {
            h = Pinning.open(posten + "/v2/wecken", "");
            h.setConnectTimeout(10_000);
            h.setReadTimeout(10_000);
            h.setRequestMethod("POST");
            h.setInstanceFollowRedirects(false);
            h.setRequestProperty("Content-Type", "application/json");
            h.setDoOutput(true);
            try (java.io.OutputStream o = h.getOutputStream()) { o.write(new org.json.JSONObject().put("mac", mac).toString().getBytes(java.nio.charset.StandardCharsets.UTF_8)); }
            return h.getResponseCode() == 202;
        } catch (Exception e) {
            return false;
        } finally {
            if (h != null) h.disconnect();
        }
    }

    /** Keeps what the server said ({@code GET /v3/me/server-wake}): its MAC addresses, none when it cannot sleep. */
    void learn(String body) {
        try {
            org.json.JSONObject o = new org.json.JSONObject(body);
            String p = o.optString("weckposten", "");
            String posten = validPosten(p) ? p : "";
            // The server answers here: this is a home network (kept with the ones seen before, at most 16).
            java.util.LinkedHashSet<String> nets = new java.util.LinkedHashSet<>();
            if (store.nets() != null) nets.addAll(java.util.Arrays.asList(store.nets()));
            nets.addAll(java.util.Arrays.asList(netsNow.get()));
            String[] all = nets.toArray(new String[0]);
            if (all.length > 16) all = java.util.Arrays.copyOfRange(all, all.length - 16, all.length);
            if (o.has("standby") && !o.isNull("standby") && !o.getBoolean("standby")) {
                store.keep(new String[0], posten, all);
                return;
            }
            org.json.JSONArray a = o.optJSONArray("macs");
            java.util.List<String> out = new java.util.ArrayList<>();
            for (int i = 0; a != null && i < a.length() && out.size() < 8; i++) if (validMac(a.optString(i))) out.add(a.optString(i).toLowerCase(java.util.Locale.ROOT));
            store.keep(out.toArray(new String[0]), posten, all);
        } catch (Exception e) {
            // keep what is known
        }
    }
}
