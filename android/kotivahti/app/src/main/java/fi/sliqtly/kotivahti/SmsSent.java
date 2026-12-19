package fi.sliqtly.kotivahti;

import android.app.Activity;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;

/** The result of a sent text: a failure is marked on the message. */
public class SmsSent extends BroadcastReceiver {
    @Override
    public void onReceive(Context c, Intent i) {
        if (getResultCode() == Activity.RESULT_OK) return;
        Contacts.markFailed(c, i.getStringExtra("id"), i.getLongExtra("time", 0));
        c.sendBroadcast(new Intent(FamilyActivity.CHANGED).setPackage(c.getPackageName()));
    }
}
