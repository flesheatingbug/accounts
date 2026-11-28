package ie.flesheatingbug.accounts;

import android.annotation.SuppressLint;
import android.app.Activity;
import android.app.AlertDialog;
import android.app.DownloadManager;
import android.app.KeyguardManager;
import android.hardware.biometrics.BiometricPrompt;
import android.os.CancellationSignal;
import android.provider.Settings;
import android.view.WindowInsets;
import android.Manifest;
import android.content.pm.PackageManager;
import android.content.ActivityNotFoundException;
import android.content.ContentValues;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.ApplicationInfo;
import android.graphics.Color;
import android.graphics.Typeface;
import android.graphics.drawable.GradientDrawable;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.Environment;
import android.os.Handler;
import android.os.Looper;
import android.provider.MediaStore;
import android.text.InputType;
import android.util.Base64;
import android.util.Log;
import android.util.TypedValue;
import android.view.Gravity;
import android.view.KeyEvent;
import android.view.View;
import android.view.ViewGroup;
import android.view.inputmethod.EditorInfo;
import android.webkit.CookieManager;
import android.webkit.JavascriptInterface;
import android.webkit.URLUtil;
import android.webkit.ValueCallback;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceError;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.Button;
import android.widget.EditText;
import android.widget.FrameLayout;
import android.widget.LinearLayout;
import android.widget.ProgressBar;
import android.widget.ScrollView;
import android.widget.TextView;
import android.widget.Toast;

import com.chaquo.python.PyObject;
import com.chaquo.python.Python;
import com.chaquo.python.android.AndroidPlatform;

import org.json.JSONObject;

import java.io.ByteArrayInputStream;
import java.io.File;
import java.io.FileOutputStream;
import java.io.OutputStream;
import java.util.HashMap;
import java.util.Iterator;
import java.util.Map;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

/**
 * Accounts for Android.
 * Phone-only mode: the app's own Python backend (same code as the Docker server, embedded with
 * Chaquopy) serves the UI at https://accounts.local and stores the database on the phone.
 * Server mode: a WebView onto the user's self-hosted Accounts server.
 */
public class MainActivity extends Activity {

    private static final String PREFS = "accounts";
    private static final String KEY_MODE = "mode";          // "local" | "server"
    private static final String KEY_URL = "server_url";
    private static final String LOCAL_ORIGIN = "https://accounts.local";
    private static final String LOCAL_HOST = "accounts.local";
    private static final int REQ_FILE = 42;
    private static final String TAG = "AccountsApp";
    private static final int REQ_UNLOCK = 43;
    static final String ACTION_ADD = "ie.flesheatingbug.accounts.ADD";
    static final String ACTION_SETTINGS = "ie.flesheatingbug.accounts.SETTINGS";
    private boolean serverChecked;

    private static final int BG = Color.parseColor("#0F1115");
    private static final int SURFACE = Color.parseColor("#1E222B");
    private static final int BORDER = Color.parseColor("#2B303B");
    private static final int TEXT = Color.parseColor("#EEF0F4");
    private static final int TEXT2 = Color.parseColor("#9AA3B2");
    private static final int ACCENT = Color.parseColor("#338CED");

    private final ExecutorService pool = Executors.newCachedThreadPool();
    private final Handler ui = new Handler(Looper.getMainLooper());

    private SharedPreferences prefs;
    private FrameLayout root;
    private WebView web;
    private ProgressBar progress;
    private ValueCallback<Uri[]> fileCallback;
    private volatile PyObject backend;   // android_entry module, phone-only mode
    private String pendingJs;            // run once the page has loaded (notification / shortcut targets)
    private boolean pageReady;
    private View lockView;
    private long pausedAt;
    private boolean unlocking;

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        prefs = getSharedPreferences(PREFS, MODE_PRIVATE);
        root = new FrameLayout(this);
        root.setBackgroundColor(BG);
        setContentView(root);
        edgeToEdge();
        root.setOnHierarchyChangeListener(new ViewGroup.OnHierarchyChangeListener() {
            @Override
            public void onChildViewAdded(View parent, View child) {
                if (lockView != null && child != lockView) ui.post(() -> { if (lockView != null) lockView.bringToFront(); });
            }

            @Override
            public void onChildViewRemoved(View parent, View child) {
            }
        });
        Notify.channels(this);
        Notify.schedule(this);
        takeIntent(getIntent());

