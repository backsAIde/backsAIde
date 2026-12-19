package de.backsaide.app;

import static org.junit.Assert.assertEquals;

import java.io.BufferedReader;
import java.io.InputStreamReader;
import java.io.OutputStream;
import java.net.InetAddress;
import java.net.ServerSocket;
import java.net.Socket;
import java.nio.charset.StandardCharsets;
import org.junit.Test;

/**
 * 9.1.14 (probe server, 18.12.2026): the first request after a pairing must not turn every 403 into "too many devices".
 * A new person on a server reachable from outside has to set up the second factor first (403 mfa_setup_required): the key
 * is good and the app signs in to show that setup. Any other refusal gets its own status.
 */
public class NetProbe9114Test {
    /** Answers one request with the given status and body (a minimal HTTP/1.1 server on a free local port). */
    private static int probeAgainst(int code, String body) throws Exception {
        try (ServerSocket ss = new ServerSocket(0, 1, InetAddress.getLoopbackAddress())) {
            Thread t = new Thread(() -> {
                try (Socket s = ss.accept()) {
                    BufferedReader in = new BufferedReader(new InputStreamReader(s.getInputStream(), StandardCharsets.UTF_8));
                    String line;
                    while ((line = in.readLine()) != null && !line.isEmpty()) { /* skip the request head */ }
                    byte[] b = body.getBytes(StandardCharsets.UTF_8);
                    String head = "HTTP/1.1 " + code + " X\r\nContent-Type: application/json\r\nContent-Length: " + b.length + "\r\nConnection: close\r\n\r\n";
                    OutputStream o = s.getOutputStream();
                    o.write(head.getBytes(StandardCharsets.US_ASCII));
                    o.write(b);
                    o.flush();
                } catch (Exception ignored) { /* the test fails on the result */ }
            });
            t.start();
            Net.Cfg c = new Net.Cfg("http://127.0.0.1:" + ss.getLocalPort(), "k", "c0ffee00".repeat(4), "", "");
            int st = Net.probe(c, x -> { });
            t.join(5000);
            return st;
        }
    }

    @Test
    public void secondFactorToSetUpIsItsOwnStatus() throws Exception {
        assertEquals(Net.MFA_SETUP, probeAgainst(403, "{\"error\":\"mfa_setup_required\"}"));
    }

    @Test
    public void otherRefusalsAreNotADeviceLimit() throws Exception {
        assertEquals(Net.REFUSED, probeAgainst(403, "{\"error\":\"probe_locked\"}"));
        assertEquals(Net.REFUSED, probeAgainst(403, "{\"error\":\"cross_origin\"}"));
    }

    @Test
    public void reserveKeyAndAuthenticatorCodeStayAsBefore() throws Exception {
        assertEquals(403, probeAgainst(403, "{\"error\":\"reserve_key\"}"));
        assertEquals(460, probeAgainst(401, "{\"error\":\"totp_required\"}"));
        assertEquals(200, probeAgainst(200, "{\"seq\":0,\"changes\":[]}"));
    }
}
