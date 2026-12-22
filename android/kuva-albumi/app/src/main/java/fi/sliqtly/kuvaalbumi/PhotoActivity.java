package fi.sliqtly.kuvaalbumi;

import android.app.Activity;
import android.content.Intent;
import android.graphics.Bitmap;
import android.graphics.Color;
import android.graphics.drawable.GradientDrawable;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.view.GestureDetector;
import android.view.Gravity;
import android.view.MotionEvent;
import android.view.View;
import android.view.ViewGroup;
import android.view.WindowManager;
import android.view.animation.DecelerateInterpolator;
import android.widget.FrameLayout;
import android.widget.ImageView;
import android.widget.LinearLayout;
import android.widget.TextView;

import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Map;

/**
 * One photo on the whole screen. A small coloured box in the corner tells
 * the month and year; the place and day are under the photo. Swipe or the
 * arrows for the next; "Kartalla" shows where it was taken.
 *
 * The slideshow ("▶") changes the photo every few seconds with a slow cross
 * fade and starts again after the last; the screen stays on meanwhile, and
 * the buttons hide until the screen is tapped.
 */
public class PhotoActivity extends Activity {
    public static final String IDS = "ids", AT = "at", PLAY = "play";
    private static final long SLIDE_MS = 5000, FADE_MS = 900, CONTROLS_MS = 3500;
    private static final String[] MONTHS = {"tammi", "helmi", "maalis", "huhti", "touko", "kesä",
            "heinä", "elo", "syys", "loka", "marras", "joulu"};
    private static final int INK = Color.parseColor("#FFF8EF");
    private static final int SOFT = Color.parseColor("#C8FFF8EF");
    private static final int GLASS = Color.parseColor("#66000000");
    private static final int[] CHIP = {
            Color.parseColor("#2E86AB"), Color.parseColor("#3C9D5D"), Color.parseColor("#E4572E"),
            Color.parseColor("#8E5BB5"), Color.parseColor("#D9822B"), Color.parseColor("#C0396B")};

    private final List<Album.Photo> photos = new ArrayList<>();
    private int at;
    private ImageView front, back;
    private TextView chip, place, day, mapButton, playButton, prev, next;
    private View controls, captionBox;
    private GestureDetector gestures;
    private boolean playing;
    private int loaded = -1;
    /** the next photo of the slideshow, read ahead */
    private Bitmap ahead;
    private int aheadAt = -1;
    private int maxSide;
    private final Handler handler = new Handler(Looper.getMainLooper());
    private final Runnable tick = () -> {
        if (!playing) return;
        at = (at + 1) % photos.size();
        show();
        schedule();
    };
    private final Runnable hideControls = () -> setControls(false);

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
        maxSide = Math.max(getResources().getDisplayMetrics().widthPixels, getResources().getDisplayMetrics().heightPixels);

        FrameLayout root = new FrameLayout(this);
        root.setBackgroundColor(Color.BLACK);
        back = image();
        front = image();
        root.addView(back);
        root.addView(front);

