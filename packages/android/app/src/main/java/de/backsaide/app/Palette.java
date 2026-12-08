package de.backsaide.app;

/**
 * 9.0.0 "Papier mit Lila": the colours of the native parts (window, system bars, lock screen), ARGB. The same values
 * stand in res/values/colors.xml and res/values-night/colors.xml for the theme; PaletteTest checks that both agree.
 */
final class Palette {
    private Palette() { }

    /** Page surface (--bg of the web UI), light and dark. */
    static final int SURFACE_LIGHT = 0xFFF7F5EC, SURFACE_DARK = 0xFF111014;
    /** Accent (buttons, links), light and dark, and the text on it. */
    static final int ACCENT_LIGHT = 0xFF5746AF, ACCENT_DARK = 0xFFA594F9;
    static final int ON_ACCENT_LIGHT = 0xFFFFFCF0, ON_ACCENT_DARK = 0xFF100F0F;
    /** Brand background of the launcher icon, the lock screen and the "WebView zu alt" screen (always dark). */
    static final int BRAND_BG = 0xFF0B0818;
    /** Text on the brand background. */
    static final int ON_BRAND = 0xFFEDEDED;

    static int surface(boolean dark) { return dark ? SURFACE_DARK : SURFACE_LIGHT; }

    /**
     * The mode the page reported over the bridge ("light" or "dark"), or null for anything else. Strict on purpose: the
     * value comes from the web side.
     */
    static Boolean parseMode(String mode) {
        if ("dark".equals(mode)) return Boolean.TRUE;
        if ("light".equals(mode)) return Boolean.FALSE;
        return null;
    }

    /** The script that tells the page the phone's day/night mode; the page may not define the hook (then nothing happens). */
    static String themeScript(boolean dark) {
        return "typeof window.__bsaTheme==='function'&&window.__bsaTheme('" + (dark ? "dark" : "light") + "')";
    }
}
