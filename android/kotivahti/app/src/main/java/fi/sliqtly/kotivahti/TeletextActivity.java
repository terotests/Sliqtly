package fi.sliqtly.kotivahti;

import android.app.Activity;
import android.content.Context;
import android.graphics.Bitmap;
import android.graphics.Color;
import android.graphics.drawable.GradientDrawable;
import android.os.Bundle;
import android.text.InputType;
import android.view.Gravity;
import android.view.View;
import android.view.ViewGroup;
import android.view.inputmethod.EditorInfo;
import android.widget.Button;
import android.widget.EditText;
import android.widget.ImageView;
import android.widget.LinearLayout;
import android.widget.TextView;

/**
 * Teksti-TV on the whole screen, opened from the home panel: the front page
 * and news pages as buttons, any page by its number, a tap on the page (or
 * ‹ ›) turns its subpages.
 */
public class TeletextActivity extends Activity {
    static final String PAGE = "page";
    private static final int INK = Color.WHITE;

    private int page = 100;
    private int sub = 1;
    private int subs = 1;
    private ImageView img;
    private TextView where;
    private LinearLayout chips;
    private int loading; // the newest request: an older answer is dropped

    @Override
    protected void onCreate(Bundle b) {
        super.onCreate(b);
        page = getIntent().getIntExtra(PAGE, 100);
        LinearLayout root = new LinearLayout(this);
        root.setOrientation(LinearLayout.VERTICAL);
        root.setBackgroundColor(Color.BLACK);
        root.setPadding(dp(12), dp(6), dp(12), dp(12));

        LinearLayout bar = new LinearLayout(this);
        bar.setGravity(Gravity.CENTER_VERTICAL);
        bar.addView(flat("← Koti", 18, v -> finish()), new LinearLayout.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, dp(52)));
        bar.addView(new View(this), new LinearLayout.LayoutParams(0, 1, 1));
        final EditText num = new EditText(this);
        num.setHint("sivu");
        num.setInputType(InputType.TYPE_CLASS_NUMBER);
        num.setImeOptions(EditorInfo.IME_ACTION_GO);
        num.setTextSize(18);
        num.setTextColor(Color.parseColor("#111A24"));
        num.setHintTextColor(Color.parseColor("#7D8B99"));
        num.setGravity(Gravity.CENTER);
        GradientDrawable nb = new GradientDrawable();
        nb.setColor(Color.WHITE);
        nb.setCornerRadius(dp(18));
        num.setBackground(nb);
        bar.addView(num, new LinearLayout.LayoutParams(dp(96), dp(42)));
        Runnable go = () -> {
            try {
                int p = Integer.parseInt(num.getText().toString().trim());
                if (p >= 100 && p <= 899) open(p);
            } catch (Exception e) {
                // not a number
            }
            num.setText("");
            android.view.inputmethod.InputMethodManager im = (android.view.inputmethod.InputMethodManager) getSystemService(Context.INPUT_METHOD_SERVICE);
            if (im != null) im.hideSoftInputFromWindow(num.getWindowToken(), 0);
        };
        num.setOnEditorActionListener((v, a, e) -> {
            go.run();
            return true;
        });
        LinearLayout.LayoutParams glp = new LinearLayout.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, dp(42));
        glp.setMargins(dp(8), 0, 0, 0);
        bar.addView(chip("Avaa", false, go), glp);
        root.addView(bar);

        chips = new LinearLayout(this);
        chips.setGravity(Gravity.CENTER);
        root.addView(chips, new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, dp(52)));

        img = new ImageView(this);
        img.setScaleType(ImageView.ScaleType.FIT_CENTER);
        img.setAdjustViewBounds(true);
        img.setOnClickListener(v -> turn(1));
        root.addView(img, new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, 0, 1));

        LinearLayout nav = new LinearLayout(this);
        nav.setGravity(Gravity.CENTER);
        nav.addView(flat("‹", 32, v -> turn(-1)), new LinearLayout.LayoutParams(dp(80), dp(56)));
        where = new TextView(this);
        where.setTextColor(INK);
        where.setTextSize(18);
        where.setGravity(Gravity.CENTER);
        nav.addView(where, new LinearLayout.LayoutParams(dp(200), ViewGroup.LayoutParams.WRAP_CONTENT));
        nav.addView(flat("›", 32, v -> turn(1)), new LinearLayout.LayoutParams(dp(80), dp(56)));
        root.addView(nav);
        TextView src = new TextView(this);
        src.setText(Teletext.SOURCE);
        src.setTextColor(Color.parseColor("#8FA3B8"));
        src.setTextSize(13);
        src.setGravity(Gravity.CENTER);
        root.addView(src);
        setContentView(root);
        open(page);
    }

    private void open(int p) {
        page = p;
        sub = 1;
        subs = 1;
        chips.removeAllViews();
        for (int i = 0; i < Teletext.PAGES.length; i++) {
            final int pg = Teletext.PAGES[i];
            LinearLayout.LayoutParams lp = new LinearLayout.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, dp(40));
            lp.setMargins(dp(4), 0, dp(4), 0);
            chips.addView(chip(Teletext.NAMES[i] + " " + pg, pg == page, () -> open(pg)), lp);
        }
        load(true);
    }

    private void turn(int d) {
        if (subs <= 1) {
            load(true);
            return;
        }
        sub = (sub - 1 + d + subs) % subs + 1;
        load(false);
    }

    private void load(final boolean count) {
        final int p = page, s = sub, me = ++loading;
        Bitmap k = Teletext.kept(this, p, s);
        if (k != null) img.setImageBitmap(k);
        label();
        final Context app = getApplicationContext();
        new Thread(() -> {
            final int n = count ? Teletext.subpages(app, p) : subs;
            final Bitmap bm = Teletext.picture(app, p, s);
            runOnUiThread(() -> {
                if (me != loading) return;
                subs = n;
                if (bm != null) img.setImageBitmap(bm);
                else if (Teletext.kept(this, p, s) == null) img.setImageBitmap(null);
                label();
                if (bm == null) where.setText("Sivua " + p + " ei saatu");
            });
        }, "kotivahti-teletext").start();
    }

    private void label() {
        where.setText(page + (subs > 1 ? "  " + sub + "/" + subs : ""));
    }

    private Button chip(String s, boolean on, Runnable r) {
        Button b = new Button(this);
        b.setText(s);
        b.setAllCaps(false);
        b.setTextSize(15);
        b.setTextColor(on ? Color.BLACK : INK);
        b.setMinHeight(0);
        b.setMinimumHeight(0);
        b.setPadding(dp(12), 0, dp(12), 0);
        GradientDrawable g = new GradientDrawable();
        g.setColor(on ? Color.parseColor("#FFD27A") : Color.parseColor("#24507A"));
        g.setCornerRadius(dp(20));
        b.setBackground(g);
        b.setOnClickListener(v -> r.run());
        return b;
    }

    private Button flat(String s, int sp, View.OnClickListener l) {
        Button b = new Button(this);
        b.setText(s);
        b.setAllCaps(false);
        b.setTextSize(sp);
        b.setTextColor(INK);
        b.setBackgroundColor(Color.TRANSPARENT);
        b.setOnClickListener(l);
        return b;
    }

    private int dp(int v) {
        return Math.round(v * getResources().getDisplayMetrics().density);
    }
}
