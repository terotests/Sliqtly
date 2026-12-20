package fi.sliqtly.kotivahti;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;

/**
 * After a restart or an update the policies again (an OTA can bring hidden
 * apps back), and the kiosk's home in front: an update stops the app and
 * may leave the device out of lock task until home starts again.
 */
public class Boot extends BroadcastReceiver {
    @Override
    public void onReceive(Context c, Intent i) {
        Policy.applyAsync(c, goAsync());
        if (Policy.owner(c) && Pin.isSet(c) && !Parent.active(c)) {
            // a Device Owner may start an activity from the background
            c.startActivity(new Intent(c, HomeActivity.class)
                    .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_CLEAR_TOP));
        }
    }
}
