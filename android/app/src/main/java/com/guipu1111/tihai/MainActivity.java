package com.guipu1111.tihai;

import android.app.Activity;
import android.app.AlarmManager;
import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.Context;
import android.content.ContentValues;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.graphics.Color;
import android.graphics.Insets;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.Environment;
import android.os.Handler;
import android.os.Looper;
import android.provider.MediaStore;
import android.provider.Settings;
import android.util.Log;
import android.util.Base64;
import android.view.View;
import android.view.WindowInsets;
import android.view.WindowManager;
import android.webkit.JavascriptInterface;
import android.webkit.ValueCallback;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceRequest;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.Toast;

import com.chaquo.python.Python;

import org.json.JSONObject;

import java.io.BufferedReader;
import java.io.File;
import java.io.FileOutputStream;
import java.io.InputStreamReader;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;

/**
 * TiHai Exercise Workspace — Android spike shell.
 *
 * Starts the embedded Python/FastAPI service inside the app, waits for
 * 127.0.0.1:8766/health, then loads the local web UI in a WebView. Also fires
 * a test local notification to verify the native reminder path.
 */
public class MainActivity extends Activity {
    private static final String TAG = "TiHaiSpike";
    private static final String BASE = "http://127.0.0.1:8766";
    private static final int REQ_NOTIFICATIONS = 1001;
    private static final int REQ_FILE_CHOOSER = 1002;
    private static final int NOTIFY_ID = 1001;

    private WebView webView;
    private boolean notified = false;
    private boolean pageFinished = false;
    private ValueCallback<Uri[]> filePathCallback;
    private String pendingOpenView;
    private int insetTopPx = -1;
    private int insetBottomPx = -1;

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        Log.i(TAG, "onCreate; Python started=" + Python.isStarted());
        configureSystemBars();
        pendingOpenView = getIntent() == null ? null : getIntent().getStringExtra("open_view");

        webView = new WebView(this);
        webView.setBackgroundColor(Color.rgb(246, 243, 236));
        configureWebView();
        setContentView(webView);
        webView.requestApplyInsets();
        webView.loadDataWithBaseURL(null,
                "<html><body style='margin:0;background:#f6f3ec;font-family:sans-serif;color:#1c1b17'>"
                        + "<div style='padding:48px 28px'><h2>题海正在启动…</h2>"
                        + "<p id='s'>正在启动本地服务</p></div></body></html>",
                "text/html", "utf-8", null);

