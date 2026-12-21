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
        // a USB drive is mounted "not visible to apps": it is left out of getStorageVolumes()
        // and lives only under /mnt/media_rw, which the external_storage group may read
        File[] raw = new File(MEDIA_RW).listFiles();
        if (raw != null) for (File r : raw) {
            boolean seen = false;
            for (File d : out) if (d.getName().equals(r.getName())) seen = true;
            if (!seen && r.isDirectory() && r.listFiles() != null) out.add(r);
        }
        return out;
    }

    static final String MEDIA_RW = "/mnt/media_rw";

    /** a USB mass-storage device is plugged in (it may still be checked and mounted) */
    static boolean storageAttached(Context c) {
        android.hardware.usb.UsbManager um = c.getSystemService(android.hardware.usb.UsbManager.class);
        if (um == null) return false;
        for (android.hardware.usb.UsbDevice u : um.getDeviceList().values())
            for (int i = 0; i < u.getInterfaceCount(); i++)
                if (u.getInterface(i).getInterfaceClass() == 8) return true;
        return false;
    }

    /** changes when a drive comes or goes */
    static String signature(Context c) {
        StringBuilder b = new StringBuilder(storageAttached(c) ? "u" : "-");
        for (File d : drives(c)) b.append('|').append(d.getPath());
        return b.toString();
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

    /** plain-text USB report for the parent: what is plugged in and what Android made of it */
    static String usbStatus(Context c) {
        StringBuilder b = new StringBuilder();
        b.append("Lupa lukea asemia: ").append(canReadDrives() ? "kyllä" : "EI (aja setup-device.sh photos)").append("\n");
        b.append("USB-isäntä: ").append(c.getPackageManager().hasSystemFeature("android.hardware.usb.host") ? "kyllä" : "ei").append("\n\n");
        android.hardware.usb.UsbManager um = c.getSystemService(android.hardware.usb.UsbManager.class);
        java.util.Map<String, android.hardware.usb.UsbDevice> devs = um == null ? null : um.getDeviceList();
        b.append("USB-laitteet: ").append(devs == null ? 0 : devs.size()).append("\n");
        if (devs != null) for (android.hardware.usb.UsbDevice u : devs.values()) {
            b.append("• ").append(u.getManufacturerName()).append(" ").append(u.getProductName())
                    .append(String.format(" (%04x:%04x)", u.getVendorId(), u.getProductId()));
            for (int i = 0; i < u.getInterfaceCount(); i++) {
                android.hardware.usb.UsbInterface f = u.getInterface(i);
                int cl = f.getInterfaceClass();
                b.append(i == 0 ? " luokka " : ", ").append(cl == 8 ? "massamuisti" : cl == 14 ? "webkamera" : cl == 6 ? "kamera (PTP)" : String.valueOf(cl));
            }
            b.append("\n");
        }
        b.append("\nAsemat:\n");
        StorageManager sm = c.getSystemService(StorageManager.class);
        for (StorageVolume v : sm.getStorageVolumes()) {
            if (v.isPrimary()) continue;
            File dir = v.getDirectory();
            b.append("• ").append(v.getDescription(c)).append(": ").append(v.getState());
            if (dir != null && readable(v.getState())) {
                List<File> pics = new ArrayList<>();
                collect(c, dir, 0, pics);
                File[] top = dir.listFiles();
                b.append(", kansioita ").append(top == null ? "?" : String.valueOf(top.length)).append(", uusia kuvia ").append(pics.size());
            }
            b.append("\n");
        }
        b.append("\n").append(MEDIA_RW).append(": ");
        File[] raw = new File(MEDIA_RW).listFiles();
        if (raw == null) b.append("ei lukuoikeutta");
        else for (File r : raw) b.append(r.getName()).append(r.listFiles() != null ? " (luettava) " : " (ei luettava) ");
        b.append("\nLuettavat asemat: ").append(drives(c).size()).append("\n");
        return b.toString();
    }

    static final int NEW = 0, DELETED = 1;

    /** a picture on the camera and whether the tablet has it */
    static final class Cam {
        final File file;
        final int state;
        Cam(File file, int state) { this.file = file; this.state = state; }
    }

    /** every picture on the drives, newest first, at most max */
    static List<Cam> onDrives(Context c, int max) {
        List<File> files = new ArrayList<>();
        if (canReadDrives()) for (File d : drives(c)) collectAll(d, 0, files);
        Collections.sort(files, (a, b) -> Long.compare(b.lastModified(), a.lastModified()));
        java.util.Set<String> del = deleted(c);
        List<Cam> out = new ArrayList<>();
        for (File f : files) {
            if (out.size() >= max) break;
            String t = target(f);
            File mine = new File(dir(c), t);
            if (mine.exists() && mine.length() == f.length()) continue; // already on the tablet: never offered
            out.add(new Cam(f, del.contains(t + ":" + f.length()) ? DELETED : NEW));
        }
        return out;
    }

    private static void collectAll(File d, int depth, List<File> out) {
        File[] list = d.listFiles();
        if (list == null || depth > 4) return;
        for (File f : list) {
            if (f.isDirectory()) {
                if (!f.getName().startsWith(".")) collectAll(f, depth + 1, out);
            } else if (isPicture(f.getName())) {
                out.add(f);
            }
        }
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

    /** a deleted picture chosen again: offer it as usual from now on */
    private static void undelete(Context c, String key) {
        java.util.Set<String> d = deleted(c);
        if (!d.contains(key)) return;
        java.util.Set<String> n = new java.util.HashSet<>(d);
        n.remove(key);
        c.getSharedPreferences("photos", Context.MODE_PRIVATE).edit().putStringSet("deleted", n).apply();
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
                    undelete(c, dst.getName() + ":" + src.length());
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
