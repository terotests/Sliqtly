package fi.sliqtly.kotivahti;

import android.app.AlarmManager;
import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;

/** The parent's time: the kiosk open (Settings and all apps) until it ends. */
final class Parent {
    static final int MINUTES = 15;

    private Parent() {}

    static long until(Context c) {
        return Policy.prefs(c).getLong("parentUntil", 0);
    }

    static boolean active(Context c) {
        return until(c) > System.currentTimeMillis();
    }

    static void start(Context c, int minutes) {
        long at = Math.max(System.currentTimeMillis(), until(c)) + minutes * 60000L;
        Policy.prefs(c).edit().putLong("parentUntil", at).apply();
        AlarmManager am = alarm(c);
        // a plain set() may come over ten minutes late; the kiosk must lock on time
        if (android.os.Build.VERSION.SDK_INT < 31 || am.canScheduleExactAlarms()) {
            am.setExactAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, at, relock(c));
        } else {
            am.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, at, relock(c));
        }
        Policy.applyAsync(c, null);
    }

    static void end(Context c) {
        Policy.prefs(c).edit().putLong("parentUntil", 0).apply();
        alarm(c).cancel(relock(c));
        Policy.applyAsync(c, null);
    }

    private static AlarmManager alarm(Context c) {
        return (AlarmManager) c.getSystemService(Context.ALARM_SERVICE);
    }

    private static PendingIntent relock(Context c) {
        return PendingIntent.getBroadcast(c, 0, new Intent(c, Relock.class),
                PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
    }
}
