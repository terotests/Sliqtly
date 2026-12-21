package fi.sliqtly.kotivahti;

import android.app.Activity;
import android.app.AlertDialog;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.content.IntentFilter;
import android.graphics.Bitmap;
import android.graphics.BitmapFactory;
import android.graphics.Canvas;
import android.graphics.Color;
import android.graphics.Paint;
import android.graphics.Path;
import android.graphics.drawable.GradientDrawable;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.util.LruCache;
import android.view.Gravity;
import android.view.MotionEvent;
import android.view.View;
import android.view.ViewGroup;
import android.widget.Button;
import android.widget.FrameLayout;
import android.widget.GridLayout;
import android.widget.ImageView;
import android.widget.LinearLayout;
import android.widget.ScrollView;
import android.widget.TextView;

import java.io.File;
import java.util.List;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

/**
 * "Omat kuvat": the child's pictures as a grid, one big picture at a time
 * with ← →, and "Tuo kamerasta" when a camera is plugged in. A camera
 * plugged in while this or the home is open is offered at once.
 */
public class PhotosActivity extends Activity {
    private static final int INK = Color.parseColor("#FFF8EF");
    private static final int CARD = Color.parseColor("#24507A");
    private static final int GREEN = Color.parseColor("#2E9E5B");
    private static final int ACCENT = Color.parseColor("#E4572E");

    private final Handler main = new Handler(Looper.getMainLooper());
    private final ExecutorService work = Executors.newSingleThreadExecutor();
    private final LruCache<String, Bitmap> thumbs = new LruCache<String, Bitmap>(24 * 1024 * 1024) {
        @Override
        protected int sizeOf(String k, Bitmap b) {
            return b.getByteCount();
        }
    };

    private FrameLayout root;
    private List<File> pics;
    private int open = -1; // the picture shown big, or -1 for the grid
    private boolean bringing;

    private final BroadcastReceiver mounted = new BroadcastReceiver() {
        @Override
        public void onReceive(Context c, Intent i) {
            main.postDelayed(() -> { show(); offer(); }, 1500); // the drive needs a moment to show its files
        }
    };

    @Override
    protected void onCreate(Bundle b) {
        super.onCreate(b);
        root = new FrameLayout(this);
        setContentView(root);
    }

    /** USB drives are not announced to apps, so look every 2 s while this screen is open */
    private String lastDrives = "";
    private final Runnable poll = new Runnable() {
        public void run() {
            String now = Photos.signature(PhotosActivity.this);
            if (!now.equals(lastDrives)) {
                lastDrives = now;
                show();
                offer();
            }
            main.postDelayed(this, 2000);
        }
    };

    @Override
    protected void onResume() {
        super.onResume();
        IntentFilter f = new IntentFilter(Intent.ACTION_MEDIA_MOUNTED);
        f.addAction(Intent.ACTION_MEDIA_UNMOUNTABLE); // shows why a camera does not open
        f.addAction(Intent.ACTION_MEDIA_REMOVED);
        f.addDataScheme("file");
        registerReceiver(mounted, f);
        lastDrives = Photos.signature(this);
        show();
        offer();
        main.postDelayed(poll, 2000);
    }

    @Override
    protected void onPause() {
        super.onPause();
        unregisterReceiver(mounted);
        main.removeCallbacks(poll);
    }

    @Override
    protected void onDestroy() {
        super.onDestroy();
        work.shutdownNow();
    }

    @Override
    public void onBackPressed() {
        if (open >= 0) {
            open = -1;
            show();
        } else {
            finish();
        }
    }

    private void show() {
        pics = Photos.all(this);
        root.removeAllViews();
        root.addView(open >= 0 && open < pics.size() ? big() : grid());
    }

    // --- the grid ---

