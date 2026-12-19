package fi.sliqtly.kotivahti;

import android.net.Uri;
import android.telecom.CallRedirectionService;
import android.telecom.PhoneAccountHandle;

/**
 * Every outgoing call passes here (role: adb shell cmd role add-role-holder
 * android.app.role.CALL_REDIRECTION fi.sliqtly.kotivahti). Only the family's
 * numbers with calls allowed go through, or any number in the parent's time.
 * Emergency numbers never come here: they always work.
 */
public class Redirect extends CallRedirectionService {
    @Override
    public void onPlaceCall(Uri handle, PhoneAccountHandle account, boolean allowInteractiveResponse) {
        Contacts.Contact k = Contacts.byNumber(this, handle.getSchemeSpecificPart());
        if (Parent.active(this) || (k != null && k.call)) placeCallUnmodified();
        else cancelCall();
    }
}
