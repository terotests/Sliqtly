package fi.sliqtly.kotivahti;

import android.app.Activity;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.content.IntentFilter;
import android.graphics.Color;
import android.graphics.drawable.GradientDrawable;
import android.net.ConnectivityManager;
import android.net.Network;
import android.net.NetworkCapabilities;
import android.net.wifi.WifiManager;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.view.Gravity;
import android.view.View;
import android.view.ViewGroup;
import android.widget.Button;
import android.widget.LinearLayout;
import android.widget.ScrollView;
import android.widget.TextView;

import java.util.List;

/**
 * "Ei verkkoyhteyttä": the networks in range, the saved (known) ones first
 * and the strongest of them joined by itself. Once the connection works the
 * tile that was asked for opens. A new network needs its password, so only
 * a parent adds one (parent mode, Settings).
 */
public class NetworkActivity extends Activity {
    static final String NEXT = "next";

    private static final int BG = Color.parseColor("#0F2236");
    private static final int INK = Color.parseColor("#FFF8EF");
    private static final int CARD = Color.parseColor("#24507A");
    private static final int GREEN = Color.parseColor("#2E9E5B");
    private static final int DIM = Color.parseColor("#8FA3B8");

    private final Handler main = new Handler(Looper.getMainLooper());
    private LinearLayout list;
    private TextView status;
    private ConnectivityManager cm;
    private boolean tried; // a saved network was picked once by itself
    private boolean done;

    private final ConnectivityManager.NetworkCallback cb = new ConnectivityManager.NetworkCallback() {
        @Override
        public void onCapabilitiesChanged(Network n, NetworkCapabilities nc) {
            if (nc.hasCapability(NetworkCapabilities.NET_CAPABILITY_VALIDATED)) main.post(NetworkActivity.this::online);
        }
    };

    private final BroadcastReceiver scanned = new BroadcastReceiver() {
        @Override
        public void onReceive(Context c, Intent i) {
            show();
        }
    };

    private final Runnable rescan = new Runnable() {
        public void run() {
            Net.wake(NetworkActivity.this);
            main.postDelayed(this, 8000);
        }
    };

