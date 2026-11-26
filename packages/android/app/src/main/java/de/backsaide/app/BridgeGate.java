package de.backsaide.app;

/**
 * Who may use the bridge and which store names the page may touch (6.3). Plain Java, tested on the JVM.
 *
 * The bridge object is injected by {@code WebViewCompat.addWebMessageListener} only into frames whose origin is in the
 * allow-list (the app's own page); on top of that only messages from the main frame are answered. An iframe of the
 * page (an embed now, an extension or a terminal later) is never served, even one of the same origin.
 */
final class BridgeGate {
    static final String ORIGIN = "https://appassets.androidplatform.net";

    private BridgeGate() {}

    static boolean allowed(String origin, boolean mainFrame) {
        return mainFrame && ORIGIN.equals(origin);
    }

    private static final String ID = "[0-9a-f]{16}";

    /**
     * Entries the page may read and write; the app's own configuration is not among them. Since 6.4: {@code ops:<v>}
     * (create, rename and delete made offline, waiting for a connection) and {@code park:<v>:<n>} (a note whose outbox
     * the server refused: kept, not sent again in the background until the page opened the note).
     */
    static boolean entry(String name) {
        return name != null && name.matches("boot|legacy|(vault|cursor|ops):" + ID + "|(y|s1|ep|park):" + ID + ":" + ID);
    }

    /** Lists the page may use: outboxes and inboxes of notes, change lists of vaults. */
    static boolean list(String name) {
        return name != null && name.matches("(out|in):" + ID + ":" + ID + "|chg:" + ID);
    }
}
