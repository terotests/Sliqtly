package fi.sliqtly.kotivahti;

import android.Manifest;
import android.app.admin.DevicePolicyManager;
import android.app.admin.SystemUpdatePolicy;
import android.content.BroadcastReceiver;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.content.IntentFilter;
import android.content.SharedPreferences;
import android.app.role.RoleManager;
import android.os.UserManager;
import android.telecom.TelecomManager;
import android.util.Log;

import java.util.ArrayList;
import java.util.Arrays;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Set;

/**
 * What Kotivahti does as the device's owner: the kiosk's apps, the user
 * restrictions, the hidden apps and the family DNS. apply() is safe to run
 * again at any time; release() undoes all of it and gives the device back.
 */
final class Policy {
    static final String TAG = "Kotivahti";

    /** the kiosk's tiles, in order */
    static final String[] ALLOWED = {"fi.rangergames", "fi.rangergames.solarpilot", "fi.rangergames.deepdiver", "fi.sliqtly.warden", "fi.sliqtly.kuvaalbumi",
            // Yle's children's apps and Ekapeli: a tile once installed (from Play in parent mode)
            "com.yle.lastenareena", "air.fi.yle.pikkukakkonen", "fi.yle.p2eskari", "fi.ekapeli.EkapeliAlku"};

    /** shown only in the parent's time */
    static final String[] PARENT_APPS = {"com.android.vending"};

    /** hidden on every device; more per device with the CONFIG broadcast (hide=...) */
    static final String[] HIDDEN = {
        // calls and messages
        "com.samsung.android.dialer", "com.google.android.dialer",
        "com.samsung.android.messaging", "com.google.android.apps.messaging",
        // browsers and search (they open any web page)
        "com.sec.android.app.sbrowser", "com.android.chrome",
        "com.google.android.googlequicksearchbox", "org.mozilla.firefox",
        // stores
        "com.android.vending", "com.sec.android.app.samsungapps",
        // video
        "com.google.android.youtube", "com.google.android.apps.youtube.music",
        "com.samsung.android.tvplus",
        // Samsung Kids would be a second kiosk
        "com.sec.android.app.kidshome", "com.samsung.android.kidsinstaller",
    };

    /** the restrictions that hold also in the parent's mode; calls and SMS: see apply() */
    static final String[] RESTRICTIONS = {
        UserManager.DISALLOW_INSTALL_UNKNOWN_SOURCES,
        UserManager.DISALLOW_FACTORY_RESET,
        UserManager.DISALLOW_SAFE_BOOT,
        UserManager.DISALLOW_ADD_USER,
    };

    static final String DNS = "family.cloudflare-dns.com";

    private Policy() {}

    static SharedPreferences prefs(Context c) {
        return c.getSharedPreferences("kotivahti", Context.MODE_PRIVATE);
    }

    static ComponentName admin(Context c) {
        return new ComponentName(c, Admin.class);
    }

    static DevicePolicyManager dpm(Context c) {
        return (DevicePolicyManager) c.getSystemService(Context.DEVICE_POLICY_SERVICE);
    }

    static boolean owner(Context c) {
        return dpm(c).isDeviceOwnerApp(c.getPackageName());
    }

    static List<String> list(String s) {
        List<String> out = new ArrayList<>();
        if (s == null) return out;
        for (String p : s.split(",")) {
            p = p.trim();
            if (!p.isEmpty()) out.add(p);
        }
        return out;
    }

    static String join(Iterable<String> l) {
        StringBuilder b = new StringBuilder();
        for (String s : l) {
            if (b.length() > 0) b.append(',');
            b.append(s);
        }
        return b.toString();
    }

    /** the kiosk's apps: the device's own list (allow=...) or the default */
    static List<String> allowed(Context c) {
        List<String> l = list(prefs(c).getString("allow", null));
        return l.isEmpty() ? Arrays.asList(ALLOWED) : l;
    }

    static Set<String> hidden(Context c) {
        Set<String> s = new LinkedHashSet<>(Arrays.asList(HIDDEN));
        s.addAll(list(prefs(c).getString("hide", null)));
        s.removeAll(list(prefs(c).getString("unhide", null)));
        s.removeAll(allowed(c));
        String dialer = dialer(c);
        if (calls(c) && dialer != null) s.remove(dialer);
        return s;
    }

    /** the system's phone app: it shows the call screen, so it must run in the kiosk while calls are on */
    static String dialer(Context c) {
        TelecomManager tm = (TelecomManager) c.getSystemService(Context.TELECOM_SERVICE);
        return tm == null ? null : tm.getSystemDialerPackage();
    }

    /**
     * Calls are on when a family number may call and every outgoing call is
     * checked by Redirect (its role is given from the Mac); otherwise
     * DISALLOW_OUTGOING_CALLS blocks them all.
     */
    static boolean calls(Context c) {
        RoleManager rm = (RoleManager) c.getSystemService(Context.ROLE_SERVICE);
        return Contacts.anyCall(c) && rm != null && rm.isRoleHeld(RoleManager.ROLE_CALL_REDIRECTION);
    }

    /** apply() off the main thread: the DNS check may use the network */
    static void applyAsync(final Context c, final BroadcastReceiver.PendingResult done) {
        final Context app = c.getApplicationContext();
        new Thread(new Runnable() {
            public void run() {
                try {
                    apply(app);
                } finally {
                    if (done != null) done.finish();
                }
            }
        }, "kotivahti-apply").start();
    }

