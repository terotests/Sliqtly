package fi.sliqtly.kuvaalbumi;

import android.app.Activity;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.content.IntentFilter;
import android.graphics.Bitmap;
import android.graphics.Color;
import android.graphics.drawable.GradientDrawable;
import android.os.Bundle;
import android.view.Gravity;
import android.view.View;
import android.view.ViewGroup;
import android.widget.BaseAdapter;
import android.widget.FrameLayout;
import android.widget.GridView;
import android.widget.ImageView;
import android.widget.LinearLayout;
import android.widget.TextView;

import java.util.ArrayList;
import java.util.List;

/**
 * Kuva-albumi: the photos on the map of Finland and Sweden, or all of them
 * as a grid. The photos come from the Mac (mac/kuva-albumi.py).
 */
public class AlbumActivity extends Activity {
    public static final String RELOAD = "fi.sliqtly.kuvaalbumi.RELOAD";
    public static final String SHOW = "show";
    private static final int INK = Color.parseColor("#FFF8EF");
    private static final int BAR = Color.parseColor("#E616324F");
    private static final int BUTTON = Color.parseColor("#2E86AB");
    private static final int ACTIVE = Color.parseColor("#E4572E");

    static MapData map;
    static Album album = new Album();

    private FrameLayout root;
    private MapView mapView;
    private GridView grid;
    private TextView title, empty;
    private TextView mapButton, gridButton;
    private View zoomBox;
    private boolean showGrid;

    private final BroadcastReceiver reload = new BroadcastReceiver() {
        @Override
        public void onReceive(Context c, Intent i) {
            refresh(true);
        }
    };

    @Override
    protected void onCreate(Bundle b) {
        super.onCreate(b);
        try {
            if (map == null) map = new MapData(this);
        } catch (Exception e) {
            TextView t = text("Karttaa ei voitu avata.", 22);
            setContentView(t);
            return;
        }
        root = new FrameLayout(this);
        mapView = new MapView(this, map);
        mapView.setListener(photos -> open(photos, 0));
        root.addView(mapView);

        grid = new GridView(this);
        grid.setNumColumns(GridView.AUTO_FIT);
        grid.setColumnWidth(dp(160));
        grid.setVerticalSpacing(dp(6));
        grid.setHorizontalSpacing(dp(6));
        grid.setStretchMode(GridView.STRETCH_COLUMN_WIDTH);
        grid.setPadding(dp(6), dp(84), dp(6), dp(6));
        grid.setClipToPadding(false);
        grid.setBackgroundColor(Color.parseColor("#16324F"));
        grid.setAdapter(adapter);
        grid.setOnItemClickListener((parent, v, pos, id) -> open(album.photos, pos));
        grid.setVisibility(View.GONE);
        root.addView(grid);

        empty = text("Kuva-albumissa ei ole vielä kuvia.\nNe tuodaan Macilta Kuva-albumi-ohjelmalla.", 22);
        empty.setBackgroundColor(Color.parseColor("#B316324F"));
        empty.setPadding(dp(24), dp(24), dp(24), dp(24));
        root.addView(empty, new FrameLayout.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT,
                ViewGroup.LayoutParams.WRAP_CONTENT, Gravity.CENTER));

