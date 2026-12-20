package fi.sliqtly.kotivahti;

import android.graphics.Canvas;
import android.graphics.Color;
import android.graphics.ColorFilter;
import android.graphics.Paint;
import android.graphics.Path;
import android.graphics.PixelFormat;
import android.graphics.RectF;
import android.graphics.drawable.Drawable;

/**
 * Drawn cartoon faces for the family screen (our own drawing, no pictures from
 * elsewhere). A contact keeps the key of its face; "" shows the first letter.
 */
final class Avatars {
    private Avatars() {}

    static final String[] KEYS = {"isa", "aiti", "mummo", "vaari", "tati", "seta", "veli", "sisko", "vauva", "kaveri", "kissa", "koira"};
    static final String[] NAMES = {"Isä", "Äiti", "Mummo", "Vaari", "Täti", "Setä", "Veli", "Sisko", "Vauva", "Kaveri", "Kissa", "Koira"};

    /** a face from the name when none was picked: "Äiti" → aiti */
    static String guess(String name) {
        String n = name == null ? "" : name.toLowerCase();
        if (n.contains("isä") || n.contains("iskä") || n.contains("faija")) return "isa";
        if (n.contains("äiti") || n.contains("äiskä") || n.contains("mamma")) return "aiti";
        if (n.contains("mummo") || n.contains("mummi") || n.contains("isoäiti") || n.contains("mumma")) return "mummo";
        if (n.contains("vaari") || n.contains("pappa") || n.contains("ukki") || n.contains("isoisä")) return "vaari";
        if (n.contains("täti")) return "tati";
        if (n.contains("setä") || n.contains("eno")) return "seta";
        return "";
    }

    static Drawable of(String key) {
        return new Face(key);
    }

    private static final class Face extends Drawable {
        private final String k;
        private final Paint p = new Paint(Paint.ANTI_ALIAS_FLAG);

        Face(String key) {
            k = key;
        }

        private void fill(int c) {
            p.setStyle(Paint.Style.FILL);
            p.setColor(c);
        }

        private void stroke(int c, float w) {
            p.setStyle(Paint.Style.STROKE);
            p.setStrokeWidth(w);
            p.setStrokeCap(Paint.Cap.ROUND);
            p.setColor(c);
        }

        @Override
        public void draw(Canvas c) {
            float s = Math.min(getBounds().width(), getBounds().height()) / 100f;
            c.save();
            c.translate(getBounds().left, getBounds().top);
            c.scale(s, s);
            c.clipPath(circle(50, 50, 50));

            int bg, shirt, hair, skin = Color.parseColor("#F6C9A0");
            switch (k) {
                case "isa": bg = 0xFF5B9BD5; shirt = 0xFF2E5C8A; hair = 0xFF5A3A22; break;
                case "aiti": bg = 0xFFE88FB0; shirt = 0xFFB03A6E; hair = 0xFF8B4A1E; break;
                case "mummo": bg = 0xFFB9A3E3; shirt = 0xFF7653B8; hair = 0xFFDADADA; break;
                case "vaari": bg = 0xFF8CC98C; shirt = 0xFF3F7F3F; hair = 0xFFE6E6E6; break;
                case "tati": bg = 0xFFF2B35B; shirt = 0xFFC2701A; hair = 0xFF2B2B2B; break;
                case "seta": bg = 0xFF6FC3C3; shirt = 0xFF2F7F7F; hair = 0xFFB5651D; break;
                case "veli": bg = 0xFF7FB3FF; shirt = 0xFFE4572E; hair = 0xFFE0B040; break;
                case "sisko": bg = 0xFFFFA8C5; shirt = 0xFF8E44AD; hair = 0xFFE0B040; break;
                case "vauva": bg = 0xFFFFE08A; shirt = 0xFFFFFFFF; hair = 0xFFE0B040; break;
                case "kissa": bg = 0xFFB8E0F5; shirt = 0; hair = 0xFFF0A040; skin = 0xFFF0A040; break;
                case "koira": bg = 0xFFC9E6A8; shirt = 0; hair = 0xFF8B5A2B; skin = 0xFFD9A66B; break;
                default: bg = 0xFF9FB3C8; shirt = 0xFF4A6A8A; hair = 0xFF3A2A1A; break;
            }
            fill(bg);
            c.drawRect(0, 0, 100, 100, p);

            if (k.equals("kissa") || k.equals("koira")) {
                animal(c, skin, hair);
                c.restore();
                return;
            }

            // shoulders
            fill(shirt);
            c.drawOval(new RectF(14, 76, 86, 122), p);
            if (k.equals("vauva")) {
                fill(0xFF8FD0F0);
                c.drawOval(new RectF(40, 74, 60, 84), p); // a bib
            }

            // long hair goes behind the head
            if (k.equals("aiti") || k.equals("sisko") || k.equals("tati")) {
                fill(hair);
                c.drawRoundRect(new RectF(24, 28, 76, k.equals("tati") ? 66 : 80), 22, 22, p);
            }

            // head and ears
            float r = k.equals("vauva") ? 26 : 23;
            fill(skin);
            c.drawCircle(27, 50, 5, p);
            c.drawCircle(73, 50, 5, p);
            c.drawCircle(50, 48, r, p);

            // hair on top
            fill(hair);
            switch (k) {
                case "vaari":
                    c.drawOval(new RectF(25, 36, 35, 50), p);
                    c.drawOval(new RectF(65, 36, 75, 50), p);
                    break;
                case "mummo":
                    c.drawPath(cap(r), p);
                    c.drawCircle(50, 21, 9, p); // a bun
                    break;
                case "vauva":
                    stroke(hair, 3);
                    Path curl = new Path();
                    curl.moveTo(50, 24);
                    curl.cubicTo(44, 18, 56, 14, 54, 22);
                    c.drawPath(curl, p);
                    break;
                case "sisko":
                    c.drawPath(cap(r), p);
                    fill(0xFFE4572E);
                    c.drawCircle(30, 30, 5, p); // hair bows
                    c.drawCircle(70, 30, 5, p);
                    break;
                case "veli":
                    c.drawPath(cap(r), p);
                    c.drawCircle(42, 27, 6, p); // a tuft
                    c.drawCircle(52, 25, 6, p);
                    break;
                default:
                    c.drawPath(cap(r), p);
            }

            // face
            int ink = 0xFF2B2B2B;
            fill(ink);
            float ey = k.equals("vauva") ? 50 : 48;
            c.drawCircle(41, ey, 2.8f, p);
            c.drawCircle(59, ey, 2.8f, p);
            fill(0x55FF6F6F);
            c.drawCircle(35, 57, 4, p);
            c.drawCircle(65, 57, 4, p);
            if (k.equals("isa") || k.equals("seta") || k.equals("vaari")) {
                // a beard or a moustache
                fill(hair);
                if (k.equals("vaari")) {
                    Path b = new Path();
                    b.moveTo(32, 54);
                    b.quadTo(50, 86, 68, 54);
                    b.quadTo(50, 64, 32, 54);
                    c.drawPath(b, p);
                } else if (k.equals("isa")) {
                    c.drawOval(new RectF(41, 55, 59, 61), p);
                } else {
                    Path b = new Path();
                    b.moveTo(30, 50);
                    b.quadTo(50, 80, 70, 50);
                    b.quadTo(50, 62, 30, 50);
                    c.drawPath(b, p);
                }
            }
            stroke(0xFF8A3A2A, 2.4f);
            c.drawArc(new RectF(42, 54, 58, 64), 20, 140, false, p); // a smile
            if (k.equals("mummo") || k.equals("vaari") || k.equals("tati")) {
                stroke(ink, 1.8f);
                c.drawCircle(41, ey, 6.5f, p); // glasses
                c.drawCircle(59, ey, 6.5f, p);
                c.drawLine(47.5f, ey, 52.5f, ey, p);
            }
            if (k.equals("aiti") || k.equals("tati")) {
                fill(0xFFFFD23F);
                c.drawCircle(27, 57, 2.5f, p); // earrings
                c.drawCircle(73, 57, 2.5f, p);
            }
            c.restore();
        }

