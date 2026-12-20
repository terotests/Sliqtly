package fi.sliqtly.kotivahti;

import android.app.Activity;
import android.content.res.Configuration;
import android.graphics.Color;
import android.graphics.Typeface;
import android.graphics.drawable.GradientDrawable;
import android.os.Bundle;
import android.view.Gravity;
import android.view.View;
import android.view.ViewGroup;
import android.widget.Button;
import android.widget.GridLayout;
import android.widget.LinearLayout;
import android.widget.ScrollView;
import android.widget.TextView;

import org.json.JSONArray;
import org.json.JSONObject;

import java.text.SimpleDateFormat;
import java.util.Calendar;
import java.util.HashMap;
import java.util.Locale;
import java.util.Map;

/**
 * The family's calendar from Warden, opened from the home panel: a month grid
 * that can be paged (‹ ›) a year back and ahead, a dot on each day with
 * entries; below it the chosen day and the month's later days with their
 * times, places and who takes care of them (school starts, hobbies).
 */
public class WeekActivity extends Activity {
    private static final String[] DAYS = {"sunnuntai", "maanantai", "tiistai", "keskiviikko", "torstai", "perjantai", "lauantai"};
    private static final String[] MONTHS = {"tammikuu", "helmikuu", "maaliskuu", "huhtikuu", "toukokuu", "kesäkuu",
            "heinäkuu", "elokuu", "syyskuu", "lokakuu", "marraskuu", "joulukuu"};
    private static final String[] SHORT = {"ma", "ti", "ke", "to", "pe", "la", "su"};
    private static final int INK = Color.WHITE;
    private static final int MUTED = Color.parseColor("#B8C7D9");
    private static final int GOLD = Color.parseColor("#FFD27A");
    private static final int MAX_MONTHS = 11;

    private final SimpleDateFormat ymd = new SimpleDateFormat("yyyy-MM-dd", Locale.ROOT);
    /** the grids fetched, by their first day */
    private final Map<String, JSONObject> pages = new HashMap<>();
    /** the grids that could not be fetched this time */
    private final java.util.Set<String> failed = new java.util.HashSet<>();
    /** months from the current one */
    private int month;
    private String selected;
    private String today;
    private TextView title;
    private GridLayout grid;
    private LinearLayout col;
    private ScrollView listScroll;

