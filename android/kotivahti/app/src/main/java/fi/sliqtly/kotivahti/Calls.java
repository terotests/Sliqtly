package fi.sliqtly.kotivahti;

import android.telecom.Call;
import android.telecom.CallScreeningService;

/**
 * Incoming calls are rejected without ringing; outgoing calls are blocked by
 * DISALLOW_OUTGOING_CALLS (emergency numbers always work). allow-calls=true
 * in the CONFIG broadcast lets calls through.
 */
public class Calls extends CallScreeningService {
    @Override
    public void onScreenCall(Call.Details d) {
        boolean block = d.getCallDirection() == Call.Details.DIRECTION_INCOMING
                && !Policy.prefs(this).getBoolean("allowCalls", false);
        CallResponse.Builder r = new CallResponse.Builder();
        if (block) r.setDisallowCall(true).setRejectCall(true).setSkipNotification(true);
        respondToCall(d, r.build());
    }
}
