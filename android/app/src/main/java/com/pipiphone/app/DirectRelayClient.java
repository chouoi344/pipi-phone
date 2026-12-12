package com.pipiphone.app;

import org.json.JSONException;
import org.json.JSONObject;
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.InetAddress;
import java.net.SocketTimeoutException;
import java.net.URI;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.util.Arrays;
import java.util.Collections;
import java.util.HashSet;
import java.util.Iterator;
import java.util.Locale;
import java.util.Set;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import java.util.concurrent.RejectedExecutionException;
import java.util.concurrent.SynchronousQueue;
import java.util.concurrent.ThreadPoolExecutor;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicBoolean;

/**
 * Executes direct chat completion requests from the Android app in server mode
 * without WebView CORS restrictions. Pure Java so contract tests run on the host JVM.
 */
final class DirectRelayClient {
    static final int MAX_RESPONSE_BYTES = 4 * 1024 * 1024;
    static final int MIN_TIMEOUT_MS = 5_000;
    static final int MAX_TIMEOUT_MS = 600_000;
    static final int MAX_CONCURRENT = 8;
    private static final Set<String> FORBIDDEN_HEADERS = Collections.unmodifiableSet(new HashSet<>(Arrays.asList(
            "cookie", "x-pipi-local-gate", "x-csrf-token", "host", "connection", "content-length"
    )));

    interface Callback {
        void onResult(String jsonPayload);
    }

    private final class ActiveCall {
        final AtomicBoolean cancelled = new AtomicBoolean(false);
        volatile HttpURLConnection connection;
        volatile Future<?> future;

        void cancel() {
            cancelled.set(true);
            HttpURLConnection conn = connection;
            if (conn != null) disconnectAsync(conn);
            Future<?> task = future;
            if (task != null) task.cancel(true);
        }
    }

    private final boolean allowLoopbackForTest;
    private final AtomicBoolean closed = new AtomicBoolean(false);
    private final ExecutorService executor = new ThreadPoolExecutor(
            0, MAX_CONCURRENT, 30L, TimeUnit.SECONDS, new SynchronousQueue<>(),
            runnable -> {
                Thread thread = new Thread(runnable, "pipi-direct-relay");
                thread.setDaemon(true);
                return thread;
            }
    );
    private final ExecutorService disconnectExecutor = Executors.newSingleThreadExecutor(runnable -> {
        Thread thread = new Thread(runnable, "pipi-direct-relay-close");
        thread.setDaemon(true);
        return thread;
    });
    private final ConcurrentHashMap<String, ActiveCall> active = new ConcurrentHashMap<>();

    DirectRelayClient() {
        this(false);
    }

    DirectRelayClient(boolean allowLoopbackForTest) {
        this.allowLoopbackForTest = allowLoopbackForTest;
    }

    boolean hasActive() {
        return !active.isEmpty();
    }

    String[] activeIds() {
        return active.keySet().toArray(new String[0]);
    }

    private void disconnectAsync(HttpURLConnection conn) {
        if (conn == null) return;
        try {
            disconnectExecutor.execute(() -> {
                try { conn.disconnect(); } catch (RuntimeException ignored) {}
            });
        } catch (RejectedExecutionException ignored) {
            Thread fallback = new Thread(() -> {
                try { conn.disconnect(); } catch (RuntimeException ignored2) {}
            }, "pipi-direct-relay-close-fallback");
            fallback.setDaemon(true);
            fallback.start();
        }
    }

    static boolean isAllowedTarget(String rawUrl, boolean allowLoopbackForTest) {
        if (rawUrl == null || rawUrl.isEmpty() || rawUrl.length() > 2048) return false;
        try {
            URI uri = new URI(rawUrl);
            String scheme = uri.getScheme();
            if (!"https".equalsIgnoreCase(scheme) && !"http".equalsIgnoreCase(scheme)) return false;
            if (uri.getRawUserInfo() != null || uri.getRawFragment() != null) return false;
            String host = uri.getHost();
            if (host == null || host.isEmpty()) return false;
            String lower = host.toLowerCase(Locale.ROOT);
            if (!allowLoopbackForTest) {
                if ("localhost".equals(lower) || lower.endsWith(".localhost")) return false;
                InetAddress[] resolved = InetAddress.getAllByName(lower);
                if (resolved.length == 0) return false;
                for (InetAddress address : resolved) {
                    if (address.isLoopbackAddress() || address.isAnyLocalAddress()
                            || address.isLinkLocalAddress() || address.isSiteLocalAddress() || address.isMulticastAddress()
                            || (address.getAddress().length == 16 && (address.getAddress()[0] & 0xfe) == 0xfc)) {
                        return false;
                    }
                }
            }
            return true;
        } catch (Exception error) {
            return false;
        }
    }