    @Override
    protected void onCreate(Bundle b) {
        super.onCreate(b);
        today = ymd.format(Calendar.getInstance().getTime());
        selected = today;
        boolean land = getResources().getConfiguration().orientation == Configuration.ORIENTATION_LANDSCAPE;

        LinearLayout root = new LinearLayout(this);
        root.setOrientation(LinearLayout.VERTICAL);
        root.setBackgroundColor(Color.parseColor("#0F1B2A"));

        LinearLayout bar = new LinearLayout(this);
        bar.setOrientation(LinearLayout.HORIZONTAL);
        bar.setGravity(Gravity.CENTER_VERTICAL);
        bar.addView(flat("← Koti", 18, v -> finish()), new LinearLayout.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, dp(52)));
        bar.addView(new View(this), new LinearLayout.LayoutParams(0, 1, 1));
        bar.addView(flat("‹", 30, v -> page(-1)), new LinearLayout.LayoutParams(dp(64), dp(52)));
        title = line("", 22, INK);
        title.setTypeface(Typeface.DEFAULT_BOLD);
        title.setGravity(Gravity.CENTER);
        bar.addView(title, new LinearLayout.LayoutParams(dp(220), ViewGroup.LayoutParams.WRAP_CONTENT));
        bar.addView(flat("›", 30, v -> page(1)), new LinearLayout.LayoutParams(dp(64), dp(52)));
        bar.addView(flat("Tänään", 16, v -> {
            month = 0;
            selected = today;
            show();
        }), new LinearLayout.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, dp(52)));
        bar.addView(new View(this), new LinearLayout.LayoutParams(0, 1, 1));
        root.addView(bar);

        LinearLayout body = new LinearLayout(this);
        body.setOrientation(land ? LinearLayout.HORIZONTAL : LinearLayout.VERTICAL);
        body.setPadding(dp(12), 0, dp(12), 0);
        grid = new GridLayout(this);
        grid.setColumnCount(7);
        LinearLayout.LayoutParams gp = land
                ? new LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1)
                : new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        body.addView(grid, gp);
        listScroll = new ScrollView(this);
        col = new LinearLayout(this);
        col.setOrientation(LinearLayout.VERTICAL);
        col.setPadding(land ? dp(16) : 0, 0, 0, dp(24));
        listScroll.addView(col);
        body.addView(listScroll, land
                ? new LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.MATCH_PARENT, 1)
                : new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, 0, 1));
        root.addView(body, new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, 0, 1));
        setContentView(root);
    }

    @Override
    protected void onResume() {
        super.onResume();
        pages.clear();
        failed.clear();
        show();
        final android.content.Context app = getApplicationContext();
        new Thread(() -> {
            final WardenFeed.Result r = WardenFeed.fetch(app);
            if (r.data != null) runOnUiThread(this::show);
        }, "kotivahti-week").start();
    }

    private void page(int d) {
        int m = Math.max(-MAX_MONTHS, Math.min(MAX_MONTHS, month + d));
        if (m == month) return;
        month = m;
        Calendar c = first();
        selected = month == 0 ? today : ymd.format(c.getTime());
        show();
    }

    /** the first day of the month shown */
    private Calendar first() {
        Calendar c = Calendar.getInstance();
        c.set(Calendar.DAY_OF_MONTH, 1);
        c.add(Calendar.MONTH, month);
        return c;
    }

    /** the Monday the grid starts with */
    private Calendar gridStart() {
        Calendar c = first();
        int dow = (c.get(Calendar.DAY_OF_WEEK) + 5) % 7; // Monday = 0
        c.add(Calendar.DAY_OF_MONTH, -dow);
        return c;
    }

    private void show() {
        Calendar f = first();
        title.setText(cap(MONTHS[f.get(Calendar.MONTH)]) + " " + f.get(Calendar.YEAR));
        final String from = ymd.format(gridStart().getTime());
        JSONObject got = pages.get(from);
        draw(got);
        if (got == null) {
            final int shown = month;
            final android.content.Context app = getApplicationContext();
            new Thread(() -> {
                JSONObject o = WardenFeed.fetchRange(app, from, 42);
                runOnUiThread(() -> {
                    if (o == null) failed.add(from);
                    else pages.put(from, o);
                    if (month == shown) draw(o);
                });
            }, "kotivahti-month").start();
        }
    }

    /** a day's entries: from the month's page, else from the week the home panel has */
    private Map<String, JSONArray> days(JSONObject pageData) {
        Map<String, JSONArray> m = new HashMap<>();
        JSONObject week = WardenFeed.cached(this);
        for (JSONObject src : new JSONObject[]{week, pageData}) {
            JSONArray a = src == null ? null : src.optJSONArray("days");
            for (int i = 0; a != null && i < a.length(); i++) {
                JSONObject d = a.optJSONObject(i);
                if (d != null) m.put(d.optString("day"), WardenFeed.kidsOnly(d.optJSONArray("items")));
            }
        }
        return m;
    }

    private void draw(JSONObject pageData) {
        Map<String, JSONArray> items = days(pageData);
        boolean noPage = pageData == null && failed.contains(ymd.format(gridStart().getTime()));
        int thisMonth = first().get(Calendar.MONTH);

        grid.removeAllViews();
        int[] cell = cellSize();
        for (String s : SHORT) {
            TextView h = line(s, 14, MUTED);
            h.setGravity(Gravity.CENTER);
            grid.addView(h, cellParams(cell[0], dp(26)));
        }
        Calendar c = gridStart();
        for (int i = 0; i < 42; i++) {
            final String day = ymd.format(c.getTime());
            boolean inMonth = c.get(Calendar.MONTH) == thisMonth;
            grid.addView(dayCell(c.get(Calendar.DAY_OF_MONTH), day, inMonth, items.get(day)), cellParams(cell[0], cell[1]));
            c.add(Calendar.DAY_OF_MONTH, 1);
        }

        col.removeAllViews();
        if (pageData == null && !WardenFeed.paired(this) && WardenFeed.cached(this) == null) {
            col.addView(line("Warden ei ole vielä liitetty tai ei vastaa.", 18, MUTED));
            return;
        }
        // the chosen day, then the month's later days that have something
        JSONObject wx = WardenFeed.cached(this) == null ? null : WardenFeed.cached(this).optJSONObject("weather");
        JSONArray wdays = wx == null ? null : wx.optJSONArray("days");
        Calendar d = Calendar.getInstance();
        try {
            d.setTime(ymd.parse(selected));
        } catch (Exception e) {
            return;
        }
        boolean first = true;
        int shown = 0;
        while (d.get(Calendar.MONTH) == thisMonth || first) {
            String day = ymd.format(d.getTime());
            JSONArray list = items.get(day);
            boolean has = list != null && list.length() > 0;
            if (first || has) {
                dayHead(day, wdays);
                if (!has) {
                    col.addView(line(items.containsKey(day) || pageData != null ? "Ei merkintöjä" : noPage ? "Tätä kuukautta ei saatu haettua." : "Haetaan…", 17, MUTED));
                } else {
                    for (int k = 0; k < list.length(); k++) col.addView(item(list.optJSONObject(k)));
                }
                shown++;
            }
            first = false;
            d.add(Calendar.DAY_OF_MONTH, 1);
        }
        if (shown == 1 && pageData != null) {
            TextView t = line("Ei muita merkintöjä tässä kuussa.", 15, MUTED);
            t.setPadding(0, dp(12), 0, 0);
            col.addView(t);
        }
        listScroll.scrollTo(0, 0);
    }

    private View dayCell(int n, final String day, boolean inMonth, JSONArray list) {
        LinearLayout box = new LinearLayout(this);
        box.setOrientation(LinearLayout.VERTICAL);
        box.setGravity(Gravity.CENTER);
        GradientDrawable g = new GradientDrawable();
        g.setCornerRadius(dp(12));
        g.setColor(day.equals(selected) ? Color.parseColor("#3A5A86") : Color.parseColor(inMonth ? "#1F3047" : "#16212F"));
        if (day.equals(today)) g.setStroke(dp(3), GOLD);
        box.setBackground(g);
        TextView t = line(String.valueOf(n), 18, inMonth ? INK : Color.parseColor("#5E6F84"));
        t.setGravity(Gravity.CENTER);
        if (day.equals(today)) t.setTypeface(Typeface.DEFAULT_BOLD);
        box.addView(t);
        LinearLayout dots = new LinearLayout(this);
        dots.setGravity(Gravity.CENTER);
        int count = list == null ? 0 : Math.min(3, list.length());
        for (int i = 0; i < count; i++) {
            JSONObject it = list.optJSONObject(i);
            View dot = new View(this);
            GradientDrawable dg = new GradientDrawable();
            dg.setShape(GradientDrawable.OVAL);
            dg.setColor(color(it));
            dot.setBackground(dg);
            LinearLayout.LayoutParams lp = new LinearLayout.LayoutParams(dp(7), dp(7));
            lp.setMargins(dp(2), dp(3), dp(2), 0);
            dots.addView(dot, lp);
        }
        box.addView(dots, new LinearLayout.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, dp(10)));
        box.setOnClickListener(v -> {
            selected = day;
            String ym = day.substring(0, 7);
            String cur = ymd.format(first().getTime()).substring(0, 7);
            if (!ym.equals(cur)) {
                month = Math.max(-MAX_MONTHS, Math.min(MAX_MONTHS, month + (ym.compareTo(cur) > 0 ? 1 : -1)));
            }
            show();
        });
        return box;
    }

    private int color(JSONObject it) {
        for (String k : new String[]{"color", "ward_color"}) {
            String s = it == null ? "" : it.optString(k, "");
            if (s.startsWith("#")) {
                try {
                    return Color.parseColor(s);
                } catch (Exception e) {
                    // not a colour
                }
            }
        }
        return GOLD;
    }

    /** a cell's width and height: the grid fills its width (half in landscape), cells at most square */
    private int[] cellSize() {
        android.util.DisplayMetrics m = getResources().getDisplayMetrics();
        boolean land = m.widthPixels > m.heightPixels;
        int w = (land ? m.widthPixels / 2 : m.widthPixels) - dp(24);
        int h = land ? m.heightPixels - dp(52 + 26 + 40) : (int) (m.heightPixels * 0.45f) - dp(26);
        int cw = w / 7 - dp(4);
        int ch = Math.max(dp(36), Math.min(Math.min(h / 6 - dp(4), cw), dp(84)));
        return new int[]{cw, ch};
    }

    /** Warden's roles are often written in English: say them in Finnish */
    private static String role(String s) {
        String[][] r = {{"looks after", "hoitaa"}, {"picks up", "hakee"}, {"takes", "vie"}, {"brings", "tuo"},
                {"drives", "kuljettaa"}, {"pays", "maksaa"}, {"buys", "ostaa"}, {"joins", "mukana"}};
        for (String[] p : r) {
            if (s.endsWith(" " + p[0])) return s.substring(0, s.length() - p[0].length()) + p[1];
        }
        return s;
    }

    private GridLayout.LayoutParams cellParams(int w, int h) {
        GridLayout.LayoutParams p = new GridLayout.LayoutParams();
        p.width = w;
        p.height = h;
        p.setMargins(dp(2), dp(2), dp(2), dp(2));
        return p;
    }

    private void dayHead(String date, JSONArray wdays) {
        String head = date.equals(today) ? "Tänään" : weekday(date);
        head += "  " + dm(date);
        JSONObject w = wdays == null ? null : findDay(wdays, date);
        if (w != null) head += "   " + WardenFeed.icon(w.optInt("code", -1)) + " " + Math.round(w.optDouble("max")) + "°";
        TextView h = line(head, 20, GOLD);
        h.setTypeface(Typeface.DEFAULT_BOLD);
        h.setPadding(0, dp(14), 0, dp(4));
        col.addView(h);
    }

    private View item(JSONObject it) {
        LinearLayout card = new LinearLayout(this);
        card.setOrientation(LinearLayout.HORIZONTAL);
        card.setPadding(dp(12), dp(10), dp(12), dp(10));
        GradientDrawable g = new GradientDrawable();
        g.setColor(Color.parseColor("#1F3047"));
        g.setCornerRadius(dp(14));
        card.setBackground(g);
        LinearLayout.LayoutParams lp = new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        lp.setMargins(0, dp(6), 0, 0);
        card.setLayoutParams(lp);

        String start = HomeActivity.hhmm(it.optString("start", ""));
        String end = HomeActivity.hhmm(it.optString("end", ""));
        TextView time = line(start.isEmpty() ? "koko päivä" : start + (end.isEmpty() ? "" : "\n" + end), 17, INK);
        time.setTypeface(Typeface.DEFAULT_BOLD);
        card.addView(time, new LinearLayout.LayoutParams(dp(92), ViewGroup.LayoutParams.WRAP_CONTENT));

        LinearLayout txt = new LinearLayout(this);
        txt.setOrientation(LinearLayout.VERTICAL);
        txt.addView(line((it.optBoolean("important") ? "❗ " : "") + it.optString("title", ""), 18, INK));
        String ward = it.optString("ward", "");
        String place = it.optString("place", "");
        StringBuilder sub = new StringBuilder();
        if (!ward.isEmpty()) sub.append("👤 ").append(ward);
        if (!place.isEmpty()) sub.append(sub.length() > 0 ? "   " : "").append("📍 ").append(place);
        JSONArray who = it.optJSONArray("who");
        if (who != null && who.length() > 0) {
            sub.append(sub.length() > 0 ? "\n" : "").append("🙋 ");
            for (int i = 0; i < who.length(); i++) sub.append(i > 0 ? ", " : "").append(role(who.optString(i)));
        }
        if (sub.length() > 0) txt.addView(line(sub.toString(), 15, MUTED));
        card.addView(txt, new LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1));
        return card;
    }

    private static JSONObject findDay(JSONArray a, String date) {
        for (int i = 0; i < a.length(); i++) {
            JSONObject o = a.optJSONObject(i);
            if (o != null && date.equals(o.optString("day"))) return o;
        }
        return null;
    }

    private String weekday(String ymdStr) {
        try {
            Calendar c = Calendar.getInstance();
            c.setTime(ymd.parse(ymdStr));
            return cap(DAYS[c.get(Calendar.DAY_OF_WEEK) - 1]);
        } catch (Exception e) {
            return ymdStr;
        }
    }

    private static String cap(String s) {
        return Character.toUpperCase(s.charAt(0)) + s.substring(1);
    }

    private static String dm(String ymdStr) {
        if (ymdStr.length() < 10) return "";
        return Integer.parseInt(ymdStr.substring(8, 10)) + "." + Integer.parseInt(ymdStr.substring(5, 7)) + ".";
    }

    private Button flat(String s, int sp, View.OnClickListener l) {
        Button b = new Button(this);
        b.setText(s);
        b.setAllCaps(false);
        b.setTextSize(sp);
        b.setTextColor(INK);
        b.setBackgroundColor(Color.TRANSPARENT);
        b.setPadding(dp(10), 0, dp(10), 0);
        b.setOnClickListener(l);
        return b;
    }

    private TextView line(String s, int sp, int color) {
        TextView t = new TextView(this);
        t.setText(s);
        t.setTextSize(sp);
        t.setTextColor(color);
        return t;
    }

    private int dp(int v) {
        return Math.round(v * getResources().getDisplayMetrics().density);
    }
}
