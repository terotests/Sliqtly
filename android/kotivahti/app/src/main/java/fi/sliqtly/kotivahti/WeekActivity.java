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
import android.widget.LinearLayout;
import android.widget.ScrollView;
import android.widget.TextView;

import org.json.JSONArray;
import org.json.JSONObject;

/**
 * The family's week from Warden, opened from the home panel: each day's entries
 * with their times, places and who takes care of them (school starts, hobbies).
 */
public class WeekActivity extends Activity {
    private static final String[] DAYS = {"sunnuntai", "maanantai", "tiistai", "keskiviikko", "torstai", "perjantai", "lauantai"};
    private static final int INK = Color.WHITE;
    private static final int MUTED = Color.parseColor("#B8C7D9");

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
        col.setPadding(dp(18), 0, dp(18), dp(24));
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
        }, "kotivahti-week").start();
    }

    private void fill(JSONObject d) {
        col.removeAllViews();
        if (d == null) {
            col.addView(line("Warden ei ole vielä liitetty tai ei vastaa.", 18, MUTED));
            return;
        }
        JSONArray days = d.optJSONArray("days");
        JSONObject wx = d.optJSONObject("weather");
        JSONArray wdays = wx == null ? null : wx.optJSONArray("days");
        for (int i = 0; days != null && i < days.length(); i++) {
            JSONObject day = days.optJSONObject(i);
            if (day == null) continue;
            String date = day.optString("day", "");
            String head = i == 0 ? "Tänään" : i == 1 ? "Huomenna" : weekday(date);
            head += "  " + dm(date);
            JSONObject w = wdays == null ? null : findDay(wdays, date);
            if (w != null) head += "   " + WardenFeed.icon(w.optInt("code", -1)) + " " + Math.round(w.optDouble("max")) + "°";
            TextView h = line(head, 20, Color.parseColor("#FFD27A"));
            h.setTypeface(Typeface.DEFAULT_BOLD);
            h.setPadding(0, dp(14), 0, dp(4));
            col.addView(h);
            JSONArray items = day.optJSONArray("items");
            if (items == null || items.length() == 0) {
                col.addView(line("Ei merkintöjä", 17, MUTED));
                continue;
            }
            for (int k = 0; k < items.length(); k++) col.addView(item(items.optJSONObject(k)));
        }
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
            for (int i = 0; i < who.length(); i++) sub.append(i > 0 ? ", " : "").append(who.optString(i));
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

    private static String weekday(String ymd) {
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
