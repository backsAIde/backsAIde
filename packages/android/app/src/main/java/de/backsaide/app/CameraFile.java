package de.backsaide.app;

import android.content.ContentProvider;
import android.content.ContentValues;
import android.content.Context;
import android.database.Cursor;
import android.database.MatrixCursor;
import android.net.Uri;
import android.os.ParcelFileDescriptor;
import android.provider.OpenableColumns;
import java.io.File;
import java.io.FileNotFoundException;

/**
 * 9.1.0 (Text aus Foto): the one file the camera app writes the photo into, in the app's cache. Not exported; the camera
 * app gets a one-time grant for exactly this address (EXTRA_OUTPUT), the page reads it through the WebView's file chooser.
 * Each new photo replaces the last one; nothing goes to the gallery. Own minimal provider instead of androidx FileProvider,
 * so the app keeps its one library (androidx.webkit).
 */
public final class CameraFile extends ContentProvider {
    static final String NAME = "foto.jpg";

    static String authority(Context c) {
        return c.getPackageName() + ".camera";
    }

    static Uri uri(Context c) {
        return new Uri.Builder().scheme("content").authority(authority(c)).path(NAME).build();
    }

    /** The file of the photo; a fresh empty one when asked to (the last photo is deleted). */
    static File file(Context c, boolean fresh) {
        File dir = new File(c.getCacheDir(), "camera");
        //noinspection ResultOfMethodCallIgnored
        dir.mkdirs();
        File f = new File(dir, NAME);
        //noinspection ResultOfMethodCallIgnored
        if (fresh) f.delete();
        return f;
    }

    private File only(Uri u) throws FileNotFoundException {
        Context c = getContext();
        if (c == null || u == null || !authority(c).equals(u.getAuthority()) || !("/" + NAME).equals(u.getPath())) throw new FileNotFoundException();
        return file(c, false);
    }

    @Override public boolean onCreate() { return true; }

    @Override
    public ParcelFileDescriptor openFile(Uri u, String mode) throws FileNotFoundException {
        return ParcelFileDescriptor.open(only(u), ParcelFileDescriptor.parseMode(mode));
    }

    @Override
    public Cursor query(Uri u, String[] projection, String selection, String[] args, String sort) {
        File f;
        try { f = only(u); } catch (FileNotFoundException e) { return null; }
        MatrixCursor m = new MatrixCursor(new String[] { OpenableColumns.DISPLAY_NAME, OpenableColumns.SIZE });
        m.addRow(new Object[] { NAME, f.length() });
        return m;
    }

    @Override public String getType(Uri u) { return "image/jpeg"; }
    @Override public Uri insert(Uri u, ContentValues v) { return null; }
    @Override public int delete(Uri u, String s, String[] a) { return 0; }
    @Override public int update(Uri u, ContentValues v, String s, String[] a) { return 0; }
}
