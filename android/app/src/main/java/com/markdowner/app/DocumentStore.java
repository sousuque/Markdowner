package com.markdowner.app;

import android.content.ContentResolver;
import android.content.Context;
import android.content.Intent;
import android.database.Cursor;
import android.net.Uri;
import android.provider.OpenableColumns;

import java.io.ByteArrayOutputStream;
import java.io.FileNotFoundException;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.nio.charset.StandardCharsets;

/** Reads and writes user documents through the Storage Access Framework. */
final class DocumentStore {
    private final ContentResolver resolver;

    DocumentStore(Context context) {
        resolver = context.getContentResolver();
    }

    /** Keeps the grant across restarts. Files shared by other apps only offer a temporary one. */
    void keepAccess(Uri uri) {
        int rw = Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_GRANT_WRITE_URI_PERMISSION;
        try {
            resolver.takePersistableUriPermission(uri, rw);
        } catch (SecurityException readWriteRefused) {
            try {
                resolver.takePersistableUriPermission(uri, Intent.FLAG_GRANT_READ_URI_PERMISSION);
            } catch (SecurityException temporaryGrantOnly) {
                // Access lasts while this task is alive, which is all the sender offered.
            }
        }
    }

    byte[] read(Uri uri) throws IOException {
        try (InputStream in = resolver.openInputStream(uri)) {
            if (in == null) throw new FileNotFoundException(uri.toString());
            ByteArrayOutputStream out = new ByteArrayOutputStream();
            byte[] buffer = new byte[16 * 1024];
            int n;
            while ((n = in.read(buffer)) != -1) out.write(buffer, 0, n);
            return out.toByteArray();
        }
    }

    void write(Uri uri, String text) throws IOException {
        // "wt" truncates; plain "w" leaves the old tail behind when the new text is shorter.
        try (OutputStream out = resolver.openOutputStream(uri, "wt")) {
            if (out == null) throw new FileNotFoundException(uri.toString());
            out.write(text.getBytes(StandardCharsets.UTF_8));
        }
    }

    String displayName(Uri uri) {
        String[] projection = {OpenableColumns.DISPLAY_NAME};
        try (Cursor cursor = resolver.query(uri, projection, null, null, null)) {
            if (cursor != null && cursor.moveToFirst()) {
                String name = cursor.getString(0);
                if (name != null && !name.isEmpty()) return name;
            }
        } catch (RuntimeException providerFailed) {
            // Fall through to the name in the URI.
        }
        String last = uri.getLastPathSegment();
        if (last == null) return "document.md";
        return last.substring(last.lastIndexOf('/') + 1);
    }
}
