package fi.sliqtly.kotivahti;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;

/** The parent's time is over: home again, which locks the kiosk. */
public class Relock extends BroadcastReceiver {
    @Override
    public void onReceive(Context c, Intent i) {
        if (Parent.active(c)) return; // extended meanwhile
        Parent.end(c);
        // a Device Owner may start an activity from the background
        c.startActivity(new Intent(c, HomeActivity.class)
                .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_CLEAR_TOP));
    }
}
