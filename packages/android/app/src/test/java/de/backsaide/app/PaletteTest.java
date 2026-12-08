package de.backsaide.app;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertTrue;

import java.io.File;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import org.junit.Test;

/** 9.0.0 "Papier mit Lila": the native colours, the theme resources and the bridge's theme values agree. */
public class PaletteTest {
    private static String read(String path) throws Exception {
        return new String(Files.readAllBytes(new File(path).toPath()), StandardCharsets.UTF_8);
    }

    private static int color(String xml, String name) {
        Matcher m = Pattern.compile("<color name=\"" + name + "\">#([0-9A-Fa-f]{6})</color>").matcher(xml);
        assertTrue(name, m.find());
        return 0xFF000000 | Integer.parseInt(m.group(1), 16);
    }

    @Test
    public void resourcesMatchThePalette() throws Exception {
        String day = read("src/main/res/values/colors.xml");
        String night = read("src/main/res/values-night/colors.xml");
        assertEquals(Palette.SURFACE_LIGHT, color(day, "bsa_surface"));
        assertEquals(Palette.ACCENT_LIGHT, color(day, "bsa_accent"));
        assertEquals(Palette.BRAND_BG, color(day, "backsaide_bg"));
        assertEquals(Palette.SURFACE_DARK, color(night, "bsa_surface"));
        assertEquals(Palette.ACCENT_DARK, color(night, "bsa_accent"));
        // the agreed theme "papier-lila-weiss"
        assertEquals(0xFFF7F5EC, Palette.SURFACE_LIGHT);
        assertEquals(0xFF111014, Palette.SURFACE_DARK);
        assertEquals(0xFF5746AF, Palette.ACCENT_LIGHT);
        assertEquals(0xFFA594F9, Palette.ACCENT_DARK);
    }

    @Test
    public void dayAndNightThemesTellTheWebViewTheirBrightness() throws Exception {
        String day = read("src/main/res/values/styles.xml");
        String day27 = read("src/main/res/values-v27/styles.xml");
        String night = read("src/main/res/values-night/styles.xml");
        for (String s : new String[]{day, day27}) {
            assertTrue(s.contains("Theme.Material.Light.NoActionBar"));
            assertTrue(s.contains("<item name=\"android:isLightTheme\">true</item>"));
            assertTrue(s.contains("@color/bsa_surface"));
        }
        assertTrue(night.contains("parent=\"@android:style/Theme.Material.NoActionBar\""));
        assertTrue(night.contains("<item name=\"android:isLightTheme\">false</item>"));
        assertTrue(read("src/main/res/values-night/colors.xml").contains("<bool name=\"bsa_light_bars\">false</bool>"));
        assertTrue(read("src/main/res/values/colors.xml").contains("<bool name=\"bsa_light_bars\">true</bool>"));
        // no algorithmic darkening anywhere: the page has its own dark design
        assertTrue(!read("src/main/java/de/backsaide/app/MainActivity.java").contains("AlgorithmicDarkening"));
    }

    @Test
    public void lockScreenTextsAreReadable() {
        assertTrue(contrast(Palette.ON_BRAND, Palette.BRAND_BG) >= 4.5);
        assertTrue(contrast(Palette.ON_ACCENT_DARK, Palette.ACCENT_DARK) >= 4.5);
        assertTrue(contrast(Palette.ACCENT_DARK, Palette.BRAND_BG) >= 3); // the button against the background
    }

    @Test
    public void bridgeModesAreStrict() {
        assertEquals(Boolean.TRUE, Palette.parseMode("dark"));
        assertEquals(Boolean.FALSE, Palette.parseMode("light"));
        assertNull(Palette.parseMode("Dark"));
        assertNull(Palette.parseMode("auto"));
        assertNull(Palette.parseMode(""));
        assertNull(Palette.parseMode(null));
        assertNull(Palette.parseMode("dark');alert(1);//"));
        assertEquals("typeof window.__bsaTheme==='function'&&window.__bsaTheme('dark')", Palette.themeScript(true));
        assertEquals("typeof window.__bsaTheme==='function'&&window.__bsaTheme('light')", Palette.themeScript(false));
    }

    @Test
    public void notificationAndThemedIconExist() throws Exception {
        assertTrue(read("src/main/java/de/backsaide/app/SyncService.java").contains("setContentText(\"Abgleich aktiv\")"));
        assertTrue(read("src/main/java/de/backsaide/app/SyncService.java").contains("R.drawable.ic_stat_bsa"));
        assertTrue(read("src/main/res/drawable/ic_stat_bsa.xml").contains("#FFFFFFFF"));
        assertTrue(read("src/main/res/mipmap-anydpi/ic_launcher.xml").contains("<monochrome android:drawable=\"@drawable/ic_mono\""));
    }

    private static double lum(int c) {
        double[] v = {(c >> 16) & 255, (c >> 8) & 255, c & 255};
        for (int i = 0; i < 3; i++) { double x = v[i] / 255; v[i] = x <= 0.03928 ? x / 12.92 : Math.pow((x + 0.055) / 1.055, 2.4); }
        return 0.2126 * v[0] + 0.7152 * v[1] + 0.0722 * v[2];
    }

    private static double contrast(int a, int b) {
        double x = lum(a), y = lum(b);
        return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05);
    }
}
