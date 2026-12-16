package com.nabedergisi.nur;

import android.annotation.SuppressLint;
import android.app.Activity;
import android.content.Intent;
import android.content.res.Configuration;
import android.graphics.Color;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.SystemClock;
import android.view.KeyEvent;
import android.view.View;
import android.view.ViewGroup;
import android.view.Window;
import android.view.WindowInsets;
import android.view.WindowInsetsController;
import android.view.WindowManager;
import android.webkit.CookieManager;
import android.webkit.JavascriptInterface;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceError;
import android.webkit.WebResourceRequest;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.FrameLayout;

public class MainActivity extends Activity {

    private static final String APP_URL = "https://nabedergisi.github.io/risale-kelime-takip/";
    private static final String ALLOWED_HOST = "nabedergisi.github.io";
    private static final long REMOTE_DEBOUNCE_MS = 250L;

    private FrameLayout rootLayout;
    private WebView webView;
    private boolean hasPageError = false;
    private boolean isForeground = false;
    private volatile boolean isDrawerOpen = false;
    private long lastRemoteToggleMs = 0L;

    @SuppressLint({"SetJavaScriptEnabled", "AddJavascriptInterface"})
    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);

        rootLayout = new FrameLayout(this);
        rootLayout.setBackgroundColor(Color.parseColor("#F7F2E7"));
        rootLayout.setFitsSystemWindows(false);

        // Apply system bar insets cleanly on all Android versions (including Android 15 edge-to-edge)
        rootLayout.setOnApplyWindowInsetsListener((v, insets) -> {
            int left, top, right, bottom;
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
                android.graphics.Insets sys = insets.getInsets(
                        WindowInsets.Type.systemBars() | WindowInsets.Type.displayCutout()
                );
                left = sys.left;
                top = sys.top;
                right = sys.right;
                bottom = sys.bottom;
            } else {
                left = insets.getSystemWindowInsetLeft();
                top = insets.getSystemWindowInsetTop();
                right = insets.getSystemWindowInsetRight();
                bottom = insets.getSystemWindowInsetBottom();
            }
            v.setPadding(left, top, right, bottom);
            return insets;
        });

        webView = new WebView(this);
        webView.setLayoutParams(new FrameLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.MATCH_PARENT
        ));
        webView.setBackgroundColor(Color.parseColor("#F7F2E7"));
        webView.setOverScrollMode(View.OVER_SCROLL_NEVER);
        webView.setVerticalScrollBarEnabled(false);
        webView.setHorizontalScrollBarEnabled(false);

        WebSettings settings = webView.getSettings();
        settings.setJavaScriptEnabled(true);
        settings.setDomStorageEnabled(true);
        settings.setDatabaseEnabled(true);
        settings.setMediaPlaybackRequiresUserGesture(false);
        settings.setAllowFileAccess(false);
        settings.setCacheMode(WebSettings.LOAD_DEFAULT);
        settings.setMixedContentMode(WebSettings.MIXED_CONTENT_COMPATIBILITY_MODE);
        settings.setTextZoom(100);
        settings.setLoadWithOverviewMode(true);
        settings.setUseWideViewPort(true);

        CookieManager.getInstance().setAcceptCookie(true);
        CookieManager.getInstance().setAcceptThirdPartyCookies(webView, true);

        webView.addJavascriptInterface(new NurBridge(), "NurBridge");
        webView.setWebChromeClient(new WebChromeClient());
        webView.setWebViewClient(new WebViewClient() {
            @Override
            public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
                Uri uri = request.getUrl();
                if (uri == null) return false;
                String host = uri.getHost();
                if (ALLOWED_HOST.equalsIgnoreCase(host)) {
                    return false;
                }
                try {
                    Intent intent = new Intent(Intent.ACTION_VIEW, uri);
                    startActivity(intent);
                } catch (Exception ignored) {
                }
                return true;
            }

            @Override
            public void onPageFinished(WebView view, String url) {
                super.onPageFinished(view, url);
                if (!hasPageError && url != null && url.startsWith("http")) {
                    injectNativeBridge(view);
                }
            }

            @Override
            public void onReceivedError(WebView view, WebResourceRequest request, WebResourceError error) {
                if (request != null && request.isForMainFrame()) {
                    hasPageError = true;
                    showOfflinePage(view);
                }
            }
        });

        rootLayout.addView(webView);
        setContentView(rootLayout);
        applySystemBarTheme("#F7F2E7");

        if (savedInstanceState != null) {
            webView.restoreState(savedInstanceState);
        } else {
            webView.loadUrl(APP_URL);
        }
    }

    private void injectNativeBridge(WebView view) {
        String js = "(function(){"
                + "if(window.__nurBridgeReady) return; window.__nurBridgeReady = true;"
                + "function syncTheme(){"
                + "  var m = document.getElementById('metaThemeColor');"
                + "  if(m && m.content && window.NurBridge){ window.NurBridge.onThemeColor(m.content); }"
                + "}"
                + "syncTheme();"
                + "var meta = document.getElementById('metaThemeColor');"
                + "if(meta){ new MutationObserver(syncTheme).observe(meta, {attributes:true, attributeFilter:['content']}); }"
                + "var audio = document.getElementById('audio');"
                + "if(audio && window.NurBridge){"
                + "  audio.addEventListener('play', function(){ window.NurBridge.setKeepScreenOn(true); });"
                + "  audio.addEventListener('pause', function(){ window.NurBridge.setKeepScreenOn(false); });"
                + "  audio.addEventListener('ended', function(){ window.NurBridge.setKeepScreenOn(false); });"
                + "}"
                + "function syncDrawerOpen(){"
                + "  var d = document.getElementById('tocDrawer');"
                + "  var open = !!(d && d.classList.contains('open'));"
                + "  if(window.NurBridge && window.NurBridge.setDrawerOpen){ window.NurBridge.setDrawerOpen(open); }"
                + "}"
                + "syncDrawerOpen();"
                + "var drawer = document.getElementById('tocDrawer');"
                + "if(drawer){ new MutationObserver(syncDrawerOpen).observe(drawer, {attributes:true, attributeFilter:['class']}); }"
                + "})();";
        view.evaluateJavascript(js, null);
    }

    private void showOfflinePage(WebView view) {
        isDrawerOpen = false;
        String html = "<!DOCTYPE html><html lang='tr'><head><meta charset='UTF-8'/>"
                + "<meta name='viewport' content='width=device-width,initial-scale=1.0'/>"
                + "<style>"
                + "body{margin:0;min-height:100vh;display:flex;align-items:center;justify-content:center;"
                + "background:#F7F2E7;color:#292118;font-family:Georgia,serif;padding:24px;box-sizing:border-box;text-align:center;}"
                + ".card{max-width:340px;}"
                + ".mark{width:64px;height:64px;border-radius:18px;margin:0 auto 20px;"
                + "background:linear-gradient(145deg,#921A24,#500C13);color:#F8DB86;"
                + "display:flex;align-items:center;justify-content:center;font-size:32px;font-weight:700;}"
                + "h1{font-size:20px;margin:0 0 10px;color:#6A1119;}"
                + "p{font-size:15px;line-height:1.5;color:#7C6E5B;margin:0 0 24px;}"
                + "button{background:#6A1119;color:#FAF4E6;border:none;border-radius:12px;"
                + "padding:12px 26px;font-size:15px;font-family:inherit;cursor:pointer;}"
                + "</style></head><body><div class='card'>"
                + "<div class='mark'>N</div>"
                + "<h1>Bağlantı Kurulamadı</h1>"
                + "<p>Nur okuyucuyu yüklemek için internet bağlantınızı kontrol edip tekrar deneyin.</p>"
                + "<button onclick='NurBridge.retryLoad()'>Tekrar Dene</button>"
                + "</div></body></html>";
        view.loadDataWithBaseURL(null, html, "text/html", "UTF-8", null);
    }

    private void applySystemBarTheme(String hexColor) {
        int color;
        try {
            color = Color.parseColor(hexColor);
        } catch (Exception e) {
            return;
        }
        boolean isLight = isColorLight(color);
        rootLayout.setBackgroundColor(color);
        webView.setBackgroundColor(color);

        Window window = getWindow();
        window.addFlags(WindowManager.LayoutParams.FLAG_DRAWS_SYSTEM_BAR_BACKGROUNDS);
        window.setStatusBarColor(color);
        window.setNavigationBarColor(color);

        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
            WindowInsetsController ctrl = window.getInsetsController();
            if (ctrl != null) {
                int mask = WindowInsetsController.APPEARANCE_LIGHT_STATUS_BARS
                        | WindowInsetsController.APPEARANCE_LIGHT_NAVIGATION_BARS;
                ctrl.setSystemBarsAppearance(isLight ? mask : 0, mask);
            }
        } else {
            View decor = window.getDecorView();
            int flags = decor.getSystemUiVisibility();
            if (isLight) {
                flags |= View.SYSTEM_UI_FLAG_LIGHT_STATUS_BAR | View.SYSTEM_UI_FLAG_LIGHT_NAVIGATION_BAR;
            } else {
                flags &= ~(View.SYSTEM_UI_FLAG_LIGHT_STATUS_BAR | View.SYSTEM_UI_FLAG_LIGHT_NAVIGATION_BAR);
            }
            decor.setSystemUiVisibility(flags);
        }
    }

    private boolean isColorLight(int color) {
        double luma = (0.299 * Color.red(color) + 0.587 * Color.green(color) + 0.114 * Color.blue(color)) / 255.0;
        return luma > 0.5;
    }

    @Override
    public void onBackPressed() {
        if (webView == null) {
            super.onBackPressed();
            return;
        }
        webView.evaluateJavascript(
                "(function(){var d=document.getElementById('tocDrawer');"
                        + "if(d && d.classList.contains('open')){"
                        + "  var b=document.getElementById('closeTocBtn');"
                        + "  if(b) b.click(); return 'closed';"
                        + "} return 'none';})()",
                value -> {
                    if (value != null && value.contains("closed")) {
                        return;
                    }
                    if (webView.canGoBack()) {
                        webView.goBack();
                    } else {
                        finish();
                    }
                }
        );
    }

    @Override
    public void onConfigurationChanged(Configuration newConfig) {
        super.onConfigurationChanged(newConfig);
        // Intentionally keep the active WebView and audio playback alive across
        // Bluetooth HID remote sleep/disconnect, rotation, theme, and system changes.
    }

    @Override
    protected void onSaveInstanceState(Bundle outState) {
        super.onSaveInstanceState(outState);
        if (webView != null) {
            webView.saveState(outState);
        }
    }

    @Override
    public boolean dispatchKeyEvent(KeyEvent event) {
        if (isForeground && !isDrawerOpen && webView != null && !hasPageError && event != null) {
            int keyCode = event.getKeyCode();
            if (keyCode == KeyEvent.KEYCODE_VOLUME_UP) {
                if (event.getAction() == KeyEvent.ACTION_DOWN && event.getRepeatCount() == 0) {
                    long now = SystemClock.uptimeMillis();
                    if (now - lastRemoteToggleMs >= REMOTE_DEBOUNCE_MS) {
                        lastRemoteToggleMs = now;
                        togglePlayback();
                    }
                }
                return true;
            }
            // Some Bluetooth selfie remotes send a trailing ENTER/CAMERA right after VOLUME_UP
            if ((keyCode == KeyEvent.KEYCODE_ENTER || keyCode == KeyEvent.KEYCODE_CAMERA)
                    && (SystemClock.uptimeMillis() - lastRemoteToggleMs) < REMOTE_DEBOUNCE_MS) {
                return true;
            }
        }
        return super.dispatchKeyEvent(event);
    }

    private void togglePlayback() {
        if (webView == null) return;
        webView.evaluateJavascript(
                "(function(){var b=document.getElementById('playBtn');if(b)b.click();})();",
                null
        );
    }

    @Override
    protected void onResume() {
        super.onResume();
        isForeground = true;
        if (webView != null) {
            webView.onResume();
        }
    }

    @Override
    protected void onPause() {
        isForeground = false;
        // Intentionally do NOT call webView.onPause() so RNK audio continues smoothly when screen locks.
        super.onPause();
    }

    @Override
    protected void onDestroy() {
        if (webView != null) {
            webView.destroy();
        }
        super.onDestroy();
    }

    private class NurBridge {
        @JavascriptInterface
        public void onThemeColor(final String hex) {
            runOnUiThread(() -> applySystemBarTheme(hex));
        }

        @JavascriptInterface
        public void setKeepScreenOn(final boolean keepOn) {
            runOnUiThread(() -> {
                if (keepOn) {
                    getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
                } else {
                    getWindow().clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
                }
            });
        }

        @JavascriptInterface
        public void setDrawerOpen(final boolean open) {
            isDrawerOpen = open;
        }

        @JavascriptInterface
        public void retryLoad() {
            runOnUiThread(() -> {
                hasPageError = false;
                isDrawerOpen = false;
                webView.loadUrl(APP_URL);
            });
        }

        @JavascriptInterface
        public void saveState(final String json) {
            if (json == null || json.isEmpty()) return;
            getSharedPreferences("nur_reading_state", MODE_PRIVATE)
                    .edit()
                    .putString("risale_takip_v1", json)
                    .apply();
        }

        @JavascriptInterface
        public String loadState() {
            return getSharedPreferences("nur_reading_state", MODE_PRIVATE)
                    .getString("risale_takip_v1", "");
        }
    }
}
