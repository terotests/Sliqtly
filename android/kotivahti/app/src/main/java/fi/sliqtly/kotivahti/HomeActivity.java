package fi.sliqtly.kotivahti;

import android.app.Activity;
import android.app.ActivityManager;
import android.app.AlertDialog;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.IntentFilter;
import android.content.Intent;
import android.content.pm.ApplicationInfo;
import android.content.pm.PackageManager;
import android.graphics.Color;
import android.graphics.drawable.Drawable;
import android.graphics.drawable.GradientDrawable;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.provider.Settings;
import android.text.InputType;
import android.text.format.DateFormat;
import android.view.Gravity;
import android.view.MotionEvent;
import android.view.View;
import android.view.ViewGroup;
import android.widget.Button;
import android.widget.EditText;
import android.widget.FrameLayout;
import android.widget.ImageView;
import android.widget.LinearLayout;
import android.widget.ScrollView;
import android.widget.TextView;

import java.util.ArrayList;
import java.util.Date;
import java.util.List;

/**
 * The device's home. In the kiosk: big tiles for the allowed apps, nothing
 * else. Holding the top right corner for five seconds asks for the parent's
 * PIN, which opens the parent's time (Settings, the PIN, giving the device
 * back). Without a PIN it first asks for one.
 */
public class HomeActivity extends Activity {
    private static final int CORNER_HOLD_MS = 5000;
    private static final int INK = Color.parseColor("#FFF8EF");
    private static final int TILE = Color.parseColor("#24507A");
    private static final int ACCENT = Color.parseColor("#E4572E");

    private final Handler handler = new Handler(Looper.getMainLooper());
    private FrameLayout root;
    private boolean asking;

    @Override
    protected void onCreate(Bundle b) {
        super.onCreate(b);
        root = new FrameLayout(this);
        setContentView(root);
        Policy.applyAsync(this, null);
    }

    private final BroadcastReceiver changed = new BroadcastReceiver() {
        @Override
        public void onReceive(Context c, Intent i) {
            show();
        }
    };

    private final BroadcastReceiver attached = new BroadcastReceiver() {
        @Override
        public void onReceive(Context c, Intent i) {
            if (Parent.active(HomeActivity.this) || !Photos.canReadDrives() || !Photos.storageAttached(c)) return;
            startActivity(new Intent(HomeActivity.this, PhotosActivity.class));
        }
    };

    private final BroadcastReceiver mounted = new BroadcastReceiver() {
        @Override
        public void onReceive(Context c, Intent i) {
            if (Parent.active(HomeActivity.this) || !Photos.canReadDrives()) return;
            startActivity(new Intent(HomeActivity.this, PhotosActivity.class));
        }
    };

    @Override
    protected void onResume() {
        super.onResume();
        registerReceiver(changed, new IntentFilter(FamilyActivity.CHANGED), Context.RECEIVER_NOT_EXPORTED);
        IntentFilter usb = new IntentFilter(Intent.ACTION_MEDIA_MOUNTED);
        usb.addDataScheme("file");
        registerReceiver(mounted, usb);
        // USB drives mount "not visible to apps" and send no MEDIA_MOUNTED: the plug-in itself opens the photos
        registerReceiver(attached, new IntentFilter(android.hardware.usb.UsbManager.ACTION_USB_DEVICE_ATTACHED));
        show();
        handler.post(feed);
        handler.post(clock);
    }

    @Override
    protected void onPause() {
        super.onPause();
        unregisterReceiver(changed);
        unregisterReceiver(mounted);
        unregisterReceiver(attached);
        handler.removeCallbacks(feed);
        handler.removeCallbacks(clock);
    }

    @Override
    public void onBackPressed() {
        // home has no back
    }

