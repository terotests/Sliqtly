package fi.sliqtly.kotivahti;

import android.content.Context;
import android.content.SharedPreferences;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.ByteArrayOutputStream;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.net.URLEncoder;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

/**
 * Hour-by-hour forecast for the week from Open-Meteo (free, no key), for the
 * place Warden's weather names: the place is found once with Open-Meteo's
 * geocoding and its coordinates kept. Every hour from 6 to 23.
 */
final class Forecast {
    private Forecast() {}

    /** yyyy-MM-dd → that day's hours {time, temp, code, rain (%), wind (m/s)}; empty on failure; off the main thread */
    static Map<String, List<JSONObject>> hourly(Context c, String place) {
        Map<String, List<JSONObject>> out = new LinkedHashMap<>();
        try {
            double[] at = where(c, place.isEmpty() ? "Tampere" : place);
            if (at == null) return out;
            JSONObject f = new JSONObject(get("https://api.open-meteo.com/v1/forecast?latitude=" + at[0] + "&longitude=" + at[1]
                    + "&hourly=temperature_2m,weather_code,precipitation_probability,wind_speed_10m"
                    + "&wind_speed_unit=ms&forecast_days=7&timezone=auto"));
            JSONObject h = f.getJSONObject("hourly");
            JSONArray time = h.getJSONArray("time");
            JSONArray temp = h.getJSONArray("temperature_2m");
            JSONArray code = h.getJSONArray("weather_code");
            JSONArray rain = h.optJSONArray("precipitation_probability");
            JSONArray wind = h.optJSONArray("wind_speed_10m");
            for (int i = 0; i < time.length(); i++) {
                String t = time.getString(i); // 2026-12-21T18:00
                int hour = Integer.parseInt(t.substring(11, 13));
                if (hour < 6) continue;
                JSONObject o = new JSONObject();
                o.put("time", t.substring(11, 16));
                o.put("temp", temp.optDouble(i));
                o.put("code", code.optInt(i, -1));
                if (rain != null) o.put("rain", rain.optDouble(i, 0));
                if (wind != null) o.put("wind", wind.optDouble(i, 0));
                String day = t.substring(0, 10);
                if (!out.containsKey(day)) out.put(day, new ArrayList<JSONObject>());
                out.get(day).add(o);
            }
        } catch (Exception e) {
            // no network: the week without hours
        }
        return out;
    }

    private static double[] where(Context c, String place) throws Exception {
        SharedPreferences p = c.getSharedPreferences("forecast", Context.MODE_PRIVATE);
        if (place.equals(p.getString("place", null))) {
            return new double[]{Double.longBitsToDouble(p.getLong("lat", 0)), Double.longBitsToDouble(p.getLong("lon", 0))};
        }
        JSONObject g = new JSONObject(get("https://geocoding-api.open-meteo.com/v1/search?count=1&language=fi&name=" + URLEncoder.encode(place, "UTF-8")));
        JSONArray r = g.optJSONArray("results");
        if (r == null || r.length() == 0) return null;
        double lat = r.getJSONObject(0).getDouble("latitude"), lon = r.getJSONObject(0).getDouble("longitude");
        p.edit().putString("place", place).putLong("lat", Double.doubleToLongBits(lat)).putLong("lon", Double.doubleToLongBits(lon)).apply();
        return new double[]{lat, lon};
    }

    private static String get(String url) throws Exception {
        HttpURLConnection h = (HttpURLConnection) new URL(url).openConnection();
        h.setConnectTimeout(10000);
        h.setReadTimeout(15000);
        h.setRequestProperty("User-Agent", "Kotivahti/1");
        try {
            InputStream in = h.getInputStream();
            ByteArrayOutputStream b = new ByteArrayOutputStream();
            byte[] buf = new byte[8192];
            for (int n; (n = in.read(buf)) > 0; ) b.write(buf, 0, n);
            in.close();
            return b.toString("UTF-8");
        } finally {
            h.disconnect();
        }
    }
}
