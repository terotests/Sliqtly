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
        show();
    }

    @Override
    protected void onPause() {
        super.onPause();
        unregisterReceiver(changed);
        unregisterReceiver(mounted);
    }

    @Override
    public void onBackPressed() {
        // home has no back
    }

    private void show() {
        boolean parent = Parent.active(this);
        lock(!parent && Pin.isSet(this));
        root.removeAllViews();
        root.addView(parent ? parentView() : kioskView());
        root.addView(corner(), new FrameLayout.LayoutParams(dp(96), dp(96), Gravity.TOP | Gravity.END));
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
        LinearLayout col = column();
        col.setGravity(Gravity.CENTER);
        if (!Policy.owner(this)) {
            col.addView(text("Kotivahti ei vielä hallitse laitetta: aja setup-device.sh Macilta.", 16));
        }
        int count = (Contacts.all(this).isEmpty() ? 0 : 1) + 3 + Policy.allowed(this).size();
        layoutTiles(count); // tileDp before the tiles are made
        List<View> tiles = new ArrayList<>();
        if (!Contacts.all(this).isEmpty()) tiles.add(familyTile());
        tiles.add(photosTile());
        tiles.add(newsTile(R.drawable.kidsnews, "Lasten uutiset", NewsActivity.KIDS));
        tiles.add(newsTile(R.drawable.news, "Helsingin Sanomat", NewsActivity.START));
        for (String p : Policy.allowed(this)) {
            View t = tile(p);
            if (t != null) tiles.add(t);
        }
        int per = layoutTiles(tiles.size());
        LinearLayout row = null;
        for (int i = 0; i < tiles.size(); i++) {
            if (i % per == 0) {
                row = new LinearLayout(this);
                row.setGravity(Gravity.CENTER);
                col.addView(row);
            }
            row.addView(tiles.get(i));
        }
        ScrollView s = new ScrollView(this);
        s.setFillViewport(true);
        s.addView(col);
        return s;
    }

    /** picks columns and tileDp so every tile fits without scrolling; returns the columns */
    private int layoutTiles(int n) {
        android.content.res.Configuration c = getResources().getConfiguration();
        int w = c.screenWidthDp, h = c.screenHeightDp - 24;
        int best = 3, bestSide = 0;
        for (int cols = 2; cols <= 5; cols++) {
            int rows = Math.max(1, (n + cols - 1) / cols);
            int side = Math.min(w / cols - 20, h / rows - 24);
            if (side > bestSide) { bestSide = side; best = cols; }
        }
        tileDp = Math.max(110, Math.min(200, bestSide));
        return best;
    }

    /** the family screen: calls and messages to the family's numbers */
    private View familyTile() {
        int unread = Contacts.unread(this);
        View t = tileView(getDrawable(R.drawable.family), unread > 0 ? "Perhe (" + unread + ")" : "Perhe");
        t.setOnClickListener(new View.OnClickListener() {
            public void onClick(View v) {
                startActivity(new Intent(HomeActivity.this, FamilyActivity.class));
            }
        });
        return t;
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
                startActivity(new Intent(HomeActivity.this, NewsActivity.class).putExtra(NewsActivity.EXTRA_URL, url));
            }
        });
        return t;
    }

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
                startActivity(launch.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK));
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
        t.setBackground(buttonFace());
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
        int side = tileDp * 52 / 100;
        t.addView(iv, new LinearLayout.LayoutParams(dp(side), dp(side)));
        TextView tv = text(label, tileDp >= 180 ? 20 : 17);
        tv.setMaxLines(2);
        tv.setShadowLayer(dp(3), 0, dp(1), Color.parseColor("#80000000"));
        tv.setPadding(0, dp(8), 0, 0);
        t.addView(tv);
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

    private View parentView() {
        LinearLayout col = column();
        String until = DateFormat.getTimeFormat(this).format(new Date(Parent.until(this)));
        col.addView(text("Vanhemman tila, lukittuu klo " + until, 24));
        col.addView(button("Asetukset", new Runnable() {
            public void run() {
                final Context app = getApplicationContext();
                new Thread(new Runnable() {
                    public void run() {
                        Policy.apply(app); // Settings into the kiosk list first
                        runOnUiThread(new Runnable() {
                            public void run() {
                                lock(false);
                                try {
                                    startActivity(new Intent(Settings.ACTION_SETTINGS).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK));
                                } catch (Exception e) {
                                    android.widget.Toast.makeText(HomeActivity.this, "Asetukset ei auennut: " + e, android.widget.Toast.LENGTH_LONG).show();
                                }
                            }
                        });
                    }
                }, "kotivahti-settings").start();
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
        for (String p : Policy.allowed(this)) {
            View t = tile(p);
            if (t != null) col.addView(t);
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
