package de.backsaide.app;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;

import java.io.BufferedReader;
import java.io.InputStreamReader;
import java.io.OutputStream;
import java.net.ServerSocket;
import java.net.Socket;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.List;
import org.junit.Test;

/**
 * Requests of the app (6.3): key, device id and device secret go in the headers, a new device secret from the server is
 * kept and never reaches the page (neither header nor body), paths outside /v2 and /v3 are refused before any request.
 */
public class NetTest {
    @Test
    public void deviceSecretIsSentKeptAndStrippedFromTheBody() throws Exception {
        List<String> seen = new ArrayList<>();
        // A minimal HTTP server (the JDK's com.sun.net.httpserver is not on the Android test classpath).
        ServerSocket s = new ServerSocket(0);
        Thread t = new Thread(() -> {
            while (!s.isClosed()) {
                try (Socket c = s.accept()) {
                    BufferedReader in = new BufferedReader(new InputStreamReader(c.getInputStream(), StandardCharsets.ISO_8859_1));
                    String first = in.readLine();
                    java.util.Map<String, String> h = new java.util.HashMap<>();
                    int len = 0;
                    for (String line; (line = in.readLine()) != null && !line.isEmpty(); ) {
                        int i = line.indexOf(':');
                        h.put(line.substring(0, i).trim().toLowerCase(), line.substring(i + 1).trim());
                    }
                    if (h.containsKey("content-length")) len = Integer.parseInt(h.get("content-length"));
                    for (int i = 0; i < len; i++) in.read();
                    seen.add(first.split(" ")[1] + " " + h.get("authorization") + " " + h.get("x-device") + " " + h.get("x-device-secret"));
                    byte[] body = "{\"ok\":true,\"deviceSecret\":\"geheimes-geraete-geheimnis\"}".getBytes(StandardCharsets.UTF_8);
                    OutputStream o = c.getOutputStream();
                    o.write(("HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nX-Device-Secret: geheimes-geraete-geheimnis\r\nConnection: close\r\nContent-Length: " + body.length + "\r\n\r\n").getBytes(StandardCharsets.ISO_8859_1));
                    o.write(body);
                    o.flush();
                } catch (Exception e) {
                    return;
                }
            }
        });
        t.start();
        try {
            String[] kept = {""};
            Net.Cfg[] cfg = {new Net.Cfg("http://127.0.0.1:" + s.getLocalPort() + "/", "schluessel", "ab".repeat(16), "", "")};
            Net net = new Net(() -> cfg[0], x -> { kept[0] = x; cfg[0] = cfg[0].withSecret(x); });
            // Since 6.4 the page cannot call /v2/mfa/verify (I1); a secret can come with any answer (pre-approved key).
            Net.Resp r = net.request("POST", "/v2/settings", "{\"code\":\"123456\"}");
            assertEquals(200, r.code);
            assertEquals("geheimes-geraete-geheimnis", kept[0]);
            assertFalse("the page never sees the secret", r.body.contains("geheimes"));
            assertTrue(r.body.contains("\"ok\":true"));
            net.request("GET", "/v3/me", null);
            assertTrue(seen.get(0).endsWith("Bearer schluessel " + "ab".repeat(16) + " null"));
            assertTrue("the secret goes with every later request", seen.get(1).endsWith(" geheimes-geraete-geheimnis"));
            assertEquals(400, net.request("GET", "/mcp", null).code);
            assertEquals(400, net.request("TRACE", "/v3/me", null).code);
            assertEquals("refused paths never reach the server", 2, seen.size());
        } finally {
            s.close();
        }
    }

    @Test
    public void withoutSecretKeepsOtherBodies() {
        assertEquals("{\"a\":1}", Net.withoutSecret("{\"a\":1}"));
        // Since 6.4 (review 6.3b, L3) a body that is not a JSON object passes unchanged.
        assertEquals("kaputt deviceSecret", Net.withoutSecret("kaputt deviceSecret"));
        assertEquals("{}", Net.withoutSecret("{kaputt deviceSecret"));
        assertEquals("", Net.withoutSecret(""));
    }
}
