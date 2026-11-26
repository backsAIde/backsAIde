package de.backsaide.app;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;

import org.junit.Test;

/**
 * 6.5: the app hands the page PDF files of a vault (for the PDF viewer, pdf.js, without iframes) besides pictures,
 * nothing else; the fonts of the math view come with their font type.
 */
public class App65Test {
    @Test
    public void picturesAndPdfFilesPassNothingElse() {
        for (String ok : new String[]{"image/png", "image/jpeg", "image/gif", "image/webp", "application/pdf"}) assertTrue(ok, MainActivity.passThrough(ok));
        for (String no : new String[]{"text/html", "image/svg+xml", "application/javascript", "text/javascript", "application/octet-stream", "application/pdfx", "", "application/x-pdf"}) assertFalse(no, MainActivity.passThrough(no));
        assertFalse(MainActivity.passThrough(null));
    }

    @Test
    public void bundledFilesGetTheirTypes() {
        assertEquals("font/woff2", MainActivity.assetMime("/assets/web/fonts/KaTeX_Main-Regular.woff2"));
        assertEquals("text/javascript", MainActivity.assetMime("/assets/web/pdf.worker.js"));
        assertEquals("text/css", MainActivity.assetMime("/assets/web/katex.css"));
        assertEquals("application/octet-stream", MainActivity.assetMime("/assets/web/x.bin"));
    }
}
