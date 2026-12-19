package de.backsaide.app;

import static org.junit.Assert.assertEquals;

import java.io.File;
import java.io.FileOutputStream;
import java.nio.ByteBuffer;
import java.nio.ByteOrder;
import java.nio.charset.StandardCharsets;
import org.junit.Test;

/** 9.1.15: the app reads the address its server wrote into the APK Signing Block (layout as apk-address.ts writes it). */
public class ApkAddress9115Test {
    private static File fake(String server, boolean withBlock) throws Exception {
        byte[] entries = new byte[1000];
        byte[] sig = new byte[100];
        byte[] addr = server.getBytes(StandardCharsets.UTF_8);
        int pairs = 12 + sig.length + 12 + addr.length;
        int total = 8 + pairs + 8 + 16;
        ByteBuffer b = ByteBuffer.allocate(entries.length + (withBlock ? total : 0) + 46 + 22).order(ByteOrder.LITTLE_ENDIAN);
        b.put(entries);
        if (withBlock) {
            b.putLong(total - 8);
            b.putLong(4 + sig.length).putInt(0x7109871a).put(sig);
            b.putLong(4 + addr.length).putInt(ApkAddress.ID_SERVER).put(addr);
            b.putLong(total - 8).put("APK Sig Block 42".getBytes(StandardCharsets.US_ASCII));
        }
        int cd = b.position();
        b.put(new byte[46]);
        b.putInt(0x06054b50).putShort((short) 0).putShort((short) 0).putShort((short) 0).putShort((short) 0).putInt(46).putInt(cd).putShort((short) 0);
        File f = File.createTempFile("bsa-apk", ".apk");
        f.deleteOnExit();
        try (FileOutputStream o = new FileOutputStream(f)) {
            o.write(b.array());
        }
        return f;
    }

    @Test
    public void readsTheWrittenAddress() throws Exception {
        assertEquals("https://probe.example.org", ApkAddress.read(fake("https://probe.example.org", true).getPath()));
        assertEquals("https://192.168.1.5:8443", ApkAddress.read(fake("https://192.168.1.5:8443", true).getPath()));
    }

    @Test
    public void nothingWithoutBlockOrWithAnotherShape() throws Exception {
        assertEquals("", ApkAddress.read(fake("https://probe.example.org", false).getPath()));
        assertEquals("", ApkAddress.read(fake("javascript:alert(1)", true).getPath()));
        assertEquals("", ApkAddress.read(fake("https://x.org/path?a", true).getPath()));
        assertEquals("", ApkAddress.read("/does/not/exist.apk"));
    }
}
