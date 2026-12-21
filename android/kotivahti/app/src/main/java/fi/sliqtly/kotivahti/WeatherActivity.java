package fi.sliqtly.kotivahti;

import android.app.Activity;
import android.graphics.Color;
import android.graphics.Typeface;
import android.graphics.drawable.GradientDrawable;
import android.os.Bundle;
import android.view.Gravity;
import android.view.View;
import android.view.ViewGroup;
import android.widget.Button;
import android.widget.HorizontalScrollView;
import android.widget.LinearLayout;
import android.widget.ScrollView;
import android.widget.TextView;

import org.json.JSONArray;
import org.json.JSONObject;

/**
 * The weather in more detail, opened by tapping the weather on the home panel:
 * now (temperature, wind, rain), the coming hours and the week, from the same
 * Warden data as the panel (Open-Meteo through Sliqtly).
 */
public class WeatherActivity extends Activity {
    private static final String[] DAYS = {"sunnuntai", "maanantai", "tiistai", "keskiviikko", "torstai", "perjantai", "lauantai"};
    private static final int INK = Color.WHITE;
    private static final int MUTED = Color.parseColor("#B8C7D9");
    private static final int GOLD = Color.parseColor("#FFD27A");

    private LinearLayout col;

    @Override
    protected void onCreate(Bundle b) {
        super.onCreate(b);
        LinearLayout root = new LinearLayout(this);
        root.setOrientation(LinearLayout.VERTICAL);
        root.setBackgroundColor(Color.parseColor("#0F1B2A"));
        Button back = new Button(this);
        back.setText("← Koti");
        back.setAllCaps(false);
        back.setTextSize(18);
        back.setTextColor(INK);
        back.setBackgroundColor(Color.TRANSPARENT);
        back.setGravity(Gravity.START | Gravity.CENTER_VERTICAL);
        back.setOnClickListener(v -> finish());
        root.addView(back, new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, dp(52)));
        ScrollView s = new ScrollView(this);
        col = new LinearLayout(this);
        col.setOrientation(LinearLayout.VERTICAL);
        col.setPadding(dp(20), 0, dp(20), dp(24));
        s.addView(col);
        root.addView(s, new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, 0, 1));
        setContentView(root);
    }

    @Override
    protected void onResume() {
        super.onResume();
        fill(WardenFeed.cached(this));
        final android.content.Context app = getApplicationContext();
        new Thread(() -> {
            final WardenFeed.Result r = WardenFeed.fetch(app);
            if (r.data != null) runOnUiThread(() -> fill(r.data));
        }, "kotivahti-weather").start();
    }

    private void fill(JSONObject d) {
        col.removeAllViews();
        JSONObject wx = d == null ? null : d.optJSONObject("weather");
        if (wx == null || wx.optJSONObject("now") == null) {
            col.addView(line("Säätietoja ei juuri nyt saatu.", 18, MUTED));
            return;
        }
        // now
        JSONObject n = wx.optJSONObject("now");
        TextView place = line(wx.optString("place", ""), 20, MUTED);
        col.addView(place);
        TextView big = line(WardenFeed.icon(n.optInt("code", -1)) + "  " + Math.round(n.optDouble("temp")) + "°", 64, INK);
        big.setTypeface(Typeface.DEFAULT_BOLD);
        col.addView(big);
        StringBuilder sub = new StringBuilder(describe(n.optInt("code", -1)));
        if (n.has("wind")) sub.append("   💨 ").append(Math.round(n.optDouble("wind"))).append(" m/s");
        if (n.optDouble("rain", 0) > 0) sub.append("   💧 ").append(fmt(n.optDouble("rain"))).append(" mm");
        col.addView(line(sub.toString(), 18, INK));

        // the coming hours, side by side
        JSONArray hours = wx.optJSONArray("hours");
        if (hours != null && hours.length() > 0) {
            col.addView(head("Seuraavat tunnit"));
            HorizontalScrollView hs = new HorizontalScrollView(this);
            LinearLayout row = new LinearLayout(this);
            for (int i = 0; i < hours.length(); i++) {
                JSONObject h = hours.optJSONObject(i);
                if (h == null) continue;
                LinearLayout c = card(LinearLayout.VERTICAL);
                c.setGravity(Gravity.CENTER_HORIZONTAL);
                c.addView(center(h.optString("time", ""), 16, MUTED));
                c.addView(center(WardenFeed.icon(h.optInt("code", -1)), 30, INK));
                TextView t = center(Math.round(h.optDouble("temp")) + "°", 20, INK);
                t.setTypeface(Typeface.DEFAULT_BOLD);
                c.addView(t);
                if (h.has("rain")) c.addView(center("💧" + Math.round(h.optDouble("rain")) + " %", 13, MUTED));
                LinearLayout.LayoutParams lp = new LinearLayout.LayoutParams(dp(76), ViewGroup.LayoutParams.WRAP_CONTENT);
                lp.setMargins(0, 0, dp(8), 0);
                row.addView(c, lp);
            }
            hs.addView(row);
            col.addView(hs);
        }

        // the week
        JSONArray days = wx.optJSONArray("days");
        if (days != null && days.length() > 0) {
            col.addView(head("Viikko"));
            for (int i = 0; i < days.length(); i++) {
                JSONObject dd = days.optJSONObject(i);
                if (dd == null) continue;
                LinearLayout r = card(LinearLayout.HORIZONTAL);
                r.setGravity(Gravity.CENTER_VERTICAL);
                String day = dd.optString("day", "");
                String name = i == 0 ? "Tänään" : i == 1 ? "Huomenna" : weekday(day);
                TextView nm = line(name + "  " + dm(day), 18, INK);
                r.addView(nm, new LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1));
                r.addView(line(WardenFeed.icon(dd.optInt("code", -1)), 28, INK), new LinearLayout.LayoutParams(dp(52), ViewGroup.LayoutParams.WRAP_CONTENT));
                TextView mm = line("↑" + Math.round(dd.optDouble("max")) + "°  ↓" + Math.round(dd.optDouble("min")) + "°", 18, INK);
                mm.setTypeface(Typeface.DEFAULT_BOLD);
                r.addView(mm, new LinearLayout.LayoutParams(dp(120), ViewGroup.LayoutParams.WRAP_CONTENT));
                double rain = dd.optDouble("rain", 0);
                r.addView(line(rain > 0 ? "💧" + fmt(rain) + " mm" : "", 15, MUTED), new LinearLayout.LayoutParams(dp(90), ViewGroup.LayoutParams.WRAP_CONTENT));
                LinearLayout.LayoutParams lp = new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT);
                lp.setMargins(0, dp(6), 0, 0);
                col.addView(r, lp);
            }
        }
    }

    /** the WMO weather code in a few Finnish words */
    static String describe(int c) {
        if (c == 0) return "Selkeää";
        if (c <= 2) return "Puolipilvistä";
        if (c == 3) return "Pilvistä";
        if (c == 45 || c == 48) return "Sumua";
        if (c >= 51 && c <= 57) return "Tihkusadetta";
        if (c >= 61 && c <= 67) return "Sadetta";
        if (c >= 71 && c <= 77) return "Lumisadetta";
        if (c >= 80 && c <= 82) return "Sadekuuroja";
        if (c == 85 || c == 86) return "Lumikuuroja";
        if (c >= 95) return "Ukkosta";
        return "";
    }

    private static String fmt(double v) {
        return v >= 10 ? String.valueOf(Math.round(v)) : String.format(java.util.Locale.ROOT, "%.1f", v).replace('.', ',');
    }

    private LinearLayout card(int orientation) {
        LinearLayout c = new LinearLayout(this);
        c.setOrientation(orientation);
        c.setPadding(dp(12), dp(10), dp(12), dp(10));
        GradientDrawable g = new GradientDrawable();
        g.setColor(Color.parseColor("#1F3047"));
        g.setCornerRadius(dp(14));
        c.setBackground(g);
        return c;
    }

    private TextView head(String s) {
        TextView h = line(s, 20, GOLD);
        h.setTypeface(Typeface.DEFAULT_BOLD);
        h.setPadding(0, dp(18), 0, dp(6));
        return h;
    }

    private TextView center(String s, int sp, int color) {
        TextView t = line(s, sp, color);
        t.setGravity(Gravity.CENTER);
        return t;
    }

    private String weekday(String ymd) {
        try {
            java.util.Calendar c = java.util.Calendar.getInstance();
            c.setTime(new java.text.SimpleDateFormat("yyyy-MM-dd", java.util.Locale.ROOT).parse(ymd));
            String d = DAYS[c.get(java.util.Calendar.DAY_OF_WEEK) - 1];
            return Character.toUpperCase(d.charAt(0)) + d.substring(1);
        } catch (Exception e) {
            return ymd;
        }
    }

    private static String dm(String ymd) {
        if (ymd.length() < 10) return "";
        return Integer.parseInt(ymd.substring(8, 10)) + "." + Integer.parseInt(ymd.substring(5, 7)) + ".";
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
