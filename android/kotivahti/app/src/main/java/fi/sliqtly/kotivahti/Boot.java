package fi.sliqtly.kotivahti;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;

/** After a restart or an update the policies again: an OTA can bring hidden apps back. */
public class Boot extends BroadcastReceiver {
    @Override
    public void onReceive(Context c, Intent i) {
        Policy.applyAsync(c, goAsync());
    }
}
