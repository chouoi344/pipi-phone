package com.pipiphone.app;

import android.content.Context;
import android.content.SharedPreferences;
import android.content.res.AssetManager;
import android.net.Uri;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import org.json.JSONObject;
import org.json.JSONException;
import java.io.ByteArrayInputStream;
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.nio.charset.StandardCharsets;
import java.util.HashMap;
import java.util.Locale;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.atomic.AtomicBoolean;

/** The local shell starts independently; server protocol gates its business APIs. */
final class AssetBundle {
    private static final int MAX_CACHED_ASSET_BYTES = 2 * 1024 * 1024;
    private static final int MAX_CACHED_ENTRIES = 96;
    private static final class Cache {
        final AssetManager assets;
        final String hash;
        final JSONObject assetVersions;
        final ConcurrentHashMap<String, byte[]> files = new ConcurrentHashMap<>();
        volatile String indexTemplate;
        Cache(AssetManager assets, String hash, JSONObject assetVersions) {
            this.assets = assets; this.hash = hash; this.assetVersions = assetVersions;
        }
    }
    private static final Object CACHE_LOCK = new Object();
    private static volatile Cache sharedCache;
    private static final AtomicBoolean PREWARM_STARTED = new AtomicBoolean(false);
    private final Context context;
    private final Cache cache;
    private final TrustedOrigin origin;
    interface ScopeForReading { String current(); }
    private final ScopeForReading scopeForReading;
    private final String hash;
    private final JSONObject assetVersions;
    volatile boolean enabled;
    private volatile String microphoneToken;
    private volatile String compatibilityState = "checking";
    private volatile boolean localMode;
    private String bubbleRole;

    void forBubble(String roleId) { bubbleRole = roleId; }

    static void prewarm(AssetManager assets) {
        if (assets == null || !PREWARM_STARTED.compareAndSet(false, true)) return;
        Thread worker = new Thread(() -> {
            try {
                Cache target = resolveCache(assets);
                try { loadIndexTemplate(target); } catch (Throwable ignored) {}
                String[] hotPaths = {"/local-cache.js", "/dist/app.css", "/dist/app.bundle.js"};
                for (String hot : hotPaths) {
                    try { loadAssetBytes(target, hot); } catch (Throwable ignored) {}
                }
            } catch (Throwable ignored) {
                // Fall back cleanly to on-demand asset reads if prewarm fails.
            }
        }, "PipiAssetPrewarm");
        worker.setDaemon(true);
        worker.start();
    }

    static void trimMemory() {
        Cache existing = sharedCache;
        if (existing != null) existing.files.clear();
    }

    private static Cache resolveCache(AssetManager assets) throws Exception {
        Cache existing = sharedCache;
        if (existing != null && existing.assets == assets) return existing;
        synchronized (CACHE_LOCK) {
            existing = sharedCache;
            if (existing != null && existing.assets == assets) return existing;
            try (InputStream stream = assets.open("phone/bundle.json")) {
                JSONObject manifest = new JSONObject(readUtf8(stream, 256 * 1024));
                String parsedHash = manifest.getString("sha256");
                if (!parsedHash.matches("[a-f0-9]{64}")) throw new IOException("APK 内置页面清单无效");
                Cache fresh = new Cache(assets, parsedHash, manifest.optJSONObject("assets"));
                sharedCache = fresh;
                return fresh;
            }
        }
    }

    private static String loadIndexTemplate(Cache target) throws IOException {
        String template = target.indexTemplate;
        if (template != null) return template;
        try (InputStream source = target.assets.open("phone/index.html")) {
            template = readUtf8(source, 256 * 1024);
            target.indexTemplate = template;
            return template;
        }
    }