        startBackend();
    }

    /**
     * Match the system bars to the paper-coloured UI and use dark icons.
     * Notification permission is requested later, from the reminders screen,
     * only when the user actually asks to enable reminders.
     */
    private void configureSystemBars() {
        try {
            getWindow().setStatusBarColor(Color.rgb(246, 243, 236));
            getWindow().setNavigationBarColor(Color.rgb(255, 254, 251));
            int flags = getWindow().getDecorView().getSystemUiVisibility()
                    | View.SYSTEM_UI_FLAG_LIGHT_STATUS_BAR;
            if (Build.VERSION.SDK_INT >= 26) flags |= View.SYSTEM_UI_FLAG_LIGHT_NAVIGATION_BAR;
            getWindow().getDecorView().setSystemUiVisibility(flags);
        } catch (Throwable t) {
            Log.w(TAG, "system bar styling skipped", t);
        }
    }

    private void configureWebView() {
        WebView.setWebContentsDebuggingEnabled(true);
        WebSettings s = webView.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);
        s.setDatabaseEnabled(true);
        s.setAllowFileAccess(true);
        s.setAllowContentAccess(true);
        s.setCacheMode(WebSettings.LOAD_NO_CACHE);
        s.setSupportZoom(false);
        s.setBuiltInZoomControls(false);
        s.setDisplayZoomControls(false);
        s.setMediaPlaybackRequiresUserGesture(false);
        s.setMixedContentMode(WebSettings.MIXED_CONTENT_ALWAYS_ALLOW);
        s.setTextZoom(100);
        s.setUserAgentString(s.getUserAgentString() + " TiHaiAndroid/1.1");
        webView.addJavascriptInterface(new Bridge(), "TiHaiAndroid");

        // Android 15 ignores statusBarColor/navigationBarColor. Draw the paper
        // window behind transparent system bars and publish the real insets to
        // CSS (--safe-top / --safe-bottom), so sticky bars and docks stay clear
        // of the status bar, gesture area and keyboard. Older Android keeps
        // the classic theme colours above.
        if (Build.VERSION.SDK_INT >= 35) {
            getWindow().setDecorFitsSystemWindows(false);
            getWindow().setStatusBarColor(Color.TRANSPARENT);
            getWindow().setNavigationBarColor(Color.TRANSPARENT);
            getWindow().setStatusBarContrastEnforced(false);
            getWindow().setNavigationBarContrastEnforced(false);
            WindowManager.LayoutParams lp = getWindow().getAttributes();
            lp.layoutInDisplayCutoutMode = WindowManager.LayoutParams.LAYOUT_IN_DISPLAY_CUTOUT_MODE_ALWAYS;
            getWindow().setAttributes(lp);
            webView.setOnApplyWindowInsetsListener((view, insets) -> {
                Insets bars = insets.getInsets(
                        WindowInsets.Type.systemBars() | WindowInsets.Type.displayCutout());
                Insets ime = insets.getInsets(WindowInsets.Type.ime());
                insetTopPx = bars.top;
                insetBottomPx = Math.max(bars.bottom, ime.bottom);
                applySafeInsetsToPage();
                return insets;
            });
        }

        webView.setWebViewClient(new WebViewClient() {
            @Override
            public void onPageFinished(WebView view, String url) {
                Log.i(TAG, "page finished: " + url);
                if (url != null && url.startsWith(BASE)) {
                    pageFinished = true;
                    applySafeInsetsToPage();
                    if (getIntent() != null && getIntent().getBooleanExtra("test_notification", false)) {
                        ReminderReceiver.postTest(MainActivity.this);
                    }
                    if (pendingOpenView != null) {
                        String openView = pendingOpenView;
                        pendingOpenView = null;
                        webView.evaluateJavascript(
                                "window.__tihaiOpenView && window.__tihaiOpenView(" + JSONObject.quote(openView) + ")",
                                null);
                    }
                }
            }

            @Override
            public void onReceivedError(WebView view, int errorCode, String description, String failingUrl) {
                Log.e(TAG, "WebView error " + errorCode + " " + description + " " + failingUrl);
            }

            @Override
            public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
                return request != null && openExternal(request.getUrl());
            }

            @Override
            public boolean shouldOverrideUrlLoading(WebView view, String url) {
                return url != null && openExternal(Uri.parse(url));
            }
        });
        webView.setWebChromeClient(new WebChromeClient() {
            @Override
            public boolean onConsoleMessage(android.webkit.ConsoleMessage msg) {
                Log.i(TAG, "console: " + msg.message() + " @" + msg.sourceId() + ":" + msg.lineNumber());
                return true;
            }

            @Override
            public boolean onShowFileChooser(WebView view, ValueCallback<Uri[]> callback, FileChooserParams params) {
                if (filePathCallback != null) {
                    filePathCallback.onReceiveValue(null);
                }
                filePathCallback = callback;
                try {
                    Intent intent = params.createIntent();
                    intent.addCategory(Intent.CATEGORY_OPENABLE);
                    if (params.getMode() == FileChooserParams.MODE_OPEN_MULTIPLE) {
                        intent.putExtra(Intent.EXTRA_ALLOW_MULTIPLE, true);
                    }
                    startActivityForResult(intent, REQ_FILE_CHOOSER);
                    return true;
                } catch (Throwable t) {
                    Log.e(TAG, "file chooser failed", t);
                    filePathCallback = null;
                    return false;
                }
            }
        });
    }

    /**
     * Publish the real system-bar insets to CSS variables used by the sticky
     * topbar, bottom tabbar, quiz dock and bottom sheets on Android 15+.
     */
    private void applySafeInsetsToPage() {
        if (webView == null || !pageFinished || insetTopPx < 0 || insetBottomPx < 0) return;
        float density = getResources().getDisplayMetrics().density;
        String top = String.format(java.util.Locale.US, "%.2f", insetTopPx / density);
        String bottom = String.format(java.util.Locale.US, "%.2f", insetBottomPx / density);
        webView.evaluateJavascript(
                "if(document.documentElement){document.documentElement.style.setProperty('--safe-top','" + top + "px');"
                        + "document.documentElement.style.setProperty('--safe-bottom','" + bottom + "px');}",
                null);
    }

    /**
     * Keep the local app inside the WebView; send external links (for example
     * the DeepSeek API-key page) to the system browser instead of replacing
     * the quiz UI with a web page that has no way back.
     */
    private boolean openExternal(Uri uri) {
        if (uri == null) return false;
        String scheme = uri.getScheme();
        String host = uri.getHost();
        if (("http".equalsIgnoreCase(scheme) || "https".equalsIgnoreCase(scheme))
                && ("127.0.0.1".equals(host) || "localhost".equals(host))) {
            return false;
        }
        if ("http".equalsIgnoreCase(scheme) || "https".equalsIgnoreCase(scheme)
                || "mailto".equalsIgnoreCase(scheme) || "tel".equalsIgnoreCase(scheme)) {
            try {
                startActivity(new Intent(Intent.ACTION_VIEW, uri));
            } catch (Throwable t) {
                Log.e(TAG, "cannot open external url: " + uri, t);
                toast("无法打开这个链接，请检查是否安装了浏览器");
            }
            return true;
        }
        return false;
    }

    private void startBackend() {
        new Thread(() -> {
            String pythonResult;
            try {
                pythonResult = String.valueOf(Python.getInstance().getModule("server").callAttr("start"));
                Log.i(TAG, "server.start() -> " + pythonResult);
            } catch (Throwable t) {
                pythonResult = "server.start() failed: " + Log.getStackTraceString(t);
                Log.e(TAG, pythonResult);
            }

            boolean ok = waitForHealth(100000);
            String spikeJson = ok ? fetch(BASE + "/spike") : "";
            Log.i(TAG, "health=" + ok + " spike=" + spikeJson);

            final String result = pythonResult;
            runOnUiThread(() -> {
                if (ok) {
                    webView.loadUrl(BASE + "/");
                } else {
                    String html = "<html><body style='margin:0;background:#f6f3ec;font-family:sans-serif;color:#1c1b17'>"
                            + "<div style='padding:36px 24px'><h2>本地服务启动失败</h2>"
                            + "<p>请把下面的诊断信息发给开发者：</p><pre style='white-space:pre-wrap;font-size:12px'>"
                            + escape(result + "\n\n" + spikeJson) + "</pre></div></body></html>";
                    webView.loadDataWithBaseURL(null, html, "text/html", "utf-8", null);
                }
            });
        }, "tihai-backend").start();
    }

    private boolean waitForHealth(long timeoutMs) {
        long start = System.currentTimeMillis();
        while (System.currentTimeMillis() - start < timeoutMs) {
            String body = fetch(BASE + "/health");
            if (body != null && body.contains("\"ok\"")) {
                return true;
            }
            try {
                Thread.sleep(700);
            } catch (InterruptedException e) {
                Thread.currentThread().interrupt();
                return false;
            }
        }
        return false;
    }

    private String fetch(String url) {
        HttpURLConnection conn = null;
        try {
            conn = (HttpURLConnection) new URL(url).openConnection();
            conn.setConnectTimeout(2500);
            conn.setReadTimeout(15000);
            conn.setRequestMethod("GET");
            int code = conn.getResponseCode();
            if (code != 200) return "HTTP " + code;
            try (BufferedReader br = new BufferedReader(new InputStreamReader(conn.getInputStream(), "UTF-8"))) {
                StringBuilder sb = new StringBuilder();
                String line;
                while ((line = br.readLine()) != null) sb.append(line).append('\n');
                return sb.toString();
            }
        } catch (Throwable t) {
            Log.d(TAG, "fetch failed " + url + ": " + t);
            return null;
        } finally {
            if (conn != null) conn.disconnect();
        }
    }

    private void scheduleTestNotification() {
        if (notified || !pageFinished) return;
        if (Build.VERSION.SDK_INT >= 33
                && checkSelfPermission("android.permission.POST_NOTIFICATIONS") != PackageManager.PERMISSION_GRANTED) {
            Log.i(TAG, "notification permission not granted yet");
            return;
        }
        notified = true;
        new Handler(Looper.getMainLooper()).postDelayed(this::showTestNotification, 4000);
    }

    private void showTestNotification() {
        NotificationManager nm = (NotificationManager) getSystemService(Context.NOTIFICATION_SERVICE);
        String channelId = "tihai_spike";
        if (Build.VERSION.SDK_INT >= 26) {
            NotificationChannel channel = new NotificationChannel(channelId, "题海提醒", NotificationManager.IMPORTANCE_DEFAULT);
            channel.setDescription("每日打卡与学习提醒");
            nm.createNotificationChannel(channel);
        }

        Intent intent = new Intent(this, MainActivity.class);
        intent.setFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP | Intent.FLAG_ACTIVITY_CLEAR_TOP);
        PendingIntent pi = PendingIntent.getActivity(this, 0, intent,
                Build.VERSION.SDK_INT >= 23 ? PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE : PendingIntent.FLAG_UPDATE_CURRENT);

        Notification.Builder builder = Build.VERSION.SDK_INT >= 26
                ? new Notification.Builder(this, channelId)
                : new Notification.Builder(this);
        builder.setSmallIcon(android.R.drawable.stat_notify_chat)
                .setContentTitle("题海提醒测试")
                .setContentText("本地通知链路正常；点击回到题海")
                .setAutoCancel(true)
                .setContentIntent(pi);
        nm.notify(NOTIFY_ID, builder.build());
        Log.i(TAG, "test notification posted");
    }

    @Override
    public void onRequestPermissionsResult(int requestCode, String[] permissions, int[] grantResults) {
        super.onRequestPermissionsResult(requestCode, permissions, grantResults);
        if (requestCode == REQ_NOTIFICATIONS) {
            boolean granted = grantResults.length > 0 && grantResults[0] == PackageManager.PERMISSION_GRANTED;
            Log.i(TAG, "notification permission granted=" + granted);
            if (webView != null) {
                webView.evaluateJavascript(
                        "window.__tihaiPermissionChanged && window.__tihaiPermissionChanged()", null);
            }
        }
    }

    @Override
    protected void onActivityResult(int requestCode, int resultCode, Intent data) {
        if (requestCode == REQ_FILE_CHOOSER) {
            if (filePathCallback != null) {
                Uri[] result = WebChromeClient.FileChooserParams.parseResult(resultCode, data);
                filePathCallback.onReceiveValue(result);
                filePathCallback = null;
            }
            return;
        }
        super.onActivityResult(requestCode, resultCode, data);
    }

    /**
     * JS bridge used by the Android build of the web UI for native file saving
     * and (later) reminder configuration. Browser builds simply don't see it.
     */
    private class Bridge {
        @JavascriptInterface
        public String getPlatform() {
            return "android";
        }

        @JavascriptInterface
        public String getAppVersion() {
            return "1.1.0";
        }

        @JavascriptInterface
        public String getReminders() {
            return ReminderScheduler.getJson(MainActivity.this);
        }

        @JavascriptInterface
        public String saveReminders(String json) {
            ReminderScheduler.saveJson(MainActivity.this, json);
            return "ok";
        }

        @JavascriptInterface
        public String getReminderPermission() {
            if (Build.VERSION.SDK_INT >= 33) {
                return checkSelfPermission("android.permission.POST_NOTIFICATIONS") == PackageManager.PERMISSION_GRANTED
                        ? "granted" : "denied";
            }
            return "granted";
        }

        @JavascriptInterface
        public void requestReminderPermission() {
            if (Build.VERSION.SDK_INT >= 33) {
                runOnUiThread(() -> requestPermissions(
                        new String[]{"android.permission.POST_NOTIFICATIONS"}, REQ_NOTIFICATIONS));
            }
        }

        @JavascriptInterface
        public String getExactAlarmPermission() {
            if (Build.VERSION.SDK_INT >= 31) {
                AlarmManager am = (AlarmManager) getSystemService(Context.ALARM_SERVICE);
                return am != null && am.canScheduleExactAlarms() ? "granted" : "denied";
            }
            return "granted";
        }

        @JavascriptInterface
        public void requestExactAlarmPermission() {
            if (Build.VERSION.SDK_INT >= 31) {
                runOnUiThread(() -> {
                    try {
                        Intent intent = new Intent(Settings.ACTION_REQUEST_SCHEDULE_EXACT_ALARM);
                        intent.setData(Uri.parse("package:" + getPackageName()));
                        startActivity(intent);
                    } catch (Throwable t) {
                        Log.e(TAG, "cannot open exact alarm settings", t);
                        toast("请在系统设置中允许题海的“闹钟和提醒”权限");
                    }
                });
            }
        }

        @JavascriptInterface
        public void testReminder() {
            ReminderReceiver.postTest(MainActivity.this);
        }

        @JavascriptInterface
        public String consumeLaunchView() {
            String v = pendingOpenView;
            pendingOpenView = null;
            return v == null ? "" : v;
        }

        @JavascriptInterface
        public String saveBase64(String filename, String mime, String base64) {
            try {
                byte[] data = Base64.decode(base64, Base64.DEFAULT);
                String safe = (filename == null || filename.isEmpty() ? "tihai-backup.json" : filename)
                        .replaceAll("[^A-Za-z0-9._-]", "_");
                if (Build.VERSION.SDK_INT >= 29) {
                    ContentValues values = new ContentValues();
                    values.put(MediaStore.Downloads.DISPLAY_NAME, safe);
                    values.put(MediaStore.Downloads.MIME_TYPE, mime == null || mime.isEmpty() ? "application/octet-stream" : mime);
                    values.put(MediaStore.Downloads.RELATIVE_PATH, Environment.DIRECTORY_DOWNLOADS + "/TiHai");
                    Uri uri = getContentResolver().insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI, values);
                    if (uri == null) return "error: cannot create download";
                    try (OutputStream os = getContentResolver().openOutputStream(uri)) {
                        if (os == null) return "error: cannot open download";
                        os.write(data);
                    }
                    toast("已保存到 下载/TiHai/" + safe);
                    return "saved:Download/TiHai/" + safe;
                }
                File dir = new File(getExternalFilesDir(Environment.DIRECTORY_DOWNLOADS), "TiHai");
                if (!dir.exists()) dir.mkdirs();
                File out = new File(dir, safe);
                try (FileOutputStream fos = new FileOutputStream(out)) {
                    fos.write(data);
                }
                toast("已保存到 " + out.getAbsolutePath());
                return "saved:" + out.getAbsolutePath();
            } catch (Throwable t) {
                Log.e(TAG, "saveBase64 failed", t);
                return "error:" + t.getMessage();
            }
        }

        @JavascriptInterface
        public void toast(String message) {
            runOnUiThread(() -> Toast.makeText(MainActivity.this, message, Toast.LENGTH_SHORT).show());
        }
    }

    private void toast(String message) {
        runOnUiThread(() -> Toast.makeText(MainActivity.this, message, Toast.LENGTH_LONG).show());
    }

    @Override
    public void onBackPressed() {
        if (webView != null && pageFinished) {
            webView.evaluateJavascript(
                    "(window.__tihaiHandleBack && window.__tihaiHandleBack()) || false",
                    value -> {
                        if (!"true".equals(value)) finish();
                    });
            return;
        }
        super.onBackPressed();
    }

    @Override
    protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        setIntent(intent);
        String view = intent == null ? null : intent.getStringExtra("open_view");
        if (view == null || view.isEmpty()) return;
        if (pageFinished && webView != null) {
            webView.evaluateJavascript(
                    "window.__tihaiOpenView && window.__tihaiOpenView(" + JSONObject.quote(view) + ")", null);
        } else {
            pendingOpenView = view;
        }
    }

    @Override
    protected void onResume() {
        super.onResume();
        if (webView != null && pageFinished) {
            webView.evaluateJavascript(
                    "window.__tihaiPermissionChanged && window.__tihaiPermissionChanged()", null);
        }
    }

    @Override
    protected void onDestroy() {
        if (webView != null) {
            webView.destroy();
            webView = null;
        }
        super.onDestroy();
    }

    private static String escape(String s) {
        return s.replace("&", "&amp;").replace("<", "&lt;").replace(">", "&gt;");
    }
}
