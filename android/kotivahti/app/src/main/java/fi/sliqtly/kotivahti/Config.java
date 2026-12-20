package fi.sliqtly.kotivahti;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;

/**
 * Set up from the Mac; only adb (the shell holds DUMP) can send it:
 *
 *   adb shell am broadcast -n fi.sliqtly.kotivahti/.Config -a fi.sliqtly.kotivahti.CONFIG \
 *       --es pin 4821 --es hide com.example.a,com.example.b --es allow fi.rangergames,fi.sliqtly.warden \
 *       --es unhide com.sec.android.app.camera --es dns family.cloudflare-dns.com \
 *       --ez allow-calls false --ei parent 15 --ez release false
 *
 * Every extra is optional; the policies are applied again after it.
 * The result line tells what the device has now.
 */
public class Config extends BroadcastReceiver {
    @Override
    public void onReceive(Context c, Intent i) {
        SharedPreferences.Editor e = Policy.prefs(c).edit();
        String pin = i.getStringExtra("pin");
        if (pin != null) {
            if (!Pin.valid(pin)) {
                setResultData("pin: 4-8 numbers");
                return;
            }
            Pin.set(c, pin);
        }
        // Yle's Teksti-TV keys: setup-device.sh yle APP_ID APP_KEY
        if (i.hasExtra("yle-id") && i.hasExtra("yle-key")) Teletext.setKeys(c, i.getStringExtra("yle-id"), i.getStringExtra("yle-key"));
        if (i.hasExtra("allow")) e.putString("allow", i.getStringExtra("allow"));
        if (i.hasExtra("hide")) e.putString("hide", i.getStringExtra("hide"));
        if (i.hasExtra("unhide")) e.putString("unhide", i.getStringExtra("unhide"));
        if (i.hasExtra("dns")) e.putString("dns", i.getStringExtra("dns"));
        if (i.hasExtra("allow-calls")) e.putBoolean("allowCalls", i.getBooleanExtra("allow-calls", false));
        e.commit();

        if (i.getBooleanExtra("release", false)) {
            Parent.end(c);
            Policy.release(c);
            setResultData("released");
            return;
        }
        int parent = i.getIntExtra("parent", 0);
        if (parent > 0) Parent.start(c, parent);

        setResultData("owner=" + Policy.owner(c) + " pin=" + Pin.isSet(c)
                + " allow=" + Policy.join(Policy.allowed(c)) + " hidden=" + Policy.hidden(c).size()
                + " dns=" + Policy.prefs(c).getString("dns", Policy.DNS));
        Policy.applyAsync(c, goAsync());
    }
}
