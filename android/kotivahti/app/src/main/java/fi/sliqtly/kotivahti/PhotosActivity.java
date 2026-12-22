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
    /** thumbnails on their own thread, so a slow camera card never holds up an import */
    private ExecutorService thumbWork = Executors.newSingleThreadExecutor();
    private volatile int shown; // counts screen rebuilds; old thumbnail jobs skip themselves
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
                if (Photos.drives(PhotosActivity.this).isEmpty()) picking = null; // the camera was unplugged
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
        thumbWork.shutdownNow();
    }

    @Override
    public void onBackPressed() {
        if (picking != null) {
            picking = null;
            show();
        } else if (open >= 0) {
            open = -1;
            show();
        } else {
            finish();
        }
    }

    private void show() {
        pics = Photos.all(this);
        shown++;
        root.removeAllViews();
        root.addView(picking != null ? picker() : open >= 0 && open < pics.size() ? big() : grid());
    }

    // --- the grid ---

    private static final String[] MONTHS = {"Tammikuu", "Helmikuu", "Maaliskuu", "Huhtikuu", "Toukokuu", "Kesäkuu",
            "Heinäkuu", "Elokuu", "Syyskuu", "Lokakuu", "Marraskuu", "Joulukuu"};

    /** a calm note card: camera state, or no pictures yet */
    private TextView note(String s) {
        TextView t = text(s, 18);
        t.setGravity(Gravity.START);
        t.setTextColor(Color.parseColor("#C9D6E4"));
        t.setPadding(dp(18), dp(14), dp(18), dp(14));
        GradientDrawable bg = new GradientDrawable();
        bg.setColor(Color.argb(60, 255, 255, 255));
        bg.setCornerRadius(dp(16));
        t.setBackground(bg);
        LinearLayout.LayoutParams lp = new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        lp.setMargins(0, dp(10), 0, 0);
        t.setLayoutParams(lp);
        return t;
    }

    private View grid() {
        android.content.res.Configuration cf = getResources().getConfiguration();
        boolean wide = cf.screenWidthDp > cf.screenHeightDp;
        int pad = cf.screenWidthDp < 500 ? 12 : 20;
        LinearLayout col = new LinearLayout(this);
        col.setOrientation(LinearLayout.VERTICAL);
        col.setPadding(dp(pad), dp(16), dp(pad), dp(24));

        // top: a round back button, the title with the count, the camera button only when one is attached
        LinearLayout top = new LinearLayout(this);
        top.setGravity(Gravity.CENTER_VERTICAL);
        top.addView(round(Icon.LEFT, this::finish), new LinearLayout.LayoutParams(dp(52), dp(52)));
        LinearLayout head = new LinearLayout(this);
        head.setOrientation(LinearLayout.VERTICAL);
        head.setPadding(dp(14), 0, dp(8), 0);
        TextView title = text("Omat kuvat", 26);
        title.setGravity(Gravity.START);
        title.setPadding(0, 0, 0, 0);
        title.setTypeface(android.graphics.Typeface.DEFAULT_BOLD);
        head.addView(title);
        TextView count = text(pics.isEmpty() ? "" : pics.size() == 1 ? "1 kuva" : pics.size() + " kuvaa", 15);
        count.setGravity(Gravity.START);
        count.setPadding(0, 0, 0, 0);
        count.setTextColor(Color.parseColor("#9FB3C8"));
        if (!pics.isEmpty()) head.addView(count);
        top.addView(head, new LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1));
        if (!Photos.drives(this).isEmpty()) {
            View cam = button("📷 Tuo", GREEN, this::offerAlways);
            cam.setPadding(dp(18), 0, dp(18), 0);
            top.addView(cam, new LinearLayout.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, dp(52)));
        }
        col.addView(top);

        if (Photos.storageAttached(this) && Photos.drives(this).isEmpty()) col.addView(note("📷 Kamera löytyi, avataan…"));
        String problem = Photos.problem(this);
        if (problem != null && Photos.drives(this).isEmpty()) {
            col.addView(note("Kamera on kiinni, mutta laite ei saa sitä auki (" + problem + ")."));
        }
        if (pics.isEmpty()) col.addView(note("Ei vielä kuvia. Kytke kamera johdolla, niin kuvat tulevat tänne."));

        // the pictures by month, newest first, square with round corners
        int cols = wide ? 6 : cf.screenWidthDp < 500 ? 3 : 4;
        int gap = dp(6);
        int size = (getResources().getDisplayMetrics().widthPixels - dp(2 * pad) - gap * (cols - 1)) / cols;
        java.util.Calendar cal = java.util.Calendar.getInstance();
        int thisYear = cal.get(java.util.Calendar.YEAR);
        String month = null;
        LinearLayout row = null;
        int inRow = 0;
        for (int i = 0; i < pics.size(); i++) {
            cal.setTimeInMillis(pics.get(i).lastModified());
            int y = cal.get(java.util.Calendar.YEAR);
            String m = MONTHS[cal.get(java.util.Calendar.MONTH)] + (y == thisYear ? "" : " " + y);
            if (!m.equals(month)) {
                month = m;
                TextView h = text(m, 17);
                h.setGravity(Gravity.START);
                h.setTextColor(Color.parseColor("#B8C7D9"));
                h.setPadding(dp(2), dp(18), 0, dp(8));
                col.addView(h);
                row = null;
            }
            if (row == null || inRow == cols) {
                row = new LinearLayout(this);
                LinearLayout.LayoutParams rl = new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, size);
                rl.setMargins(0, 0, 0, gap);
                col.addView(row, rl);
                inRow = 0;
            }
            final int at = i;
            ImageView iv = new ImageView(this);
            iv.setScaleType(ImageView.ScaleType.CENTER_CROP);
            GradientDrawable bg = new GradientDrawable();
            bg.setColor(CARD);
            bg.setCornerRadius(dp(12));
            iv.setBackground(bg);
            iv.setClipToOutline(true);
            iv.setOnClickListener(v -> {
                open = at;
                show();
            });
            LinearLayout.LayoutParams lp = new LinearLayout.LayoutParams(size, size);
            if (inRow > 0) lp.setMargins(gap, 0, 0, 0);
            row.addView(iv, lp);
            inRow++;
            load(iv, pics.get(i), size, true);
        }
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
                if (!fresh.isEmpty() && !bringing && picking == null && !isFinishing()) pick();
            });
        });
    }

    /** the button: say also when there is nothing new or no access */
    private void offerAlways() {
        if (!Photos.canReadDrives()) {
            info("Tabletti ei vielä saa lukea kameraa. Vanhempi: setup-device.sh photos Macilta.");
            return;
        }
        pick();
    }

    // --- choosing what to bring: the camera's pictures, newest first ---

    private static final int PICK_MAX = 300;
    private List<Photos.Cam> picking; // non-null while the chooser is open
    private final java.util.Set<String> chosen = new java.util.HashSet<>();

    /** opens the chooser: new pictures ticked, deleted and already brought ones not */
    private void pick() {
        bringing = true;
        work.execute(() -> {
            final List<Photos.Cam> all = Photos.onDrives(this, PICK_MAX);
            main.post(() -> {
                bringing = false;
                if (isFinishing()) return;
                if (all.isEmpty()) {
                    info("Kamerassa ei ole uusia kuvia.");
                    return;
                }
                picking = all;
                chosen.clear();
                for (Photos.Cam k : all) if (k.state == Photos.NEW) chosen.add(k.file.getPath());
                show();
            });
        });
    }

    private View picker() {
        LinearLayout col = new LinearLayout(this);
        col.setOrientation(LinearLayout.VERTICAL);
        col.setBackgroundColor(Color.parseColor("#0F2236"));
        LinearLayout top = new LinearLayout(this);
        top.setGravity(Gravity.CENTER_VERTICAL);
        top.setPadding(dp(16), dp(20), dp(16), dp(8));
        top.addView(button("Peruuta", Color.TRANSPARENT, () -> { picking = null; show(); }), new LinearLayout.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, dp(56)));
        top.addView(new View(this), new LinearLayout.LayoutParams(0, 1, 1)); // the green button already tells the count
        final Button go = button("", GREEN, this::bringChosen);
        go.setPadding(dp(22), 0, dp(22), 0);
        top.addView(go, new LinearLayout.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, dp(56)));
        col.addView(top);
        final Runnable count = () -> {
            go.setText("Tuo " + chosen.size() + (chosen.size() == 1 ? " kuva" : " kuvaa"));
            go.setEnabled(!chosen.isEmpty());
            go.setAlpha(chosen.isEmpty() ? 0.4f : 1f);
        };
        count.run();

        LinearLayout quick = new LinearLayout(this);
        quick.setGravity(Gravity.CENTER);
        // two equal buttons across the width: fits a phone, not too long on a tablet
        if (getResources().getConfiguration().screenWidthDp > 600) quick.setPadding(dp(120), 0, dp(120), dp(8)); else
        quick.setPadding(dp(16), 0, dp(16), dp(8));
        final List<Runnable> paints = new java.util.ArrayList<>();
        quick.addView(button("Valitse kaikki", CARD, () -> {
            for (Photos.Cam k : picking) chosen.add(k.file.getPath());
            for (Runnable r : paints) r.run();
            count.run();
        }), new LinearLayout.LayoutParams(0, dp(52), 1));
        View gap = new View(this);
        quick.addView(gap, new LinearLayout.LayoutParams(dp(16), 1));
        quick.addView(button("Poista valinnat", CARD, () -> {
            chosen.clear();
            for (Runnable r : paints) r.run();
            count.run();
        }), new LinearLayout.LayoutParams(0, dp(52), 1));
        col.addView(quick);

        int cols = getResources().getConfiguration().screenWidthDp > getResources().getConfiguration().screenHeightDp ? 5 : 3;
        int size = (getResources().getDisplayMetrics().widthPixels - dp(32)) / cols - dp(8);
        GridLayout g = new GridLayout(this);
        g.setColumnCount(cols);
        g.setPadding(dp(16), 0, dp(16), dp(16));
        java.text.SimpleDateFormat day = new java.text.SimpleDateFormat("d.M. HH:mm", java.util.Locale.ROOT);
        for (final Photos.Cam k : picking) {
            final FrameLayout cell = new FrameLayout(this);
            GridLayout.LayoutParams lp = new GridLayout.LayoutParams();
            lp.width = size;
            lp.height = size * 3 / 4;
            lp.setMargins(dp(4), dp(4), dp(4), dp(4));
            cell.setLayoutParams(lp);
            ImageView iv = new ImageView(this);
            iv.setScaleType(ImageView.ScaleType.CENTER_CROP);
            iv.setBackgroundColor(CARD);
            cell.addView(iv, new FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));
            load(iv, k.file, size, true);
            String note = k.state == Photos.DELETED ? "Poistettu" : day.format(new java.util.Date(k.file.lastModified()));
            TextView label = new TextView(this);
            label.setText(note);
            label.setTextColor(Color.WHITE);
            label.setTextSize(14);
            label.setPadding(dp(8), dp(4), dp(8), dp(4));
            label.setBackground(new GradientDrawable(GradientDrawable.Orientation.BOTTOM_TOP, new int[]{Color.argb(170, 0, 0, 0), Color.TRANSPARENT}));
            cell.addView(label, new FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT, Gravity.BOTTOM));
            final TextView tick = new TextView(this);
            tick.setGravity(Gravity.CENTER);
            tick.setTextColor(Color.WHITE);
            tick.setTextSize(20);
            FrameLayout.LayoutParams tl = new FrameLayout.LayoutParams(dp(40), dp(40), Gravity.TOP | Gravity.END);
            tl.setMargins(0, dp(6), dp(6), 0);
            cell.addView(tick, tl);
            final Runnable paint = () -> {
                boolean on = chosen.contains(k.file.getPath());
                GradientDrawable c = new GradientDrawable();
                c.setShape(GradientDrawable.OVAL);
                c.setColor(on ? GREEN : Color.argb(90, 0, 0, 0));
                c.setStroke(dp(2), Color.WHITE);
                tick.setBackground(c);
                tick.setText(on ? "✓" : "");
                cell.setForeground(on ? null : new android.graphics.drawable.ColorDrawable(Color.argb(k.state == Photos.NEW ? 60 : 120, 0, 0, 0)));
            };
            paint.run();
            paints.add(paint);
            cell.setOnClickListener(v -> {
                String key = k.file.getPath();
                if (!chosen.remove(key)) chosen.add(key);
                paint.run();
                count.run();
            });
            g.addView(cell);
        }
        ScrollView sv = new ScrollView(this);
        sv.addView(g);
        col.addView(sv, new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, 0, 1));
        return col;
    }

    private void bringChosen() {
        List<File> files = new java.util.ArrayList<>();
        for (Photos.Cam k : picking) if (chosen.contains(k.file.getPath())) files.add(k.file);
        picking = null;
        thumbWork.shutdownNow(); // the camera's thumbnails are no longer needed
        thumbWork = Executors.newSingleThreadExecutor();
        if (files.isEmpty()) { show(); return; }
        bringing = true;
        bring(files);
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
        final int gen = shown;
        (thumb ? thumbWork : work).execute(() -> {
            if (thumb && gen != shown) return; // the screen was rebuilt: this view is gone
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
