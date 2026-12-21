package fi.sliqtly.kotivahti;

import android.content.Context;
import android.content.SharedPreferences;
import android.graphics.Bitmap;
import android.graphics.BitmapFactory;

import org.json.JSONObject;

import java.io.ByteArrayOutputStream;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.net.URLEncoder;

/**
 * Yle Teksti-TV from Yle's API (developer.yle.fi): a page's subpage count from
 * its JSON, the subpage itself as Yle's own 720x456 picture. The API needs the
 * family's own free app_id/app_key; they are entered on the tablet (parent
 * mode, or from the Mac with setup-device.sh yle) and never kept in the repo.
 * Yle's terms forbid storing its material, so pictures are kept only in
 * memory while the app runs, and the panel names Yle as the source.
 */
final class Teletext {
    static final String BASE = "https://external.api.yle.fi/v1/teletext/";
    /** the pages offered on the home screen: front page and news */
    static final int[] PAGES = {100, 102, 130, 201};
    static final String[] NAMES = {"Etusivu", "Kotimaa", "Ulkomaat", "Urheilu"};

    static final String SOURCE = "Lähde: Yle Teksti-TV";
    /** the pictures of this run, in memory only (about 1.3 MB each) */
    private static final android.util.LruCache<String, Bitmap> MEM = new android.util.LruCache<>(12);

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

    /** a headline of an index page and the page it points to */
    static final class Headline {
        final String title;
        final int page;

        Headline(String title, int page) {
            this.title = title;
            this.page = page;
        }
    }

    private static final java.util.Map<Integer, java.util.List<Headline>> HEADS = new java.util.HashMap<>();
    /** Yle's front page puts the number first: "108 Headline" */
    private static final java.util.regex.Pattern LEADS = java.util.regex.Pattern.compile("^([1-8]\\d\\d)\\s+(\\D.*)$");
    /** a row with more numbers is the index at the bottom, not a headline */
    private static final java.util.regex.Pattern MORE = java.util.regex.Pattern.compile("(^|\\s)[1-8]\\d\\d\\s+\\p{Lu}{2}");
    private static final java.util.regex.Pattern POINTS = java.util.regex.Pattern.compile("^(.*?)[\\s.:]*\\b([1-8]\\d\\d)(?:-\\d+)?\\s*$");

    /**
     * the headlines of an index page (100: the front page) without their page
     * numbers: a headline may run over lines and ends in the number of its
     * page; fresh, or the last of this run; empty if neither; off the main thread
     */
    static java.util.List<Headline> headlines(Context c, int page) {
        java.util.List<Headline> out = new java.util.ArrayList<>();
        try {
            byte[] b = get(BASE + "pages/" + page + ".json?" + auth(c));
            if (b != null) {
                JSONObject p = new JSONObject(new String(b, "UTF-8")).getJSONObject("teletext").getJSONObject("page");
                org.json.JSONArray subs = p.optJSONArray("subpage");
                JSONObject sp = subs != null ? subs.optJSONObject(0) : p.optJSONObject("subpage");
                StringBuilder acc = new StringBuilder();
                boolean leads = false;
                for (String line : lines(sp)) {
                    String l = line.replaceAll("[\\p{Cntrl}]", " ").trim();
                    if (l.isEmpty()) {
                        acc.setLength(0);
                        continue;
                    }
                    java.util.regex.Matcher f = LEADS.matcher(l);
                    if (f.matches()) {
                        leads = true;
                        acc.setLength(0);
                        String t = f.group(2).replaceAll("\\s+", " ").trim();
                        int to = Integer.parseInt(f.group(1));
                        if (t.length() >= 8 && to != page && !MORE.matcher(t).find()) out.add(new Headline(t, to));
                        continue;
                    }
                    java.util.regex.Matcher m = POINTS.matcher(l);
                    if (m.matches()) {
                        String t = (acc + " " + m.group(1)).replaceAll("\\s+", " ").replaceAll("[.\\s]+$", "").trim();
                        int to = Integer.parseInt(m.group(2));
                        acc.setLength(0);
                        // the page's own header row and bare number rows are not headlines
                        if (!leads && t.length() >= 8 && to != page && !t.toUpperCase().contains("TEKSTI-TV")) out.add(new Headline(t, to));
                    } else if (l.length() > 2 && !l.toUpperCase().contains("TEKSTI-TV")) {
                        acc.append(' ').append(l);
                    }
                }
                if (!out.isEmpty()) HEADS.put(page, out);
            }
        } catch (Exception e) {
            // no network or another shape: the last ones
        }
        if (out.isEmpty() && HEADS.containsKey(page)) return HEADS.get(page);
        return out;
    }

    /** a subpage's text rows, whichever of Yle's shapes it comes in */
    private static java.util.List<String> lines(JSONObject sp) {
        java.util.List<String> l = new java.util.ArrayList<>();
        if (sp == null) return l;
        org.json.JSONArray content = sp.optJSONArray("content");
        for (int i = 0; content != null && i < content.length(); i++) {
            JSONObject ct = content.optJSONObject(i);
            if (ct == null || !"text".equals(ct.optString("type"))) continue;
            Object ls = ct.opt("line");
            org.json.JSONArray arr = ls instanceof org.json.JSONArray ? (org.json.JSONArray) ls : new org.json.JSONArray().put(ls);
            for (int k = 0; k < arr.length(); k++) {
                Object o = arr.opt(k);
                if (o instanceof JSONObject) {
                    JSONObject jo = (JSONObject) o;
                    l.add(jo.optString("Text", jo.optString("text", jo.optString("content", ""))));
                } else if (o instanceof String) {
                    l.add((String) o);
                }
            }
        }
        return l;
    }

    /** a subpage's picture, fresh or the one in memory; null if neither; off the main thread */
    static Bitmap picture(Context c, int page, int sub) {
        try {
            byte[] b = get(BASE + "images/" + page + "/" + sub + ".png?" + auth(c));
            Bitmap bm = b == null ? null : BitmapFactory.decodeByteArray(b, 0, b.length);
            if (bm != null) {
                MEM.put(page + "_" + sub, bm);
                return bm;
            }
        } catch (Exception e) {
            // no network: the one in memory
        }
        return MEM.get(page + "_" + sub);
    }

    /** the picture in memory, for drawing at once on the main thread */
    static Bitmap kept(Context c, int page, int sub) {
        return MEM.get(page + "_" + sub);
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
