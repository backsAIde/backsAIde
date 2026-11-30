package de.backsaide.app;

import java.io.IOException;
import java.net.HttpURLConnection;
import java.net.URL;
import java.security.MessageDigest;
import java.security.cert.CertificateException;
import java.security.cert.X509Certificate;
import java.util.Base64;
import javax.net.ssl.HttpsURLConnection;
import javax.net.ssl.SSLContext;
import javax.net.ssl.SSLHandshakeException;
import javax.net.ssl.SSLSocketFactory;
import javax.net.ssl.TrustManager;
import javax.net.ssl.X509TrustManager;

/**
 * Home network server without a public certificate: the app trusts exactly one key, whose fingerprint (SHA-256 over the
 * public key, base64url) came with the QR code of the owner's PC. The check runs inside the TLS handshake, so nothing
 * (not even the access key) is sent to any other server. Without a pin the normal system check applies, unchanged.
 */
final class Pinning {
    private Pinning() {}

    static boolean valid(String pin) { return pin != null && pin.matches("[A-Za-z0-9_-]{43}"); }

    static String pinOf(X509Certificate c) throws Exception {
        return pinOf(c.getPublicKey());
    }

    /** SHA-256 over the public key (SPKI), base64url: the TLS pin and, 8.5.0, the Server-Ausweis fingerprint. */
    static String pinOf(java.security.PublicKey k) throws Exception {
        return Base64.getUrlEncoder().withoutPadding().encodeToString(MessageDigest.getInstance("SHA-256").digest(k.getEncoded()));
    }

    /** Accepts only a server certificate with this key. Chain, names and dates do not matter: the key is the identity. */
    static final class PinTrust implements X509TrustManager {
        private final String pin;
        PinTrust(String pin) { this.pin = pin; }
        @Override public void checkClientTrusted(X509Certificate[] chain, String authType) throws CertificateException { throw new CertificateException("no client certificates"); }
        @Override public void checkServerTrusted(X509Certificate[] chain, String authType) throws CertificateException {
            if (chain == null || chain.length == 0) throw new CertificateException("no certificate");
            String seen;
            try { seen = pinOf(chain[0]); } catch (Exception e) { throw new CertificateException(e); }
            if (!MessageDigest.isEqual(seen.getBytes(java.nio.charset.StandardCharsets.US_ASCII), pin.getBytes(java.nio.charset.StandardCharsets.US_ASCII)))
                throw new CertificateException("fingerprint does not match");
        }
        @Override public X509Certificate[] getAcceptedIssuers() { return new X509Certificate[0]; }
    }

    private static String cachedPin;
    private static SSLSocketFactory cachedFactory;

    private static synchronized SSLSocketFactory factory(String pin) throws IOException {
        if (pin.equals(cachedPin)) return cachedFactory;
        try {
            SSLContext ctx = SSLContext.getInstance("TLS");
            ctx.init(null, new TrustManager[]{new PinTrust(pin)}, null);
            cachedFactory = ctx.getSocketFactory();
            cachedPin = pin;
            return cachedFactory;
        } catch (Exception e) { throw new IOException(e); }
    }

    /** Opens a connection; with a pin only HTTPS to exactly that key is possible. */
    static HttpURLConnection open(String url, String pin) throws IOException {
        return open(url, pin, null, null);
    }

    /** 8.5.0: the server showed another TLS key than the one the identity check saw (renewal, or another server). */
    static final class KeyChanged extends CertificateException {
        KeyChanged() { super("server key changed"); }
    }

