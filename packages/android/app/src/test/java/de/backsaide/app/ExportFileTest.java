package de.backsaide.app;

import static org.junit.Assert.assertArrayEquals;
import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertNotNull;
import static org.junit.Assert.assertNull;

import java.nio.charset.StandardCharsets;
import java.util.Base64;
import org.junit.Test;

/** 6.8: exports from the page to the "save as" dialog take only clean names, known types and bounded sizes. */
public class ExportFileTest {
    private static String b64(String s) {
        return Base64.getEncoder().encodeToString(s.getBytes(StandardCharsets.UTF_8));
    }

    @Test
    public void namesLoseTheirPathAndReservedCharacters() {
        assertEquals("passwd", ExportFile.cleanName("../../etc/passwd"));
        assertEquals("passwd", ExportFile.cleanName("..\\..\\etc\\passwd"));
        assertEquals("Plan neu .png", ExportFile.cleanName("Plan: <neu>?.png"));
        assertEquals("versteckt", ExportFile.cleanName("...versteckt"));
        assertEquals("Export", ExportFile.cleanName(""));
        assertEquals("Export", ExportFile.cleanName(null));
        assertEquals("a b", ExportFile.cleanName("a\u0000\nb"));
        assertEquals(120, ExportFile.cleanName("x".repeat(500)).length());
    }

    @Test
    public void onlyKnownTypesAndBoundedSizes() {
        ExportFile ok = ExportFile.check("Plan.png", "image/png", b64("png bytes"));
        assertNotNull(ok);
        assertArrayEquals("png bytes".getBytes(StandardCharsets.UTF_8), ok.bytes);
        assertEquals("Plan.png", ok.name);
        assertNull(ExportFile.check("x.exe", "application/x-msdownload", b64("MZ")));
        assertNull(ExportFile.check("x.html", "text/html; charset=utf-8", b64("x")));
        assertNull(ExportFile.check("x.png", "image/png", "not base64 !!!"));
        assertNull(ExportFile.check("x.png", "image/png", ""));
        assertNull(ExportFile.check("x.png", "image/png", null));
        assertNull(ExportFile.check("x.png", "image/png", "A".repeat((ExportFile.MAX_BYTES / 3 + 2) * 4)));
        assertNotNull(ExportFile.check("Notizen.zip", "application/zip", b64("PK")));
    }

    @Test
    public void formatControlsBeyondTheBmpAreDropped() {
        // Review 6.8b observation: tag characters (U+E0001 ...) are format controls outside the BMP.
        String name = ExportFile.cleanName("Bild" + new String(Character.toChars(0xE0001)) + ".png");
        assertEquals("Bild.png", name);
        assertEquals("Notiz 😀.md".length(), ExportFile.cleanName("Notiz 😀.md").length());
    }
}