    @Override
    protected void onCreate(Bundle b) {
        super.onCreate(b);
        cm = getSystemService(ConnectivityManager.class);
        LinearLayout col = new LinearLayout(this);
        col.setOrientation(LinearLayout.VERTICAL);
        col.setBackgroundColor(BG);
        col.setPadding(dp(16), dp(20), dp(16), dp(16));
        LinearLayout top = new LinearLayout(this);
        top.setGravity(Gravity.CENTER_VERTICAL);
        Button back = button("← Takaisin", CARD, this::finish);
        back.setPadding(dp(20), 0, dp(20), 0);
        top.addView(back, new LinearLayout.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, dp(64)));
        // the title beside the button, from the left: fits a narrow phone too
        TextView title = text("Verkko", 28, INK);
        title.setGravity(Gravity.START | Gravity.CENTER_VERTICAL);
        title.setSingleLine(true);
        title.setPadding(dp(20), 0, 0, 0);
        top.addView(title, new LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1));
        col.addView(top);
        status = text("Ei verkkoyhteyttä. Etsitään tuttua verkkoa…", 22, INK);
        status.setPadding(dp(8), dp(24), dp(8), dp(16));
        col.addView(status);
        list = new LinearLayout(this);
        list.setOrientation(LinearLayout.VERTICAL);
        ScrollView sv = new ScrollView(this);
        sv.addView(list);
        col.addView(sv, new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, 0, 1));
        TextView note = text("Uuteen verkkoon liittyminen kysyy vanhemman PIN-koodin.", 16, DIM);
        note.setPadding(dp(8), dp(12), dp(8), 0);
        col.addView(note);
        setContentView(col);
    }

    /** opened for a tile (it opens once online) or from home, to pick another network */
    private boolean forTile() {
        return getIntent().getParcelableExtra(NEXT) != null;
    }

    @Override
    protected void onResume() {
        super.onResume();
        if (forTile() && Net.online(this)) {
            online();
            return;
        }
        if (Net.online(this)) {
            String ssid = Net.current(this);
            status.setText(ssid.isEmpty() ? "Verkko toimii." : "Yhdistetty: " + ssid + ". Voit valita toisen verkon.");
            tried = true; // online already: no joining by itself
        }
        registerReceiver(scanned, new IntentFilter(WifiManager.SCAN_RESULTS_AVAILABLE_ACTION));
        if (forTile()) {
            try { cm.registerDefaultNetworkCallback(cb); } catch (Exception e) { /* the scan list still shows */ }
        }
        main.post(rescan);
        show();
        main.postDelayed(() -> {
            if (!done && !Net.online(this) && !anyKnown()) status.setText("Ei verkkoyhteyttä. Lähellä ei ole tuttua verkkoa. Pyydä aikuista yhdistämään laite verkkoon.");
        }, 20000);
    }

    @Override
    protected void onPause() {
        super.onPause();
        main.removeCallbacksAndMessages(null);
        try { unregisterReceiver(scanned); } catch (Exception e) { /* not registered */ }
        try { cm.unregisterNetworkCallback(cb); } catch (Exception e) { /* not registered */ }
    }

    private boolean anyKnown() {
        for (Net.Near n : Net.near(this)) if (n.known) return true;
        return false;
    }

    /** the list again; the strongest saved network joined once by itself */
    private void show() {
        if (done) return;
        List<Net.Near> near = Net.near(this);
        String now = Net.current(this);
        if (!tried && !near.isEmpty() && near.get(0).known) {
            tried = true;
            Net.join(this, near.get(0));
            status.setText("Yhdistetään verkkoon " + near.get(0).ssid + "…");
        }
        list.removeAllViews();
        if (near.isEmpty()) list.addView(text("Wi-Fi-verkkoja ei löydy vielä…", 18, DIM));
        int group = -1;
        for (final Net.Near n : near) {
            if (Net.rank(n) != group) {
                group = Net.rank(n);
                TextView h = text(group == 0 ? "Tutut verkot" : group == 1 ? "Avoimet verkot" : "Muut verkot (salasana)", 16, DIM);
                h.setGravity(Gravity.START);
                h.setPadding(dp(8), dp(14), 0, dp(4));
                list.addView(h);
            }
            LinearLayout row = new LinearLayout(this);
            row.setGravity(Gravity.CENTER_VERTICAL);
            row.setPadding(dp(16), dp(14), dp(16), dp(14));
            GradientDrawable g = new GradientDrawable();
            g.setColor(n.known ? CARD : Color.argb(60, 255, 255, 255));
            g.setCornerRadius(dp(14));
            row.setBackground(g);
            row.addView(text(bars(n.bars), 20, n.known ? INK : DIM), new LinearLayout.LayoutParams(dp(70), ViewGroup.LayoutParams.WRAP_CONTENT));
            TextView name = text((n.open || n.known ? "" : "🔒 ") + n.ssid, 20, n.known ? INK : DIM);
            name.setGravity(Gravity.START | Gravity.CENTER_VERTICAL);
            row.addView(name, new LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1));
            if (n.known) {
                boolean here = n.ssid.equals(now);
                TextView tag = text(here ? "Yhdistetty" : "Tuttu", 16, Color.WHITE);
                tag.setPadding(dp(12), dp(4), dp(12), dp(4));
                GradientDrawable t = new GradientDrawable();
                t.setColor(GREEN);
                t.setCornerRadius(dp(12));
                tag.setBackground(t);
                row.addView(tag);
                row.setOnClickListener(v -> {
                    Net.join(this, n);
                    status.setText("Yhdistetään verkkoon " + n.ssid + "…");
                });
            } else {
                // a new network: the parent's PIN first (a child would join any open network)
                row.setOnClickListener(v -> askPin(() -> addNew(n)));
            }
            LinearLayout.LayoutParams lp = new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT);
            lp.setMargins(0, dp(4), 0, dp(4));
            list.addView(row, lp);
        }
    }

    private void askPin(final Runnable then) {
        final android.widget.EditText in = new android.widget.EditText(this);
        in.setInputType(android.text.InputType.TYPE_CLASS_NUMBER | android.text.InputType.TYPE_NUMBER_VARIATION_PASSWORD);
        in.setHint("PIN");
        new android.app.AlertDialog.Builder(this).setTitle("Uusi verkko: vanhemman PIN").setView(in)
                .setPositiveButton("OK", (d, w) -> {
                    if (Pin.lockedFor(this) <= 0 && Pin.check(this, in.getText().toString())) then.run();
                    else status.setText("Väärä PIN.");
                })
                .setNegativeButton("Peruuta", null).show();
    }

    /** a new network: open joins at once, others ask the password */
    private void addNew(final Net.Near n) {
        if (n.open) {
            status.setText(Net.add(this, n, null) ? "Yhdistetään verkkoon " + n.ssid + "…" : "Verkkoon " + n.ssid + " ei voitu liittyä.");
            return;
        }
        if (n.sae) {
            status.setText(n.ssid + " vaatii WPA3:n: lisää se vanhemman tilassa (Wi-Fi-verkot).");
            return;
        }
        final android.widget.EditText in = new android.widget.EditText(this);
        in.setInputType(android.text.InputType.TYPE_CLASS_TEXT | android.text.InputType.TYPE_TEXT_VARIATION_PASSWORD);
        in.setHint("Salasana");
        new android.app.AlertDialog.Builder(this).setTitle(n.ssid).setView(in)
                .setPositiveButton("Yhdistä", (d, w) -> status.setText(Net.add(this, n, in.getText().toString())
                        ? "Yhdistetään verkkoon " + n.ssid + "…" : "Verkkoon " + n.ssid + " ei voitu liittyä."))
                .setNegativeButton("Peruuta", null).show();
    }

    /** online: the tile asked for opens, this page closes */
    private void online() {
        if (done) return;
        done = true;
        Intent next = getIntent().getParcelableExtra(NEXT);
        if (next != null) {
            try { startActivity(next); } catch (Exception e) { /* the app is gone */ }
        }
        finish();
    }

    private static String bars(int n) {
        return "▂▄▆█".substring(0, Math.max(1, Math.min(4, n)));
    }

    private TextView text(String s, int sp, int color) {
        TextView t = new TextView(this);
        t.setText(s);
        t.setTextColor(color);
        t.setTextSize(sp);
        t.setGravity(Gravity.CENTER);
        return t;
    }

    private Button button(String label, int color, final Runnable r) {
        Button b = new Button(this);
        b.setText(label);
        b.setTextSize(20);
        b.setAllCaps(false);
        b.setTextColor(INK);
        GradientDrawable g = new GradientDrawable();
        g.setColor(color);
        g.setCornerRadius(dp(22));
        b.setBackground(g);
        b.setOnClickListener(v -> r.run());
        return b;
    }

    private int dp(int v) {
        return Math.round(v * getResources().getDisplayMetrics().density);
    }
}