    static synchronized void apply(Context c) {
        if (!owner(c)) return;
        DevicePolicyManager d = dpm(c);
        ComponentName a = admin(c);

        for (String r : RESTRICTIONS) d.addUserRestriction(a, r);
        boolean calls = calls(c);
        restrict(d, a, UserManager.DISALLOW_OUTGOING_CALLS, !calls);
        restrict(d, a, UserManager.DISALLOW_SMS, !Contacts.anySms(c));
        // the family screen calls and texts by itself
        for (String p : new String[]{Manifest.permission.CALL_PHONE, Manifest.permission.SEND_SMS,
                Manifest.permission.RECEIVE_SMS, Manifest.permission.READ_PHONE_STATE}) {
            d.setPermissionGrantState(a, c.getPackageName(), p, DevicePolicyManager.PERMISSION_GRANT_STATE_GRANTED);
        }

        List<String> kiosk = new ArrayList<>();
        kiosk.add(c.getPackageName());
        kiosk.addAll(allowed(c));
        String dialer = dialer(c);
        if (calls && dialer != null) kiosk.add(dialer);
        // Samsung's call screen is its own package
        if (calls) kiosk.add("com.samsung.android.incallui");
        // the parent's time: Settings opens even if the kiosk lock could not be lifted
        // (a lock started by another task of ours, e.g. after an update, cannot be stopped from here)
        if (Parent.active(c)) {
            kiosk.add("com.android.settings");
            kiosk.add("com.android.bluetooth");
            kiosk.addAll(Arrays.asList(PARENT_APPS));
            kiosk.add("com.google.android.gms"); // Google sign-in for Play
            kiosk.add("com.google.android.gsf");
        }
        d.setLockTaskPackages(a, kiosk.toArray(new String[0]));
        // home and the power menu work; notifications and recent apps do not
        d.setLockTaskFeatures(a, DevicePolicyManager.LOCK_TASK_FEATURE_HOME
                | DevicePolicyManager.LOCK_TASK_FEATURE_GLOBAL_ACTIONS
                | DevicePolicyManager.LOCK_TASK_FEATURE_SYSTEM_INFO);

        IntentFilter home = new IntentFilter(Intent.ACTION_MAIN);
        home.addCategory(Intent.CATEGORY_HOME);
        home.addCategory(Intent.CATEGORY_DEFAULT);
        d.addPersistentPreferredActivity(a, home, new ComponentName(c, HomeActivity.class));

        for (String p : hidden(c)) hide(d, a, p, true);
        for (String p : list(prefs(c).getString("unhide", null))) hide(d, a, p, false);
        for (String p : allowed(c)) hide(d, a, p, false);
        if (calls && dialer != null) hide(d, a, dialer, false);
        // the parent's time: Play opens (for installing the allowed apps), hidden again after
        boolean parent = Parent.active(c);
        for (String p : PARENT_APPS) hide(d, a, p, !parent);

        // RangerGames plays two-player games over Bluetooth (rg.net): the
        // permission dialogs may not show in the kiosk, so they are given here
        for (String p : new String[]{Manifest.permission.BLUETOOTH_SCAN, Manifest.permission.BLUETOOTH_CONNECT,
                Manifest.permission.BLUETOOTH_ADVERTISE}) {
            try {
                d.setPermissionGrantState(a, "fi.rangergames", p, DevicePolicyManager.PERMISSION_GRANT_STATE_GRANTED);
            } catch (Exception e) {
                // not installed, or Android 11 and older (no such permissions)
            }
        }

        // Warden shows the nearest stops by the device's rough place
        try {
            d.setPermissionGrantState(a, "fi.sliqtly.warden", Manifest.permission.ACCESS_COARSE_LOCATION,
                    DevicePolicyManager.PERMISSION_GRANT_STATE_GRANTED);
        } catch (Exception e) {
            // Warden not installed yet: granted at the next apply
        }

        String dns = prefs(c).getString("dns", DNS);
        try {
            if (dns.isEmpty()) d.setGlobalPrivateDnsModeOpportunistic(a);
            else {
                int r = d.setGlobalPrivateDnsModeSpecifiedHost(a, dns);
                if (r != DevicePolicyManager.PRIVATE_DNS_SET_NO_ERROR) Log.w(TAG, "private DNS " + dns + ": " + r);
            }
        } catch (Exception e) {
            Log.w(TAG, "private DNS", e);
        }

        // system updates at night, 2–5
        d.setSystemUpdatePolicy(a, SystemUpdatePolicy.createWindowedInstallPolicy(120, 300));
    }

    private static void restrict(DevicePolicyManager d, ComponentName a, String r, boolean on) {
        if (on) d.addUserRestriction(a, r);
        else d.clearUserRestriction(a, r);
    }

    private static void hide(DevicePolicyManager d, ComponentName a, String p, boolean on) {
        try {
            d.setApplicationHidden(a, p, on);
        } catch (Exception e) {
            // not on this device
        }
    }

    /** gives the device back: everything apply() did is undone, then Kotivahti stops being the owner */
    static synchronized void release(Context c) {
        if (!owner(c)) return;
        DevicePolicyManager d = dpm(c);
        ComponentName a = admin(c);
        for (String r : RESTRICTIONS) d.clearUserRestriction(a, r);
        d.clearUserRestriction(a, UserManager.DISALLOW_OUTGOING_CALLS);
        d.clearUserRestriction(a, UserManager.DISALLOW_SMS);
        for (String p : HIDDEN) hide(d, a, p, false);
        for (String p : hidden(c)) hide(d, a, p, false);
        d.setLockTaskPackages(a, new String[0]);
        d.clearPackagePersistentPreferredActivities(a, c.getPackageName());
        try {
            d.setGlobalPrivateDnsModeOpportunistic(a);
        } catch (Exception e) {
            Log.w(TAG, "private DNS", e);
        }
        d.setSystemUpdatePolicy(a, null);
        d.clearDeviceOwnerApp(c.getPackageName());
    }
}
