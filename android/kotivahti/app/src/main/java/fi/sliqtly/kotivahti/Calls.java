package fi.sliqtly.kotivahti;

import android.telecom.Call;
import android.telecom.CallScreeningService;

/**
 * Incoming calls: only from the family's numbers with calls allowed (or any,
 * with allow-calls=true in the CONFIG broadcast); others are rejected without
 * ringing. Outgoing calls are checked by Redirect.
 */
public class Calls extends CallScreeningService {
    @Override
    public void onScreenCall(Call.Details d) {
        boolean block = false;
        if (d.getCallDirection() == Call.Details.DIRECTION_INCOMING
                && !Policy.prefs(this).getBoolean("allowCalls", false)) {
            String number = d.getHandle() == null ? null : d.getHandle().getSchemeSpecificPart();
            Contacts.Contact k = Contacts.byNumber(this, number);
            block = k == null || !k.call;
        }
        CallResponse.Builder r = new CallResponse.Builder();
        if (block) r.setDisallowCall(true).setRejectCall(true).setSkipNotification(true);
        respondToCall(d, r.build());
    }
}