    boolean start(String id, String rawUrl, JSONObject headers, String bodyJson, int timeoutMs, Callback callback) {
        if (closed.get() || id == null || !id.matches("[a-f0-9]{16,64}") || callback == null || bodyJson == null) return false;
        if (active.size() >= MAX_CONCURRENT) return false;
        int clampedTimeout = Math.max(MIN_TIMEOUT_MS, Math.min(MAX_TIMEOUT_MS, timeoutMs > 0 ? timeoutMs : 45_000));
        ActiveCall call = new ActiveCall();
        if (active.putIfAbsent(id, call) != null) return false;
        try {
            call.future = executor.submit(() -> execute(id, rawUrl, headers, bodyJson, clampedTimeout, call, callback));
            if (closed.get()) {
                cancel(id);
                return false;
            }
            return true;
        } catch (RejectedExecutionException rejected) {
            active.remove(id, call);
            return false;
        }
    }

    void cancel(String id) {
        if (id == null) return;
        ActiveCall call = active.remove(id);
        if (call != null) call.cancel();
    }

    void cancelAll() {
        for (String id : active.keySet().toArray(new String[0])) {
            cancel(id);
        }
    }

    void close() {
        closed.set(true);
        cancelAll();
        executor.shutdownNow();
        disconnectExecutor.shutdown();
    }

    private void execute(String id, String rawUrl, JSONObject headers, String bodyJson,
                         int timeoutMs, ActiveCall call, Callback callback) {
        long startedAt = System.currentTimeMillis();
        HttpURLConnection conn = null;
        try {
            if (!isAllowedTarget(rawUrl, allowLoopbackForTest)) {
                finishError(id, call, "network", callback);
                return;
            }
            if (call.cancelled.get()) return;
            URL url = new URL(rawUrl);
            conn = (HttpURLConnection) url.openConnection();
            call.connection = conn;
            if (call.cancelled.get()) {
                conn.disconnect();
                return;
            }
            conn.setInstanceFollowRedirects(false);
            conn.setConnectTimeout(Math.min(15_000, timeoutMs));
            conn.setReadTimeout(timeoutMs);
            conn.setUseCaches(false);
            conn.setDoOutput(true);
            conn.setRequestMethod("POST");
            conn.setRequestProperty("Content-Type", "application/json");
            if (headers != null) {
                Iterator<String> keys = headers.keys();
                while (keys.hasNext()) {
                    String name = keys.next();
                    if (name == null || FORBIDDEN_HEADERS.contains(name.toLowerCase(Locale.ROOT))) continue;
                    String value = headers.optString(name, null);
                    if (value != null && !value.contains("\r") && !value.contains("\n")) {
                        conn.setRequestProperty(name, value);
                    }
                }
            }
            byte[] payload = bodyJson.getBytes(StandardCharsets.UTF_8);
            conn.setFixedLengthStreamingMode(payload.length);
            try (OutputStream out = conn.getOutputStream()) {
                out.write(payload);
            }
            int status = conn.getResponseCode();
            InputStream stream = status >= 400 ? conn.getErrorStream() : conn.getInputStream();
            String text = readBoundedUtf8(stream, MAX_RESPONSE_BYTES);
            if (text == null) {
                finishError(id, call, "network", callback);
                return;
            }
            if (call.cancelled.get() || !active.remove(id, call)) return;
            JSONObject result = new JSONObject();
            result.put("id", id);
            result.put("status", status);
            String retryAfter = conn.getHeaderField("Retry-After");
            if (retryAfter != null && retryAfter.length() <= 96) result.put("retryAfter", retryAfter);
            result.put("text", text);
            result.put("durationMs", Math.max(0L, System.currentTimeMillis() - startedAt));
            callback.onResult(result.toString());
        } catch (SocketTimeoutException timeout) {
            finishError(id, call, "timeout", callback);
        } catch (Exception error) {
            finishError(id, call, "network", callback);
        } finally {
            active.remove(id, call);
            if (conn != null) conn.disconnect();
        }
    }

    private void finishError(String id, ActiveCall call, String kind, Callback callback) {
        if (call.cancelled.get() || !active.remove(id, call)) return;
        try {
            JSONObject result = new JSONObject();
            result.put("id", id);
            result.put("networkError", kind);
            callback.onResult(result.toString());
        } catch (JSONException ignored) {}
    }

    private static String readBoundedUtf8(InputStream stream, int maxBytes) throws IOException {
        if (stream == null) return "";
        try (InputStream in = stream) {
            ByteArrayOutputStream out = new ByteArrayOutputStream();
            byte[] buffer = new byte[16384];
            int total = 0, n;
            while ((n = in.read(buffer)) != -1) {
                total += n;
                if (total > maxBytes) return null;
                out.write(buffer, 0, n);
            }
            return out.toString(StandardCharsets.UTF_8.name());
        }
    }
}