        /** hair over the top of the head */
        private Path cap(float r) {
            Path h = new Path();
            h.addArc(new RectF(50 - r - 1, 48 - r - 2, 50 + r + 1, 48 + r), 180, 180);
            h.lineTo(50 + r + 1, 44);
            h.quadTo(50, 32, 50 - r - 1, 44);
            h.close();
            return h;
        }

        private void animal(Canvas c, int fur, int dark) {
            fill(fur);
            if (k.equals("kissa")) {
                Path ears = new Path();
                ears.moveTo(26, 40); ears.lineTo(30, 14); ears.lineTo(46, 30); ears.close();
                ears.moveTo(74, 40); ears.lineTo(70, 14); ears.lineTo(54, 30); ears.close();
                c.drawPath(ears, p);
            } else {
                fill(dark);
                c.drawOval(new RectF(16, 28, 34, 64), p); // floppy ears
                c.drawOval(new RectF(66, 28, 84, 64), p);
                fill(fur);
            }
            c.drawCircle(50, 52, 28, p);
            fill(0xFFFFF4E6);
            c.drawOval(new RectF(36, 54, 64, 76), p); // the muzzle
            fill(0xFF2B2B2B);
            c.drawCircle(40, 46, 3.2f, p);
            c.drawCircle(60, 46, 3.2f, p);
            c.drawOval(new RectF(45, 56, 55, 62), p); // the nose
            stroke(0xFF2B2B2B, 1.8f);
            c.drawLine(50, 62, 50, 66, p);
            c.drawArc(new RectF(42, 62, 50, 70), 0, 160, false, p);
            c.drawArc(new RectF(50, 62, 58, 70), 20, 160, false, p);
            if (k.equals("kissa")) {
                c.drawLine(30, 60, 42, 62, p);
                c.drawLine(30, 66, 42, 64, p);
                c.drawLine(70, 60, 58, 62, p);
                c.drawLine(70, 66, 58, 64, p);
            }
        }

        private static Path circle(float x, float y, float r) {
            Path c = new Path();
            c.addCircle(x, y, r, Path.Direction.CW);
            return c;
        }

        @Override public void setAlpha(int a) { p.setAlpha(a); }
        @Override public void setColorFilter(ColorFilter f) { p.setColorFilter(f); }
        @Override public int getOpacity() { return PixelFormat.TRANSLUCENT; }
    }
}
