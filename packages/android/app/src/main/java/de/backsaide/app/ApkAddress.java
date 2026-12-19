package de.backsaide.app;

import java.io.RandomAccessFile;
import java.nio.ByteBuffer;
import java.nio.ByteOrder;
import java.nio.charset.StandardCharsets;
import java.util.regex.Pattern;

/**
 * 9.1.15: the address of the server this app was downloaded from. The server writes it into the APK Signing Block
 * (packages/server/src/apk-address.ts); the signature does not cover that pair. Only a suggestion for the server
 * field: the person still confirms it, and pairing checks the server as always. Never a fingerprint (unsigned).
 */
final class ApkAddress {
    static final int ID_SERVER = 0x42534131;
    private static final Pattern SHAPE = Pattern.compile("^https?://[A-Za-z0-9.\\-\\[\\]:]{1,250}$");

    private ApkAddress() {}

    /** The written-in address, or "" (installed another way, or no address in the file). */
    static String read(String apkPath) {
        try (RandomAccessFile f = new RandomAccessFile(apkPath, "r")) {
            long len = f.length();
            if (len < 22) return "";
            int tailLen = (int) Math.min(len, 22 + 0xffff);
            byte[] t = new byte[tailLen];
            f.seek(len - tailLen);
            f.readFully(t);
            ByteBuffer b = ByteBuffer.wrap(t).order(ByteOrder.LITTLE_ENDIAN);
            int eocd = -1;
            for (int i = tailLen - 22; i >= 0; i--) {
                if (b.getInt(i) == 0x06054b50 && i + 22 + (b.getShort(i + 20) & 0xffff) == tailLen) {
                    eocd = i;
                    break;
                }
            }
            if (eocd < 0) return "";
            long cd = b.getInt(eocd + 16) & 0xffffffffL;
            if (cd < 32 || cd > len) return "";
            byte[] foot = new byte[24];
            f.seek(cd - 24);
            f.readFully(foot);
            if (!"APK Sig Block 42".equals(new String(foot, 8, 16, StandardCharsets.US_ASCII))) return "";
            long size = ByteBuffer.wrap(foot).order(ByteOrder.LITTLE_ENDIAN).getLong(0);
            if (size < 24 || size > (16 << 20) || size + 8 > cd) return "";
            byte[] blk = new byte[(int) (size - 24)];
            f.seek(cd - size);
            f.readFully(blk);
            ByteBuffer p = ByteBuffer.wrap(blk).order(ByteOrder.LITTLE_ENDIAN);
            while (p.remaining() >= 12) {
                long n = p.getLong();
                if (n < 4 || n > p.remaining()) return "";
                int id = p.getInt();
                if (id == ID_SERVER) {
                    byte[] v = new byte[(int) n - 4];
                    p.get(v);
                    String s = new String(v, StandardCharsets.UTF_8);
                    return SHAPE.matcher(s).matches() ? s : "";
                }
                p.position(p.position() + (int) n - 4);
            }
        } catch (Exception e) {
            // Unreadable: no suggestion.
        }
        return "";
    }
}
