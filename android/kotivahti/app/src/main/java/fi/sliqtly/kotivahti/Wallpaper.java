package fi.sliqtly.kotivahti;

import android.content.Context;
import android.graphics.Bitmap;
import android.graphics.BitmapFactory;
import android.graphics.Canvas;
import android.graphics.ColorFilter;
import android.graphics.LinearGradient;
import android.graphics.Paint;
import android.graphics.PixelFormat;
import android.graphics.Rect;
import android.graphics.Shader;
import android.graphics.drawable.Drawable;

import java.io.InputStream;
import java.util.Calendar;

/**
 * The home screen's background: a Finnish landscape for the season (assets/taustat/<season>.jpg,
 * portrait 1080x1920), centre-cropped under a dark veil so the clock and the tiles stay readable.
 * A season without a picture keeps the plain colour.
 */
final class Wallpaper {
    private Wallpaper() {}

    /** the season's name: talvi Dec–Mar, kevat Apr–May, kesa Jun–Aug, syksy Sep–Nov */
    static String season() {
        int m = Calendar.getInstance().get(Calendar.MONTH);
        if (m == Calendar.DECEMBER || m <= Calendar.MARCH) return "talvi";
        if (m <= Calendar.MAY) return "kevat";
        if (m <= Calendar.AUGUST) return "kesa";
        return "syksy";
    }

    /** who took the season's picture (CC BY / CC BY-SA need it shown), or null */
    static String credit(Context c) {
        try (InputStream in = c.getAssets().open("taustat/" + season() + ".txt")) {
            byte[] b = new byte[2048];
            int n = in.read(b);
            return n <= 0 ? null : new String(b, 0, n, "UTF-8").trim();
        } catch (Exception e) {
            return null;
        }
    }

    private static String loaded;
    private static Bitmap bitmap;
    private static Bitmap blurred; // 1/16 size: drawn scaled up it is a soft blur, for the glass
    private static final Rect shown = new Rect(); // the part of the picture the home screen shows
    private static int shownW, shownH; // the home screen's size

    /** true when the home screen has a picture behind it (glass looks right only then) */
    static boolean active() {
        return bitmap != null;
    }

    /** the background drawable, or null when this season has no picture */
    static Drawable get(Context c, int screenW, int screenH) {
        String s = season();
        if (!s.equals(loaded)) {
            loaded = s;
            bitmap = null;
            try (InputStream in = c.getAssets().open("taustat/" + s + ".jpg")) {
                BitmapFactory.Options o = new BitmapFactory.Options();
                o.inPreferredConfig = Bitmap.Config.RGB_565; // a photo under a veil: half the memory
                bitmap = BitmapFactory.decodeStream(in, null, o);
                if (bitmap != null) {
                    // twice down (1/4, then 1/16) so the small copy is smooth, not grainy
                    Bitmap q = Bitmap.createScaledBitmap(bitmap, Math.max(1, bitmap.getWidth() / 4), Math.max(1, bitmap.getHeight() / 4), true);
                    blurred = Bitmap.createScaledBitmap(q, Math.max(1, q.getWidth() / 4), Math.max(1, q.getHeight() / 4), true);
                    q.recycle();
                }
            } catch (Exception e) {
                bitmap = null;
                blurred = null;
            }
        }
        return bitmap == null ? null : new Crop(bitmap);
    }

    /** centre-crop the picture to the view, then darken: more at the top (clock) and the bottom */
    private static final class Crop extends Drawable {
        private final Bitmap b;
        private final Paint p = new Paint(Paint.FILTER_BITMAP_FLAG);
        private final Paint veil = new Paint();
        private final Rect src = new Rect();

        Crop(Bitmap b) { this.b = b; }

        @Override
        protected void onBoundsChange(Rect r) {
            float vw = r.width(), vh = r.height(), bw = b.getWidth(), bh = b.getHeight();
            if (vw <= 0 || vh <= 0) return;
            if (bw / bh > vw / vh) {
                int w = Math.round(bh * vw / vh);
                src.set((int) (bw - w) / 2, 0, (int) (bw + w) / 2, (int) bh);
            } else {
                int h = Math.round(bw * vh / vw);
                src.set(0, (int) (bh - h) / 2, (int) bw, (int) (bh + h) / 2);
            }
            shown.set(src);
            shownW = (int) vw;
            shownH = (int) vh;
            veil.setShader(new LinearGradient(0, r.top, 0, r.bottom,
                    new int[]{0x99000814, 0x66000814, 0x55000814, 0x99000814},
                    new float[]{0f, 0.35f, 0.7f, 1f}, Shader.TileMode.CLAMP));
        }

