package com.markdowner.app;

import android.annotation.SuppressLint;
import android.content.ActivityNotFoundException;
import android.content.Intent;
import android.content.res.Configuration;
import android.graphics.Color;
import android.net.Uri;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.util.Base64;
import android.util.Log;
import android.view.View;
import android.view.ViewGroup;
import android.webkit.JavascriptInterface;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.Toast;

import androidx.activity.ComponentActivity;
import androidx.activity.OnBackPressedCallback;
import androidx.activity.result.ActivityResultLauncher;
import androidx.activity.result.contract.ActivityResultContracts;
import androidx.annotation.NonNull;
import androidx.core.graphics.Insets;
import androidx.core.view.ViewCompat;
import androidx.core.view.WindowCompat;
import androidx.core.view.WindowInsetsCompat;
import androidx.core.view.WindowInsetsControllerCompat;
import androidx.webkit.WebViewAssetLoader;

import org.json.JSONException;
import org.json.JSONObject;

import java.io.IOException;
import java.util.ArrayList;
import java.util.List;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

/**
 * Hosts the web app from {@code web/} in a WebView and gives it what a page can't do on its own:
 * real file access through the Storage Access Framework, and storage that survives process death.
 */
public class MainActivity extends ComponentActivity {
    private static final String TAG = "Markdowner";
    private static final String HOST = "appassets.androidplatform.net";
    private static final String START_URL = "https://" + HOST + "/assets/index.html";

    private final Handler main = new Handler(Looper.getMainLooper());
    private final ExecutorService io = Executors.newSingleThreadExecutor();
    /** Scripts held back until the page has reported that it is ready. */
    private final List<String> queuedScripts = new ArrayList<>();

    private WebView webView;
    private DocumentStore documents;
    private KeyValueStore store;
    private boolean pageReady;

    // A picker can outlive this process; these are then lost and the result arrives with no request.
    private int pickerRequestId;
    private String pendingSaveText;

    private final ActivityResultLauncher<String[]> openPicker =
            registerForActivityResult(new OpenMarkdownDocument(), this::onOpenPicked);
    private final ActivityResultLauncher<String> savePicker =
            registerForActivityResult(
                    new ActivityResultContracts.CreateDocument("text/markdown"), this::onSavePicked);

    @SuppressLint("SetJavaScriptEnabled")
    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        documents = new DocumentStore(this);
        store = new KeyValueStore(getFilesDir());

