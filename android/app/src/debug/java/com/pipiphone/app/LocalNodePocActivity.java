package com.pipiphone.app;

import android.app.Activity;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.os.Process;
import android.os.SystemClock;
import android.system.Os;
import android.util.Log;
import android.webkit.WebView;
import android.webkit.WebViewClient;

import com.caoccao.javet.interop.NodeRuntime;
import com.caoccao.javet.interop.V8Host;
import com.caoccao.javet.interop.callback.IJavetDirectCallable;
import com.caoccao.javet.interop.callback.JavetCallbackContext;
import com.caoccao.javet.interop.callback.JavetCallbackType;

import org.json.JSONObject;

import java.io.BufferedReader;
import java.io.IOException;
import java.io.InputStreamReader;
import java.net.HttpURLConnection;
import java.net.Proxy;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.util.TimeZone;
import java.util.UUID;

/** An adb-only debug Activity, hosted in its own process. */
public final class LocalNodePocActivity extends Activity {
    private static final String TAG = "Poc015";
    private final Handler main = new Handler(Looper.getMainLooper());
    private final String run = UUID.randomUUID().toString();
    private WebView web;
    private int cycle, port;
    private String secret;
    private boolean dispatched, shuttingDown, drained, failed, ownerActive;

    private final Runnable timeout = () -> fail("timeout in cycle " + cycle, null);

    @Override public void onCreate(Bundle state) {
        super.onCreate(state);
        web = new WebView(this);
        web.setWebViewClient(new WebViewClient());
        web.getSettings().setJavaScriptEnabled(true);
        setContentView(web);
        startCycle();
    }

    private void startCycle() {
        int current = ++cycle;
        secret = UUID.randomUUID().toString();
        String token = secret;
        port = 0;
        dispatched = shuttingDown = drained = false;
        ownerActive = true;
        main.postDelayed(timeout, 60000);
        new Thread(() -> runNode(current, token), "PipiLocalNode").start();
    }

    private void runNode(int current, String token) {
        try {
            String cache = getCacheDir().getAbsolutePath();
            String zone = TimeZone.getDefault().getID();
            Os.setenv("TMPDIR", cache, true);
            Os.setenv("TZ", zone, true);
            JSONObject config = new JSONObject().put("cycle", current).put("run", run).put("secret", token)
                    .put("files", getFilesDir().getAbsolutePath()).put("cache", cache).put("zone", zone);
            try (NodeRuntime node = V8Host.getNodeI18nInstance().createV8Runtime()) {
                IJavetDirectCallable.NoThisAndNoResult<Exception> callback = args -> {
                    String name = args[0].toString();
                    JSONObject data = new JSONObject(args[1].toString());
                    main.post(() -> onNodeEvent(current, name, data));
                };
                node.getGlobalObject().bindFunction(new JavetCallbackContext("pocEvent",
                        JavetCallbackType.DirectCallNoThisAndNoResult, callback));
                node.getExecutor("const pocConfig=" + config + ";\n" + readScript()).executeVoid();
                Log.i(TAG, "AWAIT_BEGIN cycle=" + current + " ownerTid=" + Process.myTid());
                boolean pending = node.await();
                Log.i(TAG, "AWAIT_RETURN cycle=" + current + " pending=" + pending + " ownerTid=" + Process.myTid());
                if (pending) throw new IllegalStateException("await returned with pending work");
                node.getGlobalObject().unbindFunction("pocEvent");
            }
            Log.i(TAG, "CLOSED cycle=" + current + " ownerTid=" + Process.myTid());
            main.post(() -> afterClose(current));
        } catch (Throwable e) {
            main.post(() -> { ownerActive = false; fail("Node cycle " + current, e); });
        }
    }

    private String readScript() throws IOException {
        StringBuilder script = new StringBuilder();
        try (BufferedReader in = new BufferedReader(new InputStreamReader(
                getAssets().open("poc015/node-probe.js"), StandardCharsets.UTF_8))) {
            String line;
            while ((line = in.readLine()) != null) script.append(line).append('\n');
        }
        return script.toString();
    }