    private View grid() {
        LinearLayout col = new LinearLayout(this);
        col.setOrientation(LinearLayout.VERTICAL);
        col.setPadding(dp(16), dp(20), dp(16), dp(20));
        LinearLayout top = new LinearLayout(this);
        top.setGravity(Gravity.CENTER_VERTICAL);
        top.addView(button("← Koti", Color.TRANSPARENT, this::finish), new LinearLayout.LayoutParams(dp(150), dp(64)));
        TextView title = text("Omat kuvat", 30);
        top.addView(title, new LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1));
        if (!Photos.drives(this).isEmpty()) {
            top.addView(button("📷 Tuo kamerasta", GREEN, this::offerAlways), new LinearLayout.LayoutParams(dp(250), dp(64)));
        }
        col.addView(top);
        if (Photos.storageAttached(this) && Photos.drives(this).isEmpty()) {
            col.addView(text("Kamera löytyi, avataan…", 22));
        }
        String problem = Photos.problem(this);
        if (problem != null && Photos.drives(this).isEmpty()) {
            col.addView(text("Kamera on kiinni, mutta tabletti ei saa sitä auki (" + problem + ").", 22));
        }
        if (pics.isEmpty()) {
            col.addView(text("Ei vielä kuvia. Kytke kamera tablettiin johdolla, niin kuvat tulevat tänne.", 22));
        }
        int cols = getResources().getConfiguration().screenWidthDp > getResources().getConfiguration().screenHeightDp ? 5 : 3;
        int size = (getResources().getDisplayMetrics().widthPixels - dp(32)) / cols - dp(8);
        GridLayout g = new GridLayout(this);
        g.setColumnCount(cols);
        for (int i = 0; i < pics.size(); i++) {
            final int at = i;
            ImageView iv = new ImageView(this);
            iv.setScaleType(ImageView.ScaleType.CENTER_CROP);
            iv.setBackgroundColor(CARD);
            GridLayout.LayoutParams lp = new GridLayout.LayoutParams();
            lp.width = size;
            lp.height = size * 3 / 4;
            lp.setMargins(dp(4), dp(4), dp(4), dp(4));
            iv.setLayoutParams(lp);
            iv.setOnClickListener(v -> {
                open = at;
                show();
            });
            load(iv, pics.get(i), size, true);
            g.addView(iv);
        }
        col.addView(g);
        ScrollView s = new ScrollView(this);
        s.addView(col);
        return s;
    }

    // --- one picture big ---

    private boolean controls = true; // tap the photo to hide or show the buttons

    private View big() {
        FrameLayout f = new FrameLayout(this);
        f.setBackgroundColor(Color.BLACK);
        ImageView iv = new ImageView(this);
        iv.setScaleType(ImageView.ScaleType.FIT_CENTER);
        f.addView(iv, new FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));
        load(iv, pics.get(open), Math.max(getResources().getDisplayMetrics().widthPixels, getResources().getDisplayMetrics().heightPixels), false);

        // swipe to the next or previous picture, tap to hide the buttons
        final float[] down = new float[1];
        iv.setOnTouchListener((v, e) -> {
            if (e.getAction() == MotionEvent.ACTION_DOWN) down[0] = e.getX();
            if (e.getAction() == MotionEvent.ACTION_UP) {
                float dx = e.getX() - down[0];
                if (Math.abs(dx) > dp(60)) step(dx < 0 ? 1 : -1);
                else { controls = !controls; show(); }
            }
            return true;
        });
        if (!controls) return f;

        // top: a soft shade with back, the count and delete
        LinearLayout top = new LinearLayout(this);
        top.setGravity(Gravity.CENTER_VERTICAL);
        top.setPadding(dp(16), dp(16), dp(16), dp(28));
        top.setBackground(new GradientDrawable(GradientDrawable.Orientation.TOP_BOTTOM,
                new int[]{Color.argb(170, 0, 0, 0), Color.TRANSPARENT}));
        top.addView(round(Icon.GRID, () -> { open = -1; show(); }), new LinearLayout.LayoutParams(dp(64), dp(64)));
        TextView count = text((open + 1) + " / " + pics.size(), 20);
        count.setShadowLayer(dp(3), 0, 0, Color.BLACK);
        top.addView(count, new LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1));
        top.addView(round(Icon.TRASH, this::askDelete), new LinearLayout.LayoutParams(dp(64), dp(64)));
        f.addView(top, new FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT, Gravity.TOP));

        // the arrows: round glass buttons at the middle of each side
        if (pics.size() > 1) {
            FrameLayout.LayoutParams l = new FrameLayout.LayoutParams(dp(76), dp(76), Gravity.START | Gravity.CENTER_VERTICAL);
            l.leftMargin = dp(14);
            f.addView(round(Icon.LEFT, () -> step(-1)), l);
            FrameLayout.LayoutParams r = new FrameLayout.LayoutParams(dp(76), dp(76), Gravity.END | Gravity.CENTER_VERTICAL);
            r.rightMargin = dp(14);
            f.addView(round(Icon.RIGHT, () -> step(1)), r);
        }
        return f;
    }

    private enum Icon { LEFT, RIGHT, GRID, TRASH }

    /** a round see-through button with a drawn white icon */
    private View round(final Icon icon, final Runnable r) {
        View b = new View(this) {
            final Paint p = new Paint(Paint.ANTI_ALIAS_FLAG);
            @Override
            protected void drawableStateChanged() {
                super.drawableStateChanged();
                invalidate(); // darker while pressed
            }
            @Override
            protected void onDraw(Canvas c) {
                float w = getWidth(), h = getHeight(), cx = w / 2, cy = h / 2, s = Math.min(w, h);
                p.setStyle(Paint.Style.FILL);
                p.setColor(Color.argb(isPressed() ? 150 : 95, 20, 30, 45));
                c.drawCircle(cx, cy, s / 2 - 1, p);
                p.setStyle(Paint.Style.STROKE);
                p.setStrokeWidth(1.5f);
                p.setColor(Color.argb(140, 255, 255, 255));
                c.drawCircle(cx, cy, s / 2 - 1.5f, p);
                p.setColor(Color.WHITE);
                p.setStrokeWidth(s * 0.075f);
                p.setStrokeCap(Paint.Cap.ROUND);
                p.setStrokeJoin(Paint.Join.ROUND);
                float u = s * 0.14f;
                Path path = new Path();
                switch (icon) {
                    case LEFT:
                        path.moveTo(cx + u * 0.6f, cy - u * 1.3f); path.lineTo(cx - u * 0.7f, cy); path.lineTo(cx + u * 0.6f, cy + u * 1.3f);
                        c.drawPath(path, p);
                        break;
                    case RIGHT:
                        path.moveTo(cx - u * 0.6f, cy - u * 1.3f); path.lineTo(cx + u * 0.7f, cy); path.lineTo(cx - u * 0.6f, cy + u * 1.3f);
                        c.drawPath(path, p);
                        break;
                    case GRID:
                        p.setStrokeWidth(s * 0.045f);
                        float g = u * 0.55f, sq = u * 0.8f;
                        for (int i = 0; i < 2; i++) for (int j = 0; j < 2; j++) {
                            float x = cx - g / 2 - sq + i * (sq + g), y = cy - g / 2 - sq + j * (sq + g);
                            c.drawRoundRect(x, y, x + sq, y + sq, s * 0.03f, s * 0.03f, p);
                        }
                        break;
                    case TRASH:
                        p.setStrokeWidth(s * 0.05f);
                        c.drawLine(cx - u * 1.2f, cy - u * 0.9f, cx + u * 1.2f, cy - u * 0.9f, p);
                        c.drawLine(cx - u * 0.4f, cy - u * 1.25f, cx + u * 0.4f, cy - u * 1.25f, p);
                        path.moveTo(cx - u * 0.9f, cy - u * 0.6f); path.lineTo(cx - u * 0.7f, cy + u * 1.3f);
                        path.lineTo(cx + u * 0.7f, cy + u * 1.3f); path.lineTo(cx + u * 0.9f, cy - u * 0.6f);
                        c.drawPath(path, p);
                        c.drawLine(cx, cy - u * 0.2f, cx, cy + u * 0.9f, p);
                        break;
                }
            }
        };
        b.setClickable(true);
        b.setOnClickListener(v -> r.run());
        b.setContentDescription(icon.name());
        return b;
    }

    private void step(int d) {
        if (pics.isEmpty()) return;
        open = (open + d + pics.size()) % pics.size();
        show();
    }

    private void askDelete() {
        final File f = pics.get(open);
        new AlertDialog.Builder(this)
                .setTitle("Poistetaanko kuva?")
                .setPositiveButton("Poista", (d, w) -> {
                    Photos.delete(this, f);
                    thumbs.remove(f.getPath());
                    if (open >= pics.size() - 1) open = pics.size() - 2;
                    show();
                })
                .setNegativeButton("Ei", null)
                .show();
    }

    // --- bringing from the camera ---

    /** a camera with new pictures: ask once per plug-in */
    private void offer() {
        if (bringing) return;
        work.execute(() -> {
            final List<File> fresh = Photos.newOnDrives(this);
            main.post(() -> {
                if (!fresh.isEmpty() && !bringing && !isFinishing()) ask(fresh);
            });
        });
    }

    /** the button: say also when there is nothing new or no access */
    private void offerAlways() {
        if (!Photos.canReadDrives()) {
            info("Tabletti ei vielä saa lukea kameraa. Vanhempi: setup-device.sh photos Macilta.");
            return;
        }
        work.execute(() -> {
            final List<File> fresh = Photos.newOnDrives(this);
            main.post(() -> {
                if (fresh.isEmpty()) info("Kamerassa ei ole uusia kuvia.");
                else ask(fresh);
            });
        });
    }

    private void ask(final List<File> fresh) {
        bringing = true;
        new AlertDialog.Builder(this)
                .setTitle("Kamera kytketty")
                .setMessage("Kamerassa on " + fresh.size() + (fresh.size() == 1 ? " uusi kuva." : " uutta kuvaa.") + " Tuodaanko ne?")
                .setPositiveButton("Tuo kuvat", (d, w) -> bring(fresh))
                .setNegativeButton("Ei nyt", (d, w) -> bringing = false)
                .setOnCancelListener(x -> bringing = false)
                .show();
    }

    private void bring(final List<File> fresh) {
        final TextView msg = text("Tuodaan kuvia… 0 / " + fresh.size(), 22);
        msg.setPadding(dp(24), dp(24), dp(24), dp(24));
        final AlertDialog d = new AlertDialog.Builder(this).setView(msg).setCancelable(false).show();
        work.execute(() -> {
            final int n = Photos.bring(this, fresh, (done, total) -> main.post(() -> msg.setText("Tuodaan kuvia… " + done + " / " + total)));
            main.post(() -> {
                d.dismiss();
                bringing = false;
                open = -1;
                show();
                info(n + (n == 1 ? " kuva tuotiin." : " kuvaa tuotiin.") + " Kuvat jäivät myös kameraan.");
            });
        });
    }

    // --- pictures off the main thread, made small for the grid ---

    private void load(final ImageView iv, final File f, final int px, final boolean thumb) {
        Bitmap b = thumb ? thumbs.get(f.getPath()) : null;
        if (b != null) {
            iv.setImageBitmap(b);
            return;
        }
        iv.setTag(f.getPath());
        work.execute(() -> {
            BitmapFactory.Options o = new BitmapFactory.Options();
            o.inJustDecodeBounds = true;
            BitmapFactory.decodeFile(f.getPath(), o);
            int s = 1;
            while (o.outWidth / (s * 2) >= px && o.outHeight / (s * 2) >= px * 3 / 4) s *= 2;
            o = new BitmapFactory.Options();
            o.inSampleSize = s;
            final Bitmap bm = BitmapFactory.decodeFile(f.getPath(), o);
            if (bm == null) return;
            if (thumb) thumbs.put(f.getPath(), bm);
            main.post(() -> {
                if (f.getPath().equals(iv.getTag())) iv.setImageBitmap(bm);
            });
        });
    }

    // --- small views ---

    private void info(String m) {
        new AlertDialog.Builder(this).setMessage(m).setPositiveButton("OK", null).show();
    }

    private TextView text(String s, int sp) {
        TextView t = new TextView(this);
        t.setText(s);
        t.setTextColor(INK);
        t.setTextSize(sp);
        t.setGravity(Gravity.CENTER);
        t.setPadding(0, dp(8), 0, dp(8));
        return t;
    }

    private Button button(String label, int color, final Runnable r) {
        Button b = new Button(this);
        b.setText(label);
        b.setTextSize(20);
        b.setAllCaps(false);
        b.setTextColor(INK);
        GradientDrawable g = new GradientDrawable();
        g.setColor(color);
        g.setCornerRadius(dp(22));
        b.setBackground(g);
        b.setOnClickListener(v -> r.run());
        return b;
    }

    private int dp(int v) {
        return Math.round(v * getResources().getDisplayMetrics().density);
    }
}
