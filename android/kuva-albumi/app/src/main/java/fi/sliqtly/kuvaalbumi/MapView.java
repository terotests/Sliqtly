package fi.sliqtly.kuvaalbumi;

import android.animation.ValueAnimator;
import android.content.Context;
import android.graphics.Bitmap;
import android.graphics.Canvas;
import android.graphics.Color;
import android.graphics.Paint;
import android.graphics.Path;
import android.graphics.Rect;
import android.graphics.RectF;
import android.view.GestureDetector;
import android.view.MotionEvent;
import android.view.ScaleGestureDetector;
import android.view.View;
import android.view.animation.DecelerateInterpolator;
import android.widget.OverScroller;

import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Map;

/**
 * The offline map with the photos as round pictures. Drag to move, pinch
 * or double-tap to zoom. Photos near each other on the screen are one
 * bubble with a count; tapping it zooms in, or opens the photos when they
 * are in the same place.
 */
public class MapView extends View {
    public interface Listener {
        void open(List<Album.Photo> photos);
    }

    private static final int SEA = Color.parseColor("#A9CFE6");
    private static final int LAND = Color.parseColor("#EFEBDF");
    private static final int LAKE = Color.parseColor("#A9CFE6");
    private static final int RIVER = Color.parseColor("#7FB2DA");
    private static final int REGION = Color.parseColor("#B9AFC6");
    private static final int BORDER = Color.parseColor("#9A5C8A");
    private static final int ROAD = Color.parseColor("#E39A6B");
    private static final int INK = Color.parseColor("#2B2B2B");

    private final MapData map;
    private List<Album.Photo> photos = new ArrayList<>();
    private Listener listener;
    private final float dp;

    // view: centre (Web Mercator) and pixels per unit
    private double cx, cy, s;
    private boolean placed;

    private final Paint fill = new Paint(Paint.ANTI_ALIAS_FLAG);
    private final Paint line = new Paint(Paint.ANTI_ALIAS_FLAG);
    private final Paint label = new Paint(Paint.ANTI_ALIAS_FLAG);
    private final Paint halo = new Paint(Paint.ANTI_ALIAS_FLAG);
    private final Paint ring = new Paint(Paint.ANTI_ALIAS_FLAG);
    private final Paint badge = new Paint(Paint.ANTI_ALIAS_FLAG);
    private final Paint badgeText = new Paint(Paint.ANTI_ALIAS_FLAG);
    private final Paint pic = new Paint(Paint.FILTER_BITMAP_FLAG | Paint.ANTI_ALIAS_FLAG);

    private final ScaleGestureDetector pinch;
    private final GestureDetector gestures;
    private final OverScroller fling;
    private ValueAnimator anim;

    private static final class Cluster {
        float sx, sy;
        final List<Album.Photo> photos = new ArrayList<>();
        double x0 = 9, y0 = 9, x1 = -9, y1 = -9;
    }

    private final List<Cluster> clusters = new ArrayList<>();
    private final Runnable redraw = this::invalidate;