    private void show() {
        boolean parent = Parent.active(this);
        lock(!parent && Pin.isSet(this));
        root.removeAllViews();
        panel = null;
        ttImg = null;
        // a landscape for the season behind the kiosk; the parent's view stays plain
        android.graphics.drawable.Drawable wp = parent ? null : Wallpaper.get(this, 0, 0);
        root.setBackground(wp);
        root.addView(parent ? parentView() : kioskView());
        int cs = !parent && panelSplit ? 44 : 96;
        root.addView(corner(), new FrameLayout.LayoutParams(dp(cs), dp(cs), Gravity.TOP | Gravity.END));
        if (!parent) {
            // the network, top left: a tap opens the network page (pick another one)
            wifiChip = text("", 14);
            wifiChip.setTextColor(Color.parseColor("#B8C7D9"));
            wifiChip.setPadding(dp(14), dp(8), dp(14), dp(8));
            wifiChip.setShadowLayer(dp(3), 0, dp(1), Color.argb(200, 0, 0, 0)); // readable on a bright sky
            wifiChip.setTextColor(Color.WHITE);
            wifiChip.setBackground(pill());
            wifiChip.setOnClickListener(v -> startActivity(new Intent(this, NetworkActivity.class)));
            // top left: the network, then a small brightness slider (the whole device, games too)
            LinearLayout bar = new LinearLayout(this);
            bar.setGravity(Gravity.CENTER_VERTICAL);
            bar.setPadding(dp(10), dp(8), 0, 0);
            bar.addView(wifiChip);
            if (Policy.owner(this)) bar.addView(brightness());
            root.addView(bar, new FrameLayout.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT, Gravity.TOP | Gravity.START));
            showWifi();
        }
        if (!Pin.isSet(this) && !asking) askNewPin(false);
    }

    /** the kiosk holds only while Kotivahti owns the device */
    private void lock(boolean on) {
        if (!Policy.owner(this)) return;
        ActivityManager am = (ActivityManager) getSystemService(Context.ACTIVITY_SERVICE);
        boolean locked = am.getLockTaskModeState() != ActivityManager.LOCK_TASK_MODE_NONE;
        try {
            if (on && !locked) startLockTask();
            if (!on && locked) stopLockTask();
        } catch (Exception e) {
            // not this task's lock: the next resume tries again
        }
    }

    // --- views ---

    private View kioskView() {
        android.content.res.Configuration cf = getResources().getConfiguration();
        boolean wide = cf.screenWidthDp > cf.screenHeightDp;
        int w = cf.screenWidthDp, h = cf.screenHeightDp;

        List<View> tiles = new ArrayList<>();
        int count = (Contacts.all(this).isEmpty() ? 0 : 1) + 3 + Policy.allowed(this).size();
        // the Warden panel takes the top (standing) or the left (lying); the tiles share the rest
        // until Warden is linked the panel holds only the clock
        panelBig = WardenFeed.paired(this);
        boolean tt = Teletext.ready(this);
        // standing with Teksti-TV: clock and weather left, today and tomorrow right, Teksti-TV under them
        panelSplit = tt && !wide;
        int ttH = panelSplit ? 64 + TT_MAX * 32 : 0;
        int panelH = wide ? h - 40 : panelSplit ? 250 : panelBig ? Math.min(360, h * 36 / 100) : 190;
        int tilesW = wide ? w * 56 / 100 - 24 : w - 32;
        int tilesH = wide ? h - 40 : h - panelH - ttH - 56 - (panelSplit ? 44 : 0) + (panelSplit ? 30 - GAP : 0); // measured on the tablet: +80 clipped the third row
        int per = layoutTiles(count, tilesW, tilesH); // tileDp before the tiles are made
        if (!Contacts.all(this).isEmpty()) tiles.add(familyTile());
        tiles.add(photosTile());
        tiles.add(newsTile(R.drawable.kidsnews, "Lasten uutiset", NewsActivity.KIDS));
        tiles.add(newsTile(R.drawable.news, "Hesari", NewsActivity.START));
        for (String p : Policy.allowed(this)) {
            View t = tile(p);
            if (t != null) tiles.add(t);
        }
        per = layoutTiles(tiles.size(), tilesW, tilesH);

        LinearLayout grid = new LinearLayout(this);
        grid.setOrientation(LinearLayout.VERTICAL);
        grid.setGravity(Gravity.CENTER);
        LinearLayout row = null;
        for (int i = 0; i < tiles.size(); i++) {
            if (i % per == 0) {
                row = new LinearLayout(this);
                row.setGravity(Gravity.CENTER);
                grid.addView(row);
            }
            row.addView(tiles.get(i));
        }

        panel = new LinearLayout(this);
        panel.setOrientation(LinearLayout.VERTICAL);
        panel.setPadding(dp(22), dp(16), dp(22), dp(16));
        GradientDrawable pb = new GradientDrawable(GradientDrawable.Orientation.TOP_BOTTOM,
                new int[]{Color.parseColor("#2A3F57"), Color.parseColor("#1A2738")});
        pb.setCornerRadius(dp(24));
        pb.setStroke(dp(1), Color.parseColor("#3E5C7C"));
        panel.setBackground(Wallpaper.active() ? Wallpaper.glass(panel, dp(24), true) : pb);
        panel.setElevation(Wallpaper.active() ? 0 : dp(8)); // a shadow shows through glass as a dark rim
        // a tap opens the whole week with times and places
        panel.setOnClickListener(new View.OnClickListener() {
            public void onClick(View v) {
                startActivity(new Intent(HomeActivity.this, WeekActivity.class));
            }
        });
        fillPanel(WardenFeed.cached(this));

        LinearLayout all = new LinearLayout(this);
        all.setOrientation(wide ? LinearLayout.HORIZONTAL : LinearLayout.VERTICAL);
        // the apps on top: room above them for the parent's corner, so it covers no app
        all.setPadding(dp(16), dp(panelSplit ? 40 : 20), dp(16), dp(16));
        if (!Policy.owner(this)) all.addView(text("Kotivahti ei vielä hallitse laitetta: aja setup-device.sh Macilta.", 16));
        LinearLayout.LayoutParams plp = wide
                ? new LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.MATCH_PARENT, 44)
                : new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, dp(panelH));
        plp.setMargins(dp(8), dp(8), dp(8), dp(12));
        if (tt) {
            // Teksti-TV under the panel
            LinearLayout pair = new LinearLayout(this);
            pair.setOrientation(LinearLayout.VERTICAL);
            pair.addView(panel, wide
                    ? new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, 0, 1)
                    : new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, dp(panelH)));
            LinearLayout.LayoutParams tlp = new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT);
            tlp.setMargins(0, dp(12), 0, 0);
            pair.addView(teletextPanel(true), tlp);
            all.addView(pair, wide ? plp : new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT));
        } else {
            all.addView(panel, plp);
        }
        LinearLayout.LayoutParams glp = wide
                ? new LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.MATCH_PARENT, 56)
                : new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, 0, 1);
        // standing with Teksti-TV: the apps on top, then clock and calendar, Teksti-TV at the bottom
        if (panelSplit) glp.setMargins(0, 0, 0, dp(GAP)); // room between the apps and the clock
        if (panelSplit) all.addView(grid, Policy.owner(this) ? 0 : 1, glp);
        else all.addView(grid, glp);
        return all;
    }

    // --- Teksti-TV under the Warden panel: the front page's headlines ---

    private static final int TT_MAX = 6;
    private static final int GAP = 28; // dp between the apps and the clock panel
    private LinearLayout ttImg; // the headline list; null when not on screen

    private View teletextPanel(boolean wide) {
        LinearLayout box = new LinearLayout(this);
        box.setOrientation(LinearLayout.VERTICAL);
        // the classic look: black, a teletext-style font (Unscii, CC0), a blue title band, coloured rows
        box.setPadding(dp(14), dp(10), dp(14), dp(8));
        GradientDrawable bg = new GradientDrawable();
        bg.setColor(Color.BLACK);
        bg.setCornerRadius(dp(6));
        box.setBackground(bg);
        box.setElevation(dp(8));
        java.util.Calendar now = java.util.Calendar.getInstance();
        TextView head = tt(String.format(java.util.Locale.ROOT, "100 YLE TEKSTI-TV  %02d:%02d",
                now.get(java.util.Calendar.HOUR_OF_DAY), now.get(java.util.Calendar.MINUTE)), 15, Color.WHITE);
        head.setBackgroundColor(Color.parseColor("#0000C8"));
        head.setPadding(dp(8), dp(3), dp(8), dp(3));
        box.addView(head, new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT));
        ttImg = new LinearLayout(this);
        ttImg.setOrientation(LinearLayout.VERTICAL);
        box.addView(ttImg);
        TextView src = tt(Teletext.SOURCE, 11, Color.parseColor("#00C8C8"));
        src.setGravity(Gravity.END);
        box.addView(src, new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT));
        ttShow(false);
        return box;
    }

    private static android.graphics.Typeface teletextFont;

    /** a row in the teletext font */
    private TextView tt(String s, int sp, int color) {
        if (teletextFont == null) {
            try {
                teletextFont = android.graphics.Typeface.createFromAsset(getAssets(), "unscii-16.ttf");
            } catch (Exception e) {
                teletextFont = android.graphics.Typeface.MONOSPACE;
            }
        }
        TextView t = new TextView(this);
        t.setText(s);
        t.setTextSize(sp);
        t.setTextColor(color);
        t.setTypeface(teletextFont);
        t.setGravity(Gravity.START);
        return t;
    }

    /** the front page's headlines, each after its page number as on the real page; a tap opens the news on the whole screen */
    private void ttFill(List<Teletext.Headline> hs) {
        if (ttImg == null) return;
        ttImg.removeAllViews();
        if (hs == null || hs.isEmpty()) {
            // not fetched yet, or the page had no headlines to read: the page itself opens
            TextView t = tt(ttTried ? "Avaa Teksti-TV >" : "Haetaan...", 16, ttTried ? Color.CYAN : Color.WHITE);
            t.setPadding(0, dp(6), 0, dp(6));
            t.setOnClickListener(new View.OnClickListener() {
                public void onClick(View v) {
                    Net.then(HomeActivity.this, new Intent(HomeActivity.this, TeletextActivity.class).putExtra(TeletextActivity.PAGE, 100));
                }
            });
            ttImg.addView(t);
            return;
        }
        for (int i = 0; i < Math.min(TT_MAX, hs.size()); i++) {
            final Teletext.Headline h = hs.get(i);
            // rows in teletext colours: yellow, white, cyan in turn
            TextView t = tt(h.page + " " + h.title, 16, new int[]{Color.YELLOW, Color.WHITE, Color.CYAN}[i % 3]);
            t.setMaxLines(1);
            t.setEllipsize(android.text.TextUtils.TruncateAt.END);
            t.setPadding(0, dp(5), 0, dp(5));
            t.setOnClickListener(new View.OnClickListener() {
                public void onClick(View v) {
                    Net.then(HomeActivity.this, new Intent(HomeActivity.this, TeletextActivity.class).putExtra(TeletextActivity.PAGE, h.page));
                }
            });
            ttImg.addView(t);
        }
    }

    private List<Teletext.Headline> ttLast;
    private boolean ttTried;

    private void ttShow(boolean fetch) {
        if (ttImg == null) return;
        ttFill(ttLast);
        if (!fetch && ttLast != null) return;
        final Context app = getApplicationContext();
        new Thread(new Runnable() {
            public void run() {
                final List<Teletext.Headline> hs = Teletext.headlines(app, 100);
                runOnUiThread(new Runnable() {
                    public void run() {
                        ttTried = true;
                        if (!hs.isEmpty()) ttLast = hs;
                        ttFill(ttLast);
                    }
                });
            }
        }, "kotivahti-teletext").start();
    }

    // --- the Warden panel: clock, weather, today and tomorrow ---

    private LinearLayout panel;
    /** whether the panel was laid out for Warden's data (else just the clock) */
    private boolean panelBig;
    private static final long FEED_EVERY_MS = 5 * 60 * 1000;
    private static final String[] WEEKDAYS = {"sunnuntai", "maanantai", "tiistai", "keskiviikko", "torstai", "perjantai", "lauantai"};

    private final Runnable feed = new Runnable() {
        public void run() {
            final Context app = getApplicationContext();
            new Thread(new Runnable() {
                public void run() {
                    final WardenFeed.Result r = WardenFeed.fetch(app);
                    runOnUiThread(new Runnable() {
                        public void run() {
                            ttShow(true);
                        }
                    });
                    runOnUiThread(new Runnable() {
                        public void run() {
                            if (panel == null) return;
                            if (r.data != null && !panelBig) show(); // linked meanwhile: room for the entries
                            else if (r.data != null) fillPanel(r.data);
                            else if (r.unpaired) fillPanel(null);
                        }
                    });
                }
            }, "kotivahti-warden").start();
            handler.postDelayed(this, FEED_EVERY_MS);
        }
    };

    /** the clock turns each minute */
    private TextView wifiChip;

    /** the lowest brightness the slider gives: the screen never goes dark for a child */
    private static final int MIN_LIGHT = 25;

    /** ☀ and a short slider; moving it turns automatic brightness off and sets the device's level */
    private View brightness() {
        LinearLayout box = new LinearLayout(this);
        box.setGravity(Gravity.CENTER_VERTICAL);
        box.setPadding(dp(10), dp(2), dp(12), dp(2));
        box.setBackground(pill());
        LinearLayout.LayoutParams blp = new LinearLayout.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, dp(48));
        blp.setMargins(dp(8), 0, 0, 0);
        box.setLayoutParams(blp);
        TextView sun = text("☀", 18);
        sun.setPadding(0, 0, dp(4), 0);
        sun.setShadowLayer(dp(2), 0, dp(1), Color.argb(170, 0, 0, 0));
        box.addView(sun);
        android.widget.SeekBar sb = new android.widget.SeekBar(this);
        sb.setMax(255 - MIN_LIGHT);
        // a big round thumb for small fingers, a thicker track
        GradientDrawable th = new GradientDrawable();
        th.setShape(GradientDrawable.OVAL);
        th.setColor(Color.WHITE);
        th.setStroke(dp(2), Color.parseColor("#FFC93C"));
        th.setSize(dp(28), dp(28));
        sb.setThumb(th);
        sb.setProgressTintList(android.content.res.ColorStateList.valueOf(Color.parseColor("#FFC93C")));
        sb.setProgressBackgroundTintList(android.content.res.ColorStateList.valueOf(Color.argb(160, 255, 255, 255)));
        sb.setMinHeight(dp(6));
        sb.setMaxHeight(dp(6));
        int now = 128;
        try { now = Settings.System.getInt(getContentResolver(), Settings.System.SCREEN_BRIGHTNESS); } catch (Exception e) { /* the middle */ }
        sb.setProgress(Math.max(0, now - MIN_LIGHT));
        sb.setOnSeekBarChangeListener(new android.widget.SeekBar.OnSeekBarChangeListener() {
            public void onProgressChanged(android.widget.SeekBar b, int v, boolean user) {
                if (!user) return;
                // this window at once, the device setting for the other apps
                android.view.WindowManager.LayoutParams lp = getWindow().getAttributes();
                lp.screenBrightness = (v + MIN_LIGHT) / 255f;
                getWindow().setAttributes(lp);
            }
            public void onStartTrackingTouch(android.widget.SeekBar b) {}
            public void onStopTrackingTouch(android.widget.SeekBar b) {
                try {
                    android.app.admin.DevicePolicyManager d = Policy.dpm(HomeActivity.this);
                    d.setSystemSetting(Policy.admin(HomeActivity.this), Settings.System.SCREEN_BRIGHTNESS_MODE,
                            String.valueOf(Settings.System.SCREEN_BRIGHTNESS_MODE_MANUAL));
                    d.setSystemSetting(Policy.admin(HomeActivity.this), Settings.System.SCREEN_BRIGHTNESS,
                            String.valueOf(b.getProgress() + MIN_LIGHT));
                    android.view.WindowManager.LayoutParams lp = getWindow().getAttributes();
                    lp.screenBrightness = android.view.WindowManager.LayoutParams.BRIGHTNESS_OVERRIDE_NONE;
                    getWindow().setAttributes(lp); // the device level holds now
                } catch (Exception e) {
                    // not the owner here: the window keeps its own level
                }
            }
        });
        box.addView(sb, new LinearLayout.LayoutParams(dp(170), dp(48)));
        return box;
    }

    /** the dark glass pill behind the network and the brightness */
    private Drawable pill() {
        GradientDrawable g = new GradientDrawable();
        g.setColor(Color.argb(150, 8, 22, 38));
        g.setCornerRadius(dp(24));
        g.setStroke(dp(1), Color.argb(120, 255, 255, 255));
        return g;
    }
    private boolean locTried;

    private void showWifi() {
        if (wifiChip == null) return;
        if (!Net.online(this)) { wifiChip.setText("📶 Ei verkkoa"); return; }
        if (Net.cellular(this)) { wifiChip.setText("📶 Mobiilidata"); return; }
        String ssid = Net.current(this);
        if (ssid.isEmpty() && !locTried) {
            // Android hides the Wi-Fi name while location is off
            locTried = true;
            Net.locationOn(this);
            ssid = Net.current(this);
        }
        wifiChip.setText("📶 " + (ssid.isEmpty() ? "Wi-Fi" : ssid));
    }

    private final Runnable clock = new Runnable() {
        public void run() {
            showWifi();
            if (panel != null) fillPanel(WardenFeed.paired(HomeActivity.this) ? WardenFeed.cached(HomeActivity.this) : null);
            handler.postDelayed(this, 60000 - System.currentTimeMillis() % 60000 + 50);
        }
    };

    private TextView left(String s, int sp, String color) {
        TextView t = text(s, sp);
        t.setGravity(Gravity.START);
        if (color != null) t.setTextColor(Color.parseColor(color));
        return t;
    }

    /** whether the panel puts clock and weather left and the entries right (standing, with Teksti-TV) */
    private boolean panelSplit;

    private void fillPanel(org.json.JSONObject d) {
        panel.setOrientation(LinearLayout.VERTICAL);
        fillPanelRows(d);
        if (!panelSplit || panel.getChildCount() == 0) return;
        // clock and weather on the left, stacked; today and tomorrow on the right
        LinearLayout top = (LinearLayout) panel.getChildAt(0);
        View rest = panel.getChildCount() > 1 ? panel.getChildAt(1) : null;
        panel.removeAllViews();
        panel.setOrientation(LinearLayout.HORIZONTAL);
        top.setOrientation(LinearLayout.VERTICAL);
        top.setGravity(Gravity.START | Gravity.TOP);
        for (int i = 0; i < top.getChildCount(); i++) {
            View c = top.getChildAt(i);
            c.setLayoutParams(new LinearLayout.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT));
            if (c instanceof LinearLayout) {
                LinearLayout l = (LinearLayout) c;
                l.setGravity(Gravity.START);
                l.setPadding(0, dp(8), 0, 0);
                for (int k = 0; k < l.getChildCount(); k++) {
                    if (l.getChildAt(k) instanceof TextView) ((TextView) l.getChildAt(k)).setGravity(Gravity.START);
                }
            }
        }
        panel.addView(top, new LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.MATCH_PARENT, 40));
        if (rest != null) {
            rest.setPadding(dp(14), 0, 0, 0);
            panel.addView(rest, new LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.MATCH_PARENT, 60));
        }
    }

    private void fillPanelRows(org.json.JSONObject d) {
        panel.removeAllViews();
        java.util.Calendar now = java.util.Calendar.getInstance();
        LinearLayout top = new LinearLayout(this);
        top.setGravity(Gravity.CENTER_VERTICAL);
        LinearLayout when = new LinearLayout(this);
        when.setOrientation(LinearLayout.VERTICAL);
        TextView clk = left(String.format(java.util.Locale.ROOT, "%02d:%02d",
                now.get(java.util.Calendar.HOUR_OF_DAY), now.get(java.util.Calendar.MINUTE)), 44, null);
        clk.setTypeface(android.graphics.Typeface.DEFAULT_BOLD);
        // one line always: on a narrow phone the font shrinks instead of the minutes wrapping
        clk.setMaxLines(1);
        clk.setAutoSizeTextTypeUniformWithConfiguration(20, 44, 1, android.util.TypedValue.COMPLEX_UNIT_SP);
        when.addView(clk, new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, dp(56)));
        when.addView(left(WEEKDAYS[now.get(java.util.Calendar.DAY_OF_WEEK) - 1] + " "
                + now.get(java.util.Calendar.DAY_OF_MONTH) + "." + (now.get(java.util.Calendar.MONTH) + 1) + ".", 18, "#B8C7D9"));
        top.addView(when, new LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1));

        org.json.JSONObject wx = d == null ? null : d.optJSONObject("weather");
        if (wx != null && wx.optJSONObject("now") != null) {
            org.json.JSONObject n = wx.optJSONObject("now");
            LinearLayout weather = new LinearLayout(this);
            weather.setOrientation(LinearLayout.VERTICAL);
            weather.setGravity(Gravity.END);
            TextView t = text(WardenFeed.icon(n.optInt("code", -1)) + " " + Math.round(n.optDouble("temp")) + "°", 38);
            t.setGravity(Gravity.END);
            weather.addView(t);
            String sub = wx.optString("place", "");
            org.json.JSONArray wd = wx.optJSONArray("days");
            if (wd != null && wd.length() > 0) {
                org.json.JSONObject td = wd.optJSONObject(0);
                sub += "  ↑" + Math.round(td.optDouble("max")) + "° ↓" + Math.round(td.optDouble("min")) + "°";
            }
            TextView st = text(sub.trim(), 15);
            st.setGravity(Gravity.END);
            st.setTextColor(Color.parseColor("#B8C7D9"));
            weather.addView(st);
            if (wd != null && wd.length() > 1) {
                // tomorrow, smaller
                org.json.JSONObject tm = wd.optJSONObject(1);
                TextView tt = text("huomenna " + WardenFeed.icon(tm.optInt("code", -1)) + " ↑"
                        + Math.round(tm.optDouble("max")) + "° ↓" + Math.round(tm.optDouble("min")) + "°", 17);
                tt.setGravity(Gravity.END);
                tt.setPadding(0, dp(4), 0, 0);
                weather.addView(tt);
            }
            // a tap on the weather opens the hours and the week
            weather.setOnClickListener(new View.OnClickListener() {
                public void onClick(View v) {
                    Net.then(HomeActivity.this, new Intent(HomeActivity.this, WeatherActivity.class));
                }
            });
            weather.addView(left("Sää ›", 14, "#8FC1FF"));
            top.addView(weather);
        }
        panel.addView(top);

        if (d == null) {
            TextView t = left(WardenFeed.paired(this) ? "Warden ei juuri nyt vastaa."
                    : "Perheen kalenteri näkyy tässä, kun Warden on liitetty (vanhemman tila → Liitä Warden).", 16, "#B8C7D9");
            t.setPadding(0, dp(12), 0, 0);
            panel.addView(t);
            return;
        }
        org.json.JSONArray days = d.optJSONArray("days");
        LinearLayout list = new LinearLayout(this);
        list.setOrientation(LinearLayout.VERTICAL);
        for (int i = 0; days != null && i < Math.min(2, days.length()); i++) {
            org.json.JSONObject day = days.optJSONObject(i);
            TextView head = left(i == 0 ? "Tänään" : "Huomenna", 17, "#FFD27A");
            head.setTypeface(android.graphics.Typeface.DEFAULT_BOLD);
            head.setPadding(0, dp(10), 0, dp(2));
            list.addView(head);
            org.json.JSONArray items = day == null ? null : WardenFeed.kidsOnly(day.optJSONArray("items"));
            if (items == null || items.length() == 0) {
                list.addView(left("Ei merkintöjä", 16, "#8FA3B8"));
                continue;
            }
            for (int k = 0; k < items.length(); k++) {
                org.json.JSONObject it = items.optJSONObject(k);
                String time = hhmm(it.optString("start", ""));
                String line = (time.isEmpty() ? "" : time + "  ") + it.optString("title", "");
                String ward = it.optString("ward", "");
                if (!ward.isEmpty()) line += " · " + ward;
                String place = it.optString("place", "");
                if (!place.isEmpty()) line += " 📍 " + place;
                TextView tv = left((it.optBoolean("important") ? "❗ " : "• ") + line, 17, null);
                tv.setMaxLines(1);
                tv.setEllipsize(android.text.TextUtils.TruncateAt.END);
                list.addView(tv);
            }
        }
        list.setOnClickListener(new View.OnClickListener() {
            public void onClick(View v) {
                startActivity(new Intent(HomeActivity.this, WeekActivity.class));
            }
        });
        list.addView(left("Kalenteri ›", 15, "#8FC1FF"));
        ScrollView sv = new ScrollView(this);
        sv.addView(list);
        panel.addView(sv, new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, 0, 1));
    }

    /** Yle's free API keys (developer.yle.fi) for Teksti-TV; empty takes it off */
    /** what the tablet sees on USB right now: devices, drives and their state */
    private void usbStatus() {
        TextView t = text(Photos.usbStatus(this), 18);
        t.setTextIsSelectable(true);
        t.setPadding(dp(20), dp(12), dp(20), dp(12));
        ScrollView sv = new ScrollView(this);
        sv.addView(t);
        final AlertDialog d = new AlertDialog.Builder(this).setTitle("USB-tila").setView(sv)
                .setPositiveButton("Sulje", null)
                .setNeutralButton("Päivitä", null).create();
        d.setOnShowListener(x -> d.getButton(AlertDialog.BUTTON_NEUTRAL).setOnClickListener(v -> t.setText(Photos.usbStatus(this))));
        d.show();
    }

    private void teletextKeys() {
        LinearLayout box = new LinearLayout(this);
        box.setOrientation(LinearLayout.VERTICAL);
        box.setPadding(dp(24), dp(8), dp(24), 0);
        final android.widget.EditText id = new android.widget.EditText(this);
        id.setHint("app_id");
        id.setText(Teletext.appId(this));
        id.setSingleLine(true);
        final android.widget.EditText key = new android.widget.EditText(this);
        key.setHint("app_key");
        key.setSingleLine(true);
        TextView how = text("Ilmaiset avaimet saa Ylen kehittäjäsivulta developer.yle.fi. Tyhjä poistaa Teksti-TV:n aloitussivulta.", 15);
        how.setTextColor(Color.DKGRAY);
        box.addView(how);
        box.addView(id);
        box.addView(key);
        new AlertDialog.Builder(this).setTitle("Teksti-TV").setView(box)
                .setPositiveButton("Tallenna", new android.content.DialogInterface.OnClickListener() {
                    public void onClick(android.content.DialogInterface d, int w) {
                        String k = key.getText().toString();
                        String i = id.getText().toString();
                        if (i.trim().isEmpty()) Teletext.setKeys(HomeActivity.this, "", "");
                        else if (!k.trim().isEmpty()) Teletext.setKeys(HomeActivity.this, i, k);
                        show();
                    }
                })
                .setNegativeButton("Peru", null).show();
    }

    /** a code for Warden (📱 → Kotinäyttö tabletille → Liitä näyttö); closes itself once paired */
    private void pairWarden() {
        final Context app = getApplicationContext();
        final TextView code = text("······", 56);
        code.setTypeface(android.graphics.Typeface.DEFAULT_BOLD);
        code.setTextColor(ACCENT);
        TextView how = text("Avaa Warden puhelimella: 📱 → Kotinäyttö tabletille → Liitä näyttö, ja syötä koodi. Koodi on voimassa 15 minuuttia.", 16);
        how.setTextColor(Color.DKGRAY);
        LinearLayout box = new LinearLayout(this);
        box.setOrientation(LinearLayout.VERTICAL);
        box.setPadding(dp(24), dp(16), dp(24), dp(8));
        box.addView(how);
        box.addView(code);
        final AlertDialog dlg = new AlertDialog.Builder(this).setTitle("Liitä Warden").setView(box)
                .setNegativeButton("Sulje", null).show();
        final long until = System.currentTimeMillis() + 15 * 60 * 1000;
        new Thread(new Runnable() {
            public void run() {
                final String c = WardenFeed.pairCode(app);
                runOnUiThread(new Runnable() {
                    public void run() { code.setText(c != null ? c : "Ei yhteyttä"); }
                });
                if (c == null) return;
                while (dlg.isShowing() && System.currentTimeMillis() < until) {
                    try { Thread.sleep(4000); } catch (InterruptedException e) { return; }
                    final WardenFeed.Result r = WardenFeed.fetch(app);
                    if (r.data != null) {
                        runOnUiThread(new Runnable() {
                            public void run() {
                                dlg.dismiss();
                                android.widget.Toast.makeText(HomeActivity.this, "Warden liitetty", android.widget.Toast.LENGTH_SHORT).show();
                                show();
                            }
                        });
                        return;
                    }
                }
            }
        }, "kotivahti-pair").start();
    }

    /** "2026-12-20T10:30", "10:30:00" or "10:30" → "10:30" */
    static String hhmm(String s) {
        int t = s.indexOf('T');
        if (t >= 0) s = s.substring(t + 1);
        return s.length() >= 5 && s.charAt(2) == ':' ? s.substring(0, 5) : "";
    }

    /** picks columns and tileDp so every tile fits in w × h dp; returns the columns */
    private int layoutTiles(int n, int w, int h) {
        int best = 3, bestSide = 0;
        for (int cols = 2; cols <= 5; cols++) {
            int rows = Math.max(1, (n + cols - 1) / cols);
            int side = Math.min(w / cols - 20, h / rows - 26); // margins and the shadow
            if (side > bestSide) { bestSide = side; best = cols; }
        }
        // never wider than the screen: a narrow phone may go under the 96 dp floor
        tileDp = Math.min(w / best - 20, Math.max(96, Math.min(170, bestSide)));
        return best;
    }

    /** the family screen: calls and messages to the family's numbers */
    private View familyTile() {
        int unread = Contacts.unread(this);
        View t = tileView(getDrawable(R.drawable.family), "Perhe");
        t.setOnClickListener(new View.OnClickListener() {
            public void onClick(View v) {
                startActivity(new Intent(HomeActivity.this, FamilyActivity.class));
            }
        });
        if (unread == 0) return t;
        // new messages: a red dot with the count on the tile's corner
        FrameLayout f = new FrameLayout(this);
        f.setLayoutParams(t.getLayoutParams());
        f.setClipChildren(false);
        t.setLayoutParams(new FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));
        f.addView(t);
        f.addView(Badge.make(this, unread), Badge.params(this, 44));
        return f;
    }

    /** "Omat kuvat": pictures from a camera plugged in by USB */
    private View photosTile() {
        View t = tileView(getDrawable(R.drawable.photos), "Omat kuvat");
        t.setOnClickListener(new View.OnClickListener() {
            public void onClick(View v) {
                startActivity(new Intent(HomeActivity.this, PhotosActivity.class));
            }
        });
        return t;
    }

    /** Helsingin Sanomat in a locked web view (hs.fi and its sign-in only) */
    private View newsTile(int icon, String label, final String url) {
        View t = tileView(getDrawable(icon), label);
        t.setOnClickListener(new View.OnClickListener() {
            public void onClick(View v) {
                Net.then(HomeActivity.this, new Intent(HomeActivity.this, NewsActivity.class).putExtra(NewsActivity.EXTRA_URL, url));
            }
        });
        return t;
    }

    /** apps that show nothing without the network */
    private static final java.util.Set<String> NEEDS_NET = new java.util.HashSet<>(java.util.Arrays.asList("fi.sliqtly.warden"));

    private View tile(final String pkg) {
        PackageManager pm = getPackageManager();
        final Intent launch = pm.getLaunchIntentForPackage(pkg);
        if (launch == null) return null;
        String label;
        Drawable icon;
        try {
            ApplicationInfo ai = pm.getApplicationInfo(pkg, 0);
            label = pm.getApplicationLabel(ai).toString();
            icon = pm.getApplicationIcon(ai);
        } catch (PackageManager.NameNotFoundException e) {
            return null;
        }
        View t = tileView(icon, label);
        t.setOnClickListener(new View.OnClickListener() {
            public void onClick(View v) {
                Intent go = launch.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                if (NEEDS_NET.contains(pkg)) Net.then(HomeActivity.this, go); // Warden is a dark page without the network
                else startActivity(go);
            }
        });
        return t;
    }

    /** a tile's side in dp: all tiles fit on one screen (set in kioskView) */
    private int tileDp = 200;

    /** a raised, glossy button: gradient face, a shine on the upper half, a shadow under it, pressed = pushed in */
    private View tileView(Drawable icon, String label) {
        LinearLayout t = new LinearLayout(this);
        t.setOrientation(LinearLayout.VERTICAL);
        t.setGravity(Gravity.CENTER);
        int pad = tileDp / 10;
        t.setPadding(dp(pad), dp(pad), dp(pad), dp(pad));
        t.setBackground(Wallpaper.active() ? Wallpaper.glass(t, dp(28), false) : buttonFace());
        t.setElevation(dp(10));
        t.setClickable(true);
        t.setOnTouchListener(new View.OnTouchListener() {
            public boolean onTouch(View v, MotionEvent e) {
                if (e.getActionMasked() == MotionEvent.ACTION_DOWN) {
                    v.animate().scaleX(0.94f).scaleY(0.94f).translationZ(-dp(6)).setDuration(80).start();
                } else if (e.getActionMasked() == MotionEvent.ACTION_UP || e.getActionMasked() == MotionEvent.ACTION_CANCEL) {
                    v.animate().scaleX(1f).scaleY(1f).translationZ(0).setDuration(120).start();
                }
                return false; // the click still happens
            }
        });
        ImageView iv = new ImageView(this);
        iv.setImageDrawable(icon);
        iv.setElevation(dp(4)); // the icon floats a little over the face
        // small tiles: a smaller icon, so a two-line label still fits whole
        boolean small = tileDp < 135;
        int side = tileDp * (small ? 42 : 52) / 100;
        t.addView(iv, new LinearLayout.LayoutParams(dp(side), dp(side)));
        TextView tv = text(label, tileDp >= 180 ? 20 : tileDp >= 150 ? 17 : small ? 13 : 15);
        if (Wallpaper.active()) tv.setShadowLayer(dp(3), 0, dp(1), Color.argb(230, 0, 0, 0));
        tv.setMaxLines(2);
        tv.setLineSpacing(0, 0.92f);
        tv.setShadowLayer(dp(3), 0, dp(1), Color.parseColor("#80000000"));
        tv.setPadding(0, dp(small ? 4 : 8), 0, 0);
        // one long word (RangerGames) shrinks to fit on one line instead of breaking in two
        if (!label.trim().contains(" ")) {
            tv.setMaxLines(1);
            int sz = tileDp >= 180 ? 20 : tileDp >= 150 ? 17 : small ? 13 : 15;
            tv.setAutoSizeTextTypeUniformWithConfiguration(9, sz, 1, android.util.TypedValue.COMPLEX_UNIT_SP);
            t.addView(tv, new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT));
        } else {
            t.addView(tv);
        }
        LinearLayout.LayoutParams lp = new LinearLayout.LayoutParams(dp(tileDp), dp(tileDp));
        lp.setMargins(dp(10), dp(10), dp(10), dp(14));
        t.setLayoutParams(lp);
        return t;
    }

    private Drawable buttonFace() {
        float r = dp(28);
        GradientDrawable face = new GradientDrawable(GradientDrawable.Orientation.TOP_BOTTOM,
                new int[]{Color.parseColor("#3A79B4"), TILE, Color.parseColor("#173A5C")});
        face.setCornerRadius(r);
        face.setStroke(dp(2), Color.parseColor("#5C9AD6"));
        GradientDrawable shine = new GradientDrawable(GradientDrawable.Orientation.TOP_BOTTOM,
                new int[]{Color.parseColor("#66FFFFFF"), Color.parseColor("#00FFFFFF")});
        shine.setCornerRadii(new float[]{r, r, r, r, 0, 0, 0, 0});
        android.graphics.drawable.LayerDrawable l = new android.graphics.drawable.LayerDrawable(new Drawable[]{face, shine});
        int in = dp(4);
        l.setLayerInset(1, in, in, in, 0);
        l.setLayerGravity(1, Gravity.TOP | Gravity.FILL_HORIZONTAL);
        l.setLayerHeight(1, dp(tileDp) * 45 / 100);
        return l;
    }

    /** a Settings page (Settings joins the kiosk list first, then the lock lifts) */
    private void openSettings(final String action) {
        final Context app = getApplicationContext();
        new Thread(new Runnable() {
            public void run() {
                Policy.apply(app); // Settings into the kiosk list first
                runOnUiThread(new Runnable() {
                    public void run() {
                        lock(false);
                        try {
                            startActivity(new Intent(action).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK));
                        } catch (Exception e) {
                            try {
                                startActivity(new Intent(Settings.ACTION_SETTINGS).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK));
                            } catch (Exception e2) {
                                android.widget.Toast.makeText(HomeActivity.this, "Asetukset ei auennut: " + e2, android.widget.Toast.LENGTH_LONG).show();
                            }
                        }
                    }
                });
            }
        }, "kotivahti-settings").start();
    }

    private View parentView() {
        LinearLayout col = column();
        String until = DateFormat.getTimeFormat(this).format(new Date(Parent.until(this)));
        col.addView(text("Vanhemman tila, lukittuu klo " + until, 24));
        col.addView(button("Wi-Fi-verkot", new Runnable() {
            public void run() {
                openSettings(Settings.ACTION_WIFI_SETTINGS);
            }
        }));
        col.addView(button("Asetukset", new Runnable() {
            public void run() {
                openSettings(Settings.ACTION_SETTINGS);
            }
        }));
        String credit = Wallpaper.credit(this);
        if (credit != null) {
            TextView cr = text("Taustakuva: " + credit, 13);
            cr.setTextColor(Color.parseColor("#9FB3C8"));
            col.addView(cr);
        }
        col.addView(button(WardenFeed.paired(this) ? "Warden ✓ – liitä uudelleen" : "Liitä Warden", new Runnable() {
            public void run() {
                pairWarden();
            }
        }));
        col.addView(button(Teletext.ready(this) ? "Teksti-TV ✓ (vaihda avain)" : "Teksti-TV-avain", new Runnable() {
            public void run() {
                teletextKeys();
            }
        }));
        col.addView(button("USB-tila (kamera)", new Runnable() {
            public void run() {
                usbStatus();
            }
        }));
        col.addView(button("Perheen numerot", new Runnable() {
            public void run() {
                startActivity(new Intent(HomeActivity.this, FamilyActivity.class).putExtra(FamilyActivity.EDIT, true));
            }
        }));
        col.addView(button("+" + Parent.MINUTES + " min", new Runnable() {
            public void run() {
                Parent.start(HomeActivity.this, Parent.MINUTES);
                show();
            }
        }));
        col.addView(button("Vaihda PIN", new Runnable() {
            public void run() {
                askNewPin(true);
            }
        }));
        col.addView(button("Lukitse nyt", new Runnable() {
            public void run() {
                Parent.end(HomeActivity.this);
                show();
            }
        }));
        if (Policy.owner(this)) {
            col.addView(button("Vapauta laite", new Runnable() {
                public void run() {
                    confirmRelease();
                }
            }));
        }
        ScrollView s = new ScrollView(this);
        s.addView(col);
        return s;
    }

    /** the hidden corner: hold five seconds for the PIN */
    private View corner() {
        View v = new View(this);
        final Runnable held = new Runnable() {
            public void run() {
                if (Parent.active(HomeActivity.this)) return;
                askPin();
            }
        };
        v.setOnTouchListener(new View.OnTouchListener() {
            public boolean onTouch(View view, MotionEvent e) {
                switch (e.getActionMasked()) {
                    case MotionEvent.ACTION_DOWN:
                        handler.postDelayed(held, CORNER_HOLD_MS);
                        return true;
                    case MotionEvent.ACTION_UP:
                    case MotionEvent.ACTION_CANCEL:
                        handler.removeCallbacks(held);
                        return true;
                }
                return true;
            }
        });
        return v;
    }

    // --- dialogs ---

    private void askPin() {
        long wait = Pin.lockedFor(this);
        if (wait > 0) {
            info("Liian monta väärää yritystä. Odota " + (wait / 1000 + 1) + " s.");
            return;
        }
        final EditText in = pinField();
        new AlertDialog.Builder(this)
                .setTitle("Vanhemman PIN")
                .setView(in)
                .setPositiveButton("Avaa", (d, w) -> {
                    if (Pin.check(this, in.getText().toString())) {
                        Parent.start(this, Parent.MINUTES);
                        show();
                    } else {
                        info("Väärä PIN.");
                    }
                })
                .setNegativeButton("Peruuta", null)
                .show();
    }

    /** a new PIN, typed twice; the first one cannot be skipped */
    private void askNewPin(final boolean cancelable) {
        asking = true;
        final EditText first = pinField();
        AlertDialog.Builder b = new AlertDialog.Builder(this)
                .setTitle(cancelable ? "Uusi PIN (4–8 numeroa)" : "Valitse vanhemman PIN (4–8 numeroa)")
                .setView(first)
                .setCancelable(cancelable)
                .setPositiveButton("Seuraava", (d, w) -> {
                    final String pin = first.getText().toString();
                    if (!Pin.valid(pin)) {
                        asking = false;
                        info("PIN on 4–8 numeroa.");
                        return;
                    }
                    final EditText again = pinField();
                    new AlertDialog.Builder(this)
                            .setTitle("Sama PIN uudelleen")
                            .setView(again)
                            .setCancelable(cancelable)
                            .setPositiveButton("Tallenna", (d2, w2) -> {
                                asking = false;
                                if (pin.equals(again.getText().toString())) {
                                    Pin.set(this, pin);
                                    info("PIN tallennettu. Vanhemman tila: pidä oikeaa yläkulmaa 5 sekuntia.");
                                } else {
                                    info("PIN-koodit eivät täsmää.");
                                }
                            })
                            .setOnDismissListener(x -> asking = false)
                            .show();
                });
        if (cancelable) b.setNegativeButton("Peruuta", (d, w) -> asking = false);
        b.show();
    }

    private void confirmRelease() {
        new AlertDialog.Builder(this)
                .setTitle("Vapauta laite?")
                .setMessage("Kioski, rajoitukset ja piilotukset poistuvat, ja Kotivahti lakkaa hallitsemasta laitetta. "
                        + "Takaisin vain Macilta (setup-device.sh).")
                .setPositiveButton("Vapauta", (d, w) -> {
                    Parent.end(this);
                    lock(false);
                    Policy.release(this);
                    show();
                })
                .setNegativeButton("Peruuta", null)
                .show();
    }

    private void info(String msg) {
        new AlertDialog.Builder(this).setMessage(msg)
                .setPositiveButton("OK", null)
                .setOnDismissListener(x -> show())
                .show();
    }

    // --- small helpers ---

    private EditText pinField() {
        EditText e = new EditText(this);
        e.setInputType(InputType.TYPE_CLASS_NUMBER | InputType.TYPE_NUMBER_VARIATION_PASSWORD);
        e.setGravity(Gravity.CENTER);
        e.setTextSize(28);
        return e;
    }

    private LinearLayout column() {
        LinearLayout col = new LinearLayout(this);
        col.setOrientation(LinearLayout.VERTICAL);
        col.setGravity(Gravity.CENTER_HORIZONTAL);
        col.setPadding(dp(24), dp(48), dp(24), dp(24));
        col.setLayoutParams(new ViewGroup.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));
        return col;
    }

    private TextView text(String s, int sp) {
        TextView t = new TextView(this);
        t.setText(s);
        t.setTextColor(INK);
        t.setTextSize(sp);
        t.setGravity(Gravity.CENTER);
        return t;
    }

    private Button button(String label, final Runnable r) {
        Button b = new Button(this);
        b.setText(label);
        b.setTextSize(20);
        b.setAllCaps(false);
        b.setTextColor(INK);
        b.setBackground(rounded(ACCENT));
        LinearLayout.LayoutParams lp = new LinearLayout.LayoutParams(dp(320), dp(64));
        lp.setMargins(0, dp(14), 0, 0);
        b.setLayoutParams(lp);
        b.setOnClickListener(new View.OnClickListener() {
            public void onClick(View v) {
                r.run();
            }
        });
        return b;
    }

    private GradientDrawable rounded(int color) {
        GradientDrawable g = new GradientDrawable();
        g.setColor(color);
        g.setCornerRadius(dp(28));
        return g;
    }

    private int dp(int v) {
        return Math.round(v * getResources().getDisplayMetrics().density);
    }
}
