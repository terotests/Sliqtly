package fi.sliqtly.kotivahti;

import android.content.Context;
import android.content.SharedPreferences;
import android.graphics.Bitmap;
import android.graphics.BitmapFactory;

import org.json.JSONObject;

import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.net.URLEncoder;

/**
 * Yle Teksti-TV from Yle's API (developer.yle.fi): a page's subpage count from
 * its JSON, the subpage itself as Yle's own 720x456 picture. The API needs the
 * family's own free app_id/app_key; they are entered on the tablet (parent
 * mode, or from the Mac with setup-device.sh yle) and never kept in the repo.
 * The last picture of each page stays on disk for a start without network.
 */
final class Teletext {
    static final String BASE = "https://external.api.yle.fi/v1/teletext/";
    /** the pages offered on the home screen: front page and news */
    static final int[] PAGES = {100, 102, 130, 201};
    static final String[] NAMES = {"Etusivu", "Kotimaa", "Ulkomaat", "Urheilu"};

    private Teletext() {}

    private static SharedPreferences prefs(Context c) {
        return c.getSharedPreferences("teletext", Context.MODE_PRIVATE);
    }

    static boolean ready(Context c) {
        return !prefs(c).getString("app_id", "").isEmpty() && !prefs(c).getString("app_key", "").isEmpty();
    }

    static String appId(Context c) {
        return prefs(c).getString("app_id", "");
    }

    static void setKeys(Context c, String id, String key) {
        prefs(c).edit().putString("app_id", id == null ? "" : id.trim()).putString("app_key", key == null ? "" : key.trim()).apply();
    }

    private static String auth(Context c) throws Exception {
        return "app_id=" + URLEncoder.encode(prefs(c).getString("app_id", ""), "UTF-8")
                + "&app_key=" + URLEncoder.encode(prefs(c).getString("app_key", ""), "UTF-8");
    }

    /** how many subpages a page has, 1 when unknown; off the main thread */
    static int subpages(Context c, int page) {
        try {
            byte[] b = get(BASE + "pages/" + page + ".json?" + auth(c));
            if (b == null) return prefs(c).getInt("subs_" + page, 1);
            JSONObject p = new JSONObject(new String(b, "UTF-8")).getJSONObject("teletext").getJSONObject("page");
            int n = Math.max(1, Integer.parseInt(p.optString("subpagecount", "1")));
            prefs(c).edit().putInt("subs_" + page, n).apply();
            return n;
        } catch (Exception e) {
            return prefs(c).getInt("subs_" + page, 1);
        }
    }

    /** a subpage's picture, fresh or the last one kept; null if neither; off the main thread */
    static Bitmap picture(Context c, int page, int sub) {
        File f = new File(c.getFilesDir(), "teletext/" + page + "_" + sub + ".png");
        try {
            byte[] b = get(BASE + "images/" + page + "/" + sub + ".png?" + auth(c));
            if (b != null) {
                Bitmap bm = BitmapFactory.decodeByteArray(b, 0, b.length);
                if (bm != null) {
                    f.getParentFile().mkdirs();
                    FileOutputStream o = new FileOutputStream(f);
                    o.write(b);
                    o.close();
                    return bm;
                }
            }
        } catch (Exception e) {
            // no network: the kept one
        }
        return f.exists() ? BitmapFactory.decodeFile(f.getPath()) : null;
    }

    /** the last kept picture, for drawing at once on the main thread */
    static Bitmap kept(Context c, int page, int sub) {
        File f = new File(c.getFilesDir(), "teletext/" + page + "_" + sub + ".png");
        return f.exists() ? BitmapFactory.decodeFile(f.getPath()) : null;
    }

    private static byte[] get(String url) throws Exception {
        HttpURLConnection h = (HttpURLConnection) new URL(url).openConnection();
        h.setConnectTimeout(10000);
        h.setReadTimeout(15000);
        h.setRequestProperty("User-Agent", "Kotivahti/1");
        try {
            if (h.getResponseCode() != 200) return null;
            InputStream in = h.getInputStream();
            ByteArrayOutputStream b = new ByteArrayOutputStream();
            byte[] buf = new byte[8192];
            for (int n; (n = in.read(buf)) > 0; ) b.write(buf, 0, n);
            in.close();
            return b.toByteArray();
        } finally {
            h.disconnect();
        }
    }
}
