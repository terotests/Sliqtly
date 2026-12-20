package fi.sliqtly.kotivahti;

import android.app.Activity;
import android.graphics.Color;
import android.net.Uri;
import android.os.Bundle;
import android.util.Log;
import android.view.Gravity;
import android.view.View;
import android.view.ViewGroup;
import android.webkit.CookieManager;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceRequest;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.Button;
import android.widget.LinearLayout;
import android.widget.Toast;

/**
 * Helsingin Sanomat in a locked web view: only hs.fi and Sanoma's sign-in pages
 * open; any other link stays shut. The parent signs in once with the family's own
 * HS account; the session cookie stays in Kotivahti's web storage on this device.
 */
public class NewsActivity extends Activity {
    static final String START = "https://www.hs.fi/";
    /** HS Lasten uutiset, its own tile */
    static final String KIDS = "https://www.hs.fi/lastenuutiset/";
    static final String EXTRA_URL = "url";

    private String start = START;
    /** a page opens only on these hosts or their subdomains */
    static final String[] HOSTS = {"hs.fi", "sanoma.fi", "sanoma.com"};

    private WebView web;

    static boolean allowed(Uri u) {
        if (u == null || !"https".equals(u.getScheme()) || u.getHost() == null) return false;
        String h = u.getHost().toLowerCase();
        for (String a : HOSTS) if (h.equals(a) || h.endsWith("." + a)) return true;
        return false;
    }

    @Override
    protected void onCreate(Bundle b) {
        super.onCreate(b);
        String u = getIntent().getStringExtra(EXTRA_URL);
        if (u != null && allowed(Uri.parse(u))) start = u;
        LinearLayout col = new LinearLayout(this);
        col.setOrientation(LinearLayout.VERTICAL);
        col.setBackgroundColor(Color.WHITE);

        LinearLayout bar = new LinearLayout(this);
        bar.setGravity(Gravity.CENTER_VERTICAL);
        bar.addView(button("← Koti", new View.OnClickListener() {
            public void onClick(View v) { finish(); }
        }));
        bar.addView(button("Etusivu", new View.OnClickListener() {
            public void onClick(View v) { web.loadUrl(start); }
        }));
        col.addView(bar);

        web = new WebView(this);
        WebSettings s = web.getSettings();
        s.setJavaScriptEnabled(true); // hs.fi needs it
        s.setDomStorageEnabled(true);
        s.setSupportMultipleWindows(false); // target=_blank opens here, and goes through the check
        s.setAllowFileAccess(false);
        s.setAllowContentAccess(false);
        s.setMediaPlaybackRequiresUserGesture(true);
        CookieManager.getInstance().setAcceptCookie(true);
        CookieManager.getInstance().setAcceptThirdPartyCookies(web, true); // the sign-in
        web.setWebChromeClient(new WebChromeClient());
        web.setWebViewClient(new WebViewClient() {
            @Override
            public boolean shouldOverrideUrlLoading(WebView v, WebResourceRequest r) {
                Uri u = r.getUrl();
                if (allowed(u)) return false;
                // logcat shows what the sign-in needs, if a page of it is missing from HOSTS
                Log.i("kotivahti-news", "blocked " + u.getHost());
                if (r.isForMainFrame()) {
                    Toast.makeText(NewsActivity.this, "Tämä sivu ei aukea tässä.", Toast.LENGTH_SHORT).show();
                }
                return true;
            }
        });
        web.setDownloadListener((url, ua, cd, mime, len) -> { }); // no downloads
        col.addView(web, new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, 0, 1));
        setContentView(col);
        if (b != null) web.restoreState(b);
        else web.loadUrl(start);
    }

    private Button button(String label, View.OnClickListener l) {
        Button btn = new Button(this);
        btn.setText(label);
        btn.setAllCaps(false);
        btn.setOnClickListener(l);
        return btn;
    }

    @Override
    protected void onSaveInstanceState(Bundle b) {
        super.onSaveInstanceState(b);
        web.saveState(b);
    }

    @Override
    public void onBackPressed() {
        if (web.canGoBack()) web.goBack();
        else finish();
    }

    @Override
    protected void onPause() {
        super.onPause();
        CookieManager.getInstance().flush(); // the sign-in survives a restart
    }

    @Override
    protected void onDestroy() {
        web.destroy();
        super.onDestroy();
    }
}