    public MapView(Context c, MapData map) {
        super(c);
        this.map = map;
        dp = c.getResources().getDisplayMetrics().density;
        line.setStyle(Paint.Style.STROKE);
        line.setStrokeJoin(Paint.Join.ROUND);
        line.setStrokeCap(Paint.Cap.ROUND);
        label.setColor(INK);
        label.setTextSize(15 * dp);
        halo.setColor(Color.argb(220, 255, 255, 255));
        halo.setTextSize(15 * dp);
        halo.setStyle(Paint.Style.STROKE);
        halo.setStrokeWidth(4 * dp);
        ring.setStyle(Paint.Style.STROKE);
        ring.setColor(Color.WHITE);
        ring.setStrokeWidth(4 * dp);
        badge.setColor(Color.parseColor("#E4572E"));
        badgeText.setColor(Color.WHITE);
        badgeText.setTextSize(15 * dp);
        badgeText.setFakeBoldText(true);
        badgeText.setTextAlign(Paint.Align.CENTER);
        fling = new OverScroller(c);

        pinch = new ScaleGestureDetector(c, new ScaleGestureDetector.SimpleOnScaleGestureListener() {
            @Override
            public boolean onScale(ScaleGestureDetector d) {
                zoomAt(d.getFocusX(), d.getFocusY(), d.getScaleFactor());
                return true;
            }
        });
        gestures = new GestureDetector(c, new GestureDetector.SimpleOnGestureListener() {
            @Override
            public boolean onDown(MotionEvent e) {
                stop();
                return true;
            }

            @Override
            public boolean onScroll(MotionEvent a, MotionEvent b, float dx, float dy) {
                cx += dx / s;
                cy += dy / s;
                clamp();
                invalidate();
                return true;
            }

            @Override
            public boolean onFling(MotionEvent a, MotionEvent b, float vx, float vy) {
                fling.fling(0, 0, (int) -vx, (int) -vy, -100000, 100000, -100000, 100000);
                flingX = 0;
                flingY = 0;
                postInvalidateOnAnimation();
                return true;
            }

            @Override
            public boolean onDoubleTap(MotionEvent e) {
                animateTo(cx + (e.getX() - getWidth() / 2.0) / s, cy + (e.getY() - getHeight() / 2.0) / s, s * 2.5);
                return true;
            }

            @Override
            public boolean onSingleTapConfirmed(MotionEvent e) {
                tap(e.getX(), e.getY());
                return true;
            }
        });
    }

    private int flingX, flingY;

    public void setListener(Listener l) {
        listener = l;
    }

    public void setPhotos(List<Album.Photo> all) {
        photos = new ArrayList<>();
        for (Album.Photo p : all) if (p.placed()) photos.add(p);
        invalidate();
    }

    /** the whole of Finland and Sweden */
    public void home() {
        fitBox(MapData.FX0, MapData.FY0, MapData.FX1, MapData.FY1, true);
    }

    /** to one photo, close enough to see the town */
    public void show(Album.Photo p) {
        if (getWidth() == 0) {
            pending = p;
            return;
        }
        animateTo(p.x, p.y, 256 * Math.pow(2, 12));
    }

    private Album.Photo pending;

    public void zoomBy(double f) {
        animateTo(cx, cy, s * f);
    }

    @Override
    protected void onSizeChanged(int w, int h, int ow, int oh) {
        super.onSizeChanged(w, h, ow, oh);
        if (!placed) {
            placed = true;
            fitBox(MapData.FX0, MapData.FY0, MapData.FX1, MapData.FY1, false);
            if (pending != null) {
                cx = pending.x;
                cy = pending.y;
                s = 256 * Math.pow(2, 12);
                clamp();
                pending = null;
            }
        } else {
            clamp();
        }
    }

    private void fitBox(double x0, double y0, double x1, double y1, boolean animate) {
        int w = Math.max(1, getWidth()), h = Math.max(1, getHeight());
        double ns = 0.92 * Math.min(w / Math.max(1e-9, x1 - x0), h / Math.max(1e-9, y1 - y0));
        if (animate) {
            animateTo((x0 + x1) / 2, (y0 + y1) / 2, ns);
        } else {
            cx = (x0 + x1) / 2;
            cy = (y0 + y1) / 2;
            s = ns;
            clamp();
            invalidate();
        }
    }

    private double minScale() {
        return Math.min(getWidth() / (MapData.X1 - MapData.X0), getHeight() / (MapData.Y1 - MapData.Y0));
    }

    private static final double MAX_SCALE = 256 * Math.pow(2, 17);

    private void clamp() {
        s = Math.max(minScale(), Math.min(MAX_SCALE, s));
        cx = Math.max(MapData.X0, Math.min(MapData.X1, cx));
        cy = Math.max(MapData.Y0, Math.min(MapData.Y1, cy));
    }

