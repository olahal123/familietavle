package no.storevarveien.tavle;

import android.app.Activity;
import android.app.AlertDialog;
import android.content.Intent;
import android.content.SharedPreferences;
import android.graphics.Color;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.provider.Settings;
import android.text.InputType;
import android.view.KeyEvent;
import android.view.View;
import android.view.ViewGroup;
import android.view.WindowManager;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceError;
import android.webkit.WebResourceRequest;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.webkit.RenderProcessGoneDetail;
import android.webkit.WebViewRenderProcess;
import android.webkit.WebViewRenderProcessClient;
import android.widget.Button;
import android.widget.EditText;
import android.widget.LinearLayout;
import android.widget.RadioButton;
import android.widget.RadioGroup;
import android.widget.TextView;

public class MainActivity extends Activity {

    private static final String BASE = "https://olahal123.github.io/familietavle/";
    private static final String[] VIEWS = {"index.html", "entre.html", "bad.html", "kjokken.html", "oversikt.html"};
    private static final String[] VIEW_NAMES = {"Familietavle (TV)", "Entré", "Bad", "Kjøkken", "Oversikt (hele huset)"};
    private static final long RELOAD_AFTER_MS = 3 * 60 * 60 * 1000L;

    private WebView web;
    private SharedPreferences prefs;
    private final Handler handler = new Handler(Looper.getMainLooper());
    private long lastLoad = 0;
    private boolean setupOpen = false;

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        prefs = getSharedPreferences("tavle", MODE_PRIVATE);
        getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON
                | WindowManager.LayoutParams.FLAG_SHOW_WHEN_LOCKED
                | WindowManager.LayoutParams.FLAG_TURN_SCREEN_ON);
        if (Build.VERSION.SDK_INT >= 27) { setShowWhenLocked(true); setTurnScreenOn(true); }

        lagWeb();
        hideSystemUi();

        if (prefs.getString("url", "").isEmpty()) showSetup(true);
        else loadBoard();
        handler.postDelayed(vakt, VAKT_MS);
    }

    /* ── Vakt: sjekker at siden lever (hjerteslag), og starter visningen på nytt hvis den henger eller krasjer ── */
    private static final long VAKT_MS = 60 * 1000L;
    private String sisteSlag = "";
    private int likeSlag = 0;
    private boolean aktiv = false;
    private long sisteSvar = 0;
    private final Runnable vakt = new Runnable() {
        @Override public void run() {
            try {
                if (aktiv && !setupOpen && web != null && lastLoad > 0 && System.currentTimeMillis() - lastLoad > 90 * 1000L) {
                    final long sendt = System.currentTimeMillis();
                    web.evaluateJavascript("(function(){return String(window.__slag||'')})()", v -> {
                        sisteSvar = System.currentTimeMillis();
                        String slag = v == null ? "" : v;
                        if (slag.isEmpty() || slag.equals("\"\"") || slag.equals("null")) return;
                        if (slag.equals(sisteSlag)) likeSlag++; else { likeSlag = 0; sisteSlag = slag; }
                        if (likeSlag >= 3) { likeSlag = 0; loadBoard(); }
                    });
                    // Svarer ikke siden på 3 minutter, er tråden låst – bygg visningen på nytt
                    if (sisteSvar > 0 && sendt - sisteSvar > 3 * VAKT_MS) { sisteSvar = 0; nyWeb(); }
                    else if (sisteSvar == 0) sisteSvar = sendt;
                }
            } catch (Exception ignored) {}
            handler.postDelayed(this, VAKT_MS);
        }
    };

    private void nyWeb() {
        try {
            if (web != null) { ((ViewGroup) web.getParent()).removeView(web); web.destroy(); }
        } catch (Exception ignored) {}
        lagWeb();
        hideSystemUi();
        loadBoard();
    }

    private void lagWeb() {
        web = new WebView(this);
        web.setBackgroundColor(Color.parseColor("#0B1220"));
        WebSettings s = web.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);
        s.setDatabaseEnabled(true);
        s.setMediaPlaybackRequiresUserGesture(false);
        s.setCacheMode(WebSettings.LOAD_NO_CACHE);
        s.setLoadWithOverviewMode(false);
        s.setUseWideViewPort(true);
        web.setWebChromeClient(new WebChromeClient());
        web.setWebViewClient(new WebViewClient() {
            @Override
            public void onReceivedError(WebView view, WebResourceRequest req, WebResourceError err) {
                if (req != null && req.isForMainFrame()) {
                    view.loadData("<html><body style='background:#0B1220;color:#cbd5e1;font:24px sans-serif;display:grid;place-items:center;height:95vh'>Får ikke kontakt med nettet – prøver igjen …</body></html>", "text/html; charset=utf-8", null);
                    handler.postDelayed(MainActivity.this::loadBoard, 15000);
                }
            }
            @Override
            public boolean onRenderProcessGone(WebView view, RenderProcessGoneDetail detail) {
                // Visningen krasjet (f.eks. tom for minne) – start den på nytt i stedet for å vise et frosset bilde
                handler.post(MainActivity.this::nyWeb);
                return true;
            }
            @Override
            public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest req) {
                Uri u = req.getUrl();
                if (u != null && "intent".equals(u.getScheme())) {
                    try { startActivity(Intent.parseUri(u.toString(), Intent.URI_INTENT_SCHEME)); } catch (Exception ignored) {}
                    return true;
                }
                return false;
            }
        });
        if (Build.VERSION.SDK_INT >= 29) {
            web.setWebViewRenderProcessClient(new WebViewRenderProcessClient() {
                @Override public void onRenderProcessUnresponsive(WebView view, WebViewRenderProcess rp) {
                    if (rp != null) rp.terminate();   // utløser onRenderProcessGone → ny visning
                }
                @Override public void onRenderProcessResponsive(WebView view, WebViewRenderProcess rp) {}
            });
        }
        setContentView(web);
    }

    private void loadBoard() {
        String url = prefs.getString("url", "");
        if (url.isEmpty()) return;
        lastLoad = System.currentTimeMillis();
        web.loadUrl(url);
    }

    @Override
    protected void onResume() {
        super.onResume();
        aktiv = true; sisteSvar = 0; likeSlag = 0;
        hideSystemUi();
        web.onResume();
        if (!setupOpen && lastLoad > 0 && System.currentTimeMillis() - lastLoad > RELOAD_AFTER_MS) loadBoard();
    }

    @Override
    protected void onPause() {
        super.onPause();
        aktiv = false;
        web.onPause();
    }

    @Override
    public void onWindowFocusChanged(boolean hasFocus) {
        super.onWindowFocusChanged(hasFocus);
        if (hasFocus) hideSystemUi();
    }

    @SuppressWarnings("deprecation")
    private void hideSystemUi() {
        getWindow().getDecorView().setSystemUiVisibility(
                View.SYSTEM_UI_FLAG_IMMERSIVE_STICKY
                        | View.SYSTEM_UI_FLAG_FULLSCREEN
                        | View.SYSTEM_UI_FLAG_HIDE_NAVIGATION
                        | View.SYSTEM_UI_FLAG_LAYOUT_STABLE
                        | View.SYSTEM_UI_FLAG_LAYOUT_HIDE_NAVIGATION
                        | View.SYSTEM_UI_FLAG_LAYOUT_FULLSCREEN);
    }

    /** Tilbake-knappen åpner innstillingene (siden trenger den ikke selv). */
    @Override
    public boolean onKeyDown(int keyCode, KeyEvent event) {
        if (keyCode == KeyEvent.KEYCODE_BACK || keyCode == KeyEvent.KEYCODE_MENU || keyCode == KeyEvent.KEYCODE_SETTINGS) {
            if (!setupOpen) showSetup(false);
            return true;
        }
        return super.onKeyDown(keyCode, event);
    }

    @Override
    public void onBackPressed() {
        if (!setupOpen) showSetup(false);
    }

    private int dp(int v) { return Math.round(v * getResources().getDisplayMetrics().density); }

    private void showSetup(boolean first) {
        setupOpen = true;
        LinearLayout box = new LinearLayout(this);
        box.setOrientation(LinearLayout.VERTICAL);
        box.setPadding(dp(20), dp(12), dp(20), dp(4));

        TextView t1 = new TextView(this);
        t1.setText("Hva skal denne skjermen vise?");
        t1.setTextSize(16);
        box.addView(t1);

        RadioGroup rg = new RadioGroup(this);
        int current = prefs.getInt("view", 0);
        for (int i = 0; i < VIEWS.length; i++) {
            RadioButton rb = new RadioButton(this);
            rb.setText(VIEW_NAMES[i]);
            rb.setId(1000 + i);
            rb.setTextSize(16);
            rg.addView(rb);
        }
        rg.check(1000 + current);
        box.addView(rg);

        TextView t2 = new TextView(this);
        t2.setText("Homey API-nøkkel");
        t2.setTextSize(16);
        t2.setPadding(0, dp(12), 0, 0);
        box.addView(t2);

        EditText key = new EditText(this);
        key.setSingleLine(true);
        key.setInputType(InputType.TYPE_CLASS_TEXT | InputType.TYPE_TEXT_VARIATION_VISIBLE_PASSWORD);
        key.setHint("Lim inn nøkkelen her");
        key.setText(prefs.getString("key", ""));
        box.addView(key, new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT));

        TextView hint = new TextView(this);
        hint.setText("På TV: skriv eller lim inn nøkkelen med tastaturet i Google TV-appen på mobilen.");
        hint.setTextSize(13);
        hint.setPadding(0, dp(4), 0, dp(8));
        box.addView(hint);

        Button home = new Button(this);
        home.setText("Bruk som startskjerm …");
        home.setOnClickListener(v -> {
            try { startActivity(new Intent(Settings.ACTION_HOME_SETTINGS)); }
            catch (Exception e) {
                try { startActivity(new Intent(Settings.ACTION_SETTINGS)); } catch (Exception ignored) {}
            }
        });
        box.addView(home);

        AlertDialog.Builder b = new AlertDialog.Builder(this, android.R.style.Theme_DeviceDefault_Dialog_Alert)
                .setTitle("Familietavle – innstillinger" + appVersjon())
                .setView(box)
                .setCancelable(!first)
                .setPositiveButton("Lagre", (d, w) -> {
                    int idx = Math.max(0, rg.getCheckedRadioButtonId() - 1000);
                    String k = key.getText().toString().trim();
                    String url = BASE + VIEWS[idx] + (k.isEmpty() ? "" : "?key=" + Uri.encode(k));
                    prefs.edit().putInt("view", idx).putString("key", k).putString("url", url).apply();
                    setupOpen = false;
                    hideSystemUi();
                    loadBoard();
                })
                .setNeutralButton("Last på nytt", (d, w) -> { setupOpen = false; hideSystemUi(); loadBoard(); });
        if (!first) b.setNegativeButton("Avslutt appen", (d, w) -> { setupOpen = false; finishAffinity(); });
        AlertDialog dlg = b.create();
        dlg.setOnDismissListener(d -> { setupOpen = false; hideSystemUi(); });
        dlg.show();
    }

    private String appVersjon() {
        try {
            return " (v" + getPackageManager().getPackageInfo(getPackageName(), 0).versionName + ")";
        } catch (Exception e) {
            return "";
        }
    }
}
