package com.sismar.deprem;

import android.Manifest;
import android.annotation.SuppressLint;
import android.app.Activity;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.graphics.Insets;
import android.location.Location;
import android.location.LocationListener;
import android.location.LocationManager;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.view.Gravity;
import android.view.View;
import android.view.ViewGroup;
import android.view.Window;
import android.view.WindowInsets;
import android.view.WindowInsetsController;
import android.webkit.JavascriptInterface;
import android.webkit.RenderProcessGoneDetail;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceRequest;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.FrameLayout;
import android.widget.TextView;
import android.window.OnBackInvokedCallback;
import android.window.OnBackInvokedDispatcher;
import java.io.ByteArrayOutputStream;
import java.io.InputStream;
import java.nio.charset.StandardCharsets;
import java.util.Locale;
import org.json.JSONObject;

/**
 * SİSMAR Yerel Android Uygulaması (Android 7.0–15 / API 24–35, Samsung/Xiaomi/Huawei/Oppo/Vivo/Pixel tam uyumlu).
 * - API 30+ / 33+ sınıfları ayrı iç sınıflara izole edilmiştir: eski Android sürümlerinde VerifyError/NoClassDefFoundError oluşmaz.
 * - Arayüz tek gömülü HTML dosyasından (sismar_app.html) baseURL https://berat623.github.io/Deprem/ ile açılır:
 *   sıfır modül yükleme gecikmesi, sıfır CORS sorunu, sıfır eski WebView ES-module hatası.
 */
public final class MainActivity extends Activity {
    private static final String BASE_URL = "https://berat623.github.io/Deprem/";
    private static final int REQ_NOTIFY = 101;
    private static final int REQ_LOC = 102;

    private FrameLayout root;
    private WebView web;
    private Prefs prefs;
    private final Handler main = new Handler(Looper.getMainLooper());
    private LocationManager locMgr;
    private LocationListener activeLocListener;
    private Runnable locTimeout;
    private String pendingEventId;
    private String bundledHtml;
    private int insetTopPx = 0;
    private int insetBotPx = 0;
    private Object backCallbackObj;

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        prefs = new Prefs(this);
        Notifier.ensureChannels(this);
        Notifier.syncSchedule(this);