        root.addView(topBar(), new FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, dp(72), Gravity.TOP));
        zoomBox = zoomButtons();
        FrameLayout.LayoutParams zl = new FrameLayout.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT,
                ViewGroup.LayoutParams.WRAP_CONTENT, Gravity.BOTTOM | Gravity.END);
        zl.setMargins(0, 0, dp(16), dp(24));
        root.addView(zoomBox, zl);
        setContentView(root);
        refresh(true);
        handle(getIntent());
    }

    @Override
    protected void onNewIntent(Intent i) {
        super.onNewIntent(i);
        handle(i);
    }

    /** "show on the map" from a photo; "slideshow" (adb: am start --ez slideshow true) starts the show */
    private void handle(Intent i) {
        if (i != null && i.getBooleanExtra("slideshow", false) && mapView != null) {
            i.removeExtra("slideshow");
            slideshow();
            return;
        }
        String id = i == null ? null : i.getStringExtra(SHOW);
        if (id == null || mapView == null) return;
        for (Album.Photo p : album.photos) {
            if (p.id.equals(id) && p.placed()) {
                setGrid(false);
                mapView.show(p);
                break;
            }
        }
    }

    @Override
    protected void onResume() {
        super.onResume();
        if (root == null) return;
        registerReceiver(reload, new IntentFilter(RELOAD), Context.RECEIVER_NOT_EXPORTED);
        refresh(false);
    }

    @Override
    protected void onPause() {
        super.onPause();
        if (root != null) unregisterReceiver(reload);
    }

    private void refresh(boolean force) {
        if (!force && Album.stamp(this) == album.stamp) return;
        album = Album.load(this);
        Pictures.clear();
        mapView.setPhotos(album.photos);
        adapter.notifyDataSetChanged();
        int placed = 0;
        for (Album.Photo p : album.photos) if (p.placed()) placed++;
        title.setText(album.photos.isEmpty() ? "Kuva-albumi"
                : "Kuva-albumi · " + album.photos.size() + " kuvaa" + (placed < album.photos.size() ? ", kartalla " + placed : ""));
        empty.setVisibility(album.photos.isEmpty() ? View.VISIBLE : View.GONE);
    }

    private void open(List<Album.Photo> photos, int at) {
        open(photos, at, false);
    }

    private void open(List<Album.Photo> photos, int at, boolean play) {
        ArrayList<String> ids = new ArrayList<>();
        for (Album.Photo p : photos) ids.add(p.id);
        startActivity(new Intent(this, PhotoActivity.class)
                .putStringArrayListExtra(PhotoActivity.IDS, ids)
                .putExtra(PhotoActivity.AT, at)
                .putExtra(PhotoActivity.PLAY, play));
    }

    /** all photos in a random order, a few seconds each */
    private void slideshow() {
        if (album.photos.isEmpty()) return;
        List<Album.Photo> mixed = new ArrayList<>(album.photos);
        java.util.Collections.shuffle(mixed);
        open(mixed, 0, true);
    }

    private void setGrid(boolean on) {
        showGrid = on;
        grid.setVisibility(on ? View.VISIBLE : View.GONE);
        zoomBox.setVisibility(on ? View.GONE : View.VISIBLE);
        mapButton.setBackground(rounded(on ? BUTTON : ACTIVE));
        gridButton.setBackground(rounded(on ? ACTIVE : BUTTON));
    }

    @Override
    public void onBackPressed() {
        if (showGrid) setGrid(false);
        else super.onBackPressed();
    }

    // --- views ---

    private View topBar() {
        LinearLayout bar = new LinearLayout(this);
        bar.setGravity(Gravity.CENTER_VERTICAL);
        bar.setBackgroundColor(BAR);
        bar.setPadding(dp(16), 0, dp(8), 0);
        title = text("Kuva-albumi", 20);
        title.setGravity(Gravity.START | Gravity.CENTER_VERTICAL);
        title.setSingleLine(true);
        title.setEllipsize(android.text.TextUtils.TruncateAt.END);
        bar.addView(title, new LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1));
        mapButton = button("Kartta", () -> setGrid(false));
        gridButton = button("Kaikki", () -> setGrid(true));
        bar.addView(mapButton);
        bar.addView(gridButton);
        TextView show = button("▶ Kuvashow", this::slideshow);
        show.setBackground(rounded(Color.parseColor("#3C9D5D")));
        bar.addView(show);
        // a phone standing up: no room for the title, the buttons share the bar
        if (getResources().getConfiguration().screenWidthDp < 520) {
            title.setVisibility(View.GONE);
            bar.setGravity(Gravity.CENTER);
            bar.setPadding(dp(4), 0, dp(4), 0);
            show.setText("▶ Show");
        }
        setGridButtons();
        return bar;
    }

    private void setGridButtons() {
        mapButton.setBackground(rounded(ACTIVE));
        gridButton.setBackground(rounded(BUTTON));
    }

    private View zoomButtons() {
        LinearLayout col = new LinearLayout(this);
        col.setOrientation(LinearLayout.VERTICAL);
        col.addView(round("+", () -> mapView.zoomBy(2)));
        col.addView(round("−", () -> mapView.zoomBy(0.5)));
        col.addView(round("⌂", () -> mapView.home()));
        return col;
    }

    private TextView round(String s, Runnable r) {
        TextView t = text(s, 30);
        t.setBackground(rounded(BUTTON));
        LinearLayout.LayoutParams lp = new LinearLayout.LayoutParams(dp(64), dp(64));
        lp.setMargins(0, dp(10), 0, 0);
        t.setLayoutParams(lp);
        t.setOnClickListener(v -> r.run());
        return t;
    }

    private TextView button(String s, Runnable r) {
        TextView t = text(s, 16);
        t.setSingleLine(true);
        t.setPadding(dp(14), 0, dp(14), 0);
        LinearLayout.LayoutParams lp = new LinearLayout.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, dp(44));
        lp.setMargins(dp(6), 0, 0, 0);
        t.setLayoutParams(lp);
        t.setOnClickListener(v -> r.run());
        return t;
    }

    private TextView text(String s, int sp) {
        TextView t = new TextView(this);
        t.setText(s);
        t.setTextColor(INK);
        t.setTextSize(sp);
        t.setGravity(Gravity.CENTER);
        return t;
    }

    private GradientDrawable rounded(int color) {
        GradientDrawable g = new GradientDrawable();
        g.setColor(color);
        g.setCornerRadius(dp(26));
        return g;
    }

    private int dp(int v) {
        return Math.round(v * getResources().getDisplayMetrics().density);
    }

    // --- the grid ---

    /** thumbnails arrive one by one: redraw the grid at most every 150 ms */
    private final Runnable gridRefresh = new Runnable() {
        public void run() {
            if (grid == null) return;
            grid.removeCallbacks(redrawGrid);
            grid.postDelayed(redrawGrid, 150);
        }
    };
    private final Runnable redrawGrid = () -> this.adapter.notifyDataSetChanged();

    private final BaseAdapter adapter = new BaseAdapter() {
        @Override
        public int getCount() {
            return album.photos.size();
        }

        @Override
        public Object getItem(int i) {
            return album.photos.get(i);
        }

        @Override
        public long getItemId(int i) {
            return i;
        }

        @Override
        public View getView(int i, View v, ViewGroup parent) {
            FrameLayout cell;
            ImageView iv;
            TextView tv;
            if (v == null) {
                cell = new FrameLayout(AlbumActivity.this);
                iv = new ImageView(AlbumActivity.this);
                iv.setScaleType(ImageView.ScaleType.CENTER_CROP);
                iv.setBackgroundColor(Color.parseColor("#24507A"));
                cell.addView(iv, new FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, dp(160)));
                tv = text("", 14);
                tv.setShadowLayer(4, 0, 0, Color.BLACK);
                tv.setPadding(dp(6), 0, dp(6), dp(4));
                cell.addView(tv, new FrameLayout.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT,
                        ViewGroup.LayoutParams.WRAP_CONTENT, Gravity.BOTTOM | Gravity.START));
            } else {
                cell = (FrameLayout) v;
                iv = (ImageView) cell.getChildAt(0);
                tv = (TextView) cell.getChildAt(1);
            }
            Album.Photo p = album.photos.get(i);
            tv.setText(p.day() + (p.placed() ? "  📍" : ""));
            Bitmap b = Pictures.thumb(p.thumb, gridRefresh);
            iv.setImageBitmap(b);
            return cell;
        }
    };
}
