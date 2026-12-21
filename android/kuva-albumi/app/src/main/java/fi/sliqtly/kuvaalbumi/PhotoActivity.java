package fi.sliqtly.kuvaalbumi;

import android.app.Activity;
import android.content.Intent;
import android.graphics.Bitmap;
import android.graphics.Color;
import android.graphics.drawable.GradientDrawable;
import android.os.Bundle;
import android.view.GestureDetector;
import android.view.Gravity;
import android.view.MotionEvent;
import android.view.View;
import android.view.ViewGroup;
import android.widget.FrameLayout;
import android.widget.ImageView;
import android.widget.LinearLayout;
import android.widget.TextView;

import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Map;

/**
 * One photo big. Swipe or the arrows for the next; "Kartalla" shows where it
 * was taken. The slideshow ("▶") changes the photo every few seconds and
 * starts again from the first after the last; the screen stays on meanwhile.
 */
public class PhotoActivity extends Activity {
    public static final String IDS = "ids", AT = "at", PLAY = "play";
    private static final long SLIDE_MS = 5000;
    private static final int INK = Color.parseColor("#FFF8EF");
    private static final int BUTTON = Color.parseColor("#CC2E86AB");

    private final List<Album.Photo> photos = new ArrayList<>();
    private int at;
    private int shown = -1;
    private ImageView image;
    private TextView caption, mapButton, prev, next;
    private GestureDetector swipe;
    private TextView playButton;
    private boolean playing;
    private final android.os.Handler timer = new android.os.Handler(android.os.Looper.getMainLooper());
    private final Runnable tick = () -> {
        if (!playing) return;
        at = (at + 1) % photos.size();
        show();
        schedule();
    };

