package fi.sliqtly.kotivahti;

import android.content.Context;
import android.content.SharedPreferences;
import android.util.Base64;

import java.security.SecureRandom;
import java.security.spec.KeySpec;

import javax.crypto.SecretKeyFactory;
import javax.crypto.spec.PBEKeySpec;

/**
 * The parent's PIN, kept as a salted PBKDF2 hash. Five wrong tries lock it
 * for a minute, each further try for another minute. A forgotten PIN is set
 * again from the Mac (CONFIG broadcast, pin=...).
 */
final class Pin {
    private static final int ROUNDS = 20000;

    private Pin() {}

    static boolean isSet(Context c) {
        return Policy.prefs(c).contains("pinHash");
    }

    static boolean valid(String pin) {
        return pin != null && pin.matches("[0-9]{4,8}");
    }

    static void set(Context c, String pin) {
        byte[] salt = new byte[16];
        new SecureRandom().nextBytes(salt);
        Policy.prefs(c).edit()
                .putString("pinSalt", Base64.encodeToString(salt, Base64.NO_WRAP))
                .putString("pinHash", hash(pin, salt))
                .putInt("pinFails", 0)
                .putLong("pinLockedUntil", 0)
                .apply();
    }

    /** milliseconds until the next try is allowed */
    static long lockedFor(Context c) {
        return Math.max(0, Policy.prefs(c).getLong("pinLockedUntil", 0) - System.currentTimeMillis());
    }

    static boolean check(Context c, String pin) {
        SharedPreferences p = Policy.prefs(c);
        if (!isSet(c) || lockedFor(c) > 0 || pin == null) return false;
        byte[] salt = Base64.decode(p.getString("pinSalt", ""), Base64.NO_WRAP);
        boolean ok = hash(pin, salt).equals(p.getString("pinHash", ""));
        int fails = ok ? 0 : p.getInt("pinFails", 0) + 1;
        SharedPreferences.Editor e = p.edit().putInt("pinFails", fails);
        if (fails >= 5) e.putLong("pinLockedUntil", System.currentTimeMillis() + 60000L * (fails - 4));
        e.apply();
        return ok;
    }

    private static String hash(String pin, byte[] salt) {
        try {
            KeySpec spec = new PBEKeySpec(pin.toCharArray(), salt, ROUNDS, 256);
            byte[] h = SecretKeyFactory.getInstance("PBKDF2WithHmacSHA256").generateSecret(spec).getEncoded();
            return Base64.encodeToString(h, Base64.NO_WRAP);
        } catch (Exception e) {
            throw new IllegalStateException(e);
        }
    }
}