    private void onNodeEvent(int current, String name, JSONObject data) {
        if (current != cycle) return;
        if ("READY".equals(name)) {
            port = data.optInt("port");
            if (failed) { shutdown(); return; }
        }
        if ("DRAINED".equals(name)) drained = true;
        if (failed && !"DRAINED".equals(name)) return;
        Log.i(TAG, name + " cycle=" + current + " " + data);
        switch (name) {
            case "READY":
                if (dispatched) return;
                dispatched = true;
                request("/health", false, 200, () -> {
                    if (current == 1) Log.i(TAG, "COLD_HEALTH processToHealthMs=" +
                            (SystemClock.elapsedRealtime() - Process.getStartElapsedRealtime()));
                    request(current < 3 ? "/__poc/verify" : "/__poc/intl", true, 202, null);
                });
                break;
            case "P2_WRITE": case "P2_READ": shutdown(); break;
            case "P3": web.loadUrl("http://127.0.0.1:" + port + "/"); break;
            case "P4": request("/__poc/network", true, 202, null); break;
            case "P5":
                Log.i(TAG, "IDLE_BEGIN pid=" + Process.myPid() + " elapsedMs=" + SystemClock.elapsedRealtime());
                // Allow the external adb sampler a complete 15-second window.
                main.postDelayed(() -> { if (!failed) { Log.i(TAG, "IDLE_END elapsedMs=" + SystemClock.elapsedRealtime()); shutdown(); } }, 22000);
                break;
            case "FAIL":
                shuttingDown = true; // The Node failure handler closes the server immediately.
                fail(data.toString(), null);
                break;
        }
    }

    private void request(String path, boolean post, int expected, Runnable next) {
        int current = cycle;
        int listenPort = port;
        String token = secret;
        new Thread(() -> {
            try {
                HttpURLConnection c = (HttpURLConnection) new URL("http://127.0.0.1:" + listenPort + path).openConnection(Proxy.NO_PROXY);
                try {
                    c.setConnectTimeout(4000);
                    c.setReadTimeout(4000);
                    c.setRequestProperty("Connection", "close");
                    if (post) {
                        c.setRequestMethod("POST");
                        c.setRequestProperty("X-Poc-Token", token);
                        c.setDoOutput(true);
                        c.setFixedLengthStreamingMode(0);
                        c.getOutputStream().close();
                    }
                    int status = c.getResponseCode();
                    if (status != expected) throw new IOException(path + " HTTP " + status);
                    if (!post) {
                        try (BufferedReader reader = new BufferedReader(new InputStreamReader(c.getInputStream(), StandardCharsets.UTF_8))) {
                            if (!"ok".equals(reader.readLine())) throw new IOException("unexpected health response");
                        }
                    }
                    Log.i(TAG, "HTTP cycle=" + current + " path=" + path + " status=" + status + " senderTid=" + Process.myTid());
                } finally { c.disconnect(); }
                if (next != null) main.post(() -> { if (!failed && current == cycle) next.run(); });
            } catch (Exception e) { main.post(() -> { if (current == cycle) fail(path, e); }); }
        }, "PocSender").start();
    }

    private void shutdown() {
        if (shuttingDown || port == 0) return;
        shuttingDown = true;
        request("/__poc/shutdown", true, 200, null);
    }

    private void afterClose(int current) {
        if (current != cycle) return;
        ownerActive = false;
        main.removeCallbacks(timeout);
        if (failed) { finishAndRemoveTask(); return; }
        if (!shuttingDown || !drained) { fail("runtime closed before the HTTP server drained", null); return; }
        if (current == 2) Log.i(TAG, "P1 two consecutive graceful closes");
        if (current < 3) startCycle();
        else Log.i(TAG, "DONE cycles=3");
    }

    private void fail(String why, Throwable error) {
        if (failed) return;
        failed = true;
        Log.e(TAG, "STOP cycle=" + cycle + " " + why, error);
        main.removeCallbacks(timeout);
        web.stopLoading();
        shutdown();
        if (!ownerActive) { finishAndRemoveTask(); return; }
        // If the native worker is stuck, stop only this dedicated debug process.
        main.postDelayed(() -> { if (ownerActive) Process.killProcess(Process.myPid()); }, 5000);
    }

    @Override protected void onDestroy() {
        if (ownerActive && !failed) fail("activity destroyed", null);
        web.destroy();
        super.onDestroy();
    }
}
