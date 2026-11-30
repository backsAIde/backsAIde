package de.backsaide.app;

import static org.junit.Assert.assertArrayEquals;
import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;
import static org.junit.Assert.fail;

import java.net.DatagramPacket;
import java.net.DatagramSocket;
import java.net.InetAddress;
import org.junit.Test;

/**
 * 8.5.0: the app wakes a server in standby (owner, 30.11.2026). A real UDP socket on this computer stands in for the
 * server's network card; time is given to {@link Wake#offline}.
 */
public class WakeTest {
    static final class Mem implements Wake.Store {
        String[] macs;
        String posten = "";
        String[] nets = {"10.0.0"};
        Mem(String... m) { macs = m; }
        @Override public String[] nets() { return nets; }
        @Override public String[] macs() { return macs; }
        @Override public String posten() { return posten; }
        @Override public void keep(String[] m, String p, String[] n) { macs = m; posten = p; nets = n; }
    }

    @Test
    public void thePacketIsSixFfAndSixteenTimesTheAddress() {
        byte[] p = Wake.packet("aa:bb:cc:dd:ee:04");
        assertEquals(102, p.length);
        for (int i = 0; i < 6; i++) assertEquals((byte) 0xff, p[i]);
        for (int r = 0; r < 16; r++) assertEquals((byte) 0x04, p[6 + r * 6 + 5]);
        assertFalse(Wake.validMac("aa:bb"));
    }

    @Test
    public void wakesThenSaysTheServerIsProbablyOff() throws Exception {
        try (DatagramSocket rx = new DatagramSocket(0, InetAddress.getByName("127.0.0.1"))) {
            rx.setSoTimeout(5000);
            Wake w = new Wake(new Mem("aa:bb:cc:dd:ee:05"), "127.0.0.1", rx.getLocalPort());
            w.netsNow = () -> new String[]{"10.0.0"};
            long t0 = 1_000_000;
            assertFalse("not off at the first try", w.offline(t0));
            DatagramPacket got = new DatagramPacket(new byte[200], 200);
            rx.receive(got);
            assertEquals(102, got.getLength());
            assertFalse(w.offline(t0 + 10_000));
            assertTrue("off after 90 s", w.offline(t0 + Wake.GIVE_UP_MS));
            // Back: the next time away starts anew.
            w.online();
            assertFalse(w.offline(t0 + 200_000));
        }
    }

    @Test
    public void aServerThatCannotSleepIsNotWoken() {
        Mem m = new Mem("aa:bb:cc:dd:ee:06");
        Wake w = new Wake(m, "127.0.0.1", 9);
        assertTrue("asks once per run", w.online());
        assertFalse(w.online());
        w.learn("{\"macs\":[\"aa:bb:cc:dd:ee:07\"],\"standby\":false}");
        assertArrayEquals(new String[0], m.macs);
        assertFalse(w.offline(1));
        assertFalse(w.offline(1 + Wake.GIVE_UP_MS));
        w.learn("{\"macs\":[\"AA:BB:CC:DD:EE:08\",\"kaputt\"],\"standby\":true}");
        assertArrayEquals(new String[]{"aa:bb:cc:dd:ee:08"}, m.macs);
    }

    @Test
    public void inAForeignNetworkNoPacketGoesOut() throws Exception {
        try (DatagramSocket rx = new DatagramSocket(0, InetAddress.getByName("127.0.0.1"))) {
            rx.setSoTimeout(1500);
            Wake w = new Wake(new Mem("aa:bb:cc:dd:ee:0a"), "127.0.0.1", rx.getLocalPort());
            w.netsNow = () -> new String[]{"172.20.5"};
            w.offline(1);
            try { rx.receive(new DatagramPacket(new byte[200], 200)); fail("no packet in a foreign network"); }
            catch (java.net.SocketTimeoutException expected) { /* nothing came */ }
        }
    }

    @Test
    public void theWeckpostenComesFromTheServerAndMustBeHttps() {
        Mem m = new Mem();
        Wake w = new Wake(m, "127.0.0.1", 9);
        w.learn("{\"macs\":[\"aa:bb:cc:dd:ee:09\"],\"standby\":true,\"weckposten\":\"https://posten.example.de\"}");
        assertEquals("https://posten.example.de", m.posten);
        w.learn("{\"macs\":[],\"standby\":true,\"weckposten\":\"http://unsicher.example.de\"}");
        assertEquals("", m.posten);
        assertFalse(Wake.validPosten("https://x.example.de/pfad"));
        assertTrue(Wake.validPosten("https://x.example.de:8443"));
        assertFalse("no request to an invalid address", Wake.askPosten("http://127.0.0.1:1", "aa:bb:cc:dd:ee:09"));
    }
}
