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
        byte[] d = MessageDigest.getInstance("SHA-256").digest(c.getPublicKey().getEncoded());
        return Base64.getUrlEncoder().withoutPadding().encodeToString(d);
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
        HttpURLConnection h = (HttpURLConnection) new URL(url).openConnection();
        if (pin == null || pin.isEmpty()) return h;
        if (!valid(pin) || !(h instanceof HttpsURLConnection)) throw new IOException("pinned connection needs https");
        HttpsURLConnection s = (HttpsURLConnection) h;
        s.setSSLSocketFactory(factory(pin));
        s.setHostnameVerifier((host, session) -> true); // the address in the home network may change; the key may not
        return s;
    }

    /** True when the failure was the certificate (server without public certificate, or a different key). */
    static boolean isCertProblem(Throwable e) {
        for (Throwable t = e; t != null; t = t.getCause()) if (t instanceof SSLHandshakeException || t instanceof CertificateException) return true;
        return false;
    }
}
