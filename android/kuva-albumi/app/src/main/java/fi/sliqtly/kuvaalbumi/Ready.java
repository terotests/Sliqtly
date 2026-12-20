package fi.sliqtly.kuvaalbumi;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;

/**
 * From the Mac (only adb holds DUMP):
 *
 *   adb shell am broadcast -f 32 -n fi.sliqtly.kuvaalbumi/.Ready
 *
 * makes the photo folder and answers its path. After the Mac has copied
 * photos and album.json, the same broadcast reloads an open album.
 */
public class Ready extends BroadcastReceiver {
    @Override
    public void onReceive(Context c, Intent i) {
        setResultData(Album.dir(c).getPath());
        c.sendBroadcast(new Intent(AlbumActivity.RELOAD).setPackage(c.getPackageName()));
    }
}
