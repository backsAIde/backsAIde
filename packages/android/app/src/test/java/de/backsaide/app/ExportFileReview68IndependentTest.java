package de.backsaide.app;

import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertTrue;

import java.nio.charset.StandardCharsets;
import java.util.Base64;
import org.junit.Test;

/**
 * Independent review of 6.8: the "saveFile" bridge. Tests named r68_* reproduce a finding and fail on the 6.8
 * candidate; control_* tests pass.
 */
public class ExportFileReview68IndependentTest {
    private static String b64(String s) {
        return Base64.getEncoder().encodeToString(s.getBytes(StandardCharsets.UTF_8));
    }

    /** R68-9: U+202E (right-to-left override) reverses the shown extension: "Rechnung<RLO>gnp.apk" looks like "Rechnungkpa.png". */
    @Test
    public void r68_9_namesDropBidiControls() {
        String name = ExportFile.cleanName("Rechnung‮gnp.apk");
        assertFalse("bidi control kept: " + name, name.matches("(?s).*[‎‏‪-‮⁦-⁩].*"));
    }

    /** R68-9: the extension of the name is not tied to the checked type: an APK name passes as text/plain. */
    @Test
    public void r68_9_extensionMustFitTheType() {
        ExportFile f = ExportFile.check("Update.apk", "text/plain", b64("PK"));
        assertTrue("an .apk name was accepted for text/plain", f == null || !f.name.toLowerCase().endsWith(".apk"));
    }

    @Test
    public void control_unknownTypesAndHugeDataAreRefused() {
        assertNull(ExportFile.check("x.apk", "application/vnd.android.package-archive", b64("PK")));
        assertNull(ExportFile.check("x.png", "image/png", "A".repeat((ExportFile.MAX_BYTES / 3 + 2) * 4)));
        assertNull(ExportFile.check("x.png", "IMAGE/PNG", b64("x")));
        assertNull(ExportFile.check("x.png", "image/png", "aGk=\n"));
    }
}