    private static byte[] loadAssetBytes(Cache target, String path) throws IOException {
        byte[] cached = target.files.get(path);
        if (cached != null) return cached;
        try (InputStream input = target.assets.open("phone" + path)) {
            ByteArrayOutputStream out = new ByteArrayOutputStream(8192);
            byte[] buffer = new byte[16384];
            int count, total = 0;
            while ((count = input.read(buffer)) != -1) {
                total += count;
                if (total > MAX_CACHED_ASSET_BYTES) return null;
                out.write(buffer, 0, count);
            }
            byte[] bytes = out.toByteArray();
            if (target.files.size() < MAX_CACHED_ENTRIES) target.files.putIfAbsent(path, bytes);
            return bytes;
        }
    }

    AssetBundle(Context context, SharedPreferences prefs, TrustedOrigin origin) throws Exception {
        this(context,prefs,origin,()->"");
    }
    AssetBundle(Context context,SharedPreferences prefs,TrustedOrigin origin,ScopeForReading scopeForReading) throws Exception {
        this.context = context; this.origin = origin; this.scopeForReading=scopeForReading;
        cache = resolveCache(context.getAssets());
        hash = cache.hash;
        assetVersions = cache.assetVersions;
        // An old verified hash must never authorize a new protocol or an offline
        // write. Shared-page persistence is scoped by the frontend session.
        enabled = true;
    }

    boolean requiresServerPage() { return "server-page".equals(compatibilityState); }
    String hash() { return hash; }
    void useServerMode() { enabled = false; microphoneToken = null; }
    void useLocalMode() {
        localMode = true;
        enabled = true;
        compatibilityState = "protocol-v1";
        microphoneToken = null;
    }
    boolean allowsBusiness() {
        String state = compatibilityState;
        return "protocol-v1".equals(state) || "legacy-audited".equals(state);
    }
    String compatibilityJson() {
        String state = compatibilityState;
        return "{\"state\":\"" + state + "\",\"legacyAllowed\":" + "legacy-audited".equals(state) + "}";
    }
    String queryCompatibility(String token, String command, String requestUrl, String pageUrl, String nativeToken) {
        return queryCompatibility(token, command, requestUrl, pageUrl, nativeToken, null);
    }
    String queryCompatibility(String token, String command, String requestUrl, String pageUrl, String nativeToken, Runnable retryVerification) {
        boolean issuedToken = token != null && !token.isEmpty()
                && (ownsMicrophoneToken(token) || token.equals(nativeToken));
        if (!"get".equals(command) || !origin.isAppPage(requestUrl) || !origin.isAppPage(pageUrl) || !issuedToken)
            return "{\"state\":\"unsupported\",\"legacyAllowed\":false}";
        if (retryVerification != null && beginReverification()) retryVerification.run();
        return compatibilityJson();
    }
    private String offlineState() { return scopeForReading.current().isEmpty() ? "offline" : "offline-readonly"; }
    synchronized boolean beginReverification() {
        if (!"offline".equals(compatibilityState) && !"offline-readonly".equals(compatibilityState) && !"unsupported".equals(compatibilityState)) return false;
        compatibilityState = "checking";
        return true;
    }

    synchronized boolean beginNetworkRetry() {
        if(!"offline".equals(compatibilityState) && !"offline-readonly".equals(compatibilityState))return false;
        compatibilityState="checking";return true;
    }