    private void zoomAt(float fx, float fy, double f) {
        double wx = cx + (fx - getWidth() / 2.0) / s;
        double wy = cy + (fy - getHeight() / 2.0) / s;
        s *= f;
        clamp();
        cx = wx - (fx - getWidth() / 2.0) / s;
        cy = wy - (fy - getHeight() / 2.0) / s;
        clamp();
        invalidate();
    }

    private void stop() {
        if (anim != null) anim.cancel();
        fling.forceFinished(true);
    }

    private void animateTo(final double tx, final double ty, double ts) {
        stop();
        final double fx = cx, fy = cy, fs = Math.log(s);
        final double lts = Math.log(Math.max(minScale(), Math.min(MAX_SCALE, ts)));
        anim = ValueAnimator.ofFloat(0, 1);
        anim.setDuration(450);
        anim.setInterpolator(new DecelerateInterpolator());
        anim.addUpdateListener(a -> {
            float t = (float) a.getAnimatedValue();
            cx = fx + (tx - fx) * t;
            cy = fy + (ty - fy) * t;
            s = Math.exp(fs + (lts - fs) * t);
            clamp();
            invalidate();
        });
        anim.start();
    }

    @Override
    public boolean onTouchEvent(MotionEvent e) {
        pinch.onTouchEvent(e);
        if (!pinch.isInProgress()) gestures.onTouchEvent(e);
        return true;
    }

    private float sx(double x) {
        return (float) ((x - cx) * s + getWidth() / 2.0);
    }

    private float sy(double y) {
        return (float) ((y - cy) * s + getHeight() / 2.0);
    }

    // --- drawing ---

    @Override
    protected void onDraw(Canvas c) {
        if (fling.computeScrollOffset()) {
            cx += (fling.getCurrX() - flingX) / s;
            cy += (fling.getCurrY() - flingY) / s;
            flingX = fling.getCurrX();
            flingY = fling.getCurrY();
            clamp();
            postInvalidateOnAnimation();
        }
        c.drawColor(SEA);
        double z = Math.log(s / 256) / Math.log(2);

        c.save();
        c.translate(getWidth() / 2f, getHeight() / 2f);
        c.scale((float) s, (float) s);
        c.translate((float) -(cx - MapData.OX), (float) -(cy - MapData.OY));
        fill.setColor(LAND);
        for (Path p : map.land) c.drawPath(p, fill);
        fill.setColor(LAKE);
        for (int i = 0; i < map.lakes.size(); i++) {
            if (map.lakeRank[i] <= z + 7) c.drawPath(map.lakes.get(i), fill);
        }
        lines(c, MapData.REGION, REGION, 1.0f, z >= 4 ? 15 : -1, z);
        lines(c, MapData.RIVER, RIVER, 1.4f, (int) Math.floor(z + 3), z);
        lines(c, MapData.ROAD, ROAD, 1.8f, (int) Math.floor(z + 1), z);
        lines(c, MapData.BORDER, BORDER, 2.2f, 15, z);
        c.restore();

        labels(c, z);
        bubbles(c);
    }

    private void lines(Canvas c, int kind, int color, float width, int maxRank, double z) {
        line.setColor(color);
        for (int r = 0; r <= Math.min(MapData.RANKS - 1, maxRank); r++) {
            Path p = map.lines[kind][r];
            if (p == null) continue;
            // the most important lines a little wider, everything wider up close
            float w = width * dp * (float) (1 + Math.max(0, z - 7) * 0.15) * (kind == MapData.ROAD && r <= 4 ? 1.4f : 1f);
            line.setStrokeWidth((float) (w / s));
            c.drawPath(p, line);
        }
    }

