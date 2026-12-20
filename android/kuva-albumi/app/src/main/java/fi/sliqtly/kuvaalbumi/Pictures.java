package fi.sliqtly.kuvaalbumi;

import android.graphics.Bitmap;
import android.graphics.BitmapFactory;
import android.graphics.Matrix;
import android.media.ExifInterface;
import android.os.Handler;
import android.os.Looper;
import android.util.LruCache;

import java.util.HashSet;
import java.util.Set;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

/**
 * Pictures from files, turned upright (EXIF orientation) and no bigger than
 * asked. Thumbnails are cached; a missing one is loaded in the background
 * and the callback runs on the main thread.
 */
public final class Pictures {
    private static final LruCache<String, Bitmap> thumbs = new LruCache<String, Bitmap>(24 * 1024 * 1024) {
        @Override
        protected int sizeOf(String k, Bitmap b) {
            return b.getByteCount();
        }
    };
    private static final ExecutorService pool = Executors.newFixedThreadPool(2);
    private static final Handler main = new Handler(Looper.getMainLooper());
    private static final Set<String> loading = new HashSet<>();

    /** a cached thumbnail, or null and `done` runs once it is loaded */
    public static Bitmap thumb(final String path, final Runnable done) {
        Bitmap b = thumbs.get(path);
        if (b != null || loading.contains(path)) return b;
        loading.add(path);
        pool.execute(() -> {
            final Bitmap got = load(path, 256);
            main.post(() -> {
                loading.remove(path);
                if (got != null) thumbs.put(path, got);
                if (done != null) done.run();
            });
        });
        return null;
    }

    /** the picture with its longer side at most `max` pixels, upright */
    public static Bitmap load(String path, int max) {
        try {
            BitmapFactory.Options o = new BitmapFactory.Options();
            o.inJustDecodeBounds = true;
            BitmapFactory.decodeFile(path, o);
            int side = Math.max(o.outWidth, o.outHeight);
            if (side <= 0) return null;
            int s = 1;
            while (side / (s * 2) >= max) s *= 2;
            o = new BitmapFactory.Options();
            o.inSampleSize = s;
            Bitmap b = BitmapFactory.decodeFile(path, o);
            if (b == null) return null;
            int deg = 0;
            boolean flip = false;
            switch (new ExifInterface(path).getAttributeInt(ExifInterface.TAG_ORIENTATION, 1)) {
                case ExifInterface.ORIENTATION_ROTATE_90: deg = 90; break;
                case ExifInterface.ORIENTATION_ROTATE_180: deg = 180; break;
                case ExifInterface.ORIENTATION_ROTATE_270: deg = 270; break;
                case ExifInterface.ORIENTATION_FLIP_HORIZONTAL: flip = true; break;
                case ExifInterface.ORIENTATION_TRANSPOSE: deg = 90; flip = true; break;
                case ExifInterface.ORIENTATION_TRANSVERSE: deg = 270; flip = true; break;
                case ExifInterface.ORIENTATION_FLIP_VERTICAL: deg = 180; flip = true; break;
                default: break;
            }
            if (deg == 0 && !flip) return b;
            Matrix m = new Matrix();
            if (flip) m.postScale(-1, 1);
            m.postRotate(deg);
            Bitmap r = Bitmap.createBitmap(b, 0, 0, b.getWidth(), b.getHeight(), m, true);
            if (r != b) b.recycle();
            return r;
        } catch (Exception | OutOfMemoryError e) {
            return null;
        }
    }

    public static void clear() {
        thumbs.evictAll();
    }
}