        root = new FrameLayout(this);
        root.setBackgroundColor(0xFFEFDFC7);
        root.setFitsSystemWindows(false);
        root.setOnApplyWindowInsetsListener((v, insets) -> {
            try {
                if (Build.VERSION.SDK_INT >= 30) {
                    int[] tb = Api30.insetsTopBottom(insets);
                    insetTopPx = tb[0];
                    insetBotPx = tb[1];
                } else {
                    insetTopPx = insets.getSystemWindowInsetTop();
                    insetBotPx = insets.getSystemWindowInsetBottom();
                }
                pushInsets();
            } catch (Throwable ignored) {}
            return insets;
        });
        setContentView(root, new ViewGroup.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));

        // DecorView bağlandıktan sonra sistem çubuklarını ayarla (Samsung One UI / Android 11-15 güvenli)
        root.post(this::styleSystemBars);

        pendingEventId = getIntent() != null ? getIntent().getStringExtra(Notifier.EXTRA_EVENT_ID) : null;
        bundledHtml = readAssetText("sismar_app.html");
        mountWebView();

        if (Build.VERSION.SDK_INT >= 33) {
            try {
                backCallbackObj = Api33.registerBack(this, this::handleBack);
            } catch (Throwable ignored) {}
        }
    }

    private void styleSystemBars() {
        try {
            Window w = getWindow();
            if (w == null) return;
            w.setStatusBarColor(0xFFEFDFC7);
            w.setNavigationBarColor(0xFFEFDFC7);
            if (Build.VERSION.SDK_INT >= 30) {
                Api30.styleLightBars(w);
            } else {
                int flags = View.SYSTEM_UI_FLAG_LAYOUT_STABLE | View.SYSTEM_UI_FLAG_LAYOUT_FULLSCREEN;
                if (Build.VERSION.SDK_INT >= 23) flags |= View.SYSTEM_UI_FLAG_LIGHT_STATUS_BAR;
                if (Build.VERSION.SDK_INT >= 26) flags |= View.SYSTEM_UI_FLAG_LIGHT_NAVIGATION_BAR;
                View decor = w.getDecorView();
                if (decor != null) decor.setSystemUiVisibility(flags);
            }
        } catch (Throwable ignored) {}
    }

    private String readAssetText(String name) {
        try (InputStream in = getAssets().open(name)) {
            ByteArrayOutputStream out = new ByteArrayOutputStream(131072);
            byte[] buf = new byte[8192];
            int n;
            while ((n = in.read(buf)) > 0) out.write(buf, 0, n);
            return new String(out.toByteArray(), StandardCharsets.UTF_8);
        } catch (Throwable ignored) {
            return null;
        }
    }

    @SuppressLint("SetJavaScriptEnabled")
    private void mountWebView() {
        if (web != null) {
            try {
                root.removeView(web);
                web.destroy();
            } catch (Throwable ignored) {}
            web = null;
        }
        try {
            WebView wv = new WebView(this);
            wv.setBackgroundColor(0xFFEFDFC7);
            wv.setOverScrollMode(View.OVER_SCROLL_NEVER);
            wv.setVerticalScrollBarEnabled(false);

            WebSettings s = wv.getSettings();
            s.setJavaScriptEnabled(true);
            s.setDomStorageEnabled(true);
            s.setDatabaseEnabled(false);
            s.setAllowFileAccess(false);
            s.setAllowContentAccess(false);
            s.setBuiltInZoomControls(false);
            s.setDisplayZoomControls(false);
            s.setSupportZoom(false);
            s.setUseWideViewPort(true);
            s.setLoadWithOverviewMode(true);
            s.setCacheMode(WebSettings.LOAD_DEFAULT);
            s.setMixedContentMode(WebSettings.MIXED_CONTENT_NEVER_ALLOW);
            s.setMediaPlaybackRequiresUserGesture(true);
            applyTextZoom(s);

            wv.addJavascriptInterface(new Bridge(), "SismarNative");
            wv.setWebChromeClient(new WebChromeClient());
            wv.setWebViewClient(new WebViewClient() {
                @Override
                public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest req) {
                    Uri uri = req != null ? req.getUrl() : null;
                    if (uri == null) return false;
                    String host = uri.getHost();
                    String path = uri.getPath();
                    if ("berat623.github.io".equals(host) && path != null && path.startsWith("/Deprem/")) {
                        return false;
                    }
                    openExternalUri(uri);
                    return true;
                }

                @Override
                public void onPageFinished(WebView view, String url) {
                    pushInsets();
                    if (pendingEventId != null && !pendingEventId.isEmpty()) {
                        String id = pendingEventId;
                        pendingEventId = null;
                        evalJs("window.__sismarOpen && window.__sismarOpen(" + JSONObject.quote(id) + ")");
                    }
                }

                @Override
                public boolean onRenderProcessGone(WebView view, RenderProcessGoneDetail detail) {
                    main.post(MainActivity.this::mountWebView);
                    return true;
                }
            });

            root.addView(wv, new FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));
            web = wv;

            if (bundledHtml != null && !bundledHtml.isEmpty()) {
                wv.loadDataWithBaseURL(BASE_URL, bundledHtml, "text/html", "UTF-8", BASE_URL);
            } else {
                wv.loadUrl(BASE_URL);
            }
        } catch (Throwable err) {
            TextView tv = new TextView(this);
            tv.setText("SİSMAR başlatılırken WebView hazır değildi. Lütfen Android System WebView uygulamasını güncelleyip tekrar açın.");
            tv.setTextColor(0xFF351E13);
            tv.setTextSize(15f);
            tv.setGravity(Gravity.CENTER);
            int pad = Math.round(24 * getResources().getDisplayMetrics().density);
            tv.setPadding(pad, pad, pad, pad);
            root.removeAllViews();
            root.addView(tv, new FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));
        }
    }

    private void applyTextZoom(WebSettings s) {
        if (s == null) return;
        try {
            float sys = getResources().getConfiguration().fontScale;
            float clampedSys = Math.max(0.90f, Math.min(1.18f, sys));
            int pct = Math.round(prefs.fontScale() * clampedSys);
            s.setTextZoom(Math.max(85, Math.min(130, pct)));
        } catch (Throwable ignored) {}
    }

    private void pushInsets() {
        float d = getResources().getDisplayMetrics().density;
        if (d <= 0) d = 1f;
        int top = Math.round(insetTopPx / d);
        int bot = Math.round(insetBotPx / d);
        evalJs("document.documentElement.style.setProperty('--sat','" + top + "px');document.documentElement.style.setProperty('--sab','" + bot + "px');");
    }

    private void evalJs(String js) {
        main.post(() -> {
            if (web != null) {
                try { web.evaluateJavascript(js, null); } catch (Throwable ignored) {}
            }
        });
    }

    private void openExternalUri(Uri uri) {
        try {
            Intent i = new Intent(Intent.ACTION_VIEW, uri);
            i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            startActivity(i);
        } catch (Throwable ignored) {}
    }

    @Override
    protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        if (intent == null) return;
        String id = intent.getStringExtra(Notifier.EXTRA_EVENT_ID);
        if (id != null && !id.isEmpty()) {
            evalJs("window.__sismarOpen && window.__sismarOpen(" + JSONObject.quote(id) + ")");
        }
    }

    @SuppressWarnings("deprecation")
    @Override
    public void onBackPressed() {
        handleBack();
    }

    private void handleBack() {
        if (web == null) { finish(); return; }
        try {
            web.evaluateJavascript("window.__sismarBack ? window.__sismarBack() : false", val -> {
                if (!"true".equals(val)) finish();
            });
        } catch (Throwable ignored) {
            finish();
        }
    }

    @Override
    protected void onResume() {
        super.onResume();
        if (web != null) {
            try {
                web.onResume();
                applyTextZoom(web.getSettings());
            } catch (Throwable ignored) {}
        }
    }

    @Override
    protected void onPause() {
        stopLocationUpdates();
        if (web != null) {
            try { web.onPause(); } catch (Throwable ignored) {}
        }
        super.onPause();
    }

    @Override
    protected void onDestroy() {
        stopLocationUpdates();
        if (Build.VERSION.SDK_INT >= 33 && backCallbackObj != null) {
            try { Api33.unregisterBack(this, backCallbackObj); } catch (Throwable ignored) {}
            backCallbackObj = null;
        }
        if (web != null) {
            try {
                root.removeView(web);
                web.destroy();
            } catch (Throwable ignored) {}
            web = null;
        }
        super.onDestroy();
    }

    @Override
    public void onRequestPermissionsResult(int code, String[] perms, int[] results) {
        super.onRequestPermissionsResult(code, perms, results);
        if (code == REQ_NOTIFY) {
            Notifier.syncSchedule(this);
            evalJs("window.__sismarPrefsChanged && window.__sismarPrefsChanged()");
        } else if (code == REQ_LOC) {
            boolean granted = false;
            if (results != null) {
                for (int r : results) if (r == PackageManager.PERMISSION_GRANTED) granted = true;
            }
            if (granted) fetchLocationNow();
            else evalJs("window.__sismarLocErr && window.__sismarLocErr('Konum izni verilmedi')");
        }
    }

    private boolean hasLocationPerm() {
        return checkSelfPermission(Manifest.permission.ACCESS_FINE_LOCATION) == PackageManager.PERMISSION_GRANTED
            || checkSelfPermission(Manifest.permission.ACCESS_COARSE_LOCATION) == PackageManager.PERMISSION_GRANTED;
    }

    @SuppressLint("MissingPermission")
    private void fetchLocationNow() {
        if (!hasLocationPerm()) {
            try {
                requestPermissions(new String[]{Manifest.permission.ACCESS_FINE_LOCATION, Manifest.permission.ACCESS_COARSE_LOCATION}, REQ_LOC);
            } catch (Throwable ignored) {}
            return;
        }
        try {
            if (locMgr == null) locMgr = (LocationManager) getSystemService(LOCATION_SERVICE);
            if (locMgr == null) {
                evalJs("window.__sismarLocErr && window.__sismarLocErr('Konum servisi yok')");
                return;
            }
            Location best = null;
            for (String prov : new String[]{LocationManager.GPS_PROVIDER, LocationManager.NETWORK_PROVIDER, LocationManager.PASSIVE_PROVIDER}) {
                try {
                    if (!locMgr.isProviderEnabled(prov) && !LocationManager.PASSIVE_PROVIDER.equals(prov)) continue;
                    Location l = locMgr.getLastKnownLocation(prov);
                    if (l != null && (best == null || l.getTime() > best.getTime())) best = l;
                } catch (Throwable ignored) {}
            }
            if (best != null && System.currentTimeMillis() - best.getTime() < 5L * 60L * 1000L) {
                deliverLocation(best);
            }
            String liveProv = locMgr.isProviderEnabled(LocationManager.NETWORK_PROVIDER) ? LocationManager.NETWORK_PROVIDER
                : (locMgr.isProviderEnabled(LocationManager.GPS_PROVIDER) ? LocationManager.GPS_PROVIDER : null);
            if (liveProv == null) {
                if (best != null) deliverLocation(best);
                else evalJs("window.__sismarLocErr && window.__sismarLocErr('Konum (GPS) kapalı')");
                return;
            }
            stopLocationUpdates();
            final Location fallback = best;
            activeLocListener = new LocationListener() {
                @Override public void onLocationChanged(Location l) {
                    stopLocationUpdates();
                    deliverLocation(l);
                }
                @Override public void onStatusChanged(String p, int s, Bundle e) {}
                @Override public void onProviderEnabled(String p) {}
                @Override public void onProviderDisabled(String p) {}
            };
            locMgr.requestSingleUpdate(liveProv, activeLocListener, Looper.getMainLooper());
            if (LocationManager.NETWORK_PROVIDER.equals(liveProv) && locMgr.isProviderEnabled(LocationManager.GPS_PROVIDER)) {
                try { locMgr.requestSingleUpdate(LocationManager.GPS_PROVIDER, activeLocListener, Looper.getMainLooper()); } catch (Throwable ignored) {}
            }
            locTimeout = () -> {
                stopLocationUpdates();
                if (fallback != null) deliverLocation(fallback);
                else evalJs("window.__sismarLocErr && window.__sismarLocErr('Konum alınamadı, GPS açık mı?')");
            };
            main.postDelayed(locTimeout, 10000);
        } catch (Throwable e) {
            evalJs("window.__sismarLocErr && window.__sismarLocErr('Konum alınamadı')");
        }
    }

    private void deliverLocation(Location l) {
        if (l == null) return;
        prefs.saveLocation(l.getLatitude(), l.getLongitude());
        evalJs(String.format(Locale.US, "window.__sismarLoc && window.__sismarLoc(%.6f,%.6f,%.0f)", l.getLatitude(), l.getLongitude(), l.getAccuracy()));
    }

    private void stopLocationUpdates() {
        if (locTimeout != null) { main.removeCallbacks(locTimeout); locTimeout = null; }
        if (locMgr != null && activeLocListener != null) {
            try { locMgr.removeUpdates(activeLocListener); } catch (Throwable ignored) {}
            activeLocListener = null;
        }
    }

    /** API 30+ (Android 11+) izole yardımcısı: eski Android sürümlerinde asla sınıf yüklenmez. */
    private static final class Api30 {
        static int[] insetsTopBottom(WindowInsets insets) {
            Insets sys = insets.getInsets(WindowInsets.Type.systemBars() | WindowInsets.Type.displayCutout());
            return new int[]{sys.top, sys.bottom};
        }
        static void styleLightBars(Window w) {
            w.setDecorFitsSystemWindows(false);
            WindowInsetsController c = w.getInsetsController();
            if (c != null) {
                int light = WindowInsetsController.APPEARANCE_LIGHT_STATUS_BARS | WindowInsetsController.APPEARANCE_LIGHT_NAVIGATION_BARS;
                c.setSystemBarsAppearance(light, light);
            }
        }
    }

    /** API 33+ (Android 13+) izole geri tuşu yardımcısı: Android 7-12'de VerifyError/NoClassDefFoundError oluşmaz. */
    private static final class Api33 {
        static Object registerBack(Activity act, Runnable onBack) {
            OnBackInvokedCallback cb = onBack::run;
            act.getOnBackInvokedDispatcher().registerOnBackInvokedCallback(OnBackInvokedDispatcher.PRIORITY_DEFAULT, cb);
            return cb;
        }
        static void unregisterBack(Activity act, Object cb) {
            act.getOnBackInvokedDispatcher().unregisterOnBackInvokedCallback((OnBackInvokedCallback) cb);
        }
    }

    /** JavaScript ↔ Android köprüsü: ayarlar, bildirim, tek seferlik konum ve dış PDF açma. */
    private final class Bridge {
        @JavascriptInterface
        public String getPrefs() {
            try {
                JSONObject o = new JSONObject();
                o.put("notify", prefs.notifyEnabled());
                o.put("minMag", Math.round(prefs.minMag() * 10.0) / 10.0);
                o.put("maxKm", prefs.maxKm());
                o.put("sound", prefs.sound());
                o.put("vibrate", prefs.vibrate());
                o.put("fontScale", prefs.fontScale());
                o.put("canNotify", Notifier.canPost(MainActivity.this));
                o.put("hasLoc", prefs.hasLoc());
                if (prefs.hasLoc()) {
                    o.put("lat", prefs.lastLat());
                    o.put("lon", prefs.lastLon());
                }
                return o.toString();
            } catch (Throwable e) {
                return "{}";
            }
        }

        @JavascriptInterface
        public void savePrefs(String json) {
            try {
                JSONObject o = new JSONObject(json);
                boolean notify = o.optBoolean("notify", true);
                float minMag = (float) o.optDouble("minMag", 3.0);
                int maxKm = o.optInt("maxKm", 0);
                boolean sound = o.optBoolean("sound", true);
                boolean vibrate = o.optBoolean("vibrate", true);
                int fontScale = o.optInt("fontScale", 100);
                prefs.saveSettings(notify, minMag, maxKm, sound, vibrate, fontScale);
                main.post(() -> {
                    if (web != null) applyTextZoom(web.getSettings());
                    if (notify && Build.VERSION.SDK_INT >= 33 && !Notifier.canPost(MainActivity.this)) {
                        try { requestPermissions(new String[]{"android.permission.POST_NOTIFICATIONS"}, REQ_NOTIFY); } catch (Throwable ignored) {}
                    }
                    Notifier.syncSchedule(MainActivity.this);
                });
            } catch (Throwable ignored) {}
        }

        @JavascriptInterface
        public void testNotify() {
            main.post(() -> {
                if (Build.VERSION.SDK_INT >= 33 && !Notifier.canPost(MainActivity.this)) {
                    try { requestPermissions(new String[]{"android.permission.POST_NOTIFICATIONS"}, REQ_NOTIFY); } catch (Throwable ignored) {}
                    return;
                }
                double now = System.currentTimeMillis() / 1000.0;
                Notifier.postQuake(MainActivity.this, "test", prefs.minMag(), "ML", "Örnek Konum (Türkiye)", 9.4, 5.2, now, 39.0, 35.0, true);
            });
        }

        @JavascriptInterface
        public void notifyLive(String json) {
            try {
                if (!prefs.notifyEnabled() || !Notifier.canPost(MainActivity.this)) return;
                JSONObject e = new JSONObject(json);
                String id = e.optString("id", "");
                double mag = e.optDouble("mag", 0);
                String magType = e.optString("magtype", "ML");
                String grade = e.optString("grade", "D");
                int nsta = e.optInt("nsta", 0);
                double t0 = e.optDouble("t0", 0);
                double now = System.currentTimeMillis() / 1000.0;
                if (id.isEmpty() || now - t0 > 1800.0) return;
                if (Math.round(mag * 10.0) < Math.round(prefs.minMag() * 10.0)) return;
                if ("MLp".equals(magType) || "D".equals(grade) || nsta < 8) return;
                double lat = e.optDouble("lat", Double.NaN);
                double lon = e.optDouble("lon", Double.NaN);
                int maxKm = prefs.maxKm();
                if (maxKm > 0 && prefs.hasLoc() && !Double.isNaN(lat) && !Double.isNaN(lon)) {
                    if (Notifier.haversineKm(prefs.lastLat(), prefs.lastLon(), lat, lon) > maxKm) return;
                }
                if (!prefs.markNotified(id)) return;
                String place = e.optString("place", "Deprem");
                double depth = e.optDouble("depth", 0);
                double dur = e.has("dur") && !e.isNull("dur") ? e.optDouble("dur", -1) : -1;
                Notifier.postQuake(MainActivity.this, id, mag, magType, place, depth, dur, t0, lat, lon, false);
            } catch (Throwable ignored) {}
        }

        @JavascriptInterface
        public void requestLocation() {
            main.post(MainActivity.this::fetchLocationNow);
        }

        @JavascriptInterface
        public void openExternal(String url) {
            if (url == null || (!url.startsWith("https://") && !url.startsWith("http://"))) return;
            main.post(() -> openExternalUri(Uri.parse(url)));
        }
    }
}