        @Override
        public void draw(Canvas c) {
            Rect r = getBounds();
            c.drawBitmap(b, src, r, p);
            c.drawRect(r, veil);
        }

        @Override public void setAlpha(int a) { p.setAlpha(a); }
        @Override public void setColorFilter(ColorFilter f) { p.setColorFilter(f); }
        @Override public int getOpacity() { return PixelFormat.OPAQUE; }
    }

    /**
     * Frosted glass for a panel or a tile: the blurred picture that lies behind the view, a white
     * tint, a sheen at the top and a light edge. The view's place is read when it draws, so it
     * follows layout changes without a live blur.
     */
    static Drawable glass(android.view.View host, float radius, boolean strong) {
        return new Glass(host, radius, strong);
    }

    private static final class Glass extends Drawable {
        private final android.view.View host;
        private final float r;
        private final boolean strong;
        private final Paint pic = new Paint(Paint.FILTER_BITMAP_FLAG | Paint.ANTI_ALIAS_FLAG);
        private final Paint tint = new Paint(Paint.ANTI_ALIAS_FLAG);
        private final Paint sheen = new Paint(Paint.ANTI_ALIAS_FLAG);
        private final Paint edge = new Paint(Paint.ANTI_ALIAS_FLAG);
        private final int[] at = new int[2];
        private final int[] home = new int[2];
        private final android.graphics.Path clip = new android.graphics.Path();
        private final android.graphics.RectF box = new android.graphics.RectF();

        Glass(android.view.View host, float r, boolean strong) {
            this.host = host;
            this.r = r;
            this.strong = strong;
            // the text panel is dark smoked glass (white text over a bright sky needs ≥ 4.5:1),
            // the tiles light frosted glass
            tint.setColor(strong ? 0xB0081626 : 0x50203A58); // tiles: blue-grey frost, white labels stay readable over snow
            edge.setStyle(Paint.Style.STROKE);
            edge.setStrokeWidth(Math.max(1.5f, r / 14));
        }

        @Override
        protected void onBoundsChange(Rect b) {
            box.set(b);
            clip.reset();
            clip.addRoundRect(box, r, r, android.graphics.Path.Direction.CW);
            sheen.setShader(new LinearGradient(0, b.top, 0, b.top + b.height() * 0.55f,
                    strong ? 0x22FFFFFF : 0x40FFFFFF, 0x00FFFFFF, Shader.TileMode.CLAMP));
            edge.setShader(new LinearGradient(0, b.top, 0, b.bottom,
                    0xB0FFFFFF, 0x30FFFFFF, Shader.TileMode.CLAMP));
        }

        @Override
        public void draw(Canvas c) {
            int save = c.save();
            c.clipPath(clip);
            Bitmap bl = blurred;
            if (bl != null && shownW > 0 && shownH > 0) {
                host.getLocationInWindow(at);
                host.getRootView().getLocationInWindow(home);
                float x = at[0] - home[0], y = at[1] - home[1];
                float sx = shown.width() / (float) shownW, sy = shown.height() / (float) shownH;
                float k = bl.getWidth() / (float) bitmap.getWidth();
                Rect src = new Rect(
                        Math.round((shown.left + x * sx) * k), Math.round((shown.top + y * sy) * k),
                        Math.round((shown.left + (x + box.width()) * sx) * k), Math.round((shown.top + (y + box.height()) * sy) * k));
                c.drawBitmap(bl, src, box, pic);
                // the same veil the home screen has, so the glass is not brighter than its surroundings
                c.drawColor(0x55000814);
            }
            c.drawRect(box, tint);
            c.drawRect(box.left, box.top, box.right, box.top + box.height() * 0.55f, sheen);
            c.restoreToCount(save);
            float h = edge.getStrokeWidth() / 2;
            c.drawRoundRect(box.left + h, box.top + h, box.right - h, box.bottom - h, r, r, edge);
        }

        @Override public void setAlpha(int a) { pic.setAlpha(a); }
        @Override public void setColorFilter(ColorFilter f) { pic.setColorFilter(f); }
        @Override
        public void getOutline(android.graphics.Outline o) {
            o.setRoundRect(getBounds(), r); // the tile's shadow follows the round corners
            o.setAlpha(0.35f); // a soft shadow: the glass is see-through
        }

        @Override public int getOpacity() { return PixelFormat.TRANSLUCENT; }
    }
}
