package fi.sliqtly.kotivahti;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.telecom.TelecomManager;
import android.telephony.TelephonyManager;

/**
 * An incoming call that Calls let through rings in the kiosk, where the
 * notification to answer it is hidden: the call screen is brought up instead.
 */
public class Ring extends BroadcastReceiver {
    @Override
    public void onReceive(Context c, Intent i) {
        if (!TelephonyManager.EXTRA_STATE_RINGING.equals(i.getStringExtra(TelephonyManager.EXTRA_STATE))) return;
        try {
            c.getSystemService(TelecomManager.class).showInCallScreen(false);
        } catch (SecurityException e) {
            // READ_PHONE_STATE not granted yet: granted at the next apply
        }
    }
}