        String mode = prefs.getString(KEY_MODE, null);
        if (mode == null && prefs.getString(KEY_URL, null) != null) mode = "server"; // upgrade from 1.x
        if ("local".equals(mode)) startLocal(savedInstanceState);
        else if ("server".equals(mode)) showWeb(prefs.getString(KEY_URL, ""), false, savedInstanceState);
        else showSetup(null);
    }

    // ------------------------------------------------------------------ setup screen
    private void showSetup(String error) {
        destroyWeb();
        clearRoot();

        ScrollView scroll = new ScrollView(this);
        scroll.setFillViewport(true);
        LinearLayout box = new LinearLayout(this);
        box.setOrientation(LinearLayout.VERTICAL);
        box.setPadding(dp(24), dp(40), dp(24), dp(24));
        scroll.addView(box);

        TextView logo = new TextView(this);
        logo.setText("€");
        logo.setTextColor(Color.WHITE);
        logo.setTextSize(TypedValue.COMPLEX_UNIT_SP, 24);
        logo.setTypeface(Typeface.DEFAULT_BOLD);
        logo.setGravity(Gravity.CENTER);
        logo.setBackground(rounded(ACCENT, ACCENT, 14));
        box.addView(logo, new LinearLayout.LayoutParams(dp(52), dp(52)));

        TextView title = text("Welcome to Accounts", 26, TEXT, true);
        title.setPadding(0, dp(22), 0, dp(6));
        box.addView(title);
        TextView sub = text("Where should your finances live?", 15, TEXT2, false);
        sub.setPadding(0, 0, 0, dp(22));
        box.addView(sub);

        // --- phone only
        LinearLayout local = card();
        local.addView(text("On this phone", 18, TEXT, true));
        TextView ld = text("Everything is stored on this phone. No server or internet needed. You can import your spreadsheet or a backup from your server later.", 14, TEXT2, false);
        ld.setPadding(0, dp(6), 0, dp(14));
        local.addView(ld);
        Button useLocal = button("Use on this phone", true);
        useLocal.setOnClickListener(v -> {
            prefs.edit().putString(KEY_MODE, "local").apply();
            startLocal(null);
        });
        local.addView(useLocal, new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, dp(50)));
        box.addView(local);

        // --- server
        LinearLayout srv = card();
        LinearLayout.LayoutParams srvLp = new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        srvLp.topMargin = dp(16);
        srv.addView(text("Connect to my server", 18, TEXT, true));
        TextView sd = text("Use the Accounts server running in Docker. Enter the address you open in a browser, e.g. https://accounts.example.com or http://192.168.1.50:5055", 14, TEXT2, false);
        sd.setPadding(0, dp(6), 0, dp(12));
        srv.addView(sd);

        final EditText input = new EditText(this);
        input.setHint("https://");
        input.setText(prefs.getString(KEY_URL, ""));
        input.setSingleLine(true);
        input.setInputType(InputType.TYPE_CLASS_TEXT | InputType.TYPE_TEXT_VARIATION_URI);
        input.setImeOptions(EditorInfo.IME_ACTION_GO);
        input.setTextColor(TEXT);
        input.setHintTextColor(TEXT2);
        input.setPadding(dp(14), dp(12), dp(14), dp(12));
        input.setBackground(rounded(BG, BORDER, 10));
        srv.addView(input, new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT));

        final TextView err = text(error == null ? "" : error, 13, Color.parseColor("#FF7A6B"), false);
        err.setPadding(0, dp(8), 0, dp(8));
        srv.addView(err);

        Button go = button("Connect", false);
        srv.addView(go, new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, dp(50)));
        Runnable connect = () -> {
            String u = normalise(input.getText().toString());
            if (u == null) {
                err.setText("That doesn't look like a web address.");
                return;
            }
            prefs.edit().putString(KEY_URL, u).putString(KEY_MODE, "server").apply();
            showWeb(u, false, null);
        };
        go.setOnClickListener(v -> connect.run());
        input.setOnEditorActionListener((v, actionId, event) -> {
            connect.run();
            return true;
        });
        box.addView(srv, srvLp);

        TextView note = text("You can switch later in Settings. Move data between phone and server with Settings → Download database backup / Restore a backup.", 12, TEXT2, false);
        note.setPadding(0, dp(18), 0, 0);
        box.addView(note);

        root.addView(scroll, new FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));
    }

    private static String normalise(String raw) {
        String u = raw.trim();
        if (u.isEmpty()) return null;
        if (!u.startsWith("http://") && !u.startsWith("https://")) u = "https://" + u;
        while (u.endsWith("/")) u = u.substring(0, u.length() - 1);
        Uri p = Uri.parse(u);
        if (p.getHost() == null || p.getHost().isEmpty()) return null;
        return u;
    }

    // ------------------------------------------------------------------ phone-only mode
    private void startLocal(Bundle state) {
        destroyWeb();
        clearRoot();
        LinearLayout box = new LinearLayout(this);
        box.setOrientation(LinearLayout.VERTICAL);
        box.setGravity(Gravity.CENTER);
        ProgressBar spin = new ProgressBar(this);
        spin.getIndeterminateDrawable().setTint(ACCENT);
        box.addView(spin);
        TextView t = text("Starting…", 14, TEXT2, false);
        t.setPadding(0, dp(12), 0, 0);
        box.addView(t);
        root.addView(box, new FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));

        pool.execute(() -> {
            try {
                if (!Python.isStarted()) Python.start(new AndroidPlatform(getApplicationContext()));
                PyObject mod = Python.getInstance().getModule("android_entry");
                mod.callAttr("start", getFilesDir().getAbsolutePath());
                backend = mod;
                ui.post(() -> showWeb(LOCAL_ORIGIN, true, state));
            } catch (Throwable e) {
                ui.post(() -> showFatal("Couldn't start the app's database.", String.valueOf(e)));
            }
        });
    }

    /** Run one request through the embedded backend; returns an android_entry.Resp. */
    private PyObject localCall(String method, String path, String headersJson, String kind, String payload) {
        return backend.callAttr("request", method, path, headersJson, kind, payload);
    }

    private WebResourceResponse interceptLocal(WebResourceRequest req) {
        Uri u = req.getUrl();
        String path = u.getEncodedPath() == null ? "/" : u.getEncodedPath();
        if (u.getEncodedQuery() != null) path += "?" + u.getEncodedQuery();
        if (!"GET".equalsIgnoreCase(req.getMethod())) {
            return new WebResourceResponse("text/plain", "utf-8", 405, "Method Not Allowed", null,
                    new ByteArrayInputStream(new byte[0]));
        }
        try {
            PyObject r = localCall("GET", path, "{}", "none", "");
            int status = r.callAttr("status").toInt();
            String reason = r.callAttr("reason").toString();
            Map<String, String> headers = jsonToMap(r.callAttr("headers_json").toString());
            String mime = r.callAttr("mimetype").toString();
            String charset = r.callAttr("charset").toString();
            byte[] body = r.callAttr("all_bytes").toJava(byte[].class);
            if (status >= 500) Log.e(TAG, "GET " + path + " -> " + status + ": " + new String(body, 0, Math.min(body.length, 2000)));
            if (status >= 300 && status < 400) status = 200; // WebResourceResponse can't carry redirects
            return new WebResourceResponse(mime, charset, status, reason.isEmpty() ? "OK" : reason, headers,
                    new ByteArrayInputStream(body));
        } catch (Throwable e) {
            Log.e(TAG, "intercept failed: " + path, e);
            byte[] msg = ("Error: " + e).getBytes();
            return new WebResourceResponse("text/plain", "utf-8", 500, "Error", null, new ByteArrayInputStream(msg));
        }
    }

    /** window.AccountsLocal – fetch() calls from bridge.js land here. */
    private class LocalBridge {
        @JavascriptInterface
        public void request(final int id, final String method, final String path, final String headersJson,
                            final String kind, final String payload) {
            try {
                pool.execute(() -> handle(id, method, path, headersJson, kind, payload));
            } catch (Throwable e) {
                Log.e(TAG, "bridge request could not be queued", e);
                fail(id, e);
            }
        }

        private void handle(int id, String method, String path, String headersJson, String kind, String payload) {
            {
                try {
                    PyObject r = localCall(method, path, headersJson, kind, payload);
                    int status = r.callAttr("status").toInt();
                    String headers = r.callAttr("headers_json").toString();
                    while (true) {
                        PyObject chunk = r.callAttr("next_b64");
                        if (chunk == null) {
                            js(id, status, headers, null, true);
                            break;
                        }
                        js(id, status, headers, chunk.toString(), false);
                    }
                } catch (Throwable e) {
                    Log.e(TAG, "bridge request failed: " + method + " " + path, e);
                    fail(id, e);
                }
            }
        }

        private void fail(int id, Throwable e) {
            String msg = JSONObject.quote(String.valueOf(e));
            ui.post(() -> {
                if (web != null) web.evaluateJavascript("window.__alError(" + id + "," + msg + ")", null);
            });
        }

        private void js(int id, int status, String headers, String b64, boolean done) {
            final String call = "window.__alChunk(" + id + "," + status + "," + JSONObject.quote(headers) + ","
                    + (b64 == null ? "null" : "'" + b64 + "'") + "," + done + ")";
            ui.post(() -> {
                if (web != null) web.evaluateJavascript(call, null);
            });
        }
    }

    // ------------------------------------------------------------------ web view (both modes)
    @SuppressLint({"SetJavaScriptEnabled", "AddJavascriptInterface"})
    private void showWeb(String url, boolean local, Bundle state) {
        destroyWeb();
        clearRoot();
        final Uri base = Uri.parse(url);

        if ((getApplicationInfo().flags & ApplicationInfo.FLAG_DEBUGGABLE) != 0 || getResources().getBoolean(R.bool.webview_debug))
            WebView.setWebContentsDebuggingEnabled(true);
        web = new WebView(this);
        web.setBackgroundColor(BG);
        WebSettings s = web.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);
        s.setAllowFileAccess(false);
        s.setAllowContentAccess(false);
        s.setSupportZoom(false);
        s.setBuiltInZoomControls(false);
        s.setUseWideViewPort(true);        // honour <meta viewport width=device-width>
        s.setLoadWithOverviewMode(false);  // never zoom out to fit an over-wide page
        s.setUserAgentString(s.getUserAgentString() + " AccountsApp/2.0");

        CookieManager cm = CookieManager.getInstance();
        cm.setAcceptCookie(true);
        cm.setAcceptThirdPartyCookies(web, false);

        web.addJavascriptInterface(new AppBridge(local), "AccountsApp");
        if (local) web.addJavascriptInterface(new LocalBridge(), "AccountsLocal");

        web.setWebViewClient(new WebViewClient() {
            @Override
            public WebResourceResponse shouldInterceptRequest(WebView view, WebResourceRequest request) {
                if (local && LOCAL_HOST.equalsIgnoreCase(request.getUrl().getHost())) return interceptLocal(request);
                return null;
            }

            @Override
            public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
                Uri u = request.getUrl();
                if (sameOrigin(u, base)) return false;
                openExternally(u);
                return true;
            }

            @Override
            public void onReceivedError(WebView view, WebResourceRequest request, WebResourceError error) {
                if (!local && request.isForMainFrame()) {
                    final String msg = String.valueOf(error.getDescription());
                    root.post(() -> showError(msg));
                }
            }

            @Override
            public void onPageFinished(WebView view, String u) {
                if (progress != null) progress.setVisibility(View.GONE);
                CookieManager.getInstance().flush();
                pageReady = true;
                runPending();
                if (!local && !serverChecked) {
                    serverChecked = true;
                    checkServerVersion();
                }
            }
        });

        web.setWebChromeClient(new WebChromeClient() {
            @Override
            public void onProgressChanged(WebView view, int p) {
                if (progress == null) return;
                progress.setVisibility(p < 100 ? View.VISIBLE : View.GONE);
                progress.setProgress(p);
            }

            @Override
            public boolean onShowFileChooser(WebView view, ValueCallback<Uri[]> cb, FileChooserParams params) {
                if (fileCallback != null) fileCallback.onReceiveValue(null);
                fileCallback = cb;
                Intent i = new Intent(Intent.ACTION_GET_CONTENT);
                i.addCategory(Intent.CATEGORY_OPENABLE);
                i.setType("*/*");
                try {
                    startActivityForResult(Intent.createChooser(i, "Choose file"), REQ_FILE);
                } catch (ActivityNotFoundException e) {
                    fileCallback = null;
                    return false;
                }
                return true;
            }
        });

        web.setDownloadListener((dlUrl, userAgent, contentDisposition, mimeType, length) -> {
            String name = URLUtil.guessFileName(dlUrl, contentDisposition, mimeType);
            if (local) {
                Uri u = Uri.parse(dlUrl);
                String path = u.getEncodedPath() + (u.getEncodedQuery() != null ? "?" + u.getEncodedQuery() : "");
                pool.execute(() -> {
                    try {
                        PyObject r = localCall("GET", path, "{}", "none", "");
                        byte[] body = r.callAttr("all_bytes").toJava(byte[].class);
                        saveToDownloads(name, mimeType, body);
                    } catch (Throwable e) {
                        toast("Download failed: " + e.getMessage());
                    }
                });
                return;
            }
            try {
                DownloadManager.Request r = new DownloadManager.Request(Uri.parse(dlUrl));
                String cookies = CookieManager.getInstance().getCookie(dlUrl);
                if (cookies != null) r.addRequestHeader("Cookie", cookies);
                r.addRequestHeader("User-Agent", userAgent);
                r.setTitle(name);
                r.setMimeType(mimeType);
                r.setNotificationVisibility(DownloadManager.Request.VISIBILITY_VISIBLE_NOTIFY_COMPLETED);
                r.setDestinationInExternalPublicDir(Environment.DIRECTORY_DOWNLOADS, name);
                ((DownloadManager) getSystemService(Context.DOWNLOAD_SERVICE)).enqueue(r);
                toast("Downloading " + name);
            } catch (Exception e) {
                toast("Download failed: " + e.getMessage());
            }
        });

        progress = new ProgressBar(this, null, android.R.attr.progressBarStyleHorizontal);
        progress.setMax(100);
        progress.getProgressDrawable().setTint(ACCENT);

        root.addView(web, new FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));
        root.addView(progress, new FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, dp(3)));

        pageReady = false;
        if (state == null || web.restoreState(state) == null) web.loadUrl(url + "/");
        askNotificationPermission();
        if (Updater.dueForLaunchCheck(this)) ui.postDelayed(() -> checkForUpdate(false), 4000);
    }

    private static boolean sameOrigin(Uri a, Uri b) {
        if (a.getHost() == null || b.getHost() == null) return false;
        return a.getHost().equalsIgnoreCase(b.getHost())
                && String.valueOf(a.getScheme()).equalsIgnoreCase(String.valueOf(b.getScheme()))
                && port(a) == port(b);
    }

    private static int port(Uri u) {
        if (u.getPort() != -1) return u.getPort();
        return "https".equalsIgnoreCase(u.getScheme()) ? 443 : 80;
    }

    private void openExternally(Uri u) {
        String scheme = u.getScheme();
        if (scheme == null || !(scheme.equals("http") || scheme.equals("https") || scheme.equals("mailto"))) return;
        try {
            startActivity(new Intent(Intent.ACTION_VIEW, u));
        } catch (ActivityNotFoundException ignored) {
        }
    }

    private void showError(String detail) {
        String url = prefs.getString(KEY_URL, "");
        destroyWeb();
        clearRoot();

        LinearLayout box = new LinearLayout(this);
        box.setOrientation(LinearLayout.VERTICAL);
        box.setGravity(Gravity.CENTER);
        box.setPadding(dp(28), dp(28), dp(28), dp(28));
        box.addView(text("Can't reach your server", 22, TEXT, true));
        TextView d = text(url + "\n\n" + detail + "\n\nCheck you're online, the container is running, and the address is right.", 14, TEXT2, false);
        d.setGravity(Gravity.CENTER);
        d.setPadding(0, dp(10), 0, dp(24));
        box.addView(d);

        Button retry = button("Try again", true);
        retry.setOnClickListener(v -> showWeb(url, false, null));
        box.addView(retry, new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, dp(50)));
        Button change = button("Change server or use phone-only", false);
        change.setOnClickListener(v -> showSetup(null));
        LinearLayout.LayoutParams lp = new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, dp(50));
        lp.topMargin = dp(10);
        box.addView(change, lp);

        root.addView(box, new FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));
    }

    private void showFatal(String title, String detail) {
        destroyWeb();
        clearRoot();
        LinearLayout box = new LinearLayout(this);
        box.setOrientation(LinearLayout.VERTICAL);
        box.setGravity(Gravity.CENTER);
        box.setPadding(dp(28), dp(28), dp(28), dp(28));
        box.addView(text(title, 20, TEXT, true));
        TextView d = text(detail, 12, TEXT2, false);
        d.setPadding(0, dp(10), 0, dp(24));
        box.addView(d);
        Button back = button("Back", false);
        back.setOnClickListener(v -> showSetup(null));
        box.addView(back, new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, dp(50)));
        root.addView(box, new FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));
    }

    private void destroyWeb() {
        if (web != null) {
            CookieManager.getInstance().flush();
            root.removeView(web);
            web.destroy();
            web = null;
        }
        progress = null;
    }

    /** window.AccountsApp – available in both modes. */
    private class AppBridge {
        private final boolean local;

        AppBridge(boolean local) {
            this.local = local;
        }

        @JavascriptInterface
        public String mode() {
            return local ? "local" : "server";
        }

        @JavascriptInterface
        public void changeServer() {
            ui.post(() -> new AlertDialog.Builder(MainActivity.this)
                    .setTitle(local ? "Leave phone-only mode?" : "Change server?")
                    .setMessage(local
                            ? "Your data stays saved on this phone and will be here if you switch back."
                            : "You can connect to a different server or switch to phone-only.")
                    .setPositiveButton("Continue", (dlg, w) -> showSetup(null))
                    .setNegativeButton("Cancel", null)
                    .show());
        }

        @JavascriptInterface
        public String serverUrl() {
            return local ? LOCAL_ORIGIN : prefs.getString(KEY_URL, "");
        }

        @JavascriptInterface
        public void openAppSettings() {
            ui.post(MainActivity.this::showAppSettings);
        }

        @JavascriptInterface
        public String backendVersion() {
            return getString(R.string.backend_version);
        }

        @JavascriptInterface
        public String notifyStatus() {
            return Notify.allowed(MainActivity.this) ? "on" : "off";
        }

        @JavascriptInterface
        public void requestNotifications() {
            ui.post(() -> {
                if (Build.VERSION.SDK_INT >= 33 && checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED
                        && !prefs.getBoolean("asked_notify_twice", false)) {
                    prefs.edit().putBoolean("asked_notify_twice", true).apply();
                    requestPermissions(new String[]{Manifest.permission.POST_NOTIFICATIONS}, 7);
                } else {
                    Intent i = new Intent(Settings.ACTION_APP_NOTIFICATION_SETTINGS).putExtra(Settings.EXTRA_APP_PACKAGE, getPackageName());
                    startActivity(i);
                }
            });
        }

        @JavascriptInterface
        public void checkNow() {
            pool.execute(() -> {
                try {
                    if (!Notify.allowed(MainActivity.this)) {
                        toast("Notifications are off for Accounts - press Allow first.");
                        return;
                    }
                    int n = Notify.checkReminders(MainActivity.this);
                    toast(n == 0 ? "No new reminders right now." : n + " reminder" + (n == 1 ? "" : "s") + " sent.");
                } catch (Exception e) {
                    toast("Couldn't check: " + e.getMessage());
                }
            });
        }

        @JavascriptInterface
        public String lockStatus() {
            return lockEnabled() ? "on" : "off";
        }

        @JavascriptInterface
        public void setLock(boolean on) {
            ui.post(() -> {
                if (on && !getSystemService(KeyguardManager.class).isDeviceSecure()) {
                    toast("Set up a screen lock (PIN, pattern or fingerprint) on your phone first.");
                    return;
                }
                prefs.edit().putBoolean("app_lock", on).apply();
                toast(on ? "App lock on" : "App lock off");
            });
        }

        @JavascriptInterface
        public String updateInfo() {
            try {
                return Updater.info(MainActivity.this);
            } catch (Exception e) {
                return "{}";
            }
        }

        @JavascriptInterface
        public void setAutoUpdate(boolean on) {
            prefs.edit().putBoolean("update_auto", on).apply();
        }

        @JavascriptInterface
        public void setUpdateToken(String token) {
            prefs.edit().putString("update_token", token == null ? "" : token.trim()).apply();
        }

        @JavascriptInterface
        public void checkUpdate() {
            ui.post(() -> {
                toast("Checking for updates…");
                checkForUpdate(true);
            });
        }

        @JavascriptInterface
        public void saveFile(String name, String mime, String b64) {
            pool.execute(() -> saveToDownloads(name, mime, Base64.decode(b64, Base64.DEFAULT)));
        }
    }

    private void saveToDownloads(String name, String mime, byte[] data) {
        try {
            if (Build.VERSION.SDK_INT >= 29) {
                ContentValues v = new ContentValues();
                v.put(MediaStore.Downloads.DISPLAY_NAME, name);
                v.put(MediaStore.Downloads.MIME_TYPE, mime == null ? "application/octet-stream" : mime);
                Uri uri = getContentResolver().insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI, v);
                if (uri == null) throw new IllegalStateException("couldn't create file");
                try (OutputStream out = getContentResolver().openOutputStream(uri)) {
                    out.write(data);
                }
                toast("Saved to Downloads: " + name);
            } else {
                File dir = getExternalFilesDir(Environment.DIRECTORY_DOWNLOADS);
                File f = new File(dir, name);
                try (FileOutputStream out = new FileOutputStream(f)) {
                    out.write(data);
                }
                toast("Saved: " + f.getAbsolutePath());
            }
        } catch (Exception e) {
            toast("Couldn't save " + name + ": " + e.getMessage());
        }
    }

    // ------------------------------------------------------------------ system bars, intents, permissions
    /** Draw behind the status/navigation bars ourselves and pad the content so nothing sits under them. */
    @SuppressWarnings("deprecation")
    private void edgeToEdge() {
        if (Build.VERSION.SDK_INT >= 30) {
            getWindow().setDecorFitsSystemWindows(false);
        } else {
            getWindow().getDecorView().setSystemUiVisibility(View.SYSTEM_UI_FLAG_LAYOUT_STABLE
                    | View.SYSTEM_UI_FLAG_LAYOUT_FULLSCREEN | View.SYSTEM_UI_FLAG_LAYOUT_HIDE_NAVIGATION);
        }
        root.setOnApplyWindowInsetsListener((v, ins) -> {
            if (Build.VERSION.SDK_INT >= 30) {
                android.graphics.Insets i = ins.getInsets(WindowInsets.Type.systemBars()
                        | WindowInsets.Type.displayCutout() | WindowInsets.Type.ime());
                v.setPadding(i.left, i.top, i.right, i.bottom);
                return WindowInsets.CONSUMED;
            }
            v.setPadding(ins.getSystemWindowInsetLeft(), ins.getSystemWindowInsetTop(),
                    ins.getSystemWindowInsetRight(), ins.getSystemWindowInsetBottom());
            return ins.consumeSystemWindowInsets();
        });
    }

    @Override
    protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        setIntent(intent);
        takeIntent(intent);
        if (pageReady) runPending();
    }

    /** Notification taps carry a page (#/recurring…), the shortcut opens "add transaction". */
    private void takeIntent(Intent i) {
        if (i == null) return;
        if (ACTION_SETTINGS.equals(i.getAction())) {
            ui.postDelayed(this::showAppSettings, 300);
        } else if (ACTION_ADD.equals(i.getAction())) {
            pendingJs = "setTimeout(function(){ if (window.openTx) openTx(); }, 300)";
        } else if (i.getStringExtra("hash") != null) {
            pendingJs = "location.hash = " + JSONObject.quote(i.getStringExtra("hash"));
        }
        if (i.getBooleanExtra("update", false)) ui.postDelayed(() -> checkForUpdate(true), 800);
        i.removeExtra("hash");
        i.removeExtra("update");
        i.setAction(null);
    }

    /** Remove the current screen but keep the lock overlay. */
    private void clearRoot() {
        for (int i = root.getChildCount() - 1; i >= 0; i--) {
            if (root.getChildAt(i) != lockView) root.removeViewAt(i);
        }
    }

    private void runPending() {
        if (pendingJs != null && web != null) {
            web.evaluateJavascript(pendingJs, null);
            pendingJs = null;
        }
    }

    private void askNotificationPermission() {
        if (Build.VERSION.SDK_INT >= 33 && !prefs.getBoolean("asked_notify", false)
                && checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED) {
            prefs.edit().putBoolean("asked_notify", true).apply();
            requestPermissions(new String[]{Manifest.permission.POST_NOTIFICATIONS}, 7);
        }
    }

    // ------------------------------------------------------------------ native app settings (work with any server version)
    private void checkServerVersion() {
        final String base = prefs.getString(KEY_URL, "");
        pool.execute(() -> {
            String server = null;
            try {
                java.net.HttpURLConnection con = (java.net.HttpURLConnection) new java.net.URL(base + "/api/version").openConnection();
                con.setConnectTimeout(10000);
                con.setReadTimeout(10000);
                int code = con.getResponseCode();
                if (code == 200) server = new JSONObject(Backend.readAll(con.getInputStream())).optString("version", "");
                else if (code != 404) return; // unreachable / other trouble: the page already shows it
                con.disconnect();
            } catch (Exception e) {
                return;
            }
            String bundled = getString(R.string.backend_version);
            if (server == null || verNum(server) < verNum(bundled)) {
                final String s = server == null ? "older than 2.2.1" : server;
                ui.post(() -> {
                    if (isFinishing()) return;
                    new AlertDialog.Builder(this)
                            .setTitle("Your server needs updating")
                            .setMessage("Your Accounts server is version " + s + " but this app is " + bundled
                                    + ". Pages come from the server, so newer screens and fixes won't show until you rebuild it: "
                                    + "in Dockhand, redeploy the accounts stack with a rebuild (or run docker compose up -d --build).\n\n"
                                    + "App updates, app lock and the server address are always in App settings.")
                            .setPositiveButton("OK", null)
                            .setNeutralButton("App settings", (d, w) -> showAppSettings())
                            .show();
                });
            }
        });
    }

    private static long verNum(String v) {
        long n = 0;
        String[] parts = v.replaceFirst("^v", "").split("[.-]");
        for (int i = 0; i < 3; i++) {
            long p = 0;
            if (i < parts.length) {
                try {
                    p = Long.parseLong(parts[i].replaceAll("\\D.*", ""));
                } catch (NumberFormatException ignored) {
                }
            }
            n = n * 1000 + p;
        }
        return n;
    }

    /** Native settings for the app itself, independent of the pages the server sends. */
    void showAppSettings() {
        if (isFinishing()) return;
        LinearLayout box = new LinearLayout(this);
        box.setOrientation(LinearLayout.VERTICAL);
        box.setPadding(dp(22), dp(8), dp(22), dp(4));

        String mode = Backend.mode(this);
        TextView where = text("local".equals(mode) ? "Mode: on this phone" : "Server: " + prefs.getString(KEY_URL, "-"), 13, TEXT2, false);
        box.addView(where);
        Button sw = button("Change server / phone-only", false);
        LinearLayout.LayoutParams lp = new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, dp(44));
        lp.topMargin = dp(8);
        box.addView(sw, lp);

        TextView h = text("App updates · " + Updater.currentVersion(this) + " (build " + Updater.currentBuild(this) + ")", 15, TEXT, true);
        h.setPadding(0, dp(18), 0, dp(6));
        box.addView(h);
        android.widget.CheckBox auto = new android.widget.CheckBox(this);
        auto.setText("Check for updates automatically");
        auto.setTextColor(TEXT);
        auto.setChecked(Updater.auto(this));
        box.addView(auto);
        final EditText token = new EditText(this);
        boolean hasToken = !prefs.getString("update_token", "").isEmpty();
        token.setHint(hasToken ? "GitHub token saved (type to replace)" : "GitHub token (github_pat_…) while repo is private");
        token.setSingleLine(true);
        token.setInputType(InputType.TYPE_CLASS_TEXT | InputType.TYPE_TEXT_VARIATION_PASSWORD);
        token.setTextColor(TEXT);
        token.setHintTextColor(TEXT2);
        box.addView(token, new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT));
        Button check = button("Check for updates", true);
        LinearLayout.LayoutParams lp2 = new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, dp(44));
        lp2.topMargin = dp(8);
        box.addView(check, lp2);

        TextView h2 = text("Security", 15, TEXT, true);
        h2.setPadding(0, dp(18), 0, dp(4));
        box.addView(h2);
        android.widget.CheckBox lock = new android.widget.CheckBox(this);
        lock.setText("App lock (fingerprint / screen lock)");
        lock.setTextColor(TEXT);
        lock.setChecked(lockEnabled());
        box.addView(lock);

        ScrollView sv = new ScrollView(this);
        sv.addView(box);
        AlertDialog dlg = new AlertDialog.Builder(this).setTitle("App settings").setView(sv)
                .setPositiveButton("Done", null).create();

        Runnable save = () -> {
            prefs.edit().putBoolean("update_auto", auto.isChecked()).apply();
            String t = token.getText().toString().trim();
            if (!t.isEmpty()) prefs.edit().putString("update_token", t).apply();
        };
        sw.setOnClickListener(v -> {
            save.run();
            dlg.dismiss();
            showSetup(null);
        });
        check.setOnClickListener(v -> {
            save.run();
            toast("Checking for updates…");
            checkForUpdate(true);
        });
        lock.setOnCheckedChangeListener((b, on) -> {
            if (on && !getSystemService(KeyguardManager.class).isDeviceSecure()) {
                toast("Set up a screen lock (PIN, pattern or fingerprint) on your phone first.");
                b.setChecked(false);
                return;
            }
            prefs.edit().putBoolean("app_lock", on).apply();
        });
        dlg.setOnDismissListener(d -> save.run());
        dlg.show();
    }

    // ------------------------------------------------------------------ app lock
    private boolean lockEnabled() {
        return prefs.getBoolean("app_lock", false);
    }

    private void showLock() {
        if (lockView != null) return;
        LinearLayout box = new LinearLayout(this);
        box.setOrientation(LinearLayout.VERTICAL);
        box.setGravity(Gravity.CENTER);
        box.setBackgroundColor(BG);
        box.setClickable(true);
        TextView logo = text("€", 26, Color.WHITE, true);
        logo.setGravity(Gravity.CENTER);
        logo.setBackground(rounded(ACCENT, ACCENT, 16));
        box.addView(logo, new LinearLayout.LayoutParams(dp(60), dp(60)));
        TextView t = text("Accounts is locked", 18, TEXT, true);
        t.setPadding(0, dp(18), 0, dp(18));
        box.addView(t);
        Button b = button("Unlock", true);
        b.setOnClickListener(v -> promptUnlock());
        box.addView(b, new LinearLayout.LayoutParams(dp(200), dp(48)));
        lockView = box;
        root.addView(box, new FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));
        promptUnlock();
    }

    private void unlocked() {
        unlocking = false;
        if (lockView != null) {
            root.removeView(lockView);
            lockView = null;
        }
    }

    @SuppressWarnings("deprecation")
    private void promptUnlock() {
        if (unlocking) return;
        unlocking = true;
        KeyguardManager km = getSystemService(KeyguardManager.class);
        if (!km.isDeviceSecure()) { // screen lock removed since the app lock was turned on
            unlocked();
            return;
        }
        if (Build.VERSION.SDK_INT >= 28) {
            BiometricPrompt.Builder b = new BiometricPrompt.Builder(this).setTitle("Unlock Accounts");
            if (Build.VERSION.SDK_INT >= 30) {
                b.setAllowedAuthenticators(android.hardware.biometrics.BiometricManager.Authenticators.BIOMETRIC_WEAK
                        | android.hardware.biometrics.BiometricManager.Authenticators.DEVICE_CREDENTIAL);
            } else if (Build.VERSION.SDK_INT >= 29) {
                b.setDeviceCredentialAllowed(true);
            } else {
                b.setNegativeButton("Cancel", getMainExecutor(), (d, w) -> unlocking = false);
            }
            b.build().authenticate(new CancellationSignal(), getMainExecutor(), new BiometricPrompt.AuthenticationCallback() {
                @Override
                public void onAuthenticationSucceeded(BiometricPrompt.AuthenticationResult result) {
                    unlocked();
                }

                @Override
                public void onAuthenticationError(int code, CharSequence msg) {
                    unlocking = false;
                }
            });
        } else {
            Intent i = km.createConfirmDeviceCredentialIntent("Unlock Accounts", null);
            if (i == null) unlocked();
            else startActivityForResult(i, REQ_UNLOCK);
        }
    }

    // ------------------------------------------------------------------ updates
    private void checkForUpdate(boolean manual) {
        pool.execute(() -> {
            try {
                Updater.Release r = Updater.latest(this);
                if (Updater.isNewer(this, r)) ui.post(() -> offerUpdate(r));
                else if (manual) toast("You're on the latest version (" + Updater.currentVersion(this) + ").");
            } catch (Exception e) {
                if (manual) toast(e.getMessage());
            }
        });
    }

    private void offerUpdate(Updater.Release r) {
        if (isFinishing()) return;
        String notes = r.notes == null ? "" : r.notes.replaceAll("(?m)^#+ *", "").replace("**", "").trim();
        if (notes.length() > 600) notes = notes.substring(0, 600) + "…";
        new AlertDialog.Builder(this)
                .setTitle("Update to " + r.tag + "?")
                .setMessage("You have " + Updater.currentVersion(this) + ".\n\n" + notes)
                .setPositiveButton("Update", (d, w) -> startUpdate(r))
                .setNegativeButton("Later", null)
                .show();
    }

    private void startUpdate(Updater.Release r) {
        if (Build.VERSION.SDK_INT >= 26 && !getPackageManager().canRequestPackageInstalls()) {
            new AlertDialog.Builder(this)
                    .setTitle("Allow updates")
                    .setMessage("Android needs your OK for Accounts to install its own updates. Turn on \"Allow from this source\", come back, and press Update again.")
                    .setPositiveButton("Open settings", (d, w) -> startActivity(new Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES,
                            Uri.parse("package:" + getPackageName()))))
                    .setNegativeButton("Cancel", null)
                    .show();
            return;
        }
        LinearLayout box = new LinearLayout(this);
        box.setOrientation(LinearLayout.VERTICAL);
        box.setPadding(dp(24), dp(16), dp(24), dp(8));
        ProgressBar bar = new ProgressBar(this, null, android.R.attr.progressBarStyleHorizontal);
        bar.setMax(100);
        box.addView(bar);
        TextView pct = text("Downloading…", 13, TEXT2, false);
        box.addView(pct);
        AlertDialog dlg = new AlertDialog.Builder(this).setTitle("Downloading " + r.tag).setView(box).setCancelable(false).show();
        pool.execute(() -> {
            try {
                File apk = Updater.download(this, r, p -> ui.post(() -> {
                    bar.setProgress(p);
                    pct.setText(p + "%");
                }));
                ui.post(dlg::dismiss);
                Updater.install(this, apk);
            } catch (Exception e) {
                ui.post(dlg::dismiss);
                toast("Update failed: " + e.getMessage());
            }
        });
    }

    // ------------------------------------------------------------------ lifecycle
    @Override
    public boolean onKeyDown(int keyCode, KeyEvent event) {
        if (keyCode == KeyEvent.KEYCODE_BACK && web != null && web.canGoBack()) {
            web.goBack();
            return true;
        }
        return super.onKeyDown(keyCode, event);
    }

    @Override
    protected void onActivityResult(int requestCode, int resultCode, Intent data) {
        super.onActivityResult(requestCode, resultCode, data);
        if (requestCode == REQ_UNLOCK) {
            if (resultCode == RESULT_OK) unlocked();
            else unlocking = false;
            return;
        }
        if (requestCode != REQ_FILE || fileCallback == null) return;
        Uri[] result = null;
        if (resultCode == RESULT_OK && data != null && data.getData() != null) result = new Uri[]{data.getData()};
        fileCallback.onReceiveValue(result);
        fileCallback = null;
    }

    @Override
    protected void onSaveInstanceState(Bundle out) {
        super.onSaveInstanceState(out);
        if (web != null) web.saveState(out);
    }

    @Override
    protected void onPause() {
        super.onPause();
        if (!unlocking) pausedAt = System.currentTimeMillis();
        CookieManager.getInstance().flush();
        if (web != null) web.onPause();
    }

    @Override
    protected void onResume() {
        super.onResume();
        if (lockEnabled() && lockView == null && !unlocking
                && (pausedAt == 0 || System.currentTimeMillis() - pausedAt > 60_000)) {
            showLock();
        }
        if (web != null) web.onResume();
    }

    @Override
    protected void onDestroy() {
        destroyWeb();
        pool.shutdown();
        super.onDestroy();
    }

    // ------------------------------------------------------------------ helpers
    private static Map<String, String> jsonToMap(String json) {
        Map<String, String> m = new HashMap<>();
        try {
            JSONObject o = new JSONObject(json);
            Iterator<String> it = o.keys();
            while (it.hasNext()) {
                String k = it.next();
                if (k.equalsIgnoreCase("content-type") || k.equalsIgnoreCase("content-length")) continue;
                m.put(k, o.getString(k));
            }
        } catch (Exception ignored) {
        }
        return m;
    }

    private void toast(String msg) {
        ui.post(() -> Toast.makeText(this, msg, Toast.LENGTH_LONG).show());
    }

    private int dp(int v) {
        return Math.round(TypedValue.applyDimension(TypedValue.COMPLEX_UNIT_DIP, v, getResources().getDisplayMetrics()));
    }

    private LinearLayout card() {
        LinearLayout c = new LinearLayout(this);
        c.setOrientation(LinearLayout.VERTICAL);
        c.setPadding(dp(18), dp(18), dp(18), dp(18));
        c.setBackground(rounded(SURFACE, BORDER, 16));
        return c;
    }

    private TextView text(String s, int sp, int color, boolean bold) {
        TextView t = new TextView(this);
        t.setText(s);
        t.setTextSize(TypedValue.COMPLEX_UNIT_SP, sp);
        t.setTextColor(color);
        if (bold) t.setTypeface(Typeface.DEFAULT_BOLD);
        return t;
    }

    private Button button(String label, boolean primary) {
        Button b = new Button(this);
        b.setText(label);
        b.setAllCaps(false);
        b.setTextSize(TypedValue.COMPLEX_UNIT_SP, 15);
        b.setTypeface(Typeface.DEFAULT_BOLD);
        b.setTextColor(primary ? Color.WHITE : TEXT);
        b.setBackground(rounded(primary ? ACCENT : SURFACE, primary ? ACCENT : BORDER, 12));
        b.setStateListAnimator(null);
        return b;
    }

    private GradientDrawable rounded(int fill, int stroke, int radiusDp) {
        GradientDrawable g = new GradientDrawable();
        g.setColor(fill);
        g.setStroke(dp(1), stroke);
        g.setCornerRadius(dp(radiusDp));
        return g;
    }
}
