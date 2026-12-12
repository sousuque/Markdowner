package com.markdowner.app;

import android.util.AtomicFile;
import android.util.Log;

import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import java.nio.charset.StandardCharsets;

/**
 * Settings and the draft, one atomic file per key. Used instead of WebView localStorage, which is
 * written lazily and can lose the latest edit when the system kills the process.
 */
final class KeyValueStore {
    private static final String TAG = "Markdowner";
    private final File dir;

    KeyValueStore(File filesDir) {
        dir = new File(filesDir, "kv");
        if (!dir.isDirectory() && !dir.mkdirs()) Log.w(TAG, "could not create " + dir);
    }

    private AtomicFile file(String key) {
        return new AtomicFile(new File(dir, key.replaceAll("[^A-Za-z0-9._-]", "_")));
    }

    synchronized String get(String key) {
        AtomicFile file = file(key);
        if (!file.getBaseFile().exists()) return null;
        try {
            return new String(file.readFully(), StandardCharsets.UTF_8);
        } catch (IOException e) {
            Log.w(TAG, "read failed: " + key, e);
            return null;
        }
    }

    synchronized void set(String key, String value) {
        AtomicFile file = file(key);
        FileOutputStream out = null;
        try {
            out = file.startWrite();
            out.write(value.getBytes(StandardCharsets.UTF_8));
            file.finishWrite(out);
        } catch (IOException e) {
            Log.w(TAG, "write failed: " + key, e);
            if (out != null) file.failWrite(out);
        }
    }

    synchronized void remove(String key) {
        file(key).delete();
    }
}
