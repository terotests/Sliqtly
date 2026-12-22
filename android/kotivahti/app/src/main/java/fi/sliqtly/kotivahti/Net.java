package fi.sliqtly.kotivahti;

import android.app.Activity;
import android.app.AlertDialog;
import android.content.Context;
import android.graphics.Color;
import android.net.ConnectivityManager;
import android.net.Network;
import android.net.NetworkCapabilities;
import android.net.wifi.ScanResult;
import android.net.wifi.WifiConfiguration;
import android.net.wifi.WifiManager;
import android.os.Handler;
import android.os.Looper;
import android.view.Gravity;
import android.widget.TextView;

import java.util.List;

/**
 * Tiles that need the network (HS, Lasten uutiset, Warden, Teksti-TV, the
 * weather) open only when the tablet is online. Without a connection the
 * tablet turns Wi-Fi on and joins a saved network that is in range (as the
 * Device Owner it may), and says so plainly instead of opening a dark or
 * empty screen.
 */
final class Net {
    private Net() {}

    private static final long WAIT_MS = 20000;

    static boolean online(Context c) {
        ConnectivityManager cm = c.getSystemService(ConnectivityManager.class);
        if (cm == null) return false;
        NetworkCapabilities nc = cm.getNetworkCapabilities(cm.getActiveNetwork());
        return nc != null && nc.hasCapability(NetworkCapabilities.NET_CAPABILITY_INTERNET)
                && nc.hasCapability(NetworkCapabilities.NET_CAPABILITY_VALIDATED);
    }

    /** runs go at once when online; otherwise looks for a known network first */
    static void then(final Activity a, final Runnable go) {
        if (online(a)) {
            go.run();
            return;
        }
        final Handler main = new Handler(Looper.getMainLooper());
        final TextView msg = new TextView(a);
        msg.setTextSize(20);
        msg.setTextColor(Color.parseColor("#1B2B3C"));
        msg.setGravity(Gravity.CENTER);
        msg.setPadding(48, 48, 48, 24);
        msg.setText("Ei verkkoyhteyttä.\nEtsitään tuttua verkkoa…");
        final AlertDialog d = new AlertDialog.Builder(a).setTitle("Verkko").setView(msg)
                .setNegativeButton("Takaisin", null).create();
        final ConnectivityManager cm = a.getSystemService(ConnectivityManager.class);
        final boolean[] done = {false};
        final ConnectivityManager.NetworkCallback cb = new ConnectivityManager.NetworkCallback() {
            @Override
            public void onCapabilitiesChanged(Network n, NetworkCapabilities nc) {
                if (!nc.hasCapability(NetworkCapabilities.NET_CAPABILITY_VALIDATED)) return;
                main.post(() -> {
                    if (done[0]) return;
                    done[0] = true;
                    d.dismiss();
                    if (!a.isFinishing()) go.run();
                });
            }
        };
        final Runnable giveUp = () -> {
            if (done[0]) return;
            msg.setText("Ei verkkoyhteyttä.\nLähellä ei ole tuttua verkkoa. Pyydä aikuista yhdistämään tabletti verkkoon.");
        };
        d.setOnDismissListener(x -> {
            done[0] = true;
            main.removeCallbacks(giveUp);
            try { cm.unregisterNetworkCallback(cb); } catch (Exception e) { /* not registered */ }
        });
        d.show();
        try { cm.registerDefaultNetworkCallback(cb); } catch (Exception e) { /* no callback: the timeout tells */ }
        join(a);
        main.postDelayed(() -> join(a), 6000); // the scan has results by now
        main.postDelayed(giveUp, WAIT_MS);
    }

    /** Wi-Fi on, and a saved network that is in range picked (Android also joins one by itself) */
    @SuppressWarnings("deprecation")
    private static void join(Context c) {
        WifiManager wm = c.getApplicationContext().getSystemService(WifiManager.class);
        if (wm == null) return;
        try {
            if (!wm.isWifiEnabled()) wm.setWifiEnabled(true); // allowed for the Device Owner
            wm.startScan();
            List<ScanResult> near = wm.getScanResults();
            List<WifiConfiguration> saved = wm.getConfiguredNetworks();
            if (near == null || saved == null) return;
            WifiConfiguration best = null;
            int level = Integer.MIN_VALUE;
            for (WifiConfiguration w : saved) {
                String ssid = w.SSID == null ? "" : w.SSID.replace("\"", "");
                for (ScanResult r : near) {
                    if (ssid.equals(r.SSID) && r.level > level) {
                        best = w;
                        level = r.level;
                    }
                }
            }
            if (best != null) wm.enableNetwork(best.networkId, true);
        } catch (SecurityException e) {
            // no location permission yet: Android's own auto-join still works once Wi-Fi is on
        }
    }
}
