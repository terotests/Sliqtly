package fi.sliqtly.kotivahti;

import android.app.admin.DeviceAdminReceiver;
import android.content.Context;
import android.content.Intent;

/** The Device Owner's receiver: policies at once when it is made the owner. */
public class Admin extends DeviceAdminReceiver {
    @Override
    public void onEnabled(Context c, Intent i) {
        Policy.applyAsync(c, goAsync());
    }
}