        // under the photo: the place, then the day and the count
        LinearLayout cap = new LinearLayout(this);
        cap.setOrientation(LinearLayout.VERTICAL);
        cap.setGravity(Gravity.CENTER_HORIZONTAL);
        cap.setPadding(dp(16), dp(28), dp(16), dp(14));
        cap.setBackground(new GradientDrawable(GradientDrawable.Orientation.BOTTOM_TOP,
                new int[]{Color.parseColor("#B3000000"), Color.TRANSPARENT}));
        place = text("", 16, INK);
        day = text("", 13, SOFT);
        cap.addView(place);
        cap.addView(day);
        captionBox = cap;
        root.addView(cap, new FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.WRAP_CONTENT, Gravity.BOTTOM));

        // the month and year in a small coloured box in the corner
        chip = text("", 14, Color.WHITE);
        chip.setPadding(dp(12), dp(5), dp(12), dp(5));
        FrameLayout.LayoutParams cl = new FrameLayout.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT,
                ViewGroup.LayoutParams.WRAP_CONTENT, Gravity.TOP | Gravity.START);
        cl.setMargins(dp(14), dp(14), 0, 0);
        root.addView(chip, cl);

        // the buttons: they hide during the slideshow
        FrameLayout ctl = new FrameLayout(this);
        TextView close = round("✕", 18, v -> finish());
        FrameLayout.LayoutParams xl = new FrameLayout.LayoutParams(dp(44), dp(44), Gravity.TOP | Gravity.END);
        xl.setMargins(0, dp(12), dp(12), 0);
        ctl.addView(close, xl);

        prev = round("‹", 30, v -> go(-1));
        next = round("›", 30, v -> go(1));
        FrameLayout.LayoutParams pl = new FrameLayout.LayoutParams(dp(52), dp(52), Gravity.START | Gravity.CENTER_VERTICAL);
        pl.setMargins(dp(10), 0, 0, 0);
        ctl.addView(prev, pl);
        FrameLayout.LayoutParams nl = new FrameLayout.LayoutParams(dp(52), dp(52), Gravity.END | Gravity.CENTER_VERTICAL);
        nl.setMargins(0, 0, dp(10), 0);
        ctl.addView(next, nl);

        LinearLayout row = new LinearLayout(this);
        row.setGravity(Gravity.CENTER_VERTICAL);
        mapButton = pill("Kartalla", v -> showOnMap());
        playButton = pill("▶ Kuvashow", v -> setPlaying(!playing));
        row.addView(mapButton);
        if (photos.size() > 1) row.addView(playButton);
        // above the caption, so the corner box and the photo stay free
        FrameLayout.LayoutParams rl = new FrameLayout.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT,
                ViewGroup.LayoutParams.WRAP_CONTENT, Gravity.BOTTOM | Gravity.END);
        rl.setMargins(0, 0, dp(14), dp(76));
        ctl.addView(row, rl);
        controls = ctl;
        root.addView(ctl, new FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));

        gestures = new GestureDetector(this, new GestureDetector.SimpleOnGestureListener() {
            @Override
            public boolean onDown(MotionEvent e) {
                return true;
            }

            @Override
            public boolean onSingleTapConfirmed(MotionEvent e) {
                setControls(controls.getVisibility() != View.VISIBLE || controls.getAlpha() < 0.5f);
                return true;
            }

            @Override
            public boolean onFling(MotionEvent a, MotionEvent e, float vx, float vy) {
                if (Math.abs(vx) > Math.abs(vy) && Math.abs(vx) > 600) go(vx < 0 ? 1 : -1);
                return true;
            }
        });
        root.setOnTouchListener((v, e) -> gestures.onTouchEvent(e));
        ctl.setOnTouchListener((v, e) -> gestures.onTouchEvent(e));
        setContentView(root);
        show();
        setPlaying(b != null ? b.getBoolean(PLAY, false) : getIntent().getBooleanExtra(PLAY, false));
    }

    @Override
    protected void onSaveInstanceState(Bundle b) {
        super.onSaveInstanceState(b);
        b.putInt(AT, at);
        b.putBoolean(PLAY, playing);
    }

    @Override
    protected void onPause() {
        super.onPause();
        handler.removeCallbacks(tick);
    }

    @Override
    protected void onResume() {
        super.onResume();
        if (playButton != null) schedule();
    }

    private void setPlaying(boolean on) {
        playing = on && photos.size() > 1;
        playButton.setText(playing ? "⏸ Tauko" : "▶ Kuvashow");
        if (playing) getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
        else getWindow().clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
        arrows();
        setControls(true);
        schedule();
        if (playing) readAhead();
    }

    /** buttons on; in the slideshow they go away again after a while */
    private void setControls(boolean on) {
        handler.removeCallbacks(hideControls);
        controls.animate().cancel();
        if (on) {
            controls.setVisibility(View.VISIBLE);
            controls.animate().alpha(1f).setDuration(200).start();
            if (playing) handler.postDelayed(hideControls, CONTROLS_MS);
        } else {
            controls.animate().alpha(0f).setDuration(300)
                    .withEndAction(() -> controls.setVisibility(View.INVISIBLE)).start();
        }
    }

    private void schedule() {
        handler.removeCallbacks(tick);
        if (playing) handler.postDelayed(tick, SLIDE_MS);
    }

    private void go(int d) {
        int n = at + d;
        if (playing) n = (n + photos.size()) % photos.size();
        if (n < 0 || n >= photos.size()) return;
        at = n;
        show();
        schedule();
        if (playing) setControls(true);
    }

    private void arrows() {
        prev.setVisibility(photos.size() > 1 && (playing || at > 0) ? View.VISIBLE : View.INVISIBLE);
        next.setVisibility(photos.size() > 1 && (playing || at < photos.size() - 1) ? View.VISIBLE : View.INVISIBLE);
    }

    private void show() {
        final Album.Photo p = photos.get(at);
        String m = month(p);
        chip.setText(m);
        chip.setBackground(rounded(chipColour(p), 14));
        chip.setVisibility(m.isEmpty() ? View.GONE : View.VISIBLE);
        String where = "";
        if (p.placed() && AlbumActivity.map != null) {
            MapData.Place near = AlbumActivity.map.nearest(p.x, p.y, 8);
            if (near != null) where = "lähellä " + near.name;
        }
        place.setText(where);
        place.setVisibility(where.isEmpty() ? View.GONE : View.VISIBLE);
        day.setText(p.day() + (photos.size() > 1 ? "   ·   " + (at + 1) + " / " + photos.size() : ""));
        mapButton.setVisibility(p.placed() ? View.VISIBLE : View.GONE);
        arrows();

        final int want = at;
        if (ahead != null && aheadAt == want) {
            Bitmap b = ahead;
            ahead = null;
            aheadAt = -1;
            reveal(b, want);
            return;
        }
        // nothing on the screen yet: the small picture at once
        if (loaded < 0) front.setImageBitmap(Pictures.thumb(p.thumb, null));
        new Thread(() -> {
            final Bitmap big = Pictures.load(p.file, maxSide);
            runOnUiThread(() -> {
                if (want == at && big != null && !isFinishing()) reveal(big, want);
            });
        }).start();
    }

    /** the new photo fades in over the old one */
    private void reveal(Bitmap b, int index) {
        if (loaded < 0) {
            front.setImageBitmap(b);
        } else {
            ImageView old = front;
            front = back;
            back = old;
            front.animate().cancel();
            back.animate().cancel();
            back.setAlpha(1f);
            front.setImageBitmap(b);
            front.setAlpha(0f);
            front.bringToFront();
            captionBox.bringToFront();
            chip.bringToFront();
            controls.bringToFront();
            front.animate().alpha(1f).setDuration(FADE_MS).setInterpolator(new DecelerateInterpolator()).start();
        }
        loaded = index;
        if (playing) readAhead();
    }

    private void readAhead() {
        final int n = (at + 1) % photos.size();
        if (aheadAt == n) return;
        aheadAt = n;
        ahead = null;
        final Album.Photo p = photos.get(n);
        new Thread(() -> {
            final Bitmap big = Pictures.load(p.file, maxSide);
            runOnUiThread(() -> {
                if (aheadAt == n) ahead = big;
            });
        }).start();
    }

    private void showOnMap() {
        startActivity(new Intent(this, AlbumActivity.class)
                .putExtra(AlbumActivity.SHOW, photos.get(at).id)
                .addFlags(Intent.FLAG_ACTIVITY_CLEAR_TOP | Intent.FLAG_ACTIVITY_SINGLE_TOP));
        finish();
    }

    /** "heinä 2025" */
    private static String month(Album.Photo p) {
        if (p.date == null || p.date.length() < 7) return "";
        try {
            int m = Integer.parseInt(p.date.substring(5, 7));
            return MONTHS[m - 1] + " " + p.date.substring(0, 4);
        } catch (RuntimeException e) {
            return "";
        }
    }

    /** one colour a year, so the years are told apart at a glance */
    private static int chipColour(Album.Photo p) {
        try {
            return CHIP[Integer.parseInt(p.date.substring(0, 4)) % CHIP.length];
        } catch (RuntimeException e) {
            return CHIP[0];
        }
    }

    // --- small helpers ---

    private ImageView image() {
        ImageView v = new ImageView(this);
        v.setScaleType(ImageView.ScaleType.FIT_CENTER);
        return v;
    }

    private TextView text(String s, int sp, int color) {
        TextView t = new TextView(this);
        t.setText(s);
        t.setTextColor(color);
        t.setTextSize(sp);
        t.setGravity(Gravity.CENTER);
        t.setSingleLine(true);
        t.setEllipsize(android.text.TextUtils.TruncateAt.END);
        return t;
    }

    private TextView pill(String s, View.OnClickListener l) {
        TextView t = text(s, 14, INK);
        t.setPadding(dp(14), 0, dp(14), 0);
        t.setBackground(rounded(GLASS, 20));
        LinearLayout.LayoutParams lp = new LinearLayout.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, dp(40));
        lp.setMargins(dp(8), 0, 0, 0);
        t.setLayoutParams(lp);
        t.setOnClickListener(l);
        return t;
    }

    private TextView round(String s, int sp, View.OnClickListener l) {
        TextView t = text(s, sp, INK);
        t.setIncludeFontPadding(false);
        t.setBackground(rounded(GLASS, 26));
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
