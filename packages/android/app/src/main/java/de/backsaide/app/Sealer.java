package de.backsaide.app;

/**
 * Encryption of the app's offline store. On the phone the keys live in the Android Keystore and never leave it
 * ({@link KeystoreSealer}); the JVM tests use a key in memory. Plain Java, no Android classes.
 */
interface Sealer {
    /** AES-256-GCM: the result carries its own nonce; {@code aad} binds the block to its name. */
    byte[] seal(byte[] plain, byte[] aad) throws Exception;

    /** Opens a block made by {@link #seal}; throws when it was changed, moved to another name or made with another key. */
    byte[] open(byte[] sealed, byte[] aad) throws Exception;

    /** A keyed hash of an entry name (HMAC-SHA-256, hex): file names on disk say nothing about vaults or notes. */
    String name(String plain) throws Exception;
}
