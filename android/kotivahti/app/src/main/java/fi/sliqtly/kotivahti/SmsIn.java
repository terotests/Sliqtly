package fi.sliqtly.kotivahti;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.media.RingtoneManager;
import android.provider.Telephony;
import android.telephony.SmsMessage;

/**
 * Text messages from the family's numbers are kept for the child's family
 * screen, with the notification sound; others are not shown anywhere.
 */
public class SmsIn extends BroadcastReceiver {
    @Override
    public void onReceive(Context c, Intent i) {
        SmsMessage[] parts = Telephony.Sms.Intents.getMessagesFromIntent(i);
        if (parts == null || parts.length == 0) return;
        StringBuilder text = new StringBuilder();
        for (SmsMessage m : parts) text.append(m.getMessageBody());
        Contacts.Contact k = Contacts.byNumber(c, parts[0].getOriginatingAddress());
        if (k == null || !k.sms) return;
        Contacts.addMessage(c, k.id, false, text.toString());
        try {
            RingtoneManager.getRingtone(c, RingtoneManager.getDefaultUri(RingtoneManager.TYPE_NOTIFICATION)).play();
        } catch (Exception e) {
            // no sound
        }
        // the home and the family screen show it at once
        c.sendBroadcast(new Intent(FamilyActivity.CHANGED).setPackage(c.getPackageName()));
    }
}