        WindowCompat.setDecorFitsSystemWindows(getWindow(), false);
        webView = new WebView(this);
        webView.setBackgroundColor(isSystemDark() ? Color.rgb(0x1a, 0x1e, 0x23) : Color.WHITE);
        setContentView(webView, new ViewGroup.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));
        applyInsets();

        WebSettings settings = webView.getSettings();
        settings.setJavaScriptEnabled(true);
        settings.setDomStorageEnabled(true);
        settings.setAllowFileAccess(false);
        settings.setAllowContentAccess(false);
        settings.setSupportZoom(false);
        settings.setMediaPlaybackRequiresUserGesture(true);

        WebViewAssetLoader assets = new WebViewAssetLoader.Builder()
                .setDomain(HOST)
                .addPathHandler("/assets/", new WebViewAssetLoader.AssetsPathHandler(this))
                .build();
        webView.setWebChromeClient(new WebChromeClient());
        webView.setWebViewClient(new WebViewClient() {
            @Override
            public WebResourceResponse shouldInterceptRequest(WebView view, WebResourceRequest request) {
                return assets.shouldInterceptRequest(request.getUrl());
            }

            @Override
            public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
                // The app never navigates; anything else belongs in the user's browser.
                if (HOST.equals(request.getUrl().getHost())) return false;
                openExternalUri(request.getUrl());
                return true;
            }
        });
        webView.addJavascriptInterface(new Bridge(), "MarkdownerNative");

        getOnBackPressedDispatcher().addCallback(this, new OnBackPressedCallback(true) {
            @Override
            public void handleOnBackPressed() {
                webView.evaluateJavascript("window.MarkdownerApp ? MarkdownerApp.onBack() : false", consumed -> {
                    if (!"true".equals(consumed)) finish();
                });
            }
        });

        webView.loadUrl(START_URL);
        handleViewIntent(getIntent());
    }

    /** Android 15 forces edge-to-edge, so bars and the keyboard have to be kept clear by hand. */
    private void applyInsets() {
        ViewCompat.setOnApplyWindowInsetsListener(webView, (View v, WindowInsetsCompat windowInsets) -> {
            Insets bars = windowInsets.getInsets(WindowInsetsCompat.Type.systemBars()
                    | WindowInsetsCompat.Type.displayCutout());
            Insets ime = windowInsets.getInsets(WindowInsetsCompat.Type.ime());
            v.setPadding(bars.left, bars.top, bars.right, Math.max(bars.bottom, ime.bottom));
            return WindowInsetsCompat.CONSUMED;
        });
    }

    @Override
    protected void onNewIntent(@NonNull Intent intent) {
        super.onNewIntent(intent);
        setIntent(intent);
        handleViewIntent(intent);
    }

    @Override
    protected void onPause() {
        // Timers don't run reliably from here on, so write the draft out now.
        webView.evaluateJavascript("window.MarkdownerApp && MarkdownerApp.flush()", null);
        super.onPause();
    }

    @Override
    public void onConfigurationChanged(@NonNull Configuration newConfig) {
        super.onConfigurationChanged(newConfig);
        runScript("MarkdownerApp.onSystemThemeChanged()");
    }

    @Override
    protected void onDestroy() {
        io.shutdown();
        webView.destroy();
        super.onDestroy();
    }

    private boolean isSystemDark() {
        int mode = getResources().getConfiguration().uiMode & Configuration.UI_MODE_NIGHT_MASK;
        return mode == Configuration.UI_MODE_NIGHT_YES;
    }

    // --- Results back to the page ------------------------------------------------------------

    /** Runs now if the page is up, otherwise as soon as it reports ready. */
    private void runScript(String script) {
        main.post(() -> {
            if (pageReady) webView.evaluateJavascript(script, null);
            else queuedScripts.add(script);
        });
    }

    private void respond(int id, JSONObject result) {
        String quoted = JSONObject.quote(result.toString());
        // Replies to the page's own requests must not wait for appReady(): the page itself awaits
        // one (re-reading the last file) before it reports ready, which would deadlock.
        // __mdNativeResult is defined by platform.js, which loads before any request can be made.
        String script = "__mdNativeResult(" + id + "," + quoted + ")";
        main.post(() -> webView.evaluateJavascript(script, null));
    }

    private void respondError(int id, Exception e) {
        Log.w(TAG, "request failed", e);
        try {
            String message = e.getMessage() == null ? e.getClass().getSimpleName() : e.getMessage();
            respond(id, new JSONObject().put("ok", false).put("error", message));
        } catch (JSONException impossible) {
            throw new IllegalStateException(impossible);
        }
    }

    private void respondCancelled(int id) {
        try {
            respond(id, new JSONObject().put("ok", false).put("cancelled", true));
        } catch (JSONException impossible) {
            throw new IllegalStateException(impossible);
        }
    }

    private JSONObject readToJson(Uri uri) throws IOException, JSONException {
        return new JSONObject()
                .put("ok", true)
                .put("uri", uri.toString())
                .put("name", documents.displayName(uri))
                .put("base64", Base64.encodeToString(documents.read(uri), Base64.NO_WRAP));
    }

    // --- Pickers ------------------------------------------------------------------------------

    private void onOpenPicked(Uri uri) {
        int id = pickerRequestId;
        pickerRequestId = 0;
        if (uri == null) {
            if (id != 0) respondCancelled(id);
            return;
        }
        documents.keepAccess(uri);
        io.execute(() -> {
            try {
                JSONObject result = readToJson(uri);
                if (id != 0) respond(id, result);
                else runScript("MarkdownerApp.onExternalOpen(" + JSONObject.quote(result.toString()) + ")");
            } catch (IOException | JSONException | SecurityException e) {
                if (id != 0) respondError(id, e);
            }
        });
    }

    private void onSavePicked(Uri uri) {
        int id = pickerRequestId;
        String text = pendingSaveText;
        pickerRequestId = 0;
        pendingSaveText = null;
        if (uri == null) {
            if (id != 0) respondCancelled(id);
            return;
        }
        documents.keepAccess(uri);
        io.execute(() -> {
            try {
                JSONObject target = new JSONObject()
                        .put("ok", true)
                        .put("uri", uri.toString())
                        .put("name", documents.displayName(uri));
                if (id == 0) {
                    // Process was restarted: the page still has the text in its draft.
                    runScript("MarkdownerApp.onExternalSaveTarget(" + JSONObject.quote(target.toString()) + ")");
                    return;
                }
                documents.write(uri, text);
                respond(id, target);
            } catch (IOException | JSONException | SecurityException e) {
                if (id != 0) respondError(id, e);
            }
        });
    }

    /** Opening a file from another app. */
    private void handleViewIntent(Intent intent) {
        if (intent == null || !Intent.ACTION_VIEW.equals(intent.getAction()) || intent.getData() == null) return;
        Uri uri = intent.getData();
        intent.setData(null); // a recreated activity must not open it a second time
        documents.keepAccess(uri);
        io.execute(() -> {
            try {
                JSONObject result = readToJson(uri);
                runScript("MarkdownerApp.onExternalOpen(" + JSONObject.quote(result.toString()) + ")");
            } catch (IOException | JSONException | SecurityException e) {
                Log.w(TAG, "could not open " + uri, e);
                main.post(() -> Toast.makeText(this, R.string.open_failed, Toast.LENGTH_LONG).show());
            }
        });
    }

    private void openExternalUri(Uri uri) {
        try {
            startActivity(new Intent(Intent.ACTION_VIEW, uri));
        } catch (ActivityNotFoundException e) {
            Toast.makeText(this, R.string.no_app_for_link, Toast.LENGTH_SHORT).show();
        }
    }

    // --- JavaScript interface -----------------------------------------------------------------

    /** Methods here run on a WebView background thread. */
    private final class Bridge {
        @JavascriptInterface
        public String kvGet(String key) {
            return store.get(key);
        }

        @JavascriptInterface
        public void kvSet(String key, String value) {
            store.set(key, value);
        }

        @JavascriptInterface
        public void kvRemove(String key) {
            store.remove(key);
        }

        @JavascriptInterface
        public boolean isSystemDark() {
            return MainActivity.this.isSystemDark();
        }

        @JavascriptInterface
        public void appReady() {
            main.post(() -> {
                pageReady = true;
                for (String script : queuedScripts) webView.evaluateJavascript(script, null);
                queuedScripts.clear();
            });
        }

        @JavascriptInterface
        public void setSystemBars(boolean dark, String color) {
            main.post(() -> {
                int parsed;
                try {
                    parsed = Color.parseColor(color);
                } catch (IllegalArgumentException e) {
                    parsed = dark ? Color.BLACK : Color.WHITE;
                }
                webView.setBackgroundColor(parsed);
                WindowInsetsControllerCompat bars =
                        WindowCompat.getInsetsController(getWindow(), webView);
                bars.setAppearanceLightStatusBars(!dark);
                bars.setAppearanceLightNavigationBars(!dark);
            });
        }

        @JavascriptInterface
        public void openExternal(String url) {
            Uri uri = Uri.parse(url);
            String scheme = uri.getScheme();
            if ("http".equals(scheme) || "https".equals(scheme) || "mailto".equals(scheme) || "tel".equals(scheme)) {
                main.post(() -> openExternalUri(uri));
            }
        }

        @JavascriptInterface
        public void exit() {
            main.post(MainActivity.this::finish);
        }

        @JavascriptInterface
        public void request(int id, String action, String payloadJson) {
            try {
                JSONObject payload = new JSONObject(payloadJson);
                switch (action) {
                    case "open":
                        main.post(() -> {
                            pickerRequestId = id;
                            openPicker.launch(new String[] {"*/*"});
                        });
                        break;
                    case "saveAs":
                        String name = payload.getString("name");
                        String text = payload.getString("text");
                        main.post(() -> {
                            pickerRequestId = id;
                            pendingSaveText = text;
                            savePicker.launch(name);
                        });
                        break;
                    case "read":
                        Uri readUri = Uri.parse(payload.getString("uri"));
                        io.execute(() -> {
                            try {
                                respond(id, readToJson(readUri));
                            } catch (IOException | JSONException | SecurityException e) {
                                respondError(id, e);
                            }
                        });
                        break;
                    case "save":
                        Uri saveUri = Uri.parse(payload.getString("uri"));
                        String content = payload.getString("text");
                        io.execute(() -> {
                            try {
                                documents.write(saveUri, content);
                                respond(id, new JSONObject().put("ok", true));
                            } catch (IOException | JSONException | SecurityException e) {
                                respondError(id, e);
                            }
                        });
                        break;
                    default:
                        respondError(id, new IllegalArgumentException("unknown action: " + action));
                }
            } catch (JSONException e) {
                respondError(id, e);
            }
        }
    }
}
