package fi.sliqtly.kotivahti;

import android.content.Context;
import android.content.SharedPreferences;
import android.util.Base64;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.ByteArrayOutputStream;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.security.SecureRandom;

/**
 * The family's Warden on the home screen: today's and tomorrow's entries and the
 * weather, from Warden's home-display API (sliqtly.com/apps/warden/tv/data).
 * Kotivahti is a display of its own: its secret is made once and kept in its
 * private storage, and a parent pairs it once in Warden with a code shown in
 * parent mode (📱 → Kotinäyttö tabletille → Liitä näyttö).
 */
final class WardenFeed {
    static final String BASE = "https://sliqtly.com/apps/warden/tv/";
    private static final String PREFS = "warden";

    private WardenFeed() {}

    /** what a call gave: data, or "unpaired", or no network */
    static final class Result {
        JSONObject data;
        boolean unpaired;
    }

    private static SharedPreferences prefs(Context c) {
        return c.getSharedPreferences(PREFS, Context.MODE_PRIVATE);
    }

    private static synchronized String key(Context c) {
        String k = prefs(c).getString("device_key", "");
        if (k.length() < 32) {
            byte[] b = new byte[32];
            new SecureRandom().nextBytes(b);
            k = Base64.encodeToString(b, Base64.URL_SAFE | Base64.NO_PADDING | Base64.NO_WRAP);
            prefs(c).edit().putString("device_key", k).apply();
        }
        return k;
    }

    /** the last data that came, for a start without network */
    static JSONObject cached(Context c) {
        try {
            String s = prefs(c).getString("last", null);
            return s == null ? null : new JSONObject(s);
        } catch (Exception e) {
            return null;
        }
    }

    static boolean paired(Context c) {
        return prefs(c).getBoolean("paired", false);
    }

    /** off the main thread */
    static Result fetch(Context c) {
        Result r = new Result();
        try {
            HttpURLConnection h = open(c, "data", "GET");
            int code = h.getResponseCode();
            if (code == 401) {
                r.unpaired = true;
                prefs(c).edit().putBoolean("paired", false).apply();
            } else if (code == 200) {
                String s = read(h.getInputStream());
                r.data = new JSONObject(s);
                prefs(c).edit().putString("last", s).putBoolean("paired", true).apply();
            }
            h.disconnect();
        } catch (Exception e) {
            // no network: the cached data stays on screen
        }
        return r;
    }

    /**
     * a calendar page: n days from a date (yyyy-MM-dd), entries only; null
     * without network or when the server is older and knows no pages (it then
     * answers with the coming week, which has no "from"); off the main thread
     */
    static JSONObject fetchRange(Context c, String from, int days) {
        try {
            HttpURLConnection h = open(c, "data?from=" + from + "&days=" + days, "GET");
            JSONObject o = null;
            if (h.getResponseCode() == 200) {
                o = new JSONObject(read(h.getInputStream()));
                if (!from.equals(o.optString("from"))) o = null;
            }
            h.disconnect();
            return o;
        } catch (Exception e) {
            return null;
        }
    }

    /**
     * the entries for the children's tablet: only those that concern a child
     * (have a ward); the adults' own entries stay off the tablet
     */
    static JSONArray kidsOnly(JSONArray items) {
        JSONArray out = new JSONArray();
        for (int i = 0; items != null && i < items.length(); i++) {
            JSONObject it = items.optJSONObject(i);
            if (it != null && !it.optString("ward", "").isEmpty()) out.put(it);
        }
        return out;
    }

    /** a code to enter in Warden, or null; off the main thread */
    static String pairCode(Context c) {
        try {
            HttpURLConnection h = open(c, "pair", "POST");
            h.setDoOutput(true);
            h.setRequestProperty("Content-Type", "application/json");
            OutputStream o = h.getOutputStream();
            o.write("{\"name\":\"Kotivahti\"}".getBytes("UTF-8"));
            o.close();
            if (h.getResponseCode() != 200) return null;
            return new JSONObject(read(h.getInputStream())).optString("code", null);
        } catch (Exception e) {
            return null;
        }
    }

    private static HttpURLConnection open(Context c, String path, String method) throws Exception {
        HttpURLConnection h = (HttpURLConnection) new URL(BASE + path).openConnection();
        h.setRequestMethod(method);
        h.setConnectTimeout(10000);
        h.setReadTimeout(15000);
        h.setRequestProperty("Authorization", "Bearer " + key(c));
        h.setRequestProperty("User-Agent", "Kotivahti/1");
        return h;
    }

    private static String read(InputStream in) throws Exception {
        ByteArrayOutputStream b = new ByteArrayOutputStream();
        byte[] buf = new byte[8192];
        for (int n; (n = in.read(buf)) > 0; ) b.write(buf, 0, n);
        in.close();
        return b.toString("UTF-8");
    }

    /** the weather code as a picture, as on Warden's display */
    static String icon(int c) {
        if (c == 0) return "☀️";
        if (c == 1) return "🌤️";
        if (c == 2) return "⛅";
        if (c == 3) return "☁️";
        if (c == 45 || c == 48) return "🌫️";
        if (c >= 51 && c <= 57) return "🌦️";
        if (c >= 61 && c <= 67) return "🌧️";
        if (c >= 71 && c <= 77) return "🌨️";
        if (c >= 80 && c <= 82) return "🌧️";
        if (c >= 85 && c <= 86) return "🌨️";
        if (c >= 95) return "⛈️";
        return "·";
    }
}
