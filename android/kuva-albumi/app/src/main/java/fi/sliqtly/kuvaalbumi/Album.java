package fi.sliqtly.kuvaalbumi;

import android.content.Context;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.File;
import java.io.FileInputStream;
import java.io.InputStream;
import java.io.ByteArrayOutputStream;
import java.util.ArrayList;
import java.util.Collections;
import java.util.List;

/**
 * The photos the Mac put on the device: Kuva-albumi/album.json lists them
 * (file, thumbnail, date, place), Kuva-albumi/*.jpg and t/*.jpg are the pictures.
 */
public final class Album {
    public static final class Photo {
        public String id, file, thumb, date;
        /** NaN when the photo has no place */
        public double lat = Double.NaN, lon = Double.NaN;
        /** Web Mercator 0..1, like the map */
        public double x, y;

        public boolean placed() {
            return !Double.isNaN(lat);
        }

        /** "14.7.2025" */
        public String day() {
            if (date == null || date.length() < 10) return "";
            try {
                int y = Integer.parseInt(date.substring(0, 4));
                int m = Integer.parseInt(date.substring(5, 7));
                int d = Integer.parseInt(date.substring(8, 10));
                return d + "." + m + "." + y;
            } catch (NumberFormatException e) {
                return "";
            }
        }
    }

    public final List<Photo> photos = new ArrayList<>();
    public long stamp;

    public static File dir(Context c) {
        File d = c.getExternalFilesDir("Kuva-albumi");
        if (d == null) d = new File(c.getFilesDir(), "Kuva-albumi");
        new File(d, "t").mkdirs();
        return d;
    }

    public static long stamp(Context c) {
        return new File(dir(c), "album.json").lastModified();
    }

    public static Album load(Context c) {
        Album a = new Album();
        File f = new File(dir(c), "album.json");
        a.stamp = f.lastModified();
        if (!f.exists()) return a;
        try {
            JSONArray arr = new JSONObject(read(f)).getJSONArray("photos");
            File d = dir(c);
            for (int i = 0; i < arr.length(); i++) {
                JSONObject o = arr.getJSONObject(i);
                Photo p = new Photo();
                p.id = o.getString("id");
                p.file = new File(d, o.getString("file")).getPath();
                p.thumb = new File(d, o.optString("thumb", o.getString("file"))).getPath();
                p.date = o.optString("date", "");
                if (o.has("lat") && o.has("lon")) {
                    p.lat = o.getDouble("lat");
                    p.lon = o.getDouble("lon");
                    p.x = MapData.mx(p.lon);
                    p.y = MapData.my(p.lat);
                }
                if (new File(p.file).exists()) a.photos.add(p);
            }
        } catch (Exception e) {
            // a half-copied album: the next copy writes it again
        }
        // newest first
        Collections.sort(a.photos, (p, q) -> q.date.compareTo(p.date));
        return a;
    }

    private static String read(File f) throws Exception {
        try (InputStream in = new FileInputStream(f)) {
            ByteArrayOutputStream out = new ByteArrayOutputStream();
            byte[] b = new byte[8192];
            int n;
            while ((n = in.read(b)) > 0) out.write(b, 0, n);
            return out.toString("UTF-8");
        }
    }
}