    /** Only the native HTTP result can grant the readonly legacy permission. */
    String verify() {
        compatibilityState = "checking";
        HttpURLConnection connection = null;
        try {
            connection = origin.open("/api/android-shell-manifest");
            connection.setConnectTimeout(8000); connection.setReadTimeout(8000);
            connection.setRequestProperty("Accept", "application/json");
            int status = connection.getResponseCode();
            if (status == 404 || status == 405) {
                compatibilityState = "server-page";
                return "旧服务器未提供协议清单，使用其服务器页面";
            }
            if (status != 200) {
                compatibilityState = status == 408 || status == 429 || status >= 500 ? offlineState() : "unsupported";
                return "暂时无法核对服务器协议，请重试连接";
            }
            JSONObject manifest;
            try (InputStream stream = connection.getInputStream()) {
                manifest = new JSONObject(readUtf8(stream, 16384));
            }
            // A declared but incompatible protocol cannot use the legacy path,
            // even when its resource hash happens to equal the local bundle.
            if (manifest.has("clientProtocol")) {
                if (!BundleCompatibility.supportsClientProtocol(manifest.opt("clientProtocol"))) {
                    compatibilityState = "unsupported";
                    return "服务器协议不兼容，请更新 App 或服务器";
                }
                compatibilityState = "protocol-v1";
                return "使用 App 内置页面，服务器协议已兼容";
            }
            String remote = manifest.getString("sha256");
            if (!remote.matches("[a-f0-9]{64}")) {
                compatibilityState = "unsupported";
                return "服务器旧版清单无效，请更新服务器";
            }
            if (BundleCompatibility.accepts(hash, remote)) {
                compatibilityState = "legacy-audited";
                return "使用已核对兼容的旧版服务器";
            }
            compatibilityState = "server-page";
            return "旧服务器尚未与此内置页面核对，使用其服务器页面";
        } catch (JSONException invalidManifest) {
            compatibilityState = "unsupported";
            return "服务器协议清单无效，请更新服务器或重试";
        } catch (IOException offline) {
            compatibilityState = offlineState();
            return "离线：页面可启动，服务器业务暂不可用";
        } finally { if (connection != null) connection.disconnect(); }
    }

    WebResourceResponse intercept(WebResourceRequest request) {
        if (request.isForMainFrame()) microphoneToken = null;
        Uri uri = request.getUrl();
        String scheme = uri.getScheme();
        if ("file".equalsIgnoreCase(scheme) || "content".equalsIgnoreCase(scheme)) return blocked();
        if (("http".equalsIgnoreCase(scheme) || "https".equalsIgnoreCase(scheme)) && !origin.owns(uri))
            return blocked();
        if (!enabled || !request.getMethod().equals("GET") || !origin.owns(uri)) return null;
        String path = uri.getPath();
        if (path == null || path.equals("/")) path = "/index.html";
        if (path.contains("..") || path.contains("\\") || path.contains("//") || path.indexOf('\0') >= 0
                || path.equals("/bundle.json") || path.startsWith("/api/") || path.startsWith("/media/")) return null;
        // Only this static resource can be addressed outside the phone bundle.
        if (path.equals("/__android/fcm-notices.json")) {
            if (!BuildConfig.CUSTOM_PUSH_BUILD || request.isForMainFrame()) return blocked();
            try {
                InputStream notices = context.getAssets().open("legal/android/fcm/notices.json");
                Map<String,String> headers = new HashMap<>();
                headers.put("Cache-Control", "no-store");
                headers.put("X-Content-Type-Options", "nosniff");
                return new WebResourceResponse("application/json", "UTF-8", 200, "OK", headers, notices);
            } catch (IOException absent) { return blocked(); }
        }
        try {
            boolean localDocument = request.isForMainFrame() && path.equals("/index.html");
            String scriptPolicy = "'self'";
            InputStream stream;
            if (localDocument) {
                String token = UUID.randomUUID().toString();
                String html = loadIndexTemplate(cache);
                String scope=scopeForReading.current();
                String optionalCapabilities = BuildConfig.CUSTOM_PUSH_BUILD ? "window.__pipiFcmNotices=true;" : "";
                optionalCapabilities += "window.__pipiDeviceId='" + PhoneNotifications.deviceId(context) + "';";
                if (bubbleRole != null) {
                    // Only a verified bubble host supplies this ID. Keep user data out of HTML syntax.
                    optionalCapabilities += "window.__pipiBubbleRole=decodeURIComponent(" + JSONObject.quote(Uri.encode(bubbleRole)) + ");";
                }
                html = html.replace("<script ", "<script nonce=\"" + token + "\" ").replace("<head>", "<head><script nonce=\"" + token + "\">" + optionalCapabilities + "window.__pipiLocalMode=" + localMode + ";window.__pipiKeepalive=true;window.__pipiSessionResume=true;window.__pipiSessionEvents=true;</script><meta name=\"pipi-offline-scope\" content=\"" + scope + "\"><meta name=\"pipi-client-compat\" content=\"1\"><meta name=\"pipi-recording\" content=\"" + token + "\">");
                stream = new ByteArrayInputStream(html.getBytes(StandardCharsets.UTF_8));
                microphoneToken = token;
                scriptPolicy = "'nonce-" + token + "'";
            } else {
                byte[] cachedBytes = loadAssetBytes(cache, path);
                stream = cachedBytes != null ? new ByteArrayInputStream(cachedBytes) : context.getAssets().open("phone" + path);
            }
            String type = mime(path);
            Map<String,String> headers = new HashMap<>();
            String version = assetVersions == null ? "" : assetVersions.optString(path);
            String queryVersion = uri.getQueryParameter("v");
            boolean immutable = !path.endsWith(".html") && !version.isEmpty()
                    && version.equals(queryVersion);
            boolean versionedIcon = !immutable && "0.16.7".equals(queryVersion)
                    && (path.startsWith("/icons/ui/") || path.startsWith("/vendor/native-icons/"))
                    && path.endsWith(".svg");
            String cacheControl = localDocument ? "no-store"
                    : immutable ? "public, max-age=31536000, immutable"
                    : versionedIcon ? "public, max-age=604800, immutable"
                    : "no-cache";
            headers.put("Cache-Control", cacheControl); headers.put("X-Content-Type-Options", "nosniff");
            headers.put("Content-Security-Policy", "default-src 'self'; script-src " + scriptPolicy + "; style-src 'self' 'unsafe-inline'; img-src 'self' data:; media-src 'self' data: blob:; connect-src 'self'; object-src 'none'; base-uri 'none'; frame-src 'none'; frame-ancestors 'none'");
            return new WebResourceResponse(type, isText(type) ? "UTF-8" : null, 200, "OK", headers, stream);
        } catch (IOException absent) {
            if (path.equals("/index.html") || path.endsWith(".js")) return blocked();
            return null;
        }
    }