    @Override
    protected void onCreate(Bundle b) {
        super.onCreate(b);
        Map<String, Album.Photo> byId = new HashMap<>();
        for (Album.Photo p : AlbumActivity.album.photos) byId.put(p.id, p);
        ArrayList<String> ids = getIntent().getStringArrayListExtra(IDS);
        if (ids != null) for (String id : ids) if (byId.containsKey(id)) photos.add(byId.get(id));
        if (photos.isEmpty()) {
            finish();
            return;
        }
        at = Math.max(0, Math.min(photos.size() - 1, getIntent().getIntExtra(AT, 0)));
        if (b != null) at = Math.min(photos.size() - 1, b.getInt(AT, at));

        FrameLayout root = new FrameLayout(this);
        root.setBackgroundColor(Color.BLACK);
        image = new ImageView(this);
        image.setScaleType(ImageView.ScaleType.FIT_CENTER);
        root.addView(image);

        LinearLayout top = new LinearLayout(this);
        top.setGravity(Gravity.CENTER_VERTICAL);
        top.setPadding(dp(12), dp(10), dp(12), dp(10));
        top.setBackgroundColor(Color.parseColor("#99000000"));
        caption = text("", 20);
        caption.setGravity(Gravity.START | Gravity.CENTER_VERTICAL);
        top.addView(caption, new LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1));
        mapButton = pill("Kartalla", v -> showOnMap());
        top.addView(mapButton);
        playButton = pill("▶ Kuvashow", v -> setPlaying(!playing));
        if (photos.size() > 1) top.addView(playButton);
        top.addView(pill("Sulje", v -> finish()));
        root.addView(top, new FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.WRAP_CONTENT, Gravity.TOP));

        prev = arrow("‹", v -> go(-1));
        next = arrow("›", v -> go(1));
        FrameLayout.LayoutParams pl = new FrameLayout.LayoutParams(dp(72), dp(72), Gravity.START | Gravity.CENTER_VERTICAL);
        pl.setMargins(dp(12), 0, 0, 0);
        root.addView(prev, pl);
        FrameLayout.LayoutParams nl = new FrameLayout.LayoutParams(dp(72), dp(72), Gravity.END | Gravity.CENTER_VERTICAL);
        nl.setMargins(0, 0, dp(12), 0);
        root.addView(next, nl);

        swipe = new GestureDetector(this, new GestureDetector.SimpleOnGestureListener() {
            @Override
            public boolean onDown(MotionEvent e) {
                return true;
            }

            @Override
            public boolean onFling(MotionEvent a, MotionEvent e, float vx, float vy) {
                if (Math.abs(vx) > Math.abs(vy) && Math.abs(vx) > 600) go(vx < 0 ? 1 : -1);
                return true;
            }
        });
        image.setOnTouchListener((v, e) -> swipe.onTouchEvent(e));
        setContentView(root);
        show();
        if (b != null) setPlaying(b.getBoolean(PLAY, false));
        else setPlaying(getIntent().getBooleanExtra(PLAY, false));
    }

    private void setPlaying(boolean on) {
        playing = on && photos.size() > 1;
        playButton.setText(playing ? "⏸ Tauko" : "▶ Kuvashow");
        if (playing) getWindow().addFlags(android.view.WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
        else getWindow().clearFlags(android.view.WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
        if (photos.size() > 1) {
            prev.setVisibility(playing || at == 0 ? View.INVISIBLE : View.VISIBLE);
            next.setVisibility(playing || at == photos.size() - 1 ? View.INVISIBLE : View.VISIBLE);
        }
        schedule();
    }

    private void schedule() {
        timer.removeCallbacks(tick);
        if (playing) timer.postDelayed(tick, SLIDE_MS);
    }

    @Override
    protected void onPause() {
        super.onPause();
        timer.removeCallbacks(tick);
    }

    @Override
    protected void onResume() {
        super.onResume();
        if (playButton != null) schedule();
    }

    @Override
    protected void onSaveInstanceState(Bundle b) {
        super.onSaveInstanceState(b);
        b.putInt(AT, at);
        b.putBoolean(PLAY, playing);
    }

    private void go(int d) {
        int n = at + d;
        if (playing) n = (n + photos.size()) % photos.size();
        if (n < 0 || n >= photos.size()) return;
        at = n;
        show();
        schedule();
    }

    private void show() {
        final Album.Photo p = photos.get(at);
        String where = "";
        if (p.placed() && AlbumActivity.map != null) {
            MapData.Place near = AlbumActivity.map.nearest(p.x, p.y, 8);
            if (near != null) where = "  ·  lähellä: " + near.name;
        }
        caption.setText(p.day() + where + (photos.size() > 1 ? "   (" + (at + 1) + "/" + photos.size() + ")" : ""));
        mapButton.setVisibility(p.placed() ? View.VISIBLE : View.GONE);
        prev.setVisibility(!playing && at > 0 ? View.VISIBLE : View.INVISIBLE);
        next.setVisibility(!playing && at < photos.size() - 1 ? View.VISIBLE : View.INVISIBLE);
        // the small picture at once, the big one when it is read
        if (!playing || shown < 0) image.setImageBitmap(Pictures.thumb(p.thumb, null));
        final int want = at;
        shown = -1;
        final int max = Math.max(getResources().getDisplayMetrics().widthPixels, getResources().getDisplayMetrics().heightPixels);
        new Thread(() -> {
            final Bitmap big = Pictures.load(p.file, max);
            runOnUiThread(() -> {
                if (want == at && big != null && !isFinishing()) {
                    image.setImageBitmap(big);
                    if (playing) {
                        image.setAlpha(0.3f);
                        image.animate().alpha(1f).setDuration(400).start();
                    }
                    shown = want;
                }
            });
        }).start();
    }

    private void showOnMap() {
        startActivity(new Intent(this, AlbumActivity.class)
                .putExtra(AlbumActivity.SHOW, photos.get(at).id)
                .addFlags(Intent.FLAG_ACTIVITY_CLEAR_TOP | Intent.FLAG_ACTIVITY_SINGLE_TOP));
        finish();
    }

    private TextView text(String s, int sp) {
        TextView t = new TextView(this);
        t.setText(s);
        t.setTextColor(INK);
        t.setTextSize(sp);
        t.setGravity(Gravity.CENTER);
        return t;
    }

    private TextView pill(String s, View.OnClickListener l) {
        TextView t = text(s, 18);
        t.setPadding(dp(18), dp(10), dp(18), dp(10));
        t.setBackground(rounded(Color.parseColor("#2E86AB"), 24));
        LinearLayout.LayoutParams lp = new LinearLayout.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, dp(52));
        lp.setMargins(dp(8), 0, 0, 0);
        t.setLayoutParams(lp);
        t.setOnClickListener(l);
        return t;
    }

    private TextView arrow(String s, View.OnClickListener l) {
        TextView t = text(s, 40);
        t.setBackground(rounded(BUTTON, 36));
        t.setOnClickListener(l);
        return t;
    }

    private GradientDrawable rounded(int color, int r) {
        GradientDrawable g = new GradientDrawable();
        g.setColor(color);
        g.setCornerRadius(dp(r));
        return g;
    }

    private int dp(int v) {
        return Math.round(v * getResources().getDisplayMetrics().density);
    }
}
