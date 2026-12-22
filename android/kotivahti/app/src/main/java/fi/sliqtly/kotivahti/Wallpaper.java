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
            } catch (Exception e) {
                bitmap = null;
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
}