    String currentDocumentToken() { return enabled ? microphoneToken : null; }
    boolean ownsMicrophoneToken(String token) {
        return enabled && token.equals(microphoneToken);
    }

    static String readUtf8(InputStream stream, int maximum) throws IOException {
        ByteArrayOutputStream result = new ByteArrayOutputStream();
        byte[] buffer = new byte[2048]; int count;
        while ((count = stream.read(buffer)) != -1) {
            if (result.size() + count > maximum) throw new IOException("服务器响应过大");
            result.write(buffer, 0, count);
        }
        return result.toString("UTF-8");
    }

    private static WebResourceResponse blocked() {
        return new WebResourceResponse("text/plain", "UTF-8", 403, "Forbidden", new HashMap<>(),
                new ByteArrayInputStream("Blocked outside configured server".getBytes(StandardCharsets.UTF_8)));
    }

    private static boolean isText(String type) { return type.startsWith("text/") || type.contains("javascript") || type.contains("json") || type.contains("svg"); }
    private static String mime(String path) {
        String extension = path.substring(path.lastIndexOf('.') + 1).toLowerCase(Locale.ROOT);
        switch (extension) {
            case "html": return "text/html";
            case "css": return "text/css";
            case "js": case "mjs": return "application/javascript";
            case "json": return "application/json";
            case "svg": return "image/svg+xml";
            case "png": return "image/png";
            case "jpg": case "jpeg": return "image/jpeg";
            case "webp": return "image/webp";
            case "gif": return "image/gif";
            case "avif": return "image/avif";
            case "ico": return "image/x-icon";
            case "woff": return "font/woff";
            case "woff2": return "font/woff2";
            case "ttf": return "font/ttf";
            case "mp3": return "audio/mpeg";
            case "ogg": return "audio/ogg";
            case "wav": return "audio/wav";
            case "mp4": return "video/mp4";
            default: return "application/octet-stream";
        }
    }
}
