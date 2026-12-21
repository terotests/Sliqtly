package fi.sliqtly.kotivahti;

import android.content.Context;
import android.os.Environment;
import android.os.storage.StorageManager;
import android.os.storage.StorageVolume;

import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.Collections;
import java.util.List;

/**
 * "Omat kuvat": pictures brought from a camera plugged in by USB (a small
 * keychain camera shows up as a USB drive with DCIM). They are copied into
 * Kotivahti's own folder and stay only on this device; the camera keeps its
 * copies. Reading a USB drive needs "all files" access, given from the Mac:
 * adb shell appops set --uid fi.sliqtly.kotivahti MANAGE_EXTERNAL_STORAGE allow
 */
final class Photos {
    private Photos() {}

    /** the device's own pictures, newest first */
    static List<File> all(Context c) {
        File[] f = dir(c).listFiles((d, n) -> isPicture(n));
        List<File> out = new ArrayList<>(f == null ? Collections.<File>emptyList() : Arrays.asList(f));
        Collections.sort(out, (a, b) -> Long.compare(b.lastModified(), a.lastModified()));
        return out;
    }

    static File dir(Context c) {
        File d = c.getExternalFilesDir("kuvat");
        if (d == null) d = new File(c.getFilesDir(), "kuvat");
        d.mkdirs();
        return d;
    }

    static boolean canReadDrives() {
        return Environment.isExternalStorageManager();
    }

    /** USB drives and SD cards that are plugged in now (not the device's own storage) */
    static List<File> drives(Context c) {
        List<File> out = new ArrayList<>();
        StorageManager sm = c.getSystemService(StorageManager.class);
        for (StorageVolume v : sm.getStorageVolumes()) {
            if (v.isPrimary() || !readable(v.getState())) continue;
            File d = v.getDirectory();
            if (d != null) out.add(d);
        }
        return out;
    }

    /** a camera that reports its card write-protected mounts read-only: reading is all we need */
    static boolean readable(String state) {
        return Environment.MEDIA_MOUNTED.equals(state) || Environment.MEDIA_MOUNTED_READ_ONLY.equals(state);
    }

    /** a plugged-in drive Android could not open (e.g. "unmountable"), or null */
    static String problem(Context c) {
        StorageManager sm = c.getSystemService(StorageManager.class);
        for (StorageVolume v : sm.getStorageVolumes()) {
            if (v.isPrimary() || readable(v.getState())) continue;
            if (Environment.MEDIA_REMOVED.equals(v.getState()) || Environment.MEDIA_UNKNOWN.equals(v.getState())) continue;
            return v.getState();
        }
        return null;
    }

    /** pictures on the drives that the device does not have yet */
    static List<File> newOnDrives(Context c) {
        List<File> out = new ArrayList<>();
        if (!canReadDrives()) return out;
        for (File d : drives(c)) collect(c, d, 0, out);
        return out;
    }

    private static void collect(Context c, File d, int depth, List<File> out) {
        File[] list = d.listFiles();
        if (list == null || depth > 4) return;
        for (File f : list) {
            if (f.isDirectory()) {
                if (!f.getName().startsWith(".")) collect(c, f, depth + 1, out);
            } else if (isPicture(f.getName()) && !have(c, f)) {
                out.add(f);
            }
        }
    }

    /** the same camera file again: same name and size (cameras reuse names after a new card, so size too) */
    private static boolean have(Context c, File f) {
        String t = target(f);
        File mine = new File(dir(c), t);
        if (mine.exists() && mine.length() == f.length()) return true;
        return deleted(c).contains(t + ":" + f.length());
    }

    /** pictures deleted on the tablet: not offered again while still on the camera */
    private static java.util.Set<String> deleted(Context c) {
        return c.getSharedPreferences("photos", Context.MODE_PRIVATE)
                .getStringSet("deleted", Collections.<String>emptySet());
    }

    /** deletes the tablet's copy and remembers it, so the camera's copy is not brought back */
    static void delete(Context c, File mine) {
        java.util.Set<String> d = new java.util.HashSet<>(deleted(c));
        d.add(mine.getName() + ":" + mine.length());
        c.getSharedPreferences("photos", Context.MODE_PRIVATE).edit().putStringSet("deleted", d).apply();
        mine.delete();
    }

    /** DCIM/100MEDIA/IMG0001.JPG → 100MEDIA_IMG0001.jpg */
    private static String target(File f) {
        String parent = f.getParentFile() == null ? "" : f.getParentFile().getName() + "_";
        return (parent + f.getName()).replaceAll("[^A-Za-z0-9._-]", "_").replaceAll("(?i)\\.jpe?g$", ".jpg");
    }

    static boolean isPicture(String n) {
        String l = n.toLowerCase();
        return !l.startsWith(".") && (l.endsWith(".jpg") || l.endsWith(".jpeg") || l.endsWith(".png"));
    }

    interface Progress {
        void step(int done, int total);
    }

    /** copies the pictures in; returns how many came */
    static int bring(Context c, List<File> files, Progress p) {
        int n = 0;
        for (int i = 0; i < files.size(); i++) {
            File src = files.get(i);
            File dst = new File(dir(c), target(src));
            File tmp = new File(dir(c), ".part");
            try {
                copy(src, tmp);
                if (tmp.renameTo(dst)) {
                    dst.setLastModified(src.lastModified());
                    n++;
                }
            } catch (IOException e) {
                tmp.delete();
            }
            if (p != null) p.step(i + 1, files.size());
        }
        return n;
    }

    private static void copy(File src, File dst) throws IOException {
        try (InputStream in = new FileInputStream(src); OutputStream out = new FileOutputStream(dst)) {
            byte[] b = new byte[64 * 1024];
            int r;
            while ((r = in.read(b)) > 0) out.write(b, 0, r);
        }
    }
}