    /**
     * 8.5.0: the normal system check, and the server's key must be {@code guard} (when given); the key seen is written to
     * {@code seen[0]}. The check runs in the handshake, so a refused server gets nothing.
     */
    static final class GuardTrust implements X509TrustManager {
        private final X509TrustManager system;
        private final String guard;
        private final String[] seen;
        GuardTrust(X509TrustManager system, String guard, String[] seen) { this.system = system; this.guard = guard; this.seen = seen; }
        @Override public void checkClientTrusted(X509Certificate[] chain, String authType) throws CertificateException { throw new CertificateException("no client certificates"); }
        @Override public void checkServerTrusted(X509Certificate[] chain, String authType) throws CertificateException {
            system.checkServerTrusted(chain, authType);
            String key;
            try { key = pinOf(chain[0]); } catch (Exception e) { throw new CertificateException(e); }
            if (seen != null) seen[0] = key;
            if (guard != null && !MessageDigest.isEqual(key.getBytes(java.nio.charset.StandardCharsets.US_ASCII), guard.getBytes(java.nio.charset.StandardCharsets.US_ASCII))) throw new KeyChanged();
        }
        @Override public X509Certificate[] getAcceptedIssuers() { return system.getAcceptedIssuers(); }
    }

    private static X509TrustManager systemTrust;
    private static String guardKey;
    private static SSLSocketFactory guardFactory;

    /** The system's trust store, loaded once (it reads every CA certificate). */
    private static synchronized X509TrustManager systemTrust() throws IOException {
        if (systemTrust != null) return systemTrust;
        try {
            javax.net.ssl.TrustManagerFactory f = javax.net.ssl.TrustManagerFactory.getInstance(javax.net.ssl.TrustManagerFactory.getDefaultAlgorithm());
            f.init((java.security.KeyStore) null);
            for (TrustManager t : f.getTrustManagers()) if (t instanceof X509TrustManager) return systemTrust = (X509TrustManager) t;
        } catch (Exception e) { throw new IOException(e); }
        throw new IOException("no system trust");
    }

    private static SSLSocketFactory guardFactory(String guard, String[] seen) throws IOException {
        try {
            SSLContext ctx = SSLContext.getInstance("TLS");
            ctx.init(null, new TrustManager[]{new GuardTrust(systemTrust(), guard, seen)}, null);
            return ctx.getSocketFactory();
        } catch (Exception e) { throw new IOException(e); }
    }

    /**
     * The factory for a guarded request, kept per TLS key: one factory lets the connection pool reuse the connection
     * (and TLS sessions), instead of a full handshake for every request.
     */
    private static synchronized SSLSocketFactory guarded(String guard) throws IOException {
        if (guard.equals(guardKey)) return guardFactory;
        guardFactory = guardFactory(guard, null);
        guardKey = guard;
        return guardFactory;
    }

    /**
     * Opens a connection. With a pin only HTTPS to exactly that key (home network). Without a pin the normal system check
     * and, 8.5.0, with {@code guard} only a server with exactly that TLS key; {@code seen} gets the key the server showed
     * (the identity check, never pooled).
     */
    static HttpURLConnection open(String url, String pin, String guard, String[] seen) throws IOException {
        HttpURLConnection h = (HttpURLConnection) new URL(url).openConnection();
        if (pin == null || pin.isEmpty()) {
            if ((guard == null && seen == null) || !(h instanceof HttpsURLConnection)) return h;
            ((HttpsURLConnection) h).setSSLSocketFactory(seen != null ? guardFactory(guard, seen) : guarded(guard));
            return h;
        }
        if (!valid(pin) || !(h instanceof HttpsURLConnection)) throw new IOException("pinned connection needs https");
        HttpsURLConnection s = (HttpsURLConnection) h;
        s.setSSLSocketFactory(factory(pin));
        s.setHostnameVerifier((host, session) -> true); // the address in the home network may change; the key may not
        if (seen != null) seen[0] = pin; // the handshake only succeeds with exactly this key
        return s;
    }

    /** 8.5.0: true when the failure was a changed TLS key (see {@link GuardTrust}). */
    static boolean isKeyChanged(Throwable e) {
        for (Throwable t = e; t != null; t = t.getCause()) if (t instanceof KeyChanged) return true;
        return false;
    }

    /** True when the failure was the certificate (server without public certificate, or a different key). */
    static boolean isCertProblem(Throwable e) {
        for (Throwable t = e; t != null; t = t.getCause()) if (t instanceof SSLHandshakeException || t instanceof CertificateException) return true;
        return false;
    }
}
