package fi.sliqtly.kotivahti;

import android.app.Activity;
import android.content.Context;
import android.content.Intent;
import android.net.ConnectivityManager;
import android.net.NetworkCapabilities;
import android.net.wifi.ScanResult;
import android.net.wifi.WifiConfiguration;
import android.net.wifi.WifiManager;

import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Map;

/**
 * Tiles that need the network (HS, Lasten uutiset, Warden, Teksti-TV, the
 * weather) open only when the device is online. Without a connection the
 * network page (NetworkActivity) opens instead: Wi-Fi on, the networks in
 * range listed with the saved ones first, the strongest saved one joined (as
 * the Device Owner Kotivahti may), and the tile opened once it works.
 */
final class Net {
    private Net() {}

    static boolean online(Context c) {
        ConnectivityManager cm = c.getSystemService(ConnectivityManager.class);
        if (cm == null) return false;
        NetworkCapabilities nc = cm.getNetworkCapabilities(cm.getActiveNetwork());
        return nc != null && nc.hasCapability(NetworkCapabilities.NET_CAPABILITY_INTERNET)
                && nc.hasCapability(NetworkCapabilities.NET_CAPABILITY_VALIDATED);
    }

    /** true when the internet goes over mobile data */
    static boolean cellular(Context c) {
        ConnectivityManager cm = c.getSystemService(ConnectivityManager.class);
        NetworkCapabilities nc = cm == null ? null : cm.getNetworkCapabilities(cm.getActiveNetwork());
        return nc != null && nc.hasTransport(NetworkCapabilities.TRANSPORT_CELLULAR);
    }

    /** opens next now when online, otherwise the network page, which opens it once online */
    static void then(Activity a, Intent next) {
        if (online(a)) a.startActivity(next);
        else a.startActivity(new Intent(a, NetworkActivity.class).putExtra(NetworkActivity.NEXT, next));
    }

    /** a network in range: its name, the best signal (0-4) and whether it is saved */
    static final class Near {
        final String ssid;
        final int bars;
        final boolean known;
        final int id; // the saved network's id, or -1
        final boolean open; // no password
        final boolean sae; // WPA3 only
        Near(String ssid, int bars, boolean known, int id, boolean open, boolean sae) {
            this.ssid = ssid; this.bars = bars; this.known = known; this.id = id; this.open = open; this.sae = sae;
        }
    }

    static WifiManager wifi(Context c) {
        return c.getApplicationContext().getSystemService(WifiManager.class);
    }

    /** Wi-Fi on (allowed for the Device Owner) and a fresh scan asked */
    @SuppressWarnings("deprecation")
    static void wake(Context c) {
        WifiManager wm = wifi(c);
        if (wm == null) return;
        locationOn(c);
        try {
            if (!wm.isWifiEnabled()) wm.setWifiEnabled(true);
            wm.startScan();
        } catch (SecurityException e) {
            // not the owner: Android's own Wi-Fi settings are the way
        }
    }

    /**
     * Android shows Wi-Fi scan results to apps only while location is on;
     * the Device Owner may turn it on (DevicePolicyManager.setLocationEnabled, Android 11+)
     */
    static void locationOn(Context c) {
        try {
            android.location.LocationManager lm = c.getSystemService(android.location.LocationManager.class);
            if (lm != null && lm.isLocationEnabled()) return;
            android.app.admin.DevicePolicyManager d = Policy.dpm(c);
            d.getClass().getMethod("setLocationEnabled", android.content.ComponentName.class, boolean.class)
                    .invoke(d, Policy.admin(c), true);
        } catch (Exception e) {
            // Android 10 or not the owner: the saved networks still join by themselves
        }
    }

    /** the networks in range: saved ones first, then by signal */
    @SuppressWarnings("deprecation")
    static List<Near> near(Context c) {
        List<Near> out = new ArrayList<>();
        WifiManager wm = wifi(c);
        if (wm == null) return out;
        try {
            Map<String, Integer> saved = new HashMap<>();
            List<WifiConfiguration> conf = wm.getConfiguredNetworks();
            if (conf != null) for (WifiConfiguration w : conf)
                if (w.SSID != null) saved.put(w.SSID.replace("\"", ""), w.networkId);
            Map<String, ScanResult> best = new HashMap<>();
            List<ScanResult> scan = wm.getScanResults();
            if (scan != null) for (ScanResult r : scan) {
                if (r.SSID == null || r.SSID.isEmpty()) continue;
                ScanResult was = best.get(r.SSID);
                if (was == null || r.level > was.level) best.put(r.SSID, r);
            }
            for (Map.Entry<String, ScanResult> e : best.entrySet()) {
                Integer id = saved.get(e.getKey());
                String cap = e.getValue().capabilities == null ? "" : e.getValue().capabilities;
                boolean open = !cap.contains("WPA") && !cap.contains("WEP") && !cap.contains("SAE") && !cap.contains("EAP") && !cap.contains("OWE");
                boolean sae = cap.contains("SAE") && !cap.contains("PSK");
                out.add(new Near(e.getKey(), WifiManager.calculateSignalLevel(e.getValue().level, 5), id != null, id == null ? -1 : id, open, sae));
            }
        } catch (SecurityException e) {
            return out;
        }
        // saved ones first, then open ones, then the rest; strongest first in each
        out.sort((a, b) -> rank(a) != rank(b) ? Integer.compare(rank(a), rank(b)) : Integer.compare(b.bars, a.bars));
        return out;
    }

    static int rank(Near n) {
        return n.known ? 0 : n.open ? 1 : 2;
    }

    /** saves a new network (open, or with its password) and joins it; false if Android refused */
    @SuppressWarnings("deprecation")
    static boolean add(Context c, Near n, String password) {
        WifiManager wm = wifi(c);
        if (wm == null || n.sae) return false; // WPA3-only: Settings handles those
        try {
            WifiConfiguration w = new WifiConfiguration();
            w.SSID = "\"" + n.ssid + "\"";
            if (n.open) {
                w.allowedKeyManagement.set(WifiConfiguration.KeyMgmt.NONE);
            } else {
                w.preSharedKey = "\"" + password + "\"";
                w.allowedKeyManagement.set(WifiConfiguration.KeyMgmt.WPA_PSK);
            }
            int id = wm.addNetwork(w);
            return id >= 0 && wm.enableNetwork(id, true);
        } catch (SecurityException e) {
            return false;
        }
    }

    /** joins a saved network */
    @SuppressWarnings("deprecation")
    static boolean join(Context c, Near n) {
        WifiManager wm = wifi(c);
        if (wm == null || n.id < 0) return false;
        try {
            return wm.enableNetwork(n.id, true);
        } catch (SecurityException e) {
            return false;
        }
    }

    /** the network now joined (Wi-Fi), or "" */
    @SuppressWarnings("deprecation")
    static String current(Context c) {
        WifiManager wm = wifi(c);
        try {
            String s = wm == null || wm.getConnectionInfo() == null ? "" : wm.getConnectionInfo().getSSID();
            return s == null || s.contains("unknown ssid") ? "" : s.replace("\"", "");
        } catch (SecurityException e) {
            return "";
        }
    }
}