    private void labels(Canvas c, double z) {
        List<RectF> used = new ArrayList<>();
        float r = 3.5f * dp;
        for (MapData.Place p : map.places) {
            if (p.rank > z - 1) continue;
            float x = sx(p.x), y = sy(p.y);
            if (x < -200 || y < -50 || x > getWidth() + 200 || y > getHeight() + 50) continue;
            float tw = label.measureText(p.name);
            RectF box = new RectF(x - r, y - label.getTextSize(), x + r + 4 * dp + tw, y + r);
            boolean free = true;
            for (RectF u : used) {
                if (RectF.intersects(u, box)) {
                    free = false;
                    break;
                }
            }
            if (!free) continue;
            used.add(box);
            c.drawCircle(x, y, r, label);
            c.drawText(p.name, x + r + 3 * dp, y + 5 * dp, halo);
            c.drawText(p.name, x + r + 3 * dp, y + 5 * dp, label);
        }
    }

    private void bubbles(Canvas c) {
        clusters.clear();
        float cell = 84 * dp;
        Map<Long, Cluster> grid = new HashMap<>();
        float m = 60 * dp;
        for (Album.Photo p : photos) {
            float x = sx(p.x), y = sy(p.y);
            if (x < -m || y < -m || x > getWidth() + m || y > getHeight() + m) continue;
            long key = ((long) Math.floor(x / cell) << 32) ^ ((long) Math.floor(y / cell) & 0xffffffffL);
            Cluster k = grid.get(key);
            if (k == null) {
                k = new Cluster();
                grid.put(key, k);
                clusters.add(k);
            }
            k.photos.add(p);
            k.sx += x;
            k.sy += y;
            k.x0 = Math.min(k.x0, p.x);
            k.y0 = Math.min(k.y0, p.y);
            k.x1 = Math.max(k.x1, p.x);
            k.y1 = Math.max(k.y1, p.y);
        }
        float rad = 32 * dp;
        for (Cluster k : clusters) {
            k.sx /= k.photos.size();
            k.sy /= k.photos.size();
            Album.Photo first = k.photos.get(0);
            Bitmap b = Pictures.thumb(first.thumb, redraw);
            c.save();
            Path circle = new Path();
            circle.addCircle(k.sx, k.sy, rad, Path.Direction.CW);
            c.clipPath(circle);
            if (b != null) {
                int side = Math.min(b.getWidth(), b.getHeight());
                Rect src = new Rect((b.getWidth() - side) / 2, (b.getHeight() - side) / 2,
                        (b.getWidth() + side) / 2, (b.getHeight() + side) / 2);
                c.drawBitmap(b, src, new RectF(k.sx - rad, k.sy - rad, k.sx + rad, k.sy + rad), pic);
            } else {
                c.drawColor(Color.parseColor("#7A9CB8"));
            }
            c.restore();
            c.drawCircle(k.sx, k.sy, rad, ring);
            if (k.photos.size() > 1) {
                String n = String.valueOf(k.photos.size());
                float bw = Math.max(26 * dp, badgeText.measureText(n) + 14 * dp);
                float bx = k.sx + rad * 0.75f, by = k.sy - rad * 0.75f;
                c.drawRoundRect(new RectF(bx - bw / 2, by - 13 * dp, bx + bw / 2, by + 13 * dp), 13 * dp, 13 * dp, badge);
                c.drawText(n, bx, by + 5.5f * dp, badgeText);
            }
        }
    }

    private void tap(float x, float y) {
        Cluster hit = null;
        float best = 40 * dp * 40 * dp;
        for (Cluster k : clusters) {
            float d = (k.sx - x) * (k.sx - x) + (k.sy - y) * (k.sy - y);
            if (d < best) {
                best = d;
                hit = k;
            }
        }
        if (hit == null) return;
        // spread on the screen if zoomed in all the way
        double spread = Math.max(hit.x1 - hit.x0, hit.y1 - hit.y0) * MAX_SCALE;
        if (hit.photos.size() > 1 && spread > 60 * dp && s < MAX_SCALE * 0.99) {
            double pad = Math.max(hit.x1 - hit.x0, hit.y1 - hit.y0) * 0.6 + 1e-7;
            fitBox(hit.x0 - pad, hit.y0 - pad, hit.x1 + pad, hit.y1 + pad, true);
        } else if (listener != null) {
            listener.open(hit.photos);
        }
    }
}
