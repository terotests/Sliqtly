package fi.sliqtly.kotivahti;

import android.content.Context;
import android.graphics.Color;
import android.graphics.Typeface;
import android.graphics.drawable.GradientDrawable;
import android.view.Gravity;
import android.widget.FrameLayout;
import android.widget.TextView;

/** a red dot with a number: new messages on the Perhe tile and on a person's face */
final class Badge {
    private Badge() {}

    static TextView make(Context c, int n) {
        TextView t = new TextView(c);
        t.setText(n > 9 ? "9+" : String.valueOf(n));
        t.setTextColor(Color.WHITE);
        t.setTypeface(Typeface.DEFAULT_BOLD);
        t.setTextSize(n > 9 ? 14 : 17);
        t.setGravity(Gravity.CENTER);
        GradientDrawable g = new GradientDrawable();
        g.setShape(GradientDrawable.OVAL);
        g.setColor(Color.parseColor("#E53935"));
        g.setStroke(Math.round(2 * c.getResources().getDisplayMetrics().density), Color.WHITE);
        t.setBackground(g);
        t.setElevation(12 * c.getResources().getDisplayMetrics().density); // over the tile's shadow
        // a gentle pulse so it is noticed
        android.animation.ObjectAnimator a = android.animation.ObjectAnimator.ofPropertyValuesHolder(t,
                android.animation.PropertyValuesHolder.ofFloat("scaleX", 1f, 1.15f),
                android.animation.PropertyValuesHolder.ofFloat("scaleY", 1f, 1.15f));
        a.setDuration(700);
        a.setRepeatMode(android.animation.ValueAnimator.REVERSE);
        a.setRepeatCount(android.animation.ValueAnimator.INFINITE);
        a.start();
        return t;
    }

    static FrameLayout.LayoutParams params(Context c, int sizeDp) {
        int px = Math.round(sizeDp * c.getResources().getDisplayMetrics().density);
        return new FrameLayout.LayoutParams(px, px, Gravity.TOP | Gravity.END);
    }
}
