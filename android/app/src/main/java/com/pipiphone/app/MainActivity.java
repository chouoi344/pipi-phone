package com.pipiphone.app;

import android.Manifest;
import android.app.Activity;
import android.app.AlertDialog;
import android.content.ActivityNotFoundException;
import android.content.ClipData;
import android.content.ContentProvider;
import android.content.ContentValues;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.ApplicationInfo;
import android.content.pm.PackageManager;
import android.content.res.ColorStateList;
import android.content.res.Configuration;
import android.database.Cursor;
import android.graphics.Color;
import android.graphics.Typeface;
import android.graphics.drawable.Drawable;
import android.graphics.drawable.ColorDrawable;
import android.graphics.drawable.GradientDrawable;
import android.graphics.drawable.RippleDrawable;
import android.graphics.drawable.StateListDrawable;
import android.net.ConnectivityManager;
import android.net.Network;
import android.net.NetworkCapabilities;
import android.net.NetworkRequest;
import android.net.Uri;
import android.net.http.SslError;
import android.os.Build;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.os.ParcelFileDescriptor;
import android.os.SystemClock;
import android.provider.Settings;
import android.provider.MediaStore;
import android.text.InputType;
import android.view.Gravity;
import android.view.KeyEvent;
import android.view.MotionEvent;
import android.view.View;
import android.view.Window;
import android.view.WindowInsets;
import android.view.WindowManager;
import android.webkit.CookieManager;
import android.webkit.JsPromptResult;
import android.webkit.PermissionRequest;
import android.webkit.SslErrorHandler;
import android.webkit.ValueCallback;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceError;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.WebMessage;
import android.webkit.WebMessagePort;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.Button;
import android.widget.EditText;
import android.widget.FrameLayout;
import android.widget.ImageView;
import android.widget.LinearLayout;
import android.widget.ProgressBar;
import android.widget.ScrollView;
import android.widget.Switch;
import android.widget.TextView;
import android.widget.Toast;
import org.json.JSONException;
import org.json.JSONObject;
import org.json.JSONArray;
import java.io.ByteArrayInputStream;
import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileNotFoundException;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.Locale;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.ArrayBlockingQueue;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.RejectedExecutionException;
import java.util.concurrent.ThreadPoolExecutor;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.Executors;

/** The only native/web integration is a small, fixed set of main-frame evaluations. */
public class MainActivity extends Activity {
    public static final String SETTINGS_ACTION = "com.pipiphone.app.SETTINGS";
    private static final int PICK_FILE = 101, MICROPHONE = 102, NOTIFICATIONS = 103, SAVE_FILE = 104, NATIVE_MICROPHONE = 105;
    private static final int CAPTURE_PHOTO = 106;
    private static final int CAMERA_GRANTS = Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_GRANT_WRITE_URI_PERMISSION;
    private final Handler handler = new Handler(Looper.getMainLooper());
    private final ExecutorService network = new ThreadPoolExecutor(3,3,0,TimeUnit.SECONDS,new ArrayBlockingQueue<>(32));
    private final ExecutorService downloads = Executors.newSingleThreadExecutor();
    private final Object pickedImageLock = new Object();
    private final ExecutorService mediaCleanup = Executors.newSingleThreadExecutor();
    private final Map<String, byte[]> pendingRecordings = new ConcurrentHashMap<>();
    private volatile String nativeRecordingToken;
    private SharedPreferences prefs;
    private volatile TrustedOrigin origin;
    private volatile AssetBundle assets;
    private MediaDiskCache mediaCache;
    private int documentGeneration, initializingDocument=-1;
    private Runnable entryRetry;
    private int entryRetryCount;
    private WebMessagePort sessionPort;
    private final NativeHostBridge nativeHost = new NativeHostBridge(new NativeHostBridge.Host() {
        @Override public void emit(JSONObject event) { postNativeEvent(event); applyInsets(); }
        @Override public String invoke(JSONObject command,boolean trusted) { return handleNativeAction(command,trusted); }
    });
    private volatile String mediaScope = "", mediaCookieDigest = "";
    private String snapshotClaim = "", pendingMediaScope = "", pendingFeedScope = "";
    private boolean pendingFeedConnected;
    private long pendingFeedAt;
    private volatile boolean mediaNetworkReady;
    private int mediaGeneration;
    private boolean warmBoot, clearWebCacheOnCreate;
    private WebView web;
    private FrameLayout surface;
    private LinearLayout errorPanel;
    private View connectionLine;
    private int pageBackground = Color.rgb(237,237,237);
    private AlertDialog settingsDialog;
    private FirstConnectionForm connectionForm;
    private ServerSwitchCleanup serverSwitchCleanup;
    private Switch notificationsSwitch;
    private TextView notificationStatus, resourceStatus, mediaStatus;
    private ValueCallback<Uri[]> fileCallback;
    private Uri cameraOutput;
    private int cameraDocument;
    private String pickerScope, pickerRole;
    private int pickerGeneration;
    private boolean pickerExpectsImage;
    private View localStartupPanel;
    private boolean localStartPending;
    private int localStartGeneration;
    private boolean needsLocalSessionRestore;
    private volatile String pickerOrigin;
    private volatile String pickerBindKey;
    private volatile boolean pickerLocalMode, pickerAwaitingLocalOrigin;
    private volatile RecoveredChatPhoto recoveredPhoto;
    private WebView recoveredPhotoPage;
    private PermissionRequest recordingRequest;
    private VoiceCapture voiceCapture;
    private VoicePlayer voicePlayer;
    private long recordGestureDeadline;
    private boolean recordTouchDown, microphonePermissionOnRelease;
    private BlobDownloads blobDownloads;
    private AppUpdater appUpdater;
    private String updateEntryScript;
    private String pendingRoleId, pendingDownloadUrl, pendingDownloadCookie;
    private String bubbleRoleId;
    private SharedPreferences.OnSharedPreferenceChangeListener bubbleSessionListener;
    private Intent pendingNotificationIntent;
    private String bundleStatus = "尚未连接服务器";
    private boolean pageReady, backInFlight, changingNotificationSwitch, initialConnect, paused, notificationsAfterLogin;
    private boolean recoveringRenderer;
    private boolean pendingRendererRecreate;
    private ConnectivityManager connectivityManager;
    private ConnectivityManager.NetworkCallback activeNetworkCallback;
    private Network latestActiveNetwork;
    private long lastNetworkWakeAt;
    private String notificationPermissionOrigin;
    private int topInset, bottomInset, leftInset, rightInset, imeHeight, connectionGeneration, loginGeneration;
    private boolean imeOpen, lightStatusBarIcons, lightNavigationIcons, webCanBack;
    private android.view.ViewTreeObserver.OnGlobalLayoutListener imeLayoutListener;
    private static final long ROOT_BACK_WINDOW_MS = 2000L;
    private long backRequest;
    private long lastRootBackAt;
    private TextView rootBackHint;
    private final Runnable hideRootBackHint = this::fadeOutRootBackHint;
    private final Runnable backDeadline = () -> {
        if (!backInFlight) return;
        backInFlight=false;
        toast("页面返回仍在等待，请稍后再试");
    };
    private final Runnable pendingRevealFallback = () -> {
        if (!isDestroyed() && web != null && web.getAlpha() < 1f) {
            web.animate().alpha(1f).setDuration(150).start();
            dismissLocalStartup();
        }
    };
    private float edgeDownX, edgeDownY, edgeProgress;
    private boolean edgePossible, edgeTracking;
    private String edgeSide = "left";
    private Object systemBackCallback;
    private final Runnable refreshSettings = new Runnable() {
        @Override public void run() {
            if (settingsDialog == null || !settingsDialog.isShowing()) return;
            updateSettingsStatus(); handler.postDelayed(this,1000);
        }
    };

    private final long startupAt=SystemClock.elapsedRealtime();
    private void startupMark(String phase) {
        if(BuildConfig.DEBUG)android.util.Log.d("PipiStartup",phase+" "+(SystemClock.elapsedRealtime()-startupAt)+"ms");
    }
    @Override public void onCreate(Bundle state) {
        prefs = getSharedPreferences(AppMode.PREFS, MODE_PRIVATE);
        AppMode.Value startupMode = AppMode.resolve(prefs);
        String savedSkin=prefs.getString("native_skin","classic");
        int theme=nativeTheme(savedSkin);
        pageBackground=nativeBackground(savedSkin);
        setTheme(theme);
        super.onCreate(state);
        getWindow().setBackgroundDrawable(new ColorDrawable(pageBackground));
        if(Build.VERSION.SDK_INT>=31)getSplashScreen().setSplashScreenTheme(theme);
        origin = TrustedOrigin.parse(startupMode == AppMode.Value.LOCAL ? TrustedOrigin.DEVELOPMENT
                : prefs.getString("server_origin", TrustedOrigin.isEmulator()
                    ? TrustedOrigin.DEVELOPMENT : "https://phone.example.com"));
        configureWindow();
        surface = new FrameLayout(this); surface.setBackgroundColor(pageBackground);
        setContentView(surface);
        startupMark("surface");
        mediaCache = new MediaDiskCache(new File(getCacheDir(),"pipi_media"),new MediaDiskCache.Host() {
            @Override public String origin() { return MainActivity.this.origin.value; }
            @Override public String cookie() { return PhoneNotifications.cookie(origin()); }
            @Override public HttpURLConnection open(String server,String path,String cookie) throws IOException {
                HttpURLConnection connection=TrustedOrigin.parse(server).open(path);
                connection.setRequestProperty("Cookie",cookie);return connection;
            }
            @Override public void unauthorized(String server,String cookie) { handler.post(() -> {
                if (!isDestroyed() && origin.value.equals(server) && CompatNotificationBinding.cookieDigest(cookie).equals(CompatNotificationBinding.cookieDigest(PhoneNotifications.cookie(server)))) expireVerifiedSession();
            }); }
            @Override public void receivedCookies(HttpURLConnection connection,String server,String cookie) { acceptNativeCookies(connection,server,cookie); }
            @Override public void failed(IOException error) { android.util.Log.w("PipiMediaCache","媒体缓存操作失败",error); }
        },mediaCleanup);
        if (startupMode != AppMode.Value.LOCAL) restoreMediaSession();
        startupMark("media_identity");
        appUpdater = new AppUpdater(this,new AppUpdater.Host() {
            @Override public String currentOrigin() { return origin.value; }
            @Override public String currentCookie() { return PhoneNotifications.cookie(currentOrigin()); }
            @Override public boolean trustedPage() { return web != null && origin.isAppPage(web.getUrl()); }
            @Override public void checkpoint(Runnable completed) {
                if (web == null || !origin.isAppPage(web.getUrl())) { completed.run(); return; }
                web.evaluateJavascript("window.PipiAndroidPage&&window.PipiAndroidPage.checkpoint()",ignored -> completed.run());
            }
        });
        try (InputStream in = getResources().openRawResource(R.raw.app_update_entry)) {
            ByteArrayOutputStream script = new ByteArrayOutputStream();
            byte[] buffer = new byte[4096]; int count;
            while ((count = in.read(buffer)) != -1) script.write(buffer,0,count);
            updateEntryScript = new String(script.toByteArray(),StandardCharsets.UTF_8);
        } catch (IOException error) { throw new IllegalStateException("Cannot read app update entry",error); }
        createWebView();
        startupMark("webview_created");
        restorePhotoState(state);
        if (recoveredPhoto == null && !pickerExpectsImage) runWork(() -> { synchronized (pickedImageLock) { PickedImageProvider.clearCache(this); } }, () -> {});
        voiceCapture = new VoiceCapture(this, handler, () -> {
            if (!isDestroyed() && web != null && origin.isAppPage(web.getUrl())) {
                web.evaluateJavascript("window.dispatchEvent(new Event('pipi-recording-interrupted'))", null);
            }
        });
        voiceCapture.setLevelListener(level->postNativeEvent(NativeHostBridge.event("recording-level","level",level)));
        voicePlayer=new VoicePlayer(this,handler,(id,phase)->postNativeEvent(NativeHostBridge.event("voice-playback","id",id,"phase",phase)));
        installInsets();
        if (Build.VERSION.SDK_INT >= 25) {
            surface.getViewTreeObserver().addOnDrawListener(new android.view.ViewTreeObserver.OnDrawListener() {
                boolean queued;
                @Override public void onDraw() {
                    if(queued)return;
                    queued=true;
                    surface.post(()->{
                        if(isDestroyed())return;
                        surface.getViewTreeObserver().removeOnDrawListener(this);
                        Looper.myQueue().addIdleHandler(()->{
                            if(!isDestroyed())runWork(()->Api25Shortcuts.install(MainActivity.this),
                                    ()->android.util.Log.w("PipiStartup","桌面快捷方式将在下次启动时核对"));
                            return false;
                        });
                    });
                }
            });
        }
        if (Build.VERSION.SDK_INT >= 34) systemBackCallback = Api34Back.register(this);
        else if (Build.VERSION.SDK_INT >= 33) systemBackCallback = Api33Back.register(this);
        initialConnect = startupMode == AppMode.Value.UNSET
                || startupMode == AppMode.Value.SERVER && !prefs.contains("server_origin");
        takeIntent(getIntent());
        if (isBubbleHost()) {
            // Android can keep a collapsed task alive after its notification is gone.
            // Retire the old task as soon as its privacy or login binding changes.
            bubbleSessionListener = (settings, key) -> {
                if (key == null || "generation".equals(key) || "click_instance".equals(key)
                        || "enabled".equals(key) || "enabled_origin".equals(key)) {
                    closeExpiredBubble();
                }
            };
            PhoneNotifications.prefs(this).registerOnSharedPreferenceChangeListener(bubbleSessionListener);
            if (closeExpiredBubble()) return;
        }
        if (startupMode == AppMode.Value.UNSET) showFirstLaunchMode();
        else if (startupMode == AppMode.Value.LOCAL) {
            initialConnect = false;
            startLocalNode(true);
        } else if (initialConnect) showFirstConnection(origin, true);
        else connect(state, false);
        appUpdater.restore(state);
    }

    private void showFirstLaunchMode() {
        FirstLaunchModeForm chooser = new FirstLaunchModeForm(this, mode -> {
            if (mode == AppMode.Value.LOCAL) {
                AppMode.setLocal(this);
                initialConnect = false;
                needsLocalSessionRestore = true;
                resetDocumentForModeSwitch();
                mediaScope="";mediaCookieDigest="";mediaNetworkReady=false;mediaGeneration++;
                origin = TrustedOrigin.parse(TrustedOrigin.DEVELOPMENT);
                startLocalNode(true);
            } else {
                initialConnect = true;
                showFirstConnection(origin, true);
            }
        });
        chooser.show();
    }

    private void showLocalStartup(String message) {
        removeLocalStartup();
        LinearLayout panel = new LinearLayout(this);
        panel.setOrientation(LinearLayout.VERTICAL);
        panel.setGravity(Gravity.CENTER);
        panel.setPadding(dp(28), dp(24), dp(28), dp(24));
        panel.setBackground(new GradientDrawable(GradientDrawable.Orientation.TOP_BOTTOM,
                new int[]{Color.rgb(244, 250, 247), Color.rgb(247, 249, 252)}));
        ImageView icon = new ImageView(this);
        icon.setImageResource(R.drawable.ic_first_connection_chat);
        LinearLayout.LayoutParams iconParams = new LinearLayout.LayoutParams(dp(52), dp(52));
        panel.addView(icon, iconParams);
        ProgressBar progress = new ProgressBar(this);
        LinearLayout.LayoutParams progressParams = new LinearLayout.LayoutParams(dp(32), dp(32));
        progressParams.topMargin = dp(22);
        panel.addView(progress, progressParams);
        TextView label = text(message, 16);
        label.setGravity(Gravity.CENTER);
        LinearLayout.LayoutParams labelParams = new LinearLayout.LayoutParams(-1, -2);
        labelParams.topMargin = dp(14);
        panel.addView(label, labelParams);
        surface.addView(panel, new FrameLayout.LayoutParams(-1, -1));
        localStartupPanel = panel;
    }

    private void removeLocalStartup() {
        if (localStartupPanel != null) {
            localStartupPanel.animate().cancel();
            surface.removeView(localStartupPanel);
            localStartupPanel = null;
        }
    }

    private void dismissLocalStartup() {
        final View panel = localStartupPanel;
        if (panel == null) return;
        panel.animate().alpha(0f).setDuration(150).withEndAction(() -> {
            if (localStartupPanel == panel) removeLocalStartup();
        }).start();
    }

    private void startLocalNode(boolean showStartup) {
        if (!AppMode.isLocal(this) || localStartPending || isFinishing()) return;
        localStartPending = true;
        final int generation = ++localStartGeneration;
        if (showStartup && !LocalNodeServer.isReady()) showLocalStartup("正在启动本机屁屁机…");
        LocalNodeServer.Callback callback = new LocalNodeServer.Callback() {
            @Override public void ready(TrustedOrigin readyOrigin) {
                if (isDestroyed() || generation != localStartGeneration || !AppMode.isLocal(MainActivity.this)) return;
                String gate = LocalNodeServer.gate(readyOrigin.value);
                if (gate == null) { failLocalStart("本机服务已就绪，但访问凭据尚未生成"); return; }
                CookieManager cookies = CookieManager.getInstance();
                boolean gateMatches = false;
                String currentCookies = cookies.getCookie(readyOrigin.value + "/");
                if (currentCookies != null) for (String cookie : currentCookies.split(";"))
                    if (cookie.trim().equals("pipi_local_gate=" + gate)) gateMatches = true;
                boolean keepCurrentPage = web != null && gateMatches && readyOrigin.value.equals(origin.value) && pageReady
                        && readyOrigin.isAppPage(web.getUrl()) && errorPanel == null;
                origin = readyOrigin;
                cookies.setCookie(readyOrigin.value + "/",
                        "pipi_local_gate=" + gate + "; Path=/; HttpOnly; SameSite=Strict", accepted -> {
                    if (isDestroyed() || generation != localStartGeneration || !AppMode.isLocal(MainActivity.this)) return;
                    if (!Boolean.TRUE.equals(accepted)) { failLocalStart("本机安全凭据没有写入 WebView Cookie"); return; }
                    boolean restoreSession = !keepCurrentPage
                            && (needsLocalSessionRestore || ModeSessionCookies.sessionCookie(currentCookies) == null);
                    if (!restoreSession) {
                        needsLocalSessionRestore = false;
                        finishLocalNodeReady(cookies, keepCurrentPage);
                        return;
                    }
                    ModeSessionCookies.activateLocalSession(MainActivity.this, readyOrigin, restored -> {
                        if (isDestroyed() || generation != localStartGeneration || !AppMode.isLocal(MainActivity.this)) return;
                        if (!Boolean.TRUE.equals(restored)) { failLocalStart("本机登录状态没有恢复成功"); return; }
                        needsLocalSessionRestore = false;
                        finishLocalNodeReady(cookies, false);
                    });
                });
            }

            @Override public void failed(String message) {
                if (isDestroyed() || generation != localStartGeneration || !AppMode.isLocal(MainActivity.this)) return;
                failLocalStart(message);
            }
        };
        if (showStartup) LocalNodeServer.start(getApplicationContext(), callback);
        else LocalNodeServer.ensureHealthy(getApplicationContext(), callback);
    }

    private void finishLocalNodeReady(CookieManager cookies, boolean keepCurrentPage) {
        localStartPending = false;
        if (pickerLocalMode && pickerContextCurrent()) {
            pickerOrigin = origin.value;
            pickerAwaitingLocalOrigin = false;
        }
        if (keepCurrentPage) {
            removeLocalStartup();
            LocalNodeServer.wake(getApplicationContext());
            offerRecoveredPhoto();
            if (web != null && origin != null && origin.isAppPage(web.getUrl())) {
                web.evaluateJavascript("window.dispatchEvent(new CustomEvent('pipi:native-resume'))", null);
            }
        } else {
            connect(null);
            handler.postDelayed(() -> {
                if (!isDestroyed() && AppMode.isLocal(this)) LocalNodeServer.wake(getApplicationContext());
            }, 2500);
        }
        runWork(cookies::flush, () -> {});
    }

    private void failLocalStart(String message) {
        localStartPending = false;
        removeLocalStartup();
        showError("本机屁屁机启动失败：" + message);
    }

    // Settings in the trusted client already provide the full notifications page.
    private boolean hasNotificationPage() {
        return web != null && pageReady && assets != null && assets.enabled && origin.isAppPage(web.getUrl());
    }

    private void connectFromLocal() {
        String saved = prefs.getString("server_origin", "");
        showFirstConnection(saved.isEmpty() ? TrustedOrigin.parse(TrustedOrigin.DEVELOPMENT) : TrustedOrigin.parse(saved), false);
    }

    private void confirmPhoneChat(Button button) {
        final TrustedOrigin server=origin;
        final AlertDialog source=settingsDialog;
        final PhoneChatOptions options=new PhoneChatOptions(this);
        final String cookie=ModeSessionCookies.sessionCookie(PhoneNotifications.cookie(server.value));
        final int generation=connectionGeneration;
        AlertDialog confirm=new AlertDialog.Builder(this).setTitle("优先在这部手机聊天？")
                .setView(options)
                .setNegativeButton("取消",null).setPositiveButton("开启",(dialog,which)->{
                    button.setEnabled(false);button.setText("正在核对服务器…");
                    runWork(()->{
                        try {
                            CompanionProfile profile=CompanionProfile.prepare(getApplicationContext(),server,cookie);
                            handler.post(()->{
                                button.setEnabled(true);button.setText("优先在本机聊天");
                                if (isDestroyed()||isFinishing()||!source.isShowing()||source!=settingsDialog
                                        ||connectionGeneration!=generation||!server.value.equals(origin.value)||AppMode.isLocal(this)
                                        ||!cookie.equals(ModeSessionCookies.sessionCookie(PhoneNotifications.cookie(server.value)))) return;
                                boolean restoreNotifications = PhoneNotifications.isEnabled(this);
                                if(!profile.activate(this)){toast("本机配置没有保存成功，请重试");return;}
                                notificationsAfterLogin = restoreNotifications;
                                source.dismiss();initialConnect=false;needsLocalSessionRestore=true;
                                PhoneNotifications.onServerChanged(this);clearPendingNotification();
                                resetDocumentForModeSwitch();
                                mediaScope="";mediaCookieDigest="";mediaNetworkReady=false;mediaGeneration++;
                                origin=TrustedOrigin.parse(TrustedOrigin.DEVELOPMENT);startLocalNode(true);
                            });
                        } catch(Exception error) {
                            String hint=error instanceof CompanionProfile.Failure?error.getMessage():"无法核对服务器或本机加密状态，请稍后重试。";
                            handler.post(()->{
                                if(isDestroyed()||!source.isShowing())return;
                                button.setEnabled(true);button.setText("优先在本机聊天");toast(hint);
                            });
                        }
                    },()->{button.setEnabled(true);button.setText("优先在本机聊天");toast("请稍后重试");});
                }).create();
        confirm.setOnShowListener(dialog -> NativeDialogStyle.decorate(confirm));confirm.show();
    }

    private void confirmSwitchToLocal() {
        final boolean paired = CompanionProfile.enabled(this);
        final int generation = connectionGeneration;
        AlertDialog confirm = new AlertDialog.Builder(this).setTitle("切换到独立单机模式？")
                .setMessage(paired
                        ? "切换会暂停与服务器的同步。已同步资料和未同步消息会保留在原本机聊天资料中。切换后将打开独立单机资料，可在「我 → 设置 → 备份与恢复」恢复备份。"
                        : "本机资料与服务器资料独立保存。切换不会删除本机资料；切回服务器后需要重新输入密码。想把本机聊天搬到服务器：先在「我 → 设置 → 备份与恢复」下载完整备份，切回服务器并登录后，在同一页面恢复这份备份。")
                .setNegativeButton("取消", null).setPositiveButton("切换", (dialog, which) -> {
                    if (isDestroyed() || isFinishing() || generation != connectionGeneration
                            || (paired ? !CompanionProfile.enabled(this) : AppMode.isLocal(this))) return;
                    try { AppMode.setLocal(this); }
                    catch (IllegalStateException error) { toast(error.getMessage()); return; }
                    if (settingsDialog != null) settingsDialog.dismiss();
                    if (connectionForm != null) { connectionForm.dismiss(); connectionForm = null; }
                    initialConnect = false;
                    needsLocalSessionRestore = true;
                    PhoneNotifications.onServerChanged(this);
                    clearPendingNotification();
                    resetDocumentForModeSwitch();
                    localStartGeneration++; localStartPending = false;
                    LocalNodeServer.stop(getApplicationContext());
                    mediaScope="";mediaCookieDigest="";mediaNetworkReady=false;mediaGeneration++;
                    origin = TrustedOrigin.parse(TrustedOrigin.DEVELOPMENT);
                    startLocalNode(true);
                }).create();
        confirm.setOnShowListener(dialog -> NativeDialogStyle.decorate(confirm));
        confirm.show();
    }

    private void resetDocumentForModeSwitch() {
        connectionGeneration++;
        documentGeneration++;
        pageReady = false;
        closeSessionPort();
        if (voicePlayer != null) voicePlayer.stop();
        mediaNetworkReady = false;
        assets = null;
        nativeRecordingToken = null;
        voiceCapture.cancel();
        pendingRecordings.clear();
        blobDownloads.cancel();
        if (fileCallback != null) { fileCallback.onReceiveValue(null); fileCallback = null; }
        if (recordingRequest != null) { recordingRequest.deny(); recordingRequest = null; }
        web.stopLoading();
        web.clearHistory();
    }

    private void saveNativeSkin(String skin) {
        if(!knownSkin(skin))throw new IllegalArgumentException("未知皮肤");
        prefs.edit().putString("native_skin",skin).apply();
        pageBackground=nativeBackground(skin);
        getWindow().setBackgroundDrawable(new ColorDrawable(pageBackground));
        surface.setBackgroundColor(pageBackground);
        web.setBackgroundColor(pageBackground);
        if(Build.VERSION.SDK_INT>=31)getSplashScreen().setSplashScreenTheme(nativeTheme(skin));
    }

    private static boolean knownSkin(String skin) {
        return "classic".equals(skin) || "waterdrop".equals(skin) || "moon".equals(skin);
    }

    private static int nativeTheme(String skin) {
        if ("moon".equals(skin)) return R.style.AppThemeMoon;
        return "waterdrop".equals(skin) ? R.style.AppThemeWaterdrop : R.style.AppTheme;
    }

    private static int nativeBackground(String skin) {
        if ("moon".equals(skin)) return Color.rgb(203,203,191);
        return "waterdrop".equals(skin) ? Color.rgb(242,244,247) : Color.rgb(237,237,237);
    }

    private void configureWindow() {
        getWindow().addFlags(WindowManager.LayoutParams.FLAG_HARDWARE_ACCELERATED);
        // PhoneWindow reads contrast defaults when the decor is first installed.
        // Apply our transparent bars afterwards, including on Android 10.
        getWindow().getDecorView();
        getWindow().setStatusBarColor(Color.TRANSPARENT);
        getWindow().setNavigationBarColor(Color.TRANSPARENT);
        getWindow().setSoftInputMode(WindowManager.LayoutParams.SOFT_INPUT_ADJUST_RESIZE);
        if (Build.VERSION.SDK_INT >= 28) {
            getWindow().setNavigationBarDividerColor(Color.TRANSPARENT);
            WindowManager.LayoutParams params = getWindow().getAttributes();
            params.layoutInDisplayCutoutMode = WindowManager.LayoutParams.LAYOUT_IN_DISPLAY_CUTOUT_MODE_SHORT_EDGES;
            getWindow().setAttributes(params);
        }
        if (Build.VERSION.SDK_INT >= 29) {
            getWindow().setNavigationBarContrastEnforced(false);
            getWindow().setStatusBarContrastEnforced(false);
        }
        if (Build.VERSION.SDK_INT >= 30) {
            // Avoid mixing deprecated setSystemUiVisibility flags with API 30+ edge-to-edge,
            // which breaks IME WindowInsets dispatch on Xiaomi HyperOS / OEM Android 14-15 ROMs.
            getWindow().setDecorFitsSystemWindows(false);
        } else {
            int flags = View.SYSTEM_UI_FLAG_LAYOUT_STABLE | View.SYSTEM_UI_FLAG_LAYOUT_FULLSCREEN
                    | View.SYSTEM_UI_FLAG_LAYOUT_HIDE_NAVIGATION;
            if (!lightStatusBarIcons) flags |= View.SYSTEM_UI_FLAG_LIGHT_STATUS_BAR;
            if (Build.VERSION.SDK_INT >= 26 && !lightNavigationIcons) flags |= View.SYSTEM_UI_FLAG_LIGHT_NAVIGATION_BAR;
            getWindow().getDecorView().setSystemUiVisibility(flags);
        }
        applyStatusBarAppearance();
    }

    private void applyStatusBarAppearance() {
        if (Build.VERSION.SDK_INT >= 30) {
            View decor = getWindow().getDecorView();
            android.view.WindowInsetsController controller = decor != null ? decor.getWindowInsetsController() : null;
            if (controller == null && decor != null) controller = getWindow().getInsetsController();
            if (controller != null) {
                int mask = android.view.WindowInsetsController.APPEARANCE_LIGHT_STATUS_BARS
                        | android.view.WindowInsetsController.APPEARANCE_LIGHT_NAVIGATION_BARS;
                int value = (lightStatusBarIcons ? 0 : android.view.WindowInsetsController.APPEARANCE_LIGHT_STATUS_BARS)
                        | (lightNavigationIcons ? 0 : android.view.WindowInsetsController.APPEARANCE_LIGHT_NAVIGATION_BARS);
                controller.setSystemBarsAppearance(value, mask);
            }
        } else {
            View decor=getWindow().getDecorView();
            int flags=decor.getSystemUiVisibility();
            flags = lightStatusBarIcons ? flags & ~View.SYSTEM_UI_FLAG_LIGHT_STATUS_BAR : flags | View.SYSTEM_UI_FLAG_LIGHT_STATUS_BAR;
            if (Build.VERSION.SDK_INT >= 26) {
                flags = lightNavigationIcons ? flags & ~View.SYSTEM_UI_FLAG_LIGHT_NAVIGATION_BAR : flags | View.SYSTEM_UI_FLAG_LIGHT_NAVIGATION_BAR;
            }
            decor.setSystemUiVisibility(flags);
        }
    }

    @SuppressWarnings("deprecation") private void createWebView() {
        PhoneNotifications.markWebViewActive();
        web = new WebView(this) {
            @Override public boolean onKeyPreIme(int key, KeyEvent event) {
                if (Build.VERSION.SDK_INT >= 30 && key == KeyEvent.KEYCODE_BACK && imeOpen) {
                    if (event.getAction() == KeyEvent.ACTION_UP && !event.isCanceled()) dismissKeyboardInput();
                    return true;
                }
                return super.onKeyPreIme(key,event);
            }
        };
        if (Build.VERSION.SDK_INT>=26) web.setRendererPriorityPolicy(WebView.RENDERER_PRIORITY_IMPORTANT,true);
        web.setBackgroundColor(pageBackground);
        web.setAlpha(0f);
        web.setOverScrollMode(View.OVER_SCROLL_NEVER);
        WebSettings settings = web.getSettings();
        // Android 10 factory WebView 74 can lose Chinese text tiles with
        // glRasterCHROMIUM "Invalid font buffer". Keep acceleration everywhere
        // else, including Android 10 after a System WebView update.
        if (Build.VERSION.SDK_INT == 29 && settings.getUserAgentString().contains(" Chrome/74.")) {
            web.setLayerType(View.LAYER_TYPE_SOFTWARE, null);
        }
        settings.setJavaScriptEnabled(true); settings.setDomStorageEnabled(true);
        settings.setCacheMode(WebSettings.LOAD_DEFAULT);
        if (clearWebCacheOnCreate) { web.clearCache(true);clearWebCacheOnCreate=false; }
        settings.setAllowFileAccess(false); settings.setAllowContentAccess(true);
        settings.setAllowFileAccessFromFileURLs(false); settings.setAllowUniversalAccessFromFileURLs(false);
        settings.setMixedContentMode(WebSettings.MIXED_CONTENT_NEVER_ALLOW);
        settings.setJavaScriptCanOpenWindowsAutomatically(false); settings.setSupportMultipleWindows(false);
        settings.setMediaPlaybackRequiresUserGesture(false);
        settings.setTextZoom(Math.round(getResources().getConfiguration().fontScale * 100));
        settings.setBuiltInZoomControls(false);
        settings.setUserAgentString(settings.getUserAgentString() + " PipiPhoneAndroid/1.0 PipiPhoneUpdater/3 PipiPhoneApp/" + BuildConfig.VERSION_NAME);
        if (Build.VERSION.SDK_INT >= 26) settings.setSafeBrowsingEnabled(true);
        WebView.setWebContentsDebuggingEnabled((getApplicationInfo().flags & ApplicationInfo.FLAG_DEBUGGABLE) != 0);
        CookieManager.getInstance().setAcceptCookie(true);
        CookieManager.getInstance().setAcceptThirdPartyCookies(web, false);
        web.setWebViewClient(new PhoneWebClient());
        web.setWebChromeClient(new PhoneChromeClient());
        web.setOnTouchListener((view, event) -> {
            int action = event.getActionMasked();
            if (action == MotionEvent.ACTION_DOWN || action == MotionEvent.ACTION_POINTER_DOWN) {
                recordTouchDown = true;
                recordGestureDeadline = SystemClock.uptimeMillis() + 2500;
            } else if (action == MotionEvent.ACTION_UP || action == MotionEvent.ACTION_CANCEL) {
                recordTouchDown = false;
                if (action == MotionEvent.ACTION_UP) recordGestureDeadline = SystemClock.uptimeMillis() + 1500;
                if (microphonePermissionOnRelease) askForVoicePermission();
                microphonePermissionOnRelease = false;
            }
            return false;
        });
        web.setOnKeyListener((view, code, event) -> {
            if (event.getAction() == KeyEvent.ACTION_DOWN && (code == KeyEvent.KEYCODE_ENTER
                    || code == KeyEvent.KEYCODE_SPACE || code == KeyEvent.KEYCODE_DPAD_CENTER))
                recordGestureDeadline = SystemClock.uptimeMillis() + 1500;
            return false;
        });
        blobDownloads=new BlobDownloads(this,web,downloads,handler,new BlobDownloads.Host(){
            @Override public boolean trusted(){return !isDestroyed()&&origin.isAppPage(web.getUrl());}
            @Override public void chooseDestination(String name,String mime){chooseDownloadDestination(name,mime);}
            @Override public void notice(String message){toast(message);}
        });
        web.setDownloadListener((url, ua, disposition, mime, length) -> beginDownload(url, disposition, mime));
        surface.addView(web, new FrameLayout.LayoutParams(-1,-1));
        ProgressBar connectionProgress=new ProgressBar(this,null,android.R.attr.progressBarStyleHorizontal);
        connectionProgress.setIndeterminate(true);connectionProgress.setIndeterminateTintList(ColorStateList.valueOf(Color.rgb(7,193,96)));
        connectionLine=connectionProgress;
        surface.addView(connectionLine,new FrameLayout.LayoutParams(-1,dp(2),Gravity.TOP));connectionLine.setVisibility(View.GONE);
    }

    private void connect(Bundle savedState) { connect(savedState, false); }

    private void connect(Bundle savedState, boolean enterChats) {
        if (!WebViewCompatibility.allow(this, web, () -> connect(savedState, enterChats))) return;
        cancelEntryRetry();
        entryRetryCount=0;
        final int generation = ++connectionGeneration;
        final TrustedOrigin destination = origin;
        pageReady = false; hideError();
        try { assets = new AssetBundle(getApplicationContext(),prefs,destination,()->scopeForReading(destination)); }
        catch (Exception error) { showError("安装包页面资源有问题：" + error.getMessage()); return; }
        final AssetBundle nextAssets = assets;
        if (isBubbleHost()) nextAssets.forBubble(bubbleRoleId);
        if (AppMode.isLocal(this)) nextAssets.useLocalMode();
        warmBoot=!AppMode.isLocal(this)&&warmStartAvailable(nextAssets);showConnecting();
        bundleStatus = AppMode.isLocal(this) ? "本机离线模式正在启动" : "内置页面正在启动，正在核对服务器协议";
        loadConnectedPage(savedState,destination,enterChats);
        if (!AppMode.isLocal(this)) verifyCompatibility(nextAssets,destination,generation,enterChats,true);
    }

    private void runWork(Runnable task,Runnable busy) {
        try { network.execute(task); }
        catch(RejectedExecutionException full){ if(!isDestroyed())busy.run(); }
    }
    private void verifyCompatibility(AssetBundle nextAssets,TrustedOrigin destination,int generation,boolean enterChats,boolean allowServerNavigation) {
        verifyCompatibility(nextAssets,destination,generation,enterChats,allowServerNavigation,true);
    }
    private void verifyCompatibility(AssetBundle nextAssets,TrustedOrigin destination,int generation,boolean enterChats,boolean allowServerNavigation,boolean retryNetworkFailure) {
        runWork(() -> {
            String result = nextAssets.verify();
            handler.post(() -> {
                if (isDestroyed() || generation != connectionGeneration || assets!=nextAssets || !origin.value.equals(destination.value)) return;
                if(retryNetworkFailure && nextAssets.beginNetworkRetry()){
                    bundleStatus="正在重新核对服务器协议";updateSettingsStatus();
                    handler.postDelayed(()->{
                        if(!isDestroyed() && generation==connectionGeneration && assets==nextAssets && origin.value.equals(destination.value))
                            verifyCompatibility(nextAssets,destination,generation,enterChats,allowServerNavigation,false);
                    },2000);
                    return;
                }
                bundleStatus = nextAssets.requiresServerPage() && !allowServerNavigation
                        ? "旧服务器需要其自带页面，请在 App 设置中重新连接" : result;
                if (nextAssets.allowsBusiness()) {
                    prefs.edit().putString("media_verified_bundle",nextAssets.hash()).apply();
                    if (!pendingMediaScope.isEmpty()) verifyMediaSession(pendingMediaScope);
                }
                updateSettingsStatus();
                if (nextAssets.requiresServerPage() && allowServerNavigation) {
                    if (web != null) {
                        nextAssets.useServerMode();
                        startupMark("server_page");
                        web.loadUrl(destination.value + (enterChats ? "/?android_entry=chats" : "/"));
                    }
                } else if (pageReady && nextAssets.allowsBusiness()) {
                    PhoneNotifications.onPageFinished(MainActivity.this);
                    FcmTransport.onPageFinished(MainActivity.this);
                    openPendingChat();
                    enableLoginNotifications();
                }
            });
        },()->showError("连接任务较多，请稍后重新连接"));
    }

    private void loadConnectedPage(Bundle savedState,TrustedOrigin destination,boolean enterChats) {
        // Always boot this APK's complete page. Saved WebView history may hold
        // old scripts; shared-page persistence restores the user's drafts/data.
        startupMark("load_url");
        web.loadUrl(destination.value + (enterChats ? "/?android_entry=chats" : "/"));
    }

    private static boolean hasRange(Map<String,String> headers) {
        for (String key:headers.keySet()) if ("Range".equalsIgnoreCase(key)) return true;
        return false;
    }
    private void acceptNativeCookies(HttpURLConnection connection,String server,String sentCookie) {
        final String identity=CompatNotificationBinding.cookieDigest(sentCookie);
        if (!origin.value.equals(server) || !identity.equals(CompatNotificationBinding.cookieDigest(PhoneNotifications.cookie(server)))) return;
        for (Map.Entry<String,java.util.List<String>> entry:connection.getHeaderFields().entrySet()) if ("Set-Cookie".equalsIgnoreCase(entry.getKey()))
            for (String value:entry.getValue()) if (ServerLogin.validSessionCookie(value) && identity.equals(CompatNotificationBinding.cookieDigest(value))) handler.post(() -> {
                if (isDestroyed() || !origin.value.equals(server) || !identity.equals(CompatNotificationBinding.cookieDigest(PhoneNotifications.cookie(server)))) return;
                CookieManager cookies=CookieManager.getInstance();cookies.setCookie(server+"/",value,accepted -> { if (accepted) cookies.flush(); });
            });
    }
    private void restoreMediaSession() {
        if (AppMode.isLocal(this)) return;
        String cookie=PhoneNotifications.cookie(origin.value),scope=prefs.getString("media_scope","");
        String identity=CompatNotificationBinding.cookieDigest(cookie);
        if (origin.value.equals(prefs.getString("media_origin","")) && scope.matches("[a-f0-9]{64}")
                && !identity.isEmpty() && identity.equals(prefs.getString("media_cookie_digest",""))) {
            mediaScope=scope;mediaCookieDigest=identity;mediaCache.bind(origin.value,scope,cookie,false);
        } else { mediaCache.clear(true);clearWebCacheOnCreate=true; }
    }
    private String scopeForReading(TrustedOrigin destination) {
        if (AppMode.isLocal(this)) return destination.value.equals(origin.value) ? mediaScope : "";
        String scope=mediaScope, identity=mediaCookieDigest;
        long at=prefs.getLong("media_snapshot_at",0),age=System.currentTimeMillis()-at;
        if (scope.isEmpty() || identity.isEmpty() || age<0 || age>7L*86400000 || !destination.value.equals(origin.value)
                || !destination.value.equals(prefs.getString("media_origin",""))
                || !scope.equals(prefs.getString("media_snapshot_scope",""))) return "";
        String current=CompatNotificationBinding.cookieDigest(PhoneNotifications.cookie(destination.value));
        return identity.equals(current) && identity.equals(mediaCookieDigest) && scope.equals(mediaScope) ? scope : "";
    }
    private boolean warmStartAvailable(AssetBundle local) {
        long saved=prefs.getLong("media_snapshot_at",0);
        return !mediaScope.isEmpty() && mediaScope.equals(prefs.getString("media_snapshot_scope",""))
                && saved > 0 && saved <= System.currentTimeMillis() && System.currentTimeMillis()-saved < MediaDiskCache.MAX_AGE
                && origin.value.equals(prefs.getString("media_origin","")) && local.hash().equals(prefs.getString("media_verified_bundle",""))
                && mediaCookieDigest.equals(CompatNotificationBinding.cookieDigest(PhoneNotifications.cookie(origin.value)));
    }
    private void showConnecting() {
        connectionLine.setVisibility(warmBoot ? View.GONE : View.VISIBLE);
    }
    private void expireVerifiedSession() {
        if (AppMode.isLocal(this)) ModeSessionCookies.clearLocalSession(this);
        String expired=mediaScope.isEmpty()?pendingMediaScope:mediaScope;
        String token=assets==null?nativeRecordingToken:assets.currentDocumentToken();
        closeSessionPort();
        revokeMediaSession();
        if (expired.isEmpty() || web == null || !origin.isAppPage(web.getUrl())) return;
        String id=JSONObject.quote(expired),server=JSONObject.quote(origin.value),document=JSONObject.quote(token==null?"":token);
        // Revoke this document's offline claim even before its cache module starts reading.
        // The targeted clear also cancels an in-flight native-scope recovery without touching a new account.
        web.evaluateJavascript("(function(){if(location.origin!=="+server+")return;var token="+document+",issued=document.querySelector('meta[name=\"pipi-recording\"]');"
                + "if(token&&(!issued||issued.content!==token))return;var id="+id+",meta=document.querySelector('meta[name=\"pipi-offline-scope\"]'),claimed=meta&&meta.content===id,cache=window.PipiLocalCache;"
                + "if(claimed)meta.content='';if(cache&&(claimed||cache.peekScope()===id||cache.recoveringScope===id))cache.clear(id);})()",null);
    }
    private void revokeMediaSession() {
        // A revoked page no longer owns any pending chat alerts.
        PhoneNotifications.revokeAlerts(this);
        if(voicePlayer!=null)voicePlayer.stop();
        mediaGeneration++;mediaScope="";mediaCookieDigest="";snapshotClaim="";pendingMediaScope="";pendingFeedScope="";pendingFeedConnected=false;warmBoot=false;mediaNetworkReady=false;
        handler.removeCallbacks(expireForegroundFeed);
        if (AppMode.isLocal(this)) {
            ModeSessionCookies.clearLocalSession(this);
            if (web != null) web.clearCache(true);
            PhoneNotifications.setForegroundFeed(this,origin.value,"",false);
            return;
        }
        mediaCache.clear(true);
        if (web != null) web.clearCache(true);
        if (!prefs.edit().remove("media_origin").remove("media_scope").remove("media_cookie_digest")
                .remove("media_snapshot_scope").remove("media_snapshot_at").commit()) showError("本机缓存身份清理失败，请在系统设置中清除 App 存储后重新登录");
        PhoneNotifications.setForegroundFeed(this,origin.value,"",false);
    }
    private void rememberSnapshot(String scope) {
        if (!scope.equals(mediaScope) || !mediaCookieDigest.equals(CompatNotificationBinding.cookieDigest(PhoneNotifications.cookie(origin.value)))) return;
        prefs.edit().putString("media_snapshot_scope",scope).putLong("media_snapshot_at",System.currentTimeMillis()).apply();
    }
    private final Runnable expireForegroundFeed = () -> PhoneNotifications.resumeForegroundFallback(this);

    private void closeSessionPort() {
        if(voicePlayer!=null)voicePlayer.stop();
        nativeHost.disconnect();
        lightStatusBarIcons=false;lightNavigationIcons=false;webCanBack=false;
        applyStatusBarAppearance();
        handler.removeCallbacks(backDeadline);
        backInFlight=false;
        if(sessionPort!=null){sessionPort.close();sessionPort=null;}
    }

    private boolean screenLockedForVoice(){
        android.os.PowerManager power=(android.os.PowerManager)getSystemService(POWER_SERVICE);
        android.app.KeyguardManager guard=(android.app.KeyguardManager)getSystemService(KEYGUARD_SERVICE);
        return power!=null&&!power.isInteractive()||guard!=null&&guard.isKeyguardLocked();
    }
    private String handleVoiceHost(JSONObject value){
        String action=value.optString("action");
        if(!action.equals("voice-play")&&!action.equals("voice-pause")&&!action.equals("voice-resume")&&!action.equals("voice-stop")&&!action.equals("audioRoute"))return null;
        if(voicePlayer==null||assets==null||!assets.allowsBusiness()||!origin.isAppPage(web.getUrl())||mediaScope.isEmpty()
                ||!mediaCookieDigest.equals(CompatNotificationBinding.cookieDigest(PhoneNotifications.cookie(origin.value))))return "denied";
        String id=value.optString("id");
        if(action.equals("voice-play")){
            if(paused&&(!screenLockedForVoice()||!voicePlayer.canContinueLocked()))return "denied";
            return voicePlayer.play(origin,PhoneNotifications.cookie(origin.value),value.optString("path"),id)?"ok":"denied";
        }
        if(action.equals("voice-pause"))return voicePlayer.pause(id)?"ok":"denied";
        if(action.equals("voice-resume"))return voicePlayer.resume(id)?"ok":"denied";
        if(action.equals("voice-stop"))return voicePlayer.stop(id)?"ok":"denied";
        return voicePlayer.setRoute(value.optString("route"))?"ok":"denied";
    }

    private boolean postNativeEvent(JSONObject event) {
        WebMessagePort port=sessionPort;
        if(port==null||!nativeHost.connected()||!origin.isAppPage(web.getUrl()))return false;
        port.postMessage(new WebMessage(event.toString()));
        return true;
    }

    private String handleNativeAction(JSONObject command, boolean trusted) {
        switch(command.optString("action")) {
            case "back-result":
                if(command.optLong("id")!=backRequest)return "denied";
                finishBack(command.optBoolean("handled") ? "handled" : "root");
                return "ok";
            case "skin":
                String skin=command.optString("skin");
                if(!trusted||!knownSkin(skin))return "denied";
                saveNativeSkin(skin);
                return "ok";
            case "status-bar":
                Object lightIcons=command.opt("lightIcons");
                Object navigationIcons=command.opt("lightNavigationIcons");
                if(!trusted||!(lightIcons instanceof Boolean)||
                        (navigationIcons!=null&&!(navigationIcons instanceof Boolean)))return "denied";
                lightStatusBarIcons=(Boolean)lightIcons;
                lightNavigationIcons=Boolean.TRUE.equals(navigationIcons);
                applyStatusBarAppearance();
                return "ok";
            case "can-back":
                Object canBack=command.opt("canBack");
                if(!trusted||!(canBack instanceof Boolean))return "denied";
                webCanBack=(Boolean)canBack;
                return "ok";
            case "haptic":
                if(!trusted||paused)return "denied";
                String style=command.optString("style");
                int feedback;
                if("long-press".equals(style)) feedback = android.view.HapticFeedbackConstants.LONG_PRESS;
                else if("selection".equals(style)) feedback = android.view.HapticFeedbackConstants.KEYBOARD_TAP;
                else if("tick".equals(style)) feedback = android.view.HapticFeedbackConstants.CLOCK_TICK;
                else if("confirm".equals(style)) feedback = Build.VERSION.SDK_INT >= 30
                        ? android.view.HapticFeedbackConstants.CONFIRM : android.view.HapticFeedbackConstants.KEYBOARD_TAP;
                else return "denied";
                web.performHapticFeedback(feedback);
                return "ok";
        }
        if(!trusted)return null;
        String voice=handleVoiceHost(command);
        return voice==null ? handleMediaHost(command) : voice;
    }

    private void offerSessionPort(WebView view,AssetBundle document,String token) {
        if(sessionPort!=null || token==null || view==null || view!=web || document!=assets || !document.ownsMicrophoneToken(token)
                || !origin.isAppPage(view.getUrl()))return;
        WebMessagePort[] pair=view.createWebMessageChannel();
        sessionPort=pair[0];
        sessionPort.setWebMessageCallback(new WebMessagePort.WebMessageCallback(){
            @Override public void onMessage(WebMessagePort source,WebMessage message) {
                if(source!=sessionPort || view!=web || document!=assets || !document.ownsMicrophoneToken(token)
                        || !origin.isAppPage(view.getUrl()))return;
                String command=message.getData(),reply=nativeHost.receive(command,document.allowsBusiness());
                if(reply==null)reply=handleSessionCommand(command,document.allowsBusiness(),true);
                // A transferred port can arrive after its peer was revoked.
                // JS retains each command until this current-source receipt.
                if(source!=sessionPort)return;
                if(command!=null&&command.length()<=512)try {
                    JSONObject request=new JSONObject(command);String requestId=request.optString("requestId");
                    if(requestId.matches("[sn][1-9][0-9]{0,14}")){
                        JSONObject receipt=new JSONObject().put("requestId",requestId).put("result",reply);
                        if("ready".equals(request.optString("action")))receipt.put("notificationCursor",true).put("notificationReconcile",true);
                        source.postMessage(new WebMessage(receipt.toString()));
                    }
                } catch(JSONException invalid) { /* malformed commands were already denied above */ }
            }
        });
        view.postWebMessage(new WebMessage("pipi-session-port:"+token,new WebMessagePort[]{pair[1]}),Uri.parse(origin.value));
    }

    private String handleSessionCommand(String command,boolean trusted,boolean issued) {
        if ("begin".equals(command)) {
            if (!trusted) return "denied";
            CookieManager.getInstance().flush();
            if (AppMode.isLocal(this)) ModeSessionCookies.saveLocalSession(this, origin.value);
            verifyMediaSession("");PhoneNotifications.resumeAfterLogin(this);updateSettingsStatus();return "ok";
        }
        if (!issued || command == null || command.length() > 512) return "denied";
        try {
            JSONObject value=new JSONObject(command);String action=value.optString("action"),scope=value.optString("scope");
            if ("ready".equals(action)) return "ok";
            if ("collapse-bubble".equals(action)) {
                if (!isBubbleHost() || !pageReady || paused || !notificationTargetsCurrentSession(getIntent())) return "denied";
                handler.post(() -> {
                    if (!paused && !closeExpiredBubble()) systemBubbleBack();
                });
                return "queued";
            }
            if ("verify".equals(action) && assets!=null) {
                final AssetBundle document=assets;
                if(document.beginReverification())verifyCompatibility(document,origin,connectionGeneration,false,false);
                String token=document.currentDocumentToken();
                handler.post(()->{if(!isDestroyed())offerSessionPort(web,document,token);});
                return "queued";
            }
            if ("clear".equals(action)) {
                if (!scope.isEmpty() && !scope.equals(mediaScope) && !scope.equals(pendingMediaScope)) return "denied";
                closeSessionPort();revokeMediaSession();return "ok";
            }
            if ("recover-local".equals(action)) {
                if (!AppMode.isLocal(this)) return "denied";
                handler.post(() -> {
                    if (!isDestroyed() && AppMode.isLocal(this) && !localStartPending) startLocalNode(false);
                });
                return "queued";
            }
            if (!scope.matches("[a-f0-9]{64}")) return "denied";
            if ("foreground-alert".equals(action)) {
                String role=value.optString("roleId"),id=value.optString("id");
                if (!trusted || paused || !pageReady || !mediaNetworkReady || !scope.equals(mediaScope)
                        || !web.hasWindowFocus() || !origin.isAppPage(web.getUrl())
                        || !mediaCookieDigest.equals(CompatNotificationBinding.cookieDigest(PhoneNotifications.cookie(origin.value)))
                        || !role.matches("[a-zA-Z0-9_-]{1,100}") || !id.matches("[a-zA-Z0-9_-]{1,100}")) return "denied";
                ForegroundAlerts.play(this,scope,role,id);
                return "ok";
            }
            if ("notification-cursor".equals(action) || "notification-reconcile".equals(action)) {
                if(!trusted||!mediaNetworkReady||!scope.equals(mediaScope)
                        ||!mediaCookieDigest.equals(CompatNotificationBinding.cookieDigest(PhoneNotifications.cookie(origin.value))))return "denied";
                if ("notification-reconcile".equals(action)) {
                    if (paused) return "denied";
                    checkPostedNotifications();
                    return "queued";
                }
                Object rawAt=value.opt("at");JSONArray ids=value.optJSONArray("ids");
                if(!(rawAt instanceof Number)||ids==null||ids.length()>6)return "denied";
                long at=((Number)rawAt).longValue();if(at<0||at>9007199254740991L||((Number)rawAt).doubleValue()!=at)return "denied";
                for(int i=0;i<ids.length();i++)if(!(ids.opt(i) instanceof String)||ids.getString(i).length()>100)return "denied";
                PhoneNotifications.updateCursor(this,origin.value,at,ids);return "ok";
            }
            if ("begin".equals(action)) { if (!mediaScope.isEmpty() && !mediaScope.equals(scope)) revokeMediaSession();pendingMediaScope=scope;if (trusted) {
                    // Return the synchronous WebView prompt before asking its cookie manager for credentials.
                    int connection=connectionGeneration;
                    handler.post(()->{if(!isDestroyed() && connection==connectionGeneration && scope.equals(pendingMediaScope)
                            && assets!=null && assets.allowsBusiness())verifyMediaSession(scope);});
                }return "queued"; }
            if ("snapshot".equals(action)) {
                snapshotClaim=scope;
                handler.post(()->{if(!isDestroyed() && scope.equals(snapshotClaim))rememberSnapshot(scope);});
                return "queued";
            }
            if ("health".equals(action) && value.opt("connected") instanceof Boolean) {
                pendingFeedScope=scope;pendingFeedConnected=value.getBoolean("connected");pendingFeedAt=SystemClock.elapsedRealtime();
                if (!trusted || !mediaNetworkReady || !scope.equals(mediaScope)) return "queued";
            }
            if ("health".equals(action) && scope.equals(mediaScope)
                    && mediaCookieDigest.equals(CompatNotificationBinding.cookieDigest(PhoneNotifications.cookie(origin.value))) && value.opt("connected") instanceof Boolean) {
                boolean healthy=value.getBoolean("connected") && !paused;
                PhoneNotifications.setForegroundFeed(this,origin.value,scope,healthy);
                handler.removeCallbacks(expireForegroundFeed);
                if (healthy) handler.postDelayed(expireForegroundFeed,45001);return "ok";
            }
        } catch (JSONException invalid) { return "denied"; }
        return "denied";
    }
    // Collapse simultaneous read/mute changes into one follow-up while a check
    // is in progress. Also cover shortcuts that outlive their notifications.
    private boolean checkingAlerts, checkAlertsAgain;
    private void checkPostedNotifications() {
        if (paused || !mediaNetworkReady || !PhoneNotifications.isEnabled(this)) return;
        if (checkingAlerts) { checkAlertsAgain = true; return; }
        final String server = origin.value, digest = mediaCookieDigest;
        final long generation = PhoneNotifications.currentGeneration(this);
        checkingAlerts = true;
        runWork(() -> {
            try {
                PhoneNotifications.reconcilePosted(this, server, digest, generation);
            } catch (IOException | JSONException | SecurityException unavailable) {
                // Preserve alerts when the read state could not be confirmed.
                android.util.Log.w("PipiNotifications", "本次未能核对未读消息，保留现有提醒", unavailable);
            } finally {
                handler.post(() -> {
                    checkingAlerts = false;
                    if (checkAlertsAgain && !isDestroyed()) {
                        checkAlertsAgain = false;
                        checkPostedNotifications();
                    }
                });
            }
        }, () -> checkingAlerts = false);
    }

    private void verifyMediaSession(String expectedScope) {
        final TrustedOrigin destination=origin;final String cookie=PhoneNotifications.cookie(destination.value);
        if (cookie == null) { expireVerifiedSession();return; }
        final String identity=CompatNotificationBinding.cookieDigest(cookie);
        final int generation=++mediaGeneration,connection=connectionGeneration;final AssetBundle local=assets;
        verifyMediaSession(expectedScope,destination,cookie,identity,generation,connection,local,0);
    }

    private void verifyMediaSession(String expectedScope,TrustedOrigin destination,String cookie,String identity,
            int generation,int connection,AssetBundle local,int retry) {
        runWork(() -> {
            if (isDestroyed() || generation != mediaGeneration || connection != connectionGeneration || local != assets || !destination.value.equals(origin.value)
                    || !identity.equals(CompatNotificationBinding.cookieDigest(PhoneNotifications.cookie(destination.value)))) return;
            HttpURLConnection request=null;
            try {
                request=destination.open("/api/status");request.setConnectTimeout(8000);request.setReadTimeout(10000);
                request.setUseCaches(false);
                request.setRequestProperty("Cookie",cookie);request.setRequestProperty("Accept","application/json");
                String gate=LocalNodeServer.gate(destination.value);
                if (gate != null) request.setRequestProperty("X-Pipi-Local-Gate",gate);
                int code=request.getResponseCode();JSONObject status;
                if (code == 200) try (InputStream input=request.getInputStream()) { status=new JSONObject(AssetBundle.readUtf8(input,16384)); }
                else if (code == 401) status=new JSONObject();
                else throw new IOException("登录范围核对返回 HTTP "+code);
                acceptNativeCookies(request,destination.value,cookie);
                final String scope=status.optString("appSessionScope");final boolean authenticated=status.optBoolean("authenticated") && scope.matches("[a-f0-9]{64}");
                if (authenticated) CookieManager.getInstance().flush();
                handler.post(() -> {
                    if (isDestroyed() || generation != mediaGeneration || connection != connectionGeneration || local != assets || !destination.value.equals(origin.value)
                            || !identity.equals(CompatNotificationBinding.cookieDigest(PhoneNotifications.cookie(destination.value)))) return;
                    if (!authenticated) { expireVerifiedSession();return; }
                    if (local == null || !local.allowsBusiness() || !expectedScope.isEmpty() && !expectedScope.equals(scope)) return;
                    mediaScope=scope;mediaCookieDigest=identity;
                    if (AppMode.isLocal(MainActivity.this)) {
                        ModeSessionCookies.saveLocalSession(MainActivity.this,destination.value);
                        mediaNetworkReady=true;
                        if (scope.equals(pendingFeedScope)) {
                            boolean healthy=pendingFeedConnected && !paused && SystemClock.elapsedRealtime()-pendingFeedAt < 45000;
                            PhoneNotifications.setForegroundFeed(MainActivity.this,destination.value,scope,healthy);
                            handler.removeCallbacks(expireForegroundFeed);if (healthy) handler.postDelayed(expireForegroundFeed,45001);
                        }
                        if (PhoneNotifications.preference(MainActivity.this) && !PhoneNotifications.isEnabled(MainActivity.this) && !paused) {
                            enableOrRequestNotifications(false);
                        } else {
                            PhoneNotifications.resumeAfterLogin(MainActivity.this);
                            requestNotificationCursor();
                        }
                        updateSettingsStatus();
                        return;
                    }
                    mediaCache.bind(destination.value,scope,cookie,true);mediaNetworkReady=true;
                    prefs.edit().putString("media_origin",destination.value).putString("media_scope",scope).putString("media_cookie_digest",identity).apply();
                    if (scope.equals(snapshotClaim)) rememberSnapshot(scope);
                    if (scope.equals(pendingFeedScope)) {
                        boolean healthy=pendingFeedConnected && !paused && SystemClock.elapsedRealtime()-pendingFeedAt < 45000;
                        PhoneNotifications.setForegroundFeed(MainActivity.this,destination.value,scope,healthy);
                        handler.removeCallbacks(expireForegroundFeed);if (healthy) handler.postDelayed(expireForegroundFeed,45001);
                    }
                    PhoneNotifications.resumeAfterLogin(MainActivity.this);requestNotificationCursor();updateSettingsStatus();
                });
            } catch (IOException error) {
                android.util.Log.w("PipiSession","本机媒体登录范围尚未重新核对",error);
                if (retry < 3) handler.postDelayed(
                        () -> verifyMediaSession(expectedScope,destination,cookie,identity,generation,connection,local,retry+1),
                        retry == 0 ? 2000 : retry == 1 ? 5000 : 10000);
            } catch (JSONException error) { android.util.Log.w("PipiSession","本机媒体登录范围尚未重新核对",error); }
            finally { if (request != null) request.disconnect(); }
        },()->android.util.Log.w("PipiSession","本机媒体身份核对等待下次重连"));
    }

    private void requestNotificationCursor(){
        if(sessionPort!=null&&mediaNetworkReady&&assets!=null&&assets.allowsBusiness()&&origin.isAppPage(web.getUrl()))
            sessionPort.postMessage(new WebMessage("{\"event\":\"notification-cursor-ready\"}"));
    }

    private final class PhoneWebClient extends WebViewClient {
        @Override public boolean onRenderProcessGone(WebView view, android.webkit.RenderProcessGoneDetail detail) {
            if (view != web) return true;
            boolean retry = !recoveringRenderer;
            recoveringRenderer = true;
            connectionGeneration++;
            handler.removeCallbacks(pendingRevealFallback);
            pageReady = backInFlight = false;
            fileCallback = null;
            recordingRequest = null;
            blobDownloads.rendererGone();
            voiceCapture.cancel();
            pendingRecordings.clear();
            nativeRecordingToken = null;
            surface.removeView(view);
            surface.removeView(connectionLine);
            closeSessionPort();
            view.destroy();
            if (paused) {
                localStartGeneration++;
                localStartPending = false;
                web = null;
                pendingRendererRecreate = true;
                return true;
            }
            createWebView();
            surface.requestApplyInsets();
            if (retry) connect(null);
            else showError("手机网页组件连续退出，请点重新连接");
            return true;
        }
        @Override public WebResourceResponse shouldInterceptRequest(WebView view, WebResourceRequest request) {
            Uri uri = request.getUrl();
            if ("GET".equals(request.getMethod()) && origin.owns(uri)) {
                String path = uri.getPath();
                String mediaKey=MediaDiskCache.requestKey(path,uri.getEncodedPath(),uri.getEncodedQuery(),uri.getFragment());
                if (!AppMode.isLocal(MainActivity.this) && !request.isForMainFrame() && mediaKey != null) {
                    String range=null;for(Map.Entry<String,String> header:request.getRequestHeaders().entrySet())if("Range".equalsIgnoreCase(header.getKey()))range=header.getValue();
                    MediaDiskCache.Response cached=mediaCache.interceptWebView(mediaKey,range,mediaNetworkReady && assets != null && assets.allowsBusiness());
                    if (cached != null) return new WebResourceResponse(cached.mime,null,cached.status,cached.reason,cached.headers,cached.body);
                }
                if (path != null && path.startsWith(RecoveredChatPhoto.PREFIX)) {
                    RecoveredChatPhoto photo = recoveredPhoto;
                    return photo != null && pickerContextCurrent() && !pickerAwaitingLocalOrigin
                            && origin.value.equals(pickerOrigin) && !request.isForMainFrame()
                            && uri.getQuery() == null && uri.getFragment() == null ? photo.consume(path) : RecoveredChatPhoto.missing();
                }
                if (path != null && path.startsWith("/__android/recording/")) {
                    String id = path.substring("/__android/recording/".length());
                    byte[] wav = pendingRecordings.remove(id);
                    if (wav != null) {
                        Map<String, String> headers = new HashMap<>();
                        headers.put("Cache-Control", "no-store");
                        headers.put("X-Content-Type-Options", "nosniff");
                        return new WebResourceResponse("audio/wav", null, 200, "OK", headers, new ByteArrayInputStream(wav));
                    }
                    return new WebResourceResponse("text/plain", "UTF-8", 404, "Not Found", new HashMap<>(), new ByteArrayInputStream(new byte[0]));
                }
            }
            return assets == null ? null : assets.intercept(request);
        }
        @Override public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
            return routeNavigation(request.getUrl(),request.isForMainFrame(),request.hasGesture());
        }
        @Override public boolean shouldOverrideUrlLoading(WebView view,String url) {
            return routeNavigation(Uri.parse(url),true,true);
        }
        @Override public void onPageStarted(WebView view,String url,android.graphics.Bitmap favicon) {
            cancelEntryRetry();
            handler.removeCallbacks(pendingRevealFallback);
            closeSessionPort();documentGeneration++;
            mediaGeneration++;mediaNetworkReady=false;pendingFeedConnected=false;
            voiceCapture.cancel();
            pendingRecordings.clear();
            nativeRecordingToken = null;
            recordGestureDeadline = 0;
            recordTouchDown = microphonePermissionOnRelease = false;
            if (!origin.owns(Uri.parse(url))) {
                view.stopLoading();showError("页面离开了已配置的服务器，请重新连接");return;
            }
            pageReady = false; showConnecting(); hideError();
            PhoneNotifications.setForegroundFeed(MainActivity.this,origin.value,mediaScope,false);
            blobDownloads.cancel();
            if (recordingRequest != null) { recordingRequest.deny(); recordingRequest = null; }
            if (fileCallback != null) { fileCallback.onReceiveValue(null); fileCallback = null; }
        }
        @Override public void onPageCommitVisible(WebView view,String url) {
            startupMark("page_commit");
            handler.removeCallbacks(pendingRevealFallback);
            if(view==web){view.animate().alpha(1f).setDuration(150).start();connectionLine.setVisibility(View.GONE);dismissLocalStartup();}
            applyInsets();
            installNativeRecordingToken(view, url);
        }
        @Override public void onPageFinished(WebView view,String url) {
            if (entryRetry!=null || view!=web) return;
            connectionLine.setVisibility(View.GONE);
            if(view==web && view.getAlpha()<1f){
                handler.removeCallbacks(pendingRevealFallback);
                handler.postDelayed(pendingRevealFallback, 500);
            }
            if (!origin.isAppPage(url)) return;
            final int generation=connectionGeneration, document=documentGeneration;
            if(pageReady || initializingDocument==document)return;
            startupMark("page_finished");
            if (AppMode.isLocal(MainActivity.this)) ModeSessionCookies.saveLocalSession(MainActivity.this,origin.value);
            initializingDocument=document;
            if(assets!=null)offerSessionPort(view,assets,assets.currentDocumentToken());
            String initialization="(function(){"+nativeRecordingScript()+";"+insetsScript()+";"+updateEntryScript+";"+blobDownloads.installationScript()+";return "+WebViewRequirements.PAGE_STARTED+";})()";
            view.evaluateJavascript(initialization, started -> {
                if (isDestroyed() || generation != connectionGeneration || document!=documentGeneration) return;
                initializingDocument=-1;
                if (!origin.isAppPage(view.getUrl()) || errorPanel != null) return;
                if (!WebViewRequirements.passed(started)) {
                    pageReady = false;
                    showError("页面没有正常启动。" + (assets != null && assets.enabled
                            ? "App 内置页面未能运行，请更新 App 或系统网页组件后重新连接。"
                            : "服务器提供的页面可能与当前系统网页组件不兼容，或页面脚本没有加载成功。请更新服务器网页程序或系统网页组件后重新连接。"));
                    return;
                }
                recoveringRenderer = false;
                entryRetryCount=0;
                pageReady = true;
                appUpdater.onPageReady();
                if (assets != null && assets.allowsBusiness()) {
                    PhoneNotifications.onPageFinished(MainActivity.this);
                    FcmTransport.onPageFinished(MainActivity.this);
                    openPendingChat();
                    if (AppMode.isLocal(MainActivity.this) && PhoneNotifications.preference(MainActivity.this) && !PhoneNotifications.isEnabled(MainActivity.this)
                            && PhoneNotifications.sessionCookie(MainActivity.this, origin.value) != null) {
                        notificationsAfterLogin = true;
                    }
                    enableLoginNotifications();
                    offerRecoveredPhoto();
                }
            });
        }
        @Override public void onReceivedError(WebView view,WebResourceRequest request,WebResourceError error) {
            if (view!=web || !request.isForMainFrame()) return;
            int code=error.getErrorCode();
            String description=error.getDescription()==null?"":error.getDescription().toString();
            boolean transientUnknown=code==ERROR_UNKNOWN&&(
                    description.contains("ERR_NETWORK_CHANGED")||
                    description.contains("ERR_CONNECTION_")||
                    description.contains("ERR_INTERNET_DISCONNECTED")||
                    description.contains("ERR_NAME_NOT_RESOLVED")||
                    description.contains("ERR_ADDRESS_UNREACHABLE")||
                    description.contains("ERR_TIMED_OUT"));
            if ((code==ERROR_CONNECT || code==ERROR_TIMEOUT || code==ERROR_IO || code==ERROR_HOST_LOOKUP || transientUnknown)
                    && retryEntry(request)) return;
            showError("连接失败：" + error.getDescription());
        }
        @Override public void onReceivedHttpError(WebView view,WebResourceRequest request,WebResourceResponse error) {
            if (!AppMode.isLocal(MainActivity.this) && origin.owns(request.getUrl()) && (error.getStatusCode() == 403 || error.getStatusCode() == 404 || error.getStatusCode() == 410)) { Uri uri=request.getUrl();mediaCache.remove(MediaDiskCache.requestKey(uri.getPath(),uri.getEncodedPath(),uri.getEncodedQuery(),uri.getFragment())); }
            if (view!=web || !request.isForMainFrame()) return;
            int status=error.getStatusCode();
            if ((status==502 || status==503 || status==504)
                    && (error.getResponseHeaders()==null || error.getResponseHeaders().keySet().stream().noneMatch("Retry-After"::equalsIgnoreCase))
                    && retryEntry(request)) return;
            if (status>=400) showError("服务器返回 " + status + "，请检查连接地址");
        }
        @Override public void onReceivedSslError(WebView view,SslErrorHandler action,SslError error) {
            action.cancel();
            if (error == null || error.getUrl() == null || origin.owns(Uri.parse(error.getUrl()))) {
                showError("服务器 HTTPS 证书不受信任，请修复证书后重试");
            }
        }
    }

    private boolean routeNavigation(Uri url,boolean mainFrame,boolean userGesture) {
        if (origin.owns(url)) {
            if (mainFrame && "/__android/update".equals(url.getPath())) {
                if (userGesture && url.getQuery() == null && url.getFragment() == null && origin.isAppPage(web.getUrl())) appUpdater.show();
                return true;
            }
            if (mainFrame && "/__android/standalone".equals(url.getPath())) {
                if (userGesture && url.getQuery() == null && url.getFragment() == null
                        && origin.isAppPage(web.getUrl()) && CompanionProfile.enabled(this)) confirmSwitchToLocal();
                return true;
            }
            if(mainFrame&&"/__android/network-download".equals(url.getPath())) {
                if(origin.isAppPage(web.getUrl())) {
                    String target=url.getQueryParameter("url"),name=url.getQueryParameter("name");
                    if(target!=null&&name!=null&&target.length()<=4096&&name.length()<=200) {
                        int dot=name.lastIndexOf('.');
                        String extension=dot>=0&&dot+1<name.length()?name.substring(dot+1).toLowerCase(Locale.ROOT):"";
                        requestDownload(target,name,android.webkit.MimeTypeMap.getSingleton().getMimeTypeFromExtension(extension));
                    }
                }
                return true;
            }
            if(mainFrame&&"/__android/download".equals(url.getPath())) {
                if(origin.isAppPage(web.getUrl())&&pendingDownloadUrl==null)blobDownloads.request(url.getQueryParameter("token"));
                return true;
            }
            if (mainFrame && "/__android/settings".equals(url.getPath()) && url.getQuery() == null
                    && origin.isAppPage(web.getUrl())) { showSettings(); return true; }
            return false;
        }
        String scheme = url.getScheme();
        if (mainFrame && userGesture && ("https".equals(scheme) || "http".equals(scheme)
                || "mailto".equals(scheme) || "tel".equals(scheme))) {
            try { startActivity(new Intent(Intent.ACTION_VIEW,url).addCategory(Intent.CATEGORY_BROWSABLE)); }
            catch (ActivityNotFoundException missing) { toast("手机中没有能打开这个链接的应用"); }
        }
        return true;
    }

    private boolean ownsRecordingToken(String token) {
        if (token == null || token.isEmpty()) return false;
        if (assets != null && assets.ownsMicrophoneToken(token)) return true;
        return token.equals(nativeRecordingToken);
    }

    private void installNativeRecordingToken(WebView view, String url) {
        if (isDestroyed() || view == null || !origin.isAppPage(url)) return;
        view.evaluateJavascript(nativeRecordingScript(), null);
    }
    private String nativeRecordingScript() {
        String token = nativeRecordingToken;
        if (token == null) {
            token = UUID.randomUUID().toString();
            nativeRecordingToken = token;
        }
        return "(function(){window.__pipiSessionResume=true;if(document.head&&!document.querySelector('meta[name=\"pipi-recording\"]')){"
                + "var m=document.createElement('meta');m.name='pipi-recording';m.content="
                + JSONObject.quote(token) + ";document.head.appendChild(m);}"
                + "})()";
    }

    private final class PhoneChromeClient extends WebChromeClient {
        @Override public boolean onJsPrompt(WebView view, String url, String message, String command, JsPromptResult result) {
            if (message.startsWith("pipi-native-back:")) {
                String token=message.substring("pipi-native-back:".length());
                String marker=backRequest+":";
                if(view==web&&origin.isAppPage(url)&&origin.isAppPage(view.getUrl())&&ownsRecordingToken(token)
                        &&command!=null&&command.startsWith(marker))finishBack(command.substring(marker.length()));
                result.confirm("");
                return true;
            }
            if (message.startsWith("pipi-keepalive:")) {
                String token=message.substring("pipi-keepalive:".length());
                boolean local=assets!=null && assets.ownsMicrophoneToken(token) && origin.isAppPage(url) && origin.isAppPage(view.getUrl());
                result.confirm(local ? KeepaliveSettings.handle(MainActivity.this,command) : "{\"error\":\"当前页面无权打开设备设置\"}");
                return true;
            }
            if (message.startsWith("pipi-session:")) {
                String token = message.substring("pipi-session:".length());
                boolean issued = origin.isAppPage(url) && origin.isAppPage(view.getUrl()) && ownsRecordingToken(token);
                boolean trusted = issued && assets != null && assets.allowsBusiness();
                result.confirm(handleSessionCommand(command,trusted,issued));
                return true;
            }
            if (message.startsWith("pipi-client-compat:")) {
                String token = message.substring("pipi-client-compat:".length());
                final AssetBundle currentAssets = assets;
                if ("get".equals(command) && currentAssets!=null && currentAssets.ownsMicrophoneToken(token)
                        && origin.isAppPage(url) && origin.isAppPage(view.getUrl())) {
                    handler.post(()->{if(!isDestroyed())offerSessionPort(view,currentAssets,token);});
                }
                result.confirm(currentAssets != null ? currentAssets.queryCompatibility(token, command, url, view.getUrl(), nativeRecordingToken,
                        () -> verifyCompatibility(currentAssets,origin,connectionGeneration,false,false))
                        : "{\"state\":\"unsupported\",\"legacyAllowed\":false}");
                return true;
            }
            if (!message.startsWith("pipi-recording:")) return super.onJsPrompt(view, url, message, command, result);
            String token = message.substring("pipi-recording:".length());
            boolean trustedToken = origin.isAppPage(url) && origin.isAppPage(view.getUrl()) && ownsRecordingToken(token);
            String reply;
            if ("cancel".equals(command) && trustedToken) {
                voiceCapture.cancel();
                reply = "ok";
            } else if ("finish".equals(command) && trustedToken && voiceCapture.isRecording()) {
                try {
                    byte[] wav = voiceCapture.finishWav();
                    pendingRecordings.clear();
                    String id = UUID.randomUUID().toString();
                    pendingRecordings.put(id, wav);
                    reply = "url:/__android/recording/" + id;
                } catch (IOException | RuntimeException failure) {
                    voiceCapture.cancel();
                    android.util.Log.w("PipiVoice", "Microphone finish failed", failure);
                    reply = failure.getMessage() != null && !failure.getMessage().isEmpty()
                            ? failure.getMessage() : "录音未完成，请重新按住说话";
                }
            } else if (!trustedToken || paused || (!pageReady && !voiceCapture.isRecording())
                    || ("start".equals(command) && !view.hasWindowFocus())) {
                if ("finish".equals(command) || "cancel".equals(command)) voiceCapture.cancel();
                reply = "请在屁屁机聊天页重新按住说话";
            } else try {
                switch (command) {
                    case "start":
                        if (SystemClock.uptimeMillis() > recordGestureDeadline) {
                            reply = "请亲自按住说话"; break;
                        }
                        recordGestureDeadline = 0;
                        if (checkSelfPermission(Manifest.permission.RECORD_AUDIO) != PackageManager.PERMISSION_GRANTED) {
                            if (recordTouchDown) microphonePermissionOnRelease = true;
                            else askForVoicePermission();
                            reply = "permission"; break;
                        }
                        voiceCapture.start(); reply = "ok"; break;
                    case "finish":
                        voiceCapture.cancel();
                        reply = "录音已中断，请重新按住说话"; break;
                    default: reply = "未知录音操作";
                }
            } catch (IOException | RuntimeException failure) {
                voiceCapture.cancel();
                android.util.Log.w("PipiVoice", "Microphone operation failed", failure);
                reply = failure.getMessage() != null && !failure.getMessage().isEmpty()
                        ? failure.getMessage() : "录音未完成，请重新按住说话";
            }
            result.confirm(reply);
            return true;
        }
        @Override public void onProgressChanged(WebView view,int progress) {
            if (progress == 100) connectionLine.setVisibility(View.GONE);
        }
        @Override public boolean onShowFileChooser(WebView view,ValueCallback<Uri[]> callback,FileChooserParams params) {
            if (!origin.isAppPage(view.getUrl())) return false;
            if (cameraOutput != null) { callback.onReceiveValue(null); return true; }
            if (fileCallback != null) fileCallback.onReceiveValue(null);
            fileCallback = callback;
            Intent choose = params.createIntent();
            pickerExpectsImage = configureImagePicker(choose, params);
            choose.addCategory(Intent.CATEGORY_OPENABLE);
            choose.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
            pickerGeneration++;
            pickerOrigin = pickerRole = pickerScope = null;
            pickerBindKey = null; pickerLocalMode = pickerAwaitingLocalOrigin = false;
            if (recoveredPhoto != null) recoveredPhoto.file.delete();
            recoveredPhoto = null;
            final String server = origin.value;
            if (!pickerExpectsImage) {
                try { startActivityForResult(choose,PICK_FILE); }
                catch (ActivityNotFoundException error) { fileCallback.onReceiveValue(null); fileCallback = null; toast("手机没有可用的文件选择器"); }
                return true;
            }
            if (params.isCaptureEnabled() && params.getMode() == FileChooserParams.MODE_OPEN) {
                startCamera();
                return true;
            }
            view.evaluateJavascript("window.PipiAndroidPage&&window.PipiAndroidPage.pickerTarget&&window.PipiAndroidPage.pickerTarget()", raw -> {
                if (fileCallback != callback || web != view || !server.equals(origin.value) || !origin.isAppPage(view.getUrl())) return;
                if (raw != null && raw.startsWith("{")) {
                    try {
                        JSONObject target = new JSONObject(raw);
                        String scope = target.optString("scope"), role = target.optString("roleId");
                        if (scope.matches("[a-f0-9]{64}") && !role.isEmpty() && role.length() <= 200) {
                            pickerLocalMode = AppMode.isLocal(MainActivity.this);
                            pickerBindKey = PhoneNotifications.bindingOrigin(MainActivity.this);
                            pickerOrigin = server; pickerRole = role; pickerScope = scope;
                        }
                    } catch (JSONException error) { android.util.Log.w("PipiPhone","无法记录聊天选图位置"); }
                }
                try { startActivityForResult(choose,PICK_FILE); }
                catch (ActivityNotFoundException error) { fileCallback.onReceiveValue(null); fileCallback = null; toast("手机没有可用的文件选择器"); }
            });
            return true;
        }
        @Override public void onPermissionRequest(PermissionRequest request) {
            String[] requested = request.getResources();
            if (!origin.isAppPage(web.getUrl()) || !origin.owns(request.getOrigin()) || requested.length != 1
                    || !PermissionRequest.RESOURCE_AUDIO_CAPTURE.equals(requested[0])) { request.deny(); return; }
            if (recordingRequest != null) recordingRequest.deny();
            recordingRequest = request;
            if (checkSelfPermission(Manifest.permission.RECORD_AUDIO) == PackageManager.PERMISSION_GRANTED) {
                request.grant(new String[]{PermissionRequest.RESOURCE_AUDIO_CAPTURE}); recordingRequest = null;
            } else requestPermissions(new String[]{Manifest.permission.RECORD_AUDIO},MICROPHONE);
        }
        @Override public void onPermissionRequestCanceled(PermissionRequest request) {
            if (recordingRequest == request) recordingRequest = null;
        }
    }

    // The camera can write only to its own one-shot output. The gallery provider
    // continues to expose normalized, read-only files to the WebView.
    public static final class CameraOutputProvider extends ContentProvider {
        static File file(Context context, Uri uri) {
            String path = uri.getPath();
            if (path == null || !path.matches("/camera-[a-f0-9-]{36}\\.jpg")
                    || uri.getQuery()!=null || uri.getFragment()!=null)
                throw new IllegalArgumentException("Invalid camera path");
            return new File(context.getCacheDir(),path.substring(1));
        }

        @Override public boolean onCreate() { return true; }
        @Override public String getType(Uri uri) { return "image/jpeg"; }
        @Override public ParcelFileDescriptor openFile(Uri uri,String mode) throws FileNotFoundException {
            File target = file(getContext(),uri);
            if (!target.isFile()) throw new FileNotFoundException("Camera output expired");
            return ParcelFileDescriptor.open(target,ParcelFileDescriptor.parseMode(mode) & ~ParcelFileDescriptor.MODE_CREATE);
        }
        @Override public Cursor query(Uri uri,String[] projection,String selection,String[] args,String order) { return null; }
        @Override public Uri insert(Uri uri,ContentValues values) { throw new UnsupportedOperationException(); }
        @Override public int update(Uri uri,ContentValues values,String selection,String[] args) { throw new UnsupportedOperationException(); }
        @Override public int delete(Uri uri,String selection,String[] args) { throw new UnsupportedOperationException(); }
    }

    private void startCamera() {
        Uri output = Uri.parse("content://"+getPackageName()+".camera.output/camera-"+UUID.randomUUID()+".jpg");
        try {
            if (!CameraOutputProvider.file(this,output).createNewFile()) throw new IOException();
            cameraOutput = output;
            cameraDocument = documentGeneration;
            Intent capture = new Intent(MediaStore.ACTION_IMAGE_CAPTURE).putExtra(MediaStore.EXTRA_OUTPUT,output);
            capture.setClipData(ClipData.newRawUri("photo",output));
            capture.addFlags(CAMERA_GRANTS);
            startActivityForResult(capture,CAPTURE_PHOTO);
        } catch (IOException | ActivityNotFoundException | SecurityException failure) {
            discardCameraOutput(takeCameraOutput());
            pickerExpectsImage = false;
            fileCallback.onReceiveValue(null);
            fileCallback = null;
            toast("无法打开相机，请稍后重试");
        }
    }

    private Uri takeCameraOutput() {
        Uri output = cameraOutput;
        cameraOutput = null;
        if (output != null) revokeUriPermission(output,CAMERA_GRANTS);
        return output;
    }

    private void discardCameraOutput(Uri output) {
        if (output != null) CameraOutputProvider.file(this,output).delete();
    }

    private static boolean configureImagePicker(Intent choose, WebChromeClient.FileChooserParams params) {
        boolean expectsImage = FilePickerPolicy.expectsImage(params.getAcceptTypes());
        choose.setType(expectsImage ? "image/*" : "*/*");
        choose.removeExtra(Intent.EXTRA_MIME_TYPES);
        if (params.getMode() == WebChromeClient.FileChooserParams.MODE_OPEN_MULTIPLE)
            choose.putExtra(Intent.EXTRA_ALLOW_MULTIPLE, true);
        return expectsImage;
    }

    private void askForVoicePermission() {
        // Allow WebView to finish dispatching this touch and its JS callback before Android takes focus.
        handler.post(() -> {
            if (!isDestroyed() && !paused)
                requestPermissions(new String[]{Manifest.permission.RECORD_AUDIO}, NATIVE_MICROPHONE);
        });
    }

    private void installInsets() {
        if(Build.VERSION.SDK_INT>=30) {
            Api30Insets.install(this);
            return;
        }
        surface.setOnApplyWindowInsetsListener((view,insets) -> {
            int bottom=insets.getSystemWindowInsetBottom();
            boolean open=bottom>dp(120);
            setSafeInsets(insets.getSystemWindowInsetTop(),insets.getSystemWindowInsetRight(),
                    open?0:bottom,insets.getSystemWindowInsetLeft(),open,open?bottom:0);
            return insets;
        });
        surface.requestApplyInsets();
    }

    private void setSafeInsets(int top,int right,int bottom,int left,boolean open,int imePx) {
        if(topInset==top&&rightInset==right&&bottomInset==bottom&&leftInset==left&&imeOpen==open&&imeHeight==imePx)return;
        topInset=top;rightInset=right;bottomInset=bottom;leftInset=left;imeOpen=open;imeHeight=imePx;
        if(rootBackHint!=null&&rootBackHint.getVisibility()==View.VISIBLE) {
            FrameLayout.LayoutParams params=(FrameLayout.LayoutParams)rootBackHint.getLayoutParams();
            params.bottomMargin=bottomInset+dp(78);
            rootBackHint.setLayoutParams(params);
        }
        applyInsets();
    }

    @android.annotation.TargetApi(30)
    private static final class Api30Insets extends android.view.WindowInsetsAnimation.Callback {
        private final MainActivity activity;
        private WindowInsets targetInsets;
        private final android.graphics.Rect visibleRect = new android.graphics.Rect();
        private final int[] decorLocation = new int[2];
        private static final int IME=WindowInsets.Type.ime();

        private Api30Insets(MainActivity activity) { super(DISPATCH_MODE_CONTINUE_ON_SUBTREE);this.activity=activity; }

        static void install(MainActivity activity) {
            Api30Insets state=new Api30Insets(activity);
            activity.surface.setWindowInsetsAnimationCallback(state);
            activity.surface.setOnApplyWindowInsetsListener((view,insets) -> {
                state.targetInsets=insets;
                int applied=state.resize(insets);
                // Only strip IME insets from WebView when the native container actually shrunk for IME.
                // When applied == 0, forward unmodified insets so Chromium's visualViewport stays unblinded.
                if(applied>0) {
                    return new WindowInsets.Builder(insets).setInsets(IME,android.graphics.Insets.NONE)
                            .setVisible(IME,false).build();
                }
                return insets;
            });
            // Ground-truth global layout detector: catches Xiaomi HyperOS / MIUI / Security Keyboard
            // cases where WindowInsets.Type.ime() reports 0 or drops dispatch on child containers.
            View decor=activity.getWindow().getDecorView();
            activity.imeLayoutListener=() -> {
                if(activity.isDestroyed()||activity.surface==null||activity.web==null)return;
                WindowInsets latest=activity.surface.getRootWindowInsets();
                if(latest==null)latest=state.targetInsets;
                if(latest!=null)state.resize(latest);
            };
            decor.getViewTreeObserver().addOnGlobalLayoutListener(activity.imeLayoutListener);
            activity.surface.requestApplyInsets();
        }

        @Override public WindowInsets onProgress(WindowInsets insets,java.util.List<android.view.WindowInsetsAnimation> running) {
            if(activity.web!=null&&((FrameLayout.LayoutParams)activity.web.getLayoutParams()).bottomMargin>0) {
                return new WindowInsets.Builder(insets).setInsets(IME,android.graphics.Insets.NONE)
                        .setVisible(IME,false).build();
            }
            return insets;
        }
        @Override public void onEnd(android.view.WindowInsetsAnimation animation) {
            if((animation.getTypeMask()&IME)==0)return;
            WindowInsets latest=activity.surface.getRootWindowInsets();
            if(latest!=null)resize(latest);
            else if(targetInsets!=null)resize(targetInsets);
        }
        private int resize(WindowInsets insets) {
            android.graphics.Insets bars=insets.getInsets(WindowInsets.Type.systemBars()|WindowInsets.Type.displayCutout());
            int imeFromInsets=insets.getInsets(IME).bottom;
            boolean insetsOpen=insets.isVisible(IME)||imeFromInsets>bars.bottom;
            int frameGap=0;
            View decor=activity.getWindow().getDecorView();
            if(decor!=null&&decor.getHeight()>0) {
                decor.getLocationOnScreen(decorLocation);
                decor.getWindowVisibleDisplayFrame(visibleRect);
                int windowTop=decorLocation[1];
                int windowBottom=windowTop+decor.getHeight();
                if(visibleRect.bottom>windowTop&&visibleRect.bottom<windowBottom) {
                    frameGap=windowBottom-visibleRect.bottom;
                }
            }
            int threshold=Math.max(activity.dp(120),bars.bottom+activity.dp(60));
            int margin;
            boolean open;
            if(insetsOpen&&imeFromInsets>0) {
                margin=Math.max(imeFromInsets,frameGap>threshold?frameGap:0);
                open=true;
            } else if(frameGap>threshold) {
                margin=frameGap;
                open=true;
            } else {
                margin=0;
                open=false;
            }
            int safeBottom=Math.max(0,bars.bottom-margin);
            FrameLayout.LayoutParams frame=(FrameLayout.LayoutParams)activity.web.getLayoutParams();
            if(frame.bottomMargin!=margin) {
                frame.bottomMargin=margin;
                activity.web.setLayoutParams(frame);
                if(activity.surface.isInLayout()||activity.web.isInLayout()) {
                    activity.surface.post(() -> {
                        if(!activity.isDestroyed()&&activity.web!=null&&activity.surface!=null) {
                            activity.web.requestLayout();
                            activity.surface.requestLayout();
                        }
                    });
                }
            }
            activity.setSafeInsets(bars.top,bars.right,safeBottom,bars.left,open,margin);
            return margin;
        }
    }

    private void applyInsets() {
        if (!origin.isAppPage(web.getUrl())) return;
        float density=getResources().getDisplayMetrics().density;
        if(!postNativeEvent(NativeHostBridge.event("insets","top",topInset/density,"right",rightInset/density,
                "bottom",bottomInset/density,"left",leftInset/density,"open",imeOpen,"ime",imeHeight/density)))web.evaluateJavascript(insetsScript(),null);
    }
    private String insetsScript() {
        float density=getResources().getDisplayMetrics().density;
        return "(function(){var r=document.documentElement;if(!r)return;r.dataset.pipiAndroid='true';"
                + "r.dataset.pipiAndroidVersion="+JSONObject.quote(BuildConfig.VERSION_NAME)+";"
                + "r.dataset.pipiAndroidVersionCode='"+BuildConfig.VERSION_CODE+"';"
                + "r.dataset.pipiImeResized='"+(Build.VERSION.SDK_INT >= 30 ? "true" : "false")+"';"
                + "r.dataset.pipiKeyboardOpen='"+(imeOpen ? "true" : "false")+"';"
                + "r.dataset.pipiImeHeight='"+Math.round(imeHeight/density)+"';"
                + "r.style.setProperty('--pipi-keyboard-open','"+(imeOpen ? "1" : "0")+"');"
                + "r.style.setProperty('--pipi-ime-height','"+(imeHeight/density)+"px');"
                + "r.style.setProperty('--pipi-system-top','"+(topInset/density)+"px');"
                + "r.style.setProperty('--pipi-system-bottom','"+(bottomInset/density)+"px');"
                + "r.style.setProperty('--pipi-system-left','"+(leftInset/density)+"px');"
                + "r.style.setProperty('--pipi-system-right','"+(rightInset/density)+"px');"
                + "window.dispatchEvent(new Event('pipi:android-insets'));})()";
    }

    private void checkpoint() {
        if (web != null && origin.isAppPage(web.getUrl())) web.evaluateJavascript("window.PipiAndroidPage&&window.PipiAndroidPage.checkpoint()",null);
    }

    private void backStage(String stage,float progress,String edge) {
        postNativeEvent(NativeHostBridge.event("back","stage",stage,"progress",Math.max(0,Math.min(1,progress)),"edge",edge));
    }

    private void commitBack() {
        if (backInFlight) return;
        if (appUpdater.dismiss()) { clearRootBackHint(); return; }
        if (connectionForm != null && connectionForm.isShowing()) { clearRootBackHint(); cancelFirstConnection(); return; }
        if (settingsDialog != null && settingsDialog.isShowing()) { clearRootBackHint(); settingsDialog.dismiss(); return; }
        if (!origin.isAppPage(web.getUrl())) { fallbackBack(); return; }
        backInFlight=true;
        long request=++backRequest;
        handler.postDelayed(backDeadline,5000);
        if(postNativeEvent(NativeHostBridge.event("back","stage","commit","progress",1,"edge",edgeSide,"id",request)))return;
        // Previous bundles lack the negotiation message. Receive their result once via the issued document token.
        String token=assets==null?null:assets.currentDocumentToken();
        if(token==null){finishBack("missing");return;}
        String prompt=JSONObject.quote("pipi-native-back:"+token),prefix=JSONObject.quote(request+":");
        String call="(function(){var p=window.PipiAndroidPage;if(!p||!p.back)return false;"
                +"Promise.resolve().then(function(){return p.back('commit',1,"+JSONObject.quote(edgeSide)+");})"
                +".then(function(v){window.prompt("+prompt+","+prefix+"+(v?'handled':'root'));},"
                +"function(){window.prompt("+prompt+","+prefix+"+'error');});return true;})()";
        web.evaluateJavascript(call,value->{if(!"true".equals(value)&&request==backRequest)finishBack("missing");});
    }

    private void finishBack(String result) {
        if(!backInFlight)return;
        backInFlight=false;handler.removeCallbacks(backDeadline);
        if("root".equals(result))handleRootBack(true);
        else if("missing".equals(result))fallbackBack();
        else if("error".equals(result)){clearRootBackHint();toast("页面返回失败，请稍后再试");}
        else clearRootBackHint();
    }

    private void fallbackBack() {
        if (web.canGoBack()) { clearRootBackHint(); web.goBack(); }
        else handleRootBack(false);
    }

    private void handleRootBack(boolean shouldCheckpoint) {
        if (isBubbleHost()) {
            if (shouldCheckpoint) checkpoint();
            systemBubbleBack();
            return;
        }
        long now = SystemClock.uptimeMillis();
        if (lastRootBackAt > 0 && now - lastRootBackAt <= ROOT_BACK_WINDOW_MS) {
            clearRootBackHint();
            if (shouldCheckpoint) checkpoint();
            moveTaskToBack(true);
            return;
        }
        lastRootBackAt = now;
        showRootBackHint();
    }

    @SuppressWarnings("deprecation")
    private void systemBubbleBack() {
        // Let the OS collapse its embedded task, retaining the bubble and the draft.
        super.onBackPressed();
    }

    private void showRootBackHint() {
        handler.removeCallbacks(hideRootBackHint);
        int targetBottom = bottomInset + dp(78);
        if (rootBackHint == null) {
            TextView pill = new TextView(this);
            pill.setText("再按一次返回桌面");
            pill.setTextSize(14f);
            pill.setTextColor(Color.WHITE);
            pill.setGravity(Gravity.CENTER);
            pill.setPadding(dp(18), dp(10), dp(18), dp(10));
            pill.setBackground(roundedRect(Color.argb(228, 28, 30, 34), 999));
            pill.setElevation(dp(6));
            pill.setClickable(false);
            pill.setFocusable(false);
            pill.setAlpha(0f);
            pill.setVisibility(View.GONE);
            FrameLayout.LayoutParams params = new FrameLayout.LayoutParams(-2, -2, Gravity.BOTTOM | Gravity.CENTER_HORIZONTAL);
            params.bottomMargin = targetBottom;
            surface.addView(pill, params);
            rootBackHint = pill;
        } else {
            FrameLayout.LayoutParams params = (FrameLayout.LayoutParams) rootBackHint.getLayoutParams();
            if (params.bottomMargin != targetBottom) {
                params.bottomMargin = targetBottom;
                rootBackHint.setLayoutParams(params);
            }
        }
        rootBackHint.animate().cancel();
        rootBackHint.setVisibility(View.VISIBLE);
        rootBackHint.bringToFront();
        rootBackHint.animate().alpha(1f).setDuration(150).withEndAction(null).start();
        rootBackHint.announceForAccessibility("再按一次返回桌面");
        handler.postDelayed(hideRootBackHint, ROOT_BACK_WINDOW_MS);
    }

    private void fadeOutRootBackHint() {
        lastRootBackAt = 0;
        if (rootBackHint == null || rootBackHint.getVisibility() != View.VISIBLE) return;
        rootBackHint.animate().cancel();
        rootBackHint.animate().alpha(0f).setDuration(200).withEndAction(() -> {
            if (rootBackHint != null && lastRootBackAt == 0) rootBackHint.setVisibility(View.GONE);
        }).start();
    }

    private void clearRootBackHint() {
        lastRootBackAt = 0;
        handler.removeCallbacks(hideRootBackHint);
        if (rootBackHint != null) {
            rootBackHint.animate().cancel();
            rootBackHint.setAlpha(0f);
            rootBackHint.setVisibility(View.GONE);
        }
    }

    @android.annotation.TargetApi(30)
    private void dismissKeyboardInput() {
        if (web != null && isBubbleHost()) {
            // Embedded tasks may not own the window insets controller. Release the
            // editor as well so an IME cannot immediately reopen over the bubble.
            android.view.inputmethod.InputMethodManager input = getSystemService(android.view.inputmethod.InputMethodManager.class);
            if (input != null) input.hideSoftInputFromWindow(web.getWindowToken(), 0);
            if (origin.isAppPage(web.getUrl())) {
                web.evaluateJavascript("document.activeElement?.blur()", null);
            }
        }
        if (web != null && origin.isAppPage(web.getUrl())) {
            web.evaluateJavascript("(function(){var input=document.querySelector('.moment-comment-bar textarea');"
                    + "if(input&&document.activeElement===input&&window.PipiFeatures&&window.PipiFeatures.closeCommentBar)window.PipiFeatures.closeCommentBar();})()",null);
        }
        android.view.WindowInsetsController controller = getWindow().getInsetsController();
        if (controller != null) controller.hide(WindowInsets.Type.ime());
    }

    private void systemBack() {
        if (Build.VERSION.SDK_INT >= 30 && imeOpen) dismissKeyboardInput();
        else commitBack();
    }

    @Override public void onBackPressed() { systemBack(); }

    @Override public boolean dispatchTouchEvent(MotionEvent event) {
        if (Build.VERSION.SDK_INT >= 33 || !pageReady) return super.dispatchTouchEvent(event);
        float width=surface.getWidth(), x=event.getX(), y=event.getY();
        switch(event.getActionMasked()) {
            case MotionEvent.ACTION_DOWN:
                edgeDownX=x; edgeDownY=y; edgeProgress=0; edgeTracking=false;
                edgePossible=(x<dp(24)||(webCanBack&&x>width-dp(24))) && y>topInset && y<surface.getHeight()-bottomInset;
                edgeSide=x<width/2 ? "left":"right"; break;
            case MotionEvent.ACTION_MOVE:
                if (!edgePossible) break;
                float dx=(edgeSide.equals("left")?x-edgeDownX:edgeDownX-x),dy=Math.abs(y-edgeDownY);
                if (!edgeTracking && dy>dp(16) && dy>Math.abs(dx)) { edgePossible=false; break; }
                if (!edgeTracking && dx>dp(14) && dx>dy*1.2f) {
                    edgeTracking=true; backStage("start",0,edgeSide);
                    MotionEvent cancel=MotionEvent.obtain(event); cancel.setAction(MotionEvent.ACTION_CANCEL);
                    super.dispatchTouchEvent(cancel); cancel.recycle();
                }
                if (edgeTracking) {
                    edgeProgress=Math.max(0,Math.min(1,dx/(width*.7f)));
                    backStage("progress",edgeProgress,edgeSide); return true;
                } break;
            case MotionEvent.ACTION_UP:
            case MotionEvent.ACTION_CANCEL:
                if (edgeTracking) {
                    edgeTracking=false; edgePossible=false;
                    if (event.getActionMasked()==MotionEvent.ACTION_UP && edgeProgress>.28f) commitBack();
                    else backStage("cancel",0,edgeSide);
                    return true;
                }
                edgePossible=false; break;
        }
        return super.dispatchTouchEvent(event);
    }

    @android.annotation.TargetApi(33)
    private static final class Api33Back {
        static Object register(MainActivity activity) {
            android.window.OnBackInvokedCallback callback=activity::systemBack;
            // The focused comment overlay must receive Back before the IME consumes it.
            activity.getOnBackInvokedDispatcher().registerOnBackInvokedCallback(android.window.OnBackInvokedDispatcher.PRIORITY_OVERLAY,callback);
            return callback;
        }
    }
    @android.annotation.TargetApi(25)
    private static final class Api25Shortcuts {
        static void install(MainActivity activity) {
            android.content.pm.ShortcutManager manager=activity.getSystemService(android.content.pm.ShortcutManager.class);
            String label=activity.getString(R.string.server_settings);
            for (android.content.pm.ShortcutInfo shortcut:manager.getDynamicShortcuts()) {
                if (!"server-settings".equals(shortcut.getId())) continue;
                Intent intent=shortcut.getIntent();android.os.PersistableBundle extras=shortcut.getExtras();
                if (label.contentEquals(shortcut.getShortLabel()) && intent != null && SETTINGS_ACTION.equals(intent.getAction())
                        && new android.content.ComponentName(activity,MainActivity.class).equals(intent.getComponent())
                        && extras != null && extras.getInt("pipiVersionCode",0)==BuildConfig.VERSION_CODE) return;
            }
            android.os.PersistableBundle extras=new android.os.PersistableBundle();extras.putInt("pipiVersionCode",BuildConfig.VERSION_CODE);
            android.content.pm.ShortcutInfo settings=new android.content.pm.ShortcutInfo.Builder(activity,"server-settings")
                    .setShortLabel(label).setExtras(extras)
                    .setIcon(android.graphics.drawable.Icon.createWithResource(activity,com.pipiphone.app.R.drawable.ic_settings))
                    .setIntent(new Intent(activity,MainActivity.class).setAction(SETTINGS_ACTION)).build();
            manager.setDynamicShortcuts(java.util.Collections.singletonList(settings));
        }
    }
    @android.annotation.TargetApi(34)
    private static final class Api34Back {
        static Object register(MainActivity activity) {
            android.window.OnBackAnimationCallback callback=new android.window.OnBackAnimationCallback() {
                private boolean keyboardBack;
                @Override public void onBackStarted(android.window.BackEvent event) {
                    keyboardBack = activity.imeOpen;
                    if (keyboardBack) return;
                    activity.edgeSide=event.getSwipeEdge()==android.window.BackEvent.EDGE_RIGHT?"right":"left";
                    activity.backStage("start",event.getProgress(),activity.edgeSide);
                }
                @Override public void onBackProgressed(android.window.BackEvent event) { if (!keyboardBack) activity.backStage("progress",event.getProgress(),activity.edgeSide); }
                @Override public void onBackCancelled() { if (!keyboardBack) activity.backStage("cancel",0,activity.edgeSide); keyboardBack=false; }
                @Override public void onBackInvoked() {
                    if (keyboardBack) { keyboardBack=false; activity.dismissKeyboardInput(); }
                    else activity.systemBack();
                }
            };
            activity.getOnBackInvokedDispatcher().registerOnBackInvokedCallback(android.window.OnBackInvokedDispatcher.PRIORITY_OVERLAY,callback);
            return callback;
        }
    }

    private void addFallbackNotifications(LinearLayout statusCard) {
        notificationsSwitch=new Switch(this); notificationsSwitch.setText("新消息提醒");
        notificationsSwitch.setSwitchMinWidth(dp(50));notificationsSwitch.setMinimumHeight(dp(48));
        notificationsSwitch.setTextSize(15); notificationsSwitch.setTextColor(Color.rgb(24,25,28));
        notificationsSwitch.setTypeface(Typeface.create("sans-serif-medium",Typeface.NORMAL));
        notificationsSwitch.setPadding(0,dp(4),0,dp(6)); notificationsSwitch.setChecked(PhoneNotifications.isEnabled(this));
        notificationsSwitch.setThumbTintList(ColorStateList.valueOf(Color.WHITE));
        notificationsSwitch.setTrackTintList(new ColorStateList(
                new int[][]{new int[]{android.R.attr.state_checked},new int[]{}},
                new int[]{Color.rgb(7,193,96),Color.rgb(229,229,229)}));
        statusCard.addView(notificationsSwitch,new LinearLayout.LayoutParams(-1,-2));
        TextView notificationInfo=text("离开 App 也能收到提醒。有时会晚一点。",12.5f);
        notificationInfo.setTextColor(Color.rgb(122,130,142)); notificationInfo.setPadding(0,dp(2),0,dp(4));
        statusCard.addView(notificationInfo);
        notificationStatus=text(PhoneNotifications.status(this),12.5f);
        notificationStatus.setTextColor(Color.rgb(74,84,96)); notificationStatus.setPadding(0,dp(2),0,dp(4));
        statusCard.addView(notificationStatus);
        notificationsSwitch.setOnCheckedChangeListener((button,checked)->{
            if(changingNotificationSwitch)return;
            PhoneNotifications.rememberPreference(this,checked);
            if(checked) enableOrRequestNotifications(true);
            else PhoneNotifications.setEnabled(this,false);
            updateSettingsStatus();
        });
    }

    private void showSettings() {
        if (connectionForm != null && connectionForm.isShowing()) return;
        if (initialConnect) { showFirstConnection(origin, true); return; }
        if (settingsDialog != null && settingsDialog.isShowing()) return;
        if (AppMode.isLocal(this)) { connectFromLocal(); return; }
        LinearLayout form=new LinearLayout(this); form.setOrientation(LinearLayout.VERTICAL); form.setPadding(dp(22),dp(16),dp(22),dp(10));
        boolean moon=NativeDialogStyle.isMoon(this);
        TextView label=new TextView(this); label.setText("服务器地址"); label.setTextSize(14.5f); label.setTextColor(Color.rgb(24,25,28));
        label.setTypeface(Typeface.create("sans-serif-medium",Typeface.NORMAL)); form.addView(label);
        EditText address=new EditText(this); address.setSingleLine(true); address.setInputType(InputType.TYPE_CLASS_TEXT|InputType.TYPE_TEXT_VARIATION_URI);
        address.setHint("粘贴屁屁机的网址");
        address.setText(origin.value);
        address.setTextSize(16); address.setTextColor(Color.rgb(25,25,25)); address.setHintTextColor(Color.rgb(148,156,168));
        address.setMinimumHeight(dp(48)); address.setPadding(dp(14),dp(12),dp(14),dp(12));
        address.setBackground(settingsInputBackground());
        address.setSelectAllOnFocus(true);
        LinearLayout.LayoutParams addrParams=new LinearLayout.LayoutParams(-1,-2); addrParams.topMargin=dp(8);
        form.addView(address,addrParams);
        TextView addrHint=text("填写这部屁屁机的网址。聊天记录和设置保存在服务器上。",12.5f);
        addrHint.setTextColor(moon ? NativeDialogStyle.MOON_MUTED : Color.rgb(122,130,142));
        form.addView(addrHint);
        Button pair=styledButton("优先在本机聊天",Color.rgb(42,48,58),Color.rgb(238,242,247));
        LinearLayout.LayoutParams pairParams=new LinearLayout.LayoutParams(-1,-2);pairParams.topMargin=dp(10);
        form.addView(pair,pairParams);
        pair.setOnClickListener(view -> {
            if (!origin.value.equals(address.getText().toString().trim())) { address.setError("请先确认并登录要使用的服务器");return; }
            confirmPhoneChat(pair);
        });
        Button switchLocal=styledButton("切换到本机单机模式",Color.rgb(42,48,58),Color.rgb(238,242,247));
        LinearLayout.LayoutParams switchLocalParams=new LinearLayout.LayoutParams(-1,-2);switchLocalParams.topMargin=dp(10);
        form.addView(switchLocal,switchLocalParams);
        switchLocal.setOnClickListener(view->confirmSwitchToLocal());

        LinearLayout statusCard=new LinearLayout(this); statusCard.setOrientation(LinearLayout.VERTICAL);
        statusCard.setPadding(dp(14),dp(12),dp(14),dp(12));
        GradientDrawable statusBg=roundedRect(moon ? Color.rgb(236,238,225) : Color.rgb(245,247,250),14);
        statusBg.setStroke(dp(1),moon ? Color.rgb(213,218,199) : Color.rgb(232,237,243));
        statusCard.setBackground(statusBg);
        LinearLayout.LayoutParams cardParams=new LinearLayout.LayoutParams(-1,-2); cardParams.topMargin=dp(12);
        form.addView(statusCard,cardParams);

        notificationsSwitch = null;
        notificationStatus = null;
        if (!hasNotificationPage()) addFallbackNotifications(statusCard);
        FcmTransport.addSettings(this,statusCard);
        resourceStatus=text(bundleStatus,12.5f); resourceStatus.setTextColor(moon ? NativeDialogStyle.MOON_MUTED : Color.rgb(102,112,126)); resourceStatus.setPadding(0,dp(2),0,dp(2));
        statusCard.addView(resourceStatus);
        mediaStatus=text("本机媒体缓存：正在统计",12.5f);mediaStatus.setTextColor(moon ? NativeDialogStyle.MOON_MUTED : Color.rgb(102,112,126));statusCard.addView(mediaStatus);
        Button clearMedia=styledButton("清理媒体缓存",NativeDialogStyle.TEXT,NativeDialogStyle.SECONDARY);
        LinearLayout.LayoutParams clearMediaParams=new LinearLayout.LayoutParams(-1,-2); clearMediaParams.topMargin=dp(8);
        statusCard.addView(clearMedia,clearMediaParams);
        clearMedia.setOnClickListener(button -> {
            AlertDialog confirm=new AlertDialog.Builder(this).setTitle("清理本机媒体缓存？")
                .setMessage("已缓存的图片和语音下次需要联网读取。聊天文字和草稿会保留。")
                .setNegativeButton("取消",null).setPositiveButton("清理",(dialog,which)->{
                    clearMedia.setEnabled(false);clearMedia.setText("正在清理…");
                    web.clearCache(true);
                    mediaCache.clear(false,error -> handler.post(() -> {
                        if (isDestroyed()) return;
                        clearMedia.setEnabled(true);clearMedia.setText("清理媒体缓存");updateSettingsStatus();
                        toast(error == null ? "已清理本机媒体缓存，文字草稿保留" : "媒体缓存清理失败，请重试");
                    }));
                }).create();
            confirm.setOnShowListener(ignored->NativeDialogStyle.decorate(confirm));
            confirm.show();
        });

        ScrollView scroll=new ScrollView(this); scroll.addView(form);
        AlertDialog.Builder builder=new AlertDialog.Builder(this).setTitle("服务器连接").setView(scroll)
                .setPositiveButton("保存连接",null).setNegativeButton("返回",null);
        settingsDialog=builder.create(); settingsDialog.setCanceledOnTouchOutside(true);
        settingsDialog.setOnDismissListener(dialog->handler.removeCallbacks(refreshSettings));
        settingsDialog.setOnShowListener(dialog->{
            NativeDialogStyle.decorate(settingsDialog);
            Button positive=settingsDialog.getButton(AlertDialog.BUTTON_POSITIVE);
            handler.removeCallbacks(refreshSettings);handler.post(refreshSettings);
            positive.setOnClickListener(view->{
            final TrustedOrigin next;
            try { next=TrustedOrigin.fromInput(address.getText().toString()); }
            catch(IllegalArgumentException invalid) {address.setError(invalid.getMessage());return;}
            if(!origin.value.equals(next.value)) {
                AlertDialog confirmDialog=new AlertDialog.Builder(this).setTitle("更换服务器？")
                        .setMessage("新服务器登录成功后，会清除这台设备保存的聊天副本和文字草稿，原服务器上的资料保留。登录失败或取消时，继续使用原连接。")
                        .setNegativeButton("取消",null).setPositiveButton("更换服务器",(confirm,which)->{settingsDialog.dismiss();showFirstConnection(next,false);}).create();
                confirmDialog.setOnShowListener(ignored->NativeDialogStyle.decorate(confirmDialog));
                confirmDialog.show();
            } else {
                settingsDialog.dismiss();
                if(!pageReady)connect(null);
            }
            });
        });
        settingsDialog.show();
    }

    private void showFirstConnection(TrustedOrigin suggested, boolean first) {
        if (connectionForm != null && connectionForm.isShowing()) return;
        boolean fromChooser = AppMode.current(this) == AppMode.Value.UNSET;
        boolean hasSavedServer = !prefs.getString("server_origin", "").isEmpty();
        String address = (first && !TrustedOrigin.isEmulator())
                || (AppMode.isLocal(this) && !hasSavedServer) ? "" : suggested.value;
        boolean local = AppMode.isLocal(this);
        boolean paired = local && CompanionProfile.enabled(this);
        boolean offerNotifications = first || !hasNotificationPage();
        connectionForm = new FirstConnectionForm(this,address,PhoneNotifications.preference(this),
                offerNotifications, local, paired,(first && !fromChooser)?"退出":"返回",new FirstConnectionForm.Listener() {
            @Override public void submit(TrustedOrigin address, String password, boolean notifications) {
                loginConnection(address,password,notifications);
            }
            @Override public void cancel() { cancelFirstConnection(); }
            @Override public void switchToStandalone() { if (CompanionProfile.enabled(MainActivity.this)) confirmSwitchToLocal(); }
        });
        connectionForm.show();
        if (paired) {
            FirstConnectionForm target = connectionForm;
            String localOrigin = origin.value;
            runWork(() -> {
                String status;
                try { status = CompanionProfile.status(localOrigin); }
                catch (Exception e) { status = "暂时无法核对同步状态。"; }
                String result = status;
                handler.post(() -> { if (target == connectionForm) target.setSyncStatus(result); });
            }, () -> { if (target == connectionForm) target.setSyncStatus("暂时无法核对同步状态。"); });
        }
    }

    private void cancelFirstConnection() {
        if(connectionForm!=null&&connectionForm.isCleanupInProgress())return;
        if(serverSwitchCleanup!=null){serverSwitchCleanup.cancel();serverSwitchCleanup=null;}
        loginGeneration++;
        if (connectionForm != null) { connectionForm.dismiss(); connectionForm = null; }
        if (AppMode.current(this) == AppMode.Value.UNSET) showFirstLaunchMode();
        else if (initialConnect) finish();
    }

    private void loginConnection(TrustedOrigin next,String password,boolean notifications) {
        final FirstConnectionForm form = connectionForm;
        if (AppMode.isLocal(this)) ModeSessionCookies.saveLocalSession(this, origin.value);
        final int generation = ++loginGeneration;
        form.setBusy(true);
        attemptLogin(form,generation,next,password,notifications,true);
    }

    private void attemptLogin(FirstConnectionForm form,int generation,TrustedOrigin next,String password,
                              boolean notifications,boolean firstAttempt) {
        runWork(() -> {
            try {
                ServerLogin.Session session = ServerLogin.login(next,password);
                handler.post(() -> {
                    if (!currentLogin(form,generation)) return;
                    CookieManager cookies = CookieManager.getInstance();
                    if (origin.value.equals(next.value)) revokeMediaSession();
                    cookies.setCookie(next.value + "/",session.setCookie,accepted -> {
                        if (!currentLogin(form,generation)) return;
                        if (!accepted || !session.installed(cookies.getCookie(next.value + "/"))) {
                            form.setBusy(false); form.showError("form","登录信息没有保存成功，请再试一次。"); return;
                        }
                        cookies.flush();
                        Runnable commit = () -> {
                            if (currentLogin(form,generation)) finishLoginConnection(next,notifications);
                        };
                        if (!AppMode.isLocal(MainActivity.this) && !origin.value.equals(next.value) && prefs.contains("server_origin")) {
                            clearBeforeServerSwitch(form,generation,commit);
                        } else commit.run();
                    });
                });
            } catch (ServerLogin.Failure error) {
                handler.post(() -> {
                    if (!currentLogin(form,generation)) return;
                    if (firstAttempt && error.retryBeforeWrite && !paused) {
                        handler.postDelayed(() -> {
                            if (!currentLogin(form,generation)) return;
                            if (paused) {
                                form.setBusy(false); form.showError(error.field,error.getMessage());
                            } else attemptLogin(form,generation,next,password,notifications,false);
                        },500);
                        return;
                    }
                    form.setBusy(false); form.showError(error.field,error.getMessage());
                });
            }
        },()->{form.setBusy(false);form.showError("form","连接任务较多，请稍后登录");});
    }

    private void clearBeforeServerSwitch(FirstConnectionForm form,int generation,Runnable commit) {
        if(serverSwitchCleanup!=null)serverSwitchCleanup.cancel();
        form.setCleanupInProgress(true);
        WebView previous=origin.isAppPage(web.getUrl())?web:null;
        serverSwitchCleanup=new ServerSwitchCleanup(this,handler,previous,origin.value,generation,new ServerSwitchCleanup.Host(){
            @Override public boolean current(){return currentLogin(form,generation);}
            @Override public void offline(){
                // Close the old document's IDB connections/sessionStorage and stop its late writers.
                connectionGeneration++;documentGeneration++;pageReady=false;
                closeSessionPort();revokeMediaSession();assets=null;nativeRecordingToken=null;
                voiceCapture.cancel();pendingRecordings.clear();blobDownloads.cancel();
                if(fileCallback!=null){fileCallback.onReceiveValue(null);fileCallback=null;}
                if(recordingRequest!=null){recordingRequest.deny();recordingRequest=null;}
                WebView old=web;old.stopLoading();old.setWebViewClient(null);old.setWebChromeClient(null);
                surface.removeView(old);old.destroy();surface.removeView(connectionLine);
                createWebView();surface.requestApplyInsets();
            }
            @Override public void completed(boolean success){
                serverSwitchCleanup=null;form.setCleanupInProgress(false);
                if(success)commit.run();else{
                    form.setBusy(false);
                    form.showError("form","上一个服务器的本机记录尚未清理完成。请重试；未清理完成前不会切换服务器。");
                }
            }
        });
        serverSwitchCleanup.start();
    }

    private boolean currentLogin(FirstConnectionForm form,int generation) {
        return !isDestroyed() && !isFinishing() && connectionForm == form && form.isShowing() && generation == loginGeneration;
    }

    private void finishLoginConnection(TrustedOrigin next,boolean notifications) {
        boolean wasLocal=AppMode.isLocal(this);
        String previousServer=prefs.getString("server_origin","");
        boolean changed = !origin.value.equals(next.value);
        boolean serverChanged = !previousServer.isEmpty() && !previousServer.equals(next.value);
        if (changed && !wasLocal) {
            revokeMediaSession();
            blobDownloads.cancel(); PhoneNotifications.onServerChanged(this); clearPendingNotification();
            prefs.edit().remove("verified_origin").remove("verified_bundle").apply();
        } else if (wasLocal && serverChanged) {
            mediaCache.clear(true);
            blobDownloads.cancel(); PhoneNotifications.onServerChanged(this); clearPendingNotification();
            prefs.edit().remove("media_origin").remove("media_scope").remove("media_cookie_digest")
                    .remove("media_snapshot_scope").remove("media_snapshot_at")
                    .remove("verified_origin").remove("verified_bundle").apply();
        }
        prefs.edit().putString("server_origin",next.value).apply();
        AppMode.setServer(this);
        if (wasLocal) {
            PhoneNotifications.onServerChanged(this); clearPendingNotification();
            localStartGeneration++;localStartPending=false;needsLocalSessionRestore=false;removeLocalStartup();
            LocalNodeServer.stop(getApplicationContext());
            resetDocumentForModeSwitch();
            origin=next;
            mediaScope="";mediaCookieDigest="";mediaNetworkReady=false;mediaGeneration++;
            restoreMediaSession();
        }
        origin = next; initialConnect = false;
        PhoneNotifications.rememberPreference(this,notifications);
        if (!notifications) PhoneNotifications.setEnabled(this,false);
        // A mode change should not unexpectedly open the system permission prompt.
        notificationsAfterLogin = notifications && (connectionForm.offersNotifications() || PhoneNotifications.canNotify(this));
        if (settingsDialog != null) settingsDialog.dismiss();
        connectionForm.dismiss(); connectionForm = null;
        web.stopLoading(); web.clearHistory(); connect(null,true);
    }

    private void enableLoginNotifications() {
        if (!notificationsAfterLogin || paused || !pageReady || errorPanel != null || !origin.isAppPage(web.getUrl())
                || assets == null || !assets.allowsBusiness()) return;
        notificationsAfterLogin = false;
        enableOrRequestNotifications(false);
    }

    boolean toggleNotificationsFromPage(boolean enabled) {
        PhoneNotifications.rememberPreference(this, enabled);
        if (enabled) enableOrRequestNotifications(true);
        else PhoneNotifications.setEnabled(this, false);
        updateSettingsStatus();
        return PhoneNotifications.isEnabled(this);
    }

    private void enableOrRequestNotifications(boolean userInitiated) {
        if (!userInitiated) {
            if (origin == null || PhoneNotifications.sessionCookie(this, origin.value) == null) return;
            if (Build.VERSION.SDK_INT < 33 && !PhoneNotifications.canNotify(this)) return;
        }
        if (Build.VERSION.SDK_INT >= 33 && checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED) {
            if (notificationPermissionOrigin != null) return;
            notificationPermissionOrigin = origin.value;
            requestPermissions(new String[]{Manifest.permission.POST_NOTIFICATIONS},NOTIFICATIONS);
        } else {
            if (!userInitiated && !PhoneNotifications.canNotify(this)) return;
            PhoneNotifications.setEnabled(this,true);
            requestNotificationCursor();
        }
        updateSettingsStatus();
    }

    private void syncNotificationSwitch(boolean enabled) {
        if(notificationsSwitch==null)return;
        changingNotificationSwitch=true;notificationsSwitch.setChecked(enabled);changingNotificationSwitch=false;
    }

    private String handleMediaHost(JSONObject command) {
        String action=command.optString("action");
        if(!"media-cache-info".equals(action)&&!"media-cache-clear".equals(action))return null;
        if(mediaCache==null || AppMode.isLocal(this))return "denied";
        if("media-cache-info".equals(action)){
            postNativeEvent(NativeHostBridge.event("media-cache","bytes",mediaCache.size(),"limit",MediaDiskCache.MAX_BYTES));return "ok";
        }
        final int generation=connectionGeneration,document=documentGeneration;
        final String scope=mediaScope;final WebView page=web;
        mediaCache.clear(false,failure->handler.post(()->{
            if(isDestroyed()||generation!=connectionGeneration||document!=documentGeneration||page!=web||!scope.equals(mediaScope))return;
            if(failure==null)web.clearCache(true);
            updateSettingsStatus();
            postNativeEvent(NativeHostBridge.event("media-cache","bytes",mediaCache.size(),"limit",MediaDiskCache.MAX_BYTES,"error",failure==null?"":"清理本机缓存失败，请重试"));
        }));
        return "ok";
    }

    private void updateSettingsStatus() {
        if(mediaStatus!=null)mediaStatus.setText("本机媒体缓存："+MediaDiskCache.formatSize(mediaCache.size())+" / "+MediaDiskCache.formatSize(MediaDiskCache.MAX_BYTES));
        String currentStatus=PhoneNotifications.status(this);
        if(notificationStatus!=null&&!notificationStatus.getText().toString().equals(currentStatus))notificationStatus.setText(currentStatus);
        if(resourceStatus!=null&&!resourceStatus.getText().toString().equals(bundleStatus))resourceStatus.setText(bundleStatus);
        syncNotificationSwitch(PhoneNotifications.isEnabled(this));
    }

    private void takeIntent(Intent intent) {
        if(intent==null)return;
        if(!FcmTransport.acceptIntent(this,intent))return;
        if(SETTINGS_ACTION.equals(intent.getAction())) handler.post(this::showSettings);
        if(notificationTargetsCurrentSession(intent)) {
            pendingRoleId=intent.getStringExtra("roleId"); pendingNotificationIntent=new Intent(intent);
            if (isBubbleHost()) {
                bubbleRoleId = pendingRoleId;
                if (!paused) PhoneNotifications.setBubbleVisible(this, bubbleRoleId, true);
            }
        }
    }

    private boolean notificationTargetsCurrentSession(Intent intent) {
        if(intent==null||!FcmTransport.acceptIntent(this,intent))return false;
        String role=intent.getStringExtra("roleId");
        String notifOrigin=intent.getStringExtra("notificationOrigin");
        boolean originMatches=origin.value.equals(notifOrigin)
                || (AppMode.isLocal(this) && PhoneNotifications.LOCAL_ORIGIN_KEY.equals(notifOrigin));
        return role!=null&&!role.isEmpty()&&role.length()<=200&&originMatches
                &&(intent.hasExtra("appSessionScope")||PhoneNotifications.acceptIntent(this,intent));
    }

    private void clearPendingNotification() { pendingRoleId=null;pendingNotificationIntent=null; }

    private void openPendingChat() {
        if(paused||pendingRoleId==null||!pageReady||!origin.isAppPage(web.getUrl())||assets==null||!assets.allowsBusiness())return;
        Intent candidate=pendingNotificationIntent;
        if(!notificationTargetsCurrentSession(candidate)){clearPendingNotification();return;}
        if(!candidate.hasExtra("appSessionScope")) {
            // Do not hand a compatible notification to the page's cross-login
            // pending-chat queue. Wait for this session's boot, then recheck.
            web.evaluateJavascript("(function(){var view=document.getElementById('view');if(view&&view.getAttribute('data-route')==='auth')return 'auth';return window.Pipi&&window.Pipi.getState&&window.Pipi.getState()||view&&view.getAttribute('data-route')==='android-offline'?'ready':'wait';})()",result->{
                if(isDestroyed()||pendingNotificationIntent!=candidate)return;
                if("\"ready\"".equals(result)) dispatchPendingNotification(candidate);
                else if("\"auth\"".equals(result)) clearPendingNotification();
                else if(!paused) handler.postDelayed(this::openPendingChat,100);
            });
            return;
        }
        dispatchPendingNotification(candidate);
    }

    private void dispatchPendingNotification(Intent candidate) {
        if(pendingNotificationIntent!=candidate||!notificationTargetsCurrentSession(candidate)){clearPendingNotification();return;}
        String role=pendingRoleId;clearPendingNotification();
        String open="window.PipiAndroidPage&&window.PipiAndroidPage.openChat("+JSONObject.quote(role)+")";
        if(!candidate.hasExtra("appSessionScope")) open="(function(){var view=document.getElementById('view');if(!(window.Pipi&&window.Pipi.getState&&window.Pipi.getState())&&!(view&&view.getAttribute('data-route')==='android-offline'))return false;return "+open+";})()";
        web.evaluateJavascript(open,null);
    }

    @Override public void onNewIntent(Intent intent) { super.onNewIntent(intent);clearRootBackHint();setIntent(intent);takeIntent(intent);openPendingChat(); }
    @Override public void onWindowFocusChanged(boolean hasFocus) {
        super.onWindowFocusChanged(hasFocus);
        if(hasFocus&&surface!=null)surface.requestApplyInsets();
    }
    private boolean closeExpiredBubble() {
        if (!isBubbleHost()) return false;
        if (isFinishing() || isDestroyed()) return true;
        if (notificationTargetsCurrentSession(getIntent())) return false;
        clearPendingNotification();
        finishAndRemoveTask();
        return true;
    }

    protected boolean isBubbleHost() { return false; }

    private void setNotificationVisibility(boolean resumed) {
        if (isBubbleHost()) {
            PhoneNotifications.setBubbleVisible(this, bubbleRoleId,
                    resumed && notificationTargetsCurrentSession(getIntent()));
        } else {
            PhoneNotifications.setVisible(this, resumed);
            FcmTransport.setVisible(this, resumed);
        }
    }

    @Override protected void onResume() {
        super.onResume();
        if (closeExpiredBubble()) return;
        LocalNodeServer.setForeground(true);paused=false;clearRootBackHint();appUpdater.setVisible(true);
        if (pendingRendererRecreate || web == null) {
            pendingRendererRecreate = false;
            createWebView();
            surface.requestApplyInsets();
            if (AppMode.isLocal(this)) { if (!localStartPending) startLocalNode(false); }
            else connect(null);
            applyStatusBarAppearance();
            if(voicePlayer!=null)voicePlayer.onForeground();
            setNotificationVisibility(true);
            return;
        }
        if (AppMode.isLocal(this) && !localStartPending) startLocalNode(false);
        web.onResume();
        if (entryRetry!=null) {
            handler.removeCallbacks(entryRetry);
            handler.post(entryRetry);
        } else if (errorPanel!=null && !AppMode.isLocal(this) && hasUsableNetwork()) {
            connect(null);
        } else if (pageReady && errorPanel==null && !AppMode.isLocal(this) && origin.isAppPage(web.getUrl())) {
            if (!postNativeEvent(NativeHostBridge.event("resume"))) {
                web.evaluateJavascript("window.dispatchEvent(new CustomEvent('pipi:native-resume'))", null);
            }
            if (!mediaNetworkReady && !pendingMediaScope.isEmpty() && assets != null && assets.allowsBusiness()) {
                verifyMediaSession(pendingMediaScope);
            }
        }
        if(surface!=null)surface.requestApplyInsets();
        applyStatusBarAppearance();
        if(voicePlayer!=null)voicePlayer.onForeground();
        setNotificationVisibility(true);
        if (!AppMode.isLocal(this) && assets != null && assets.beginReverification()) verifyCompatibility(assets,origin,connectionGeneration,false,false);
        openPendingChat();enableLoginNotifications();
        if (pageReady && origin.isAppPage(web.getUrl()) && assets != null && assets.allowsBusiness()) { PhoneNotifications.resumeAfterLogin(this); updateSettingsStatus(); }
    }
    @Override protected void onPause() {
        if (entryRetry!=null) handler.removeCallbacks(entryRetry);
        LocalNodeServer.setForeground(false);
        clearRootBackHint();
        pendingFeedConnected=false;
        handler.removeCallbacks(expireForegroundFeed);
        recordGestureDeadline = 0;
        recordTouchDown = microphonePermissionOnRelease = false;
        voiceCapture.cancel();
        if(voicePlayer!=null)voicePlayer.onBackground(screenLockedForVoice());
        paused=true;appUpdater.setVisible(false);
        if(web!=null&&origin.isAppPage(web.getUrl())) {
            web.evaluateJavascript("window.PipiAndroidPage&&window.PipiAndroidPage.checkpoint()",null);
            if (!AppMode.isLocal(this)) {
                web.evaluateJavascript("window.PipiChatNotice&&window.PipiChatNotice.reportVisibility(true)",null);
            }
        }
        if (AppMode.isLocal(this)) {
            if (origin != null) ModeSessionCookies.saveLocalSession(this, origin.value);
            LocalNodeServer.checkpoint(getApplicationContext());
        }
        if(web!=null)web.onPause();
        runWork(CookieManager.getInstance()::flush, () -> {});
        setNotificationVisibility(false);super.onPause();
    }
    private boolean hasUsableNetwork() {
        if (Build.VERSION.SDK_INT < 23 || connectivityManager == null) return true;
        try {
            Network active = connectivityManager.getActiveNetwork();
            if (active == null) return false;
            NetworkCapabilities caps = connectivityManager.getNetworkCapabilities(active);
            if (caps == null) return false;
            if (origin != null && origin.isPrivateHost()) {
                return caps.hasCapability(NetworkCapabilities.NET_CAPABILITY_INTERNET)
                        || caps.hasTransport(NetworkCapabilities.TRANSPORT_WIFI)
                        || caps.hasTransport(NetworkCapabilities.TRANSPORT_ETHERNET);
            }
            return caps.hasCapability(NetworkCapabilities.NET_CAPABILITY_INTERNET)
                    && !caps.hasCapability(NetworkCapabilities.NET_CAPABILITY_CAPTIVE_PORTAL);
        } catch (RuntimeException error) {
            return true;
        }
    }

    private void handleForegroundNetwork(Network network, NetworkCapabilities caps) {
        if (isDestroyed() || paused || AppMode.isLocal(this) || origin == null || network == null) return;
        boolean usable = caps != null && (origin.isPrivateHost()
                ? (caps.hasCapability(NetworkCapabilities.NET_CAPABILITY_INTERNET)
                    || caps.hasTransport(NetworkCapabilities.TRANSPORT_WIFI)
                    || caps.hasTransport(NetworkCapabilities.TRANSPORT_ETHERNET))
                : (caps.hasCapability(NetworkCapabilities.NET_CAPABILITY_INTERNET)
                    && !caps.hasCapability(NetworkCapabilities.NET_CAPABILITY_CAPTIVE_PORTAL)));
        if (!usable) return;
        boolean networkChanged = !network.equals(latestActiveNetwork);
        latestActiveNetwork = network;
        if (!networkChanged && errorPanel == null && mediaNetworkReady) return;
        long now = SystemClock.elapsedRealtime();
        if (now - lastNetworkWakeAt < 1500 && errorPanel == null && mediaNetworkReady) return;
        lastNetworkWakeAt = now;
        if (errorPanel != null && entryRetry == null) {
            connect(null);
            return;
        }
        if (web != null && pageReady && origin.isAppPage(web.getUrl())) {
            if (!postNativeEvent(NativeHostBridge.event("network-change"))) {
                web.evaluateJavascript("window.dispatchEvent(new CustomEvent('pipi:native-resume',{detail:{reason:'network-change'}}))", null);
            }
            if (!mediaNetworkReady && !pendingMediaScope.isEmpty() && assets != null && assets.allowsBusiness()) {
                verifyMediaSession(pendingMediaScope);
            }
            if (assets != null && assets.beginReverification()) {
                verifyCompatibility(assets, origin, connectionGeneration, false, false);
            }
        }
    }

    @Override protected void onStart() {
        super.onStart();
        if (connectivityManager == null) connectivityManager = getSystemService(ConnectivityManager.class);
        if (connectivityManager == null || activeNetworkCallback != null) return;
        if (Build.VERSION.SDK_INT >= 23) {
            try { latestActiveNetwork = connectivityManager.getActiveNetwork(); }
            catch (RuntimeException ignored) {}
        }
        ConnectivityManager.NetworkCallback callback = new ConnectivityManager.NetworkCallback() {
            @Override public void onAvailable(Network network) {
                handler.post(() -> {
                    if (isDestroyed() || connectivityManager == null) return;
                    NetworkCapabilities caps = null;
                    try { caps = connectivityManager.getNetworkCapabilities(network); }
                    catch (RuntimeException ignored) {}
                    handleForegroundNetwork(network, caps);
                });
            }
            @Override public void onCapabilitiesChanged(Network network, NetworkCapabilities caps) {
                handler.post(() -> handleForegroundNetwork(network, caps));
            }
            @Override public void onLost(Network network) {
                handler.post(() -> {
                    if (network != null && network.equals(latestActiveNetwork)) latestActiveNetwork = null;
                });
            }
        };
        try {
            if (Build.VERSION.SDK_INT >= 24) connectivityManager.registerDefaultNetworkCallback(callback);
            else connectivityManager.registerNetworkCallback(new NetworkRequest.Builder().addCapability(NetworkCapabilities.NET_CAPABILITY_INTERNET).build(), callback);
            activeNetworkCallback = callback;
        } catch (RuntimeException error) {
            android.util.Log.w("PipiPhone", "前台网络监听不可用，保留现有重连策略", error);
        }
    }

    @Override protected void onStop() {
        if (connectivityManager != null && activeNetworkCallback != null) {
            try { connectivityManager.unregisterNetworkCallback(activeNetworkCallback); }
            catch (RuntimeException ignored) {}
            finally { activeNetworkCallback = null; }
        }
        if (AppMode.isLocal(this)) {
            if (origin != null) ModeSessionCookies.saveLocalSession(this, origin.value);
            LocalNodeServer.checkpoint(getApplicationContext());
        }
        super.onStop();
    }
    @Override protected void onSaveInstanceState(Bundle out) {
        savePhotoState(out);
        appUpdater.save(out);checkpoint();
        if (web != null) {
            Bundle history=new Bundle();web.saveState(history);out.putBundle("web_state",history);
        }
        out.putString("server_origin",origin.value);super.onSaveInstanceState(out);
    }
    @Override public void onConfigurationChanged(Configuration config) {super.onConfigurationChanged(config);configureWindow();surface.requestApplyInsets();}
    @Override public boolean onKeyUp(int key,KeyEvent event) {if(key==KeyEvent.KEYCODE_MENU){showSettings();return true;}return super.onKeyUp(key,event);}
    @Override public void onTrimMemory(int level) {
        super.onTrimMemory(level);
        if (level == TRIM_MEMORY_RUNNING_LOW || level == TRIM_MEMORY_RUNNING_CRITICAL || level >= TRIM_MEMORY_BACKGROUND) {
            // Release RAM-only caches under genuine memory pressure (never on TRIM_MEMORY_UI_HIDDEN app switches).
            if (!isDestroyed() && web != null) web.clearCache(false);
            if (AppMode.isLocal(this)) LocalNodeServer.trimMemory(this);
            if (level == TRIM_MEMORY_RUNNING_CRITICAL || level >= TRIM_MEMORY_MODERATE) {
                AssetBundle.trimMemory();
            }
        }
    }
    @Override protected void onDestroy() {
        if (bubbleSessionListener != null) {
            PhoneNotifications.prefs(this).unregisterOnSharedPreferenceChangeListener(bubbleSessionListener);
        }
        if (isBubbleHost()) PhoneNotifications.setBubbleVisible(this, bubbleRoleId, false);
        cancelEntryRetry();
        discardCameraOutput(takeCameraOutput());
        if (imeLayoutListener != null) {
            View decor = getWindow() != null ? getWindow().getDecorView() : null;
            if (decor != null && decor.getViewTreeObserver().isAlive()) {
                decor.getViewTreeObserver().removeOnGlobalLayoutListener(imeLayoutListener);
            }
            imeLayoutListener = null;
        }
        clearRootBackHint();
        if(serverSwitchCleanup!=null)serverSwitchCleanup.cancel();
        closeSessionPort();
        voiceCapture.cancel();
        if(voicePlayer!=null)voicePlayer.close();
        pendingRecordings.clear();
        appUpdater.close();
        connectionGeneration++;loginGeneration++;mediaGeneration++;blobDownloads.cancel();network.shutdown();downloads.shutdown();mediaCache.close();mediaCleanup.shutdown();handler.removeCallbacksAndMessages(null);
        if(connectionForm!=null)connectionForm.dismiss();
        if(settingsDialog!=null)settingsDialog.dismiss();
        if(fileCallback!=null)fileCallback.onReceiveValue(null);
        if(recordingRequest!=null)recordingRequest.deny();
        if(Build.VERSION.SDK_INT>=33 && systemBackCallback!=null)
            getOnBackInvokedDispatcher().unregisterOnBackInvokedCallback((android.window.OnBackInvokedCallback)systemBackCallback);
        if (web != null) {
            surface.removeView(web);
            web.destroy();
        }
        super.onDestroy();
    }

    @Override public void onRequestPermissionsResult(int request,String[] permissions,int[] grants) {
        super.onRequestPermissionsResult(request,permissions,grants);
        boolean allowed=grants.length>0&&grants[0]==PackageManager.PERMISSION_GRANTED;
        if(request==NATIVE_MICROPHONE) {
            if (allowed) {
                toast("麦克风已开启，可以按住说话了");
            } else if (!shouldShowRequestPermissionRationale(Manifest.permission.RECORD_AUDIO)) {
                AlertDialog permDialog = new AlertDialog.Builder(this)
                        .setTitle("需要开启麦克风权限")
                        .setMessage("系统已记住拒绝麦克风权限。请前往应用设置中允许「麦克风」权限后，再回来按住说话。")
                        .setNegativeButton("取消", null)
                        .setPositiveButton("去设置", (d, w) -> {
                            Intent intent = new Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS,
                                    Uri.parse("package:" + getPackageName()));
                            try { startActivity(intent); } catch (ActivityNotFoundException ignored) {}
                        }).create();
                permDialog.setOnShowListener(ignored->NativeDialogStyle.decorate(permDialog));
                permDialog.show();
            } else {
                toast("麦克风未开启，可在系统应用设置中允许录音");
            }
        } else if(request==MICROPHONE && recordingRequest!=null) {
            if(allowed && web != null && origin.isAppPage(web.getUrl()) && origin.owns(recordingRequest.getOrigin())) recordingRequest.grant(new String[]{PermissionRequest.RESOURCE_AUDIO_CAPTURE});
            else {recordingRequest.deny();toast("录音权限未开启，可在系统应用设置中允许麦克风");}
            recordingRequest=null;
        } else if(request==NOTIFICATIONS) {
            boolean sameServer=origin!=null&&origin.value.equals(notificationPermissionOrigin);
            notificationPermissionOrigin=null;
            if(allowed&&sameServer&&PhoneNotifications.preference(this)){PhoneNotifications.setEnabled(this,true);requestNotificationCursor();}
            else if(!allowed&&sameServer){PhoneNotifications.rememberPreference(this,false);toast("新消息提醒还没开启，可在「设置 → 消息提醒」中开启。");}
            updateSettingsStatus();
            if(sameServer&&pageReady&&web!=null&&origin.isAppPage(web.getUrl()))
                web.evaluateJavascript("window.dispatchEvent(new Event('pipi:notification-permission'))",null);
        }
    }

    @Override protected void onActivityResult(int request,int result,Intent data) {
        super.onActivityResult(request,result,data);
        if (appUpdater.result(request,result)) return;
        if(request==PICK_FILE || request==CAPTURE_PHOTO) {
            final Uri capture = request==CAPTURE_PHOTO ? takeCameraOutput() : null;
            if(request==CAPTURE_PHOTO && capture==null)return;
            final ValueCallback<Uri[]> callback = fileCallback;
            fileCallback = null;
            ArrayList<Uri> selected=new ArrayList<>();
            if(capture!=null) {
                // Ignore any returned Intent URI/thumbnail. Only the granted file is ours.
                if(result!=RESULT_OK || callback==null || cameraDocument!=documentGeneration || !origin.isAppPage(web.getUrl())){
                    discardCameraOutput(capture);
                    pickerExpectsImage=false;
                    if(callback!=null)callback.onReceiveValue(null);
                    return;
                }
                selected.add(capture);
            } else if(result==RESULT_OK && data!=null) {
                ClipData clips=data.getClipData();
                if(clips!=null)for(int i=0;i<clips.getItemCount();i++)addSelectedUri(selected,clips.getItemAt(i).getUri());
                else addSelectedUri(selected,data.getData());
            }
            boolean expectsImage = pickerExpectsImage;
            pickerExpectsImage = false;
            if (callback == null) {
                if (!expectsImage || selected.isEmpty()) return;
                if (pickerScope == null || pickerRole == null || !pickerContextCurrent()) {
                    toast("页面已重新打开，请重新选择图片"); return;
                }
                final int selection = pickerGeneration;
                final Uri selectedPhoto = selected.get(0);
                runWork(() -> {
                    try {
                        final RecoveredChatPhoto photo;
                        synchronized(pickedImageLock){
                            Uri uri = normalizePickedImageUri(selectedPhoto);
                            photo = RecoveredChatPhoto.copy(this,uri);
                        }
                        handler.post(() -> {
                            if (isDestroyed() || selection != pickerGeneration || !pickerContextCurrent()) { photo.file.delete(); return; }
                            recoveredPhoto = photo; recoveredPhotoPage = null; offerRecoveredPhoto();
                        });
                    } catch (IOException | RuntimeException error) {
                        handler.post(() -> { if (!isDestroyed()) toast("恢复所选照片失败：" + error.getMessage()); });
                    }
                },()->toast("图片处理任务较多，请稍后重选"));
            } else if (selected.isEmpty()) {
                callback.onReceiveValue(null);
            } else if (!expectsImage) {
                callback.onReceiveValue(selected.toArray(new Uri[0]));
            } else {
                final WebView pickingPage = web;
                final int generation = connectionGeneration;
                final int document = documentGeneration;
                runWork(() -> {
                    try {
                        Uri[] resolved = new Uri[selected.size()];
                        synchronized(pickedImageLock){
                            PickedImageProvider.clearCache(this);
                            for (int i=0;i<selected.size();i++) resolved[i]=normalizePickedImageUri(selected.get(i));
                        }
                        handler.post(() -> {
                            if (!isDestroyed() && pickingPage == web)
                                callback.onReceiveValue(generation == connectionGeneration && document == documentGeneration ? resolved : null);
                        });
                    } catch (IOException | RuntimeException failure) {
                        handler.post(() -> {if(!isDestroyed()&&pickingPage==web){callback.onReceiveValue(null);toast("处理图片失败："+failure.getMessage());}});
                    } finally { discardCameraOutput(capture); }
                },()->{discardCameraOutput(capture);callback.onReceiveValue(null);toast("图片处理任务较多，请稍后重选");});
            }
        } else if(request==SAVE_FILE) {
            Uri destination=result==RESULT_OK&&data!=null?data.getData():null;
            if(blobDownloads.pending())blobDownloads.save(destination);
            else if(destination!=null && pendingDownloadUrl!=null)
                saveDownload(data.getData(),pendingDownloadUrl,pendingDownloadCookie);
            pendingDownloadUrl=null;pendingDownloadCookie=null;
        }
    }

    private void restorePhotoState(Bundle state) {
        if (state == null) return;
        boolean local = AppMode.isLocal(this);
        boolean savedLocal = state.getBoolean("photo_local_mode",false);
        if (local ? !savedLocal || !PhoneNotifications.bindingOrigin(this).equals(state.getString("photo_bind_key"))
                : savedLocal || !origin.value.equals(state.getString("photo_origin"))) return;
        pickerLocalMode = local;
        pickerBindKey = PhoneNotifications.bindingOrigin(this);
        pickerAwaitingLocalOrigin = local;
        pickerOrigin = state.getString("photo_origin");
        pickerScope = state.getString("photo_scope");
        pickerRole = state.getString("photo_role");
        pickerExpectsImage = state.getBoolean("picker_expects_image",false);
        pickerGeneration = state.getInt("picker_generation",pickerGeneration);
        recoveredPhoto = RecoveredChatPhoto.restore(this,state.getString("photo_cache"));
    }

    private void savePhotoState(Bundle out) {
        if (!pickerContextCurrent()) return;
        out.putString("photo_origin",pickerOrigin); out.putString("photo_role",pickerRole); out.putString("photo_scope",pickerScope);
        out.putBoolean("photo_local_mode",AppMode.isLocal(this)); out.putString("photo_bind_key",PhoneNotifications.bindingOrigin(this));
        out.putBoolean("picker_expects_image",pickerExpectsImage); out.putInt("picker_generation",pickerGeneration);
        if (recoveredPhoto != null) out.putString("photo_cache",recoveredPhoto.file.getName());
    }

    private boolean pickerContextCurrent() {
        return pickerLocalMode ? AppMode.isLocal(this) && PhoneNotifications.bindingOrigin(this).equals(pickerBindKey)
                : !AppMode.isLocal(this) && origin.value.equals(pickerOrigin);
    }

    private void offerRecoveredPhoto() {
        RecoveredChatPhoto photo = recoveredPhoto;
        if (photo == null || !photo.file.isFile() || recoveredPhotoPage == web || !pageReady || !pickerContextCurrent()
                || pickerAwaitingLocalOrigin || !origin.value.equals(pickerOrigin)
                || !origin.isAppPage(web.getUrl()) || assets == null || !assets.allowsBusiness()) return;
        recoveredPhotoPage = web;
        String script = "window.PipiAndroidPage&&window.PipiAndroidPage.receivePickedPhoto&&window.PipiAndroidPage.receivePickedPhoto("
                + JSONObject.quote(pickerScope) + "," + JSONObject.quote(pickerRole) + "," + JSONObject.quote(photo.path()) + ")";
        web.evaluateJavascript(script, result -> {
            if (!"true".equals(result) && photo == recoveredPhoto) { photo.file.delete(); toast("当前页面无法恢复照片，请重新选择"); }
        });
    }

    private void addSelectedUri(ArrayList<Uri> files,Uri selected) {
        if(selected!=null && "content".equals(selected.getScheme()) && selected.getAuthority()!=null
                && !selected.getAuthority().isEmpty() && !getPackageName().equals(selected.getAuthority())) files.add(selected);
    }

    private Uri normalizePickedImageUri(Uri uri) throws IOException {
        NativeImageCompressor.Result result=NativeImageCompressor.compress(this,uri);
        final int generation=connectionGeneration;final WebView page=web;
        try {
            JSONObject event=new JSONObject().put("event","media-compressed").put("name",result.uri.getLastPathSegment())
                    .put("width",result.width).put("height",result.height).put("mime",result.mime).put("animated",result.animated);
            handler.post(()->{if(!isDestroyed()&&generation==connectionGeneration&&page==web)postNativeEvent(event);});
        } catch(JSONException failure) { throw new IllegalStateException(failure); }
        return result.uri;
    }

    private void beginDownload(String url,String disposition,String mime) {
        requestDownload(url,android.webkit.URLUtil.guessFileName(url,disposition,mime),mime);
    }

    private void requestDownload(String url,String name,String mime) {
        if(!origin.isAppPage(web.getUrl()))return;
        if(blobDownloads.pending()||pendingDownloadUrl!=null){toast("请先完成当前文件的保存");return;}
        if(url.startsWith("blob:"+origin.value+"/")){blobDownloads.capture(url,name);return;}
        if(!origin.owns(Uri.parse(url))) {toast("此下载需要在手机浏览器中打开");return;}
        pendingDownloadUrl=url;pendingDownloadCookie=CookieManager.getInstance().getCookie(origin.value);
        String filename=name.replaceAll("[\\\\/:*?\"<>|]","_");
        chooseDownloadDestination(filename.isEmpty()?"download":filename,mime);
    }

    private void chooseDownloadDestination(String name,String mime) {
        Intent save=new Intent(Intent.ACTION_CREATE_DOCUMENT).addCategory(Intent.CATEGORY_OPENABLE)
                .setType(mime==null?"application/octet-stream":mime).putExtra(Intent.EXTRA_TITLE,name);
        try {startActivityForResult(save,SAVE_FILE);}
        catch(ActivityNotFoundException missing){pendingDownloadUrl=null;blobDownloads.cancel();toast("手机没有可用的文件保存器");}
    }

    private void saveDownload(Uri target,String url,String cookie) {
        final WebView page = web;
        final int generation = connectionGeneration;
        final boolean backup = "/api/backup/download".equals(Uri.parse(url).getPath());
        downloads.execute(()->{
            HttpURLConnection connection=null;
            try {
                connection=origin.open(url);
                connection.setConnectTimeout(15000);connection.setReadTimeout(120000);
                if(cookie!=null)connection.setRequestProperty("Cookie",cookie);
                if(connection.getResponseCode()!=200)throw new IOException("服务器返回 "+connection.getResponseCode());
                try(InputStream in=connection.getInputStream();OutputStream out=getContentResolver().openOutputStream(target,"w")) {
                    if(out==null)throw new IOException("无法写入选择的位置");
                    byte[] buffer=new byte[32768];int count;while((count=in.read(buffer))!=-1)out.write(buffer,0,count);
                }
                handler.post(()->{
                    if(isDestroyed() || generation!=connectionGeneration || page!=web)return;
                    toast("文件已保存");
                    if(backup && origin.isAppPage(page.getUrl()))
                        page.evaluateJavascript("window.dispatchEvent(new Event('pipi:backup-saved'))",null);
                });
            } catch(Exception error) {handler.post(()->toast("保存失败："+error.getMessage()));}
            finally {if(connection!=null)connection.disconnect();}
        });
    }

    // Only retry a failed entry document, never login, API calls, or an active chat.
    private boolean retryEntry(WebResourceRequest request) {
        String url=request.getUrl().toString();
        if (pageReady || errorPanel!=null || AppMode.isLocal(this) || !"GET".equals(request.getMethod())
                || !origin.isAppPage(url) || !(url.equals(origin.value+"/") || url.equals(origin.value+"/?android_entry=chats"))) return false;
        if (entryRetry!=null) return true;
        if (entryRetryCount>=2) return false;
        int generation=connectionGeneration,document=documentGeneration;
        entryRetryCount++;
        entryRetry=()->{
            if (paused) return;
            entryRetry=null;
            if (isDestroyed() || isFinishing() || generation!=connectionGeneration || document!=documentGeneration
                    || pageReady || errorPanel!=null || AppMode.isLocal(this) || !origin.isAppPage(url)) return;
            web.loadUrl(url);
        };
        if (!paused) handler.postDelayed(entryRetry,entryRetryCount==1?1000:3000);
        return true;
    }
    private void cancelEntryRetry() {
        if (entryRetry!=null) handler.removeCallbacks(entryRetry);
        entryRetry=null;
    }
    private void showError(String message) {
        cancelEntryRetry();
        handler.removeCallbacks(pendingRevealFallback);
        removeLocalStartup();
        connectionLine.setVisibility(View.GONE);hideError();
        errorPanel=new LinearLayout(this);errorPanel.setOrientation(LinearLayout.VERTICAL);errorPanel.setGravity(Gravity.CENTER);
        errorPanel.setBackground(new GradientDrawable(
                GradientDrawable.Orientation.TOP_BOTTOM,
                new int[]{Color.rgb(244,250,247),Color.rgb(245,247,251)}));
        errorPanel.setPadding(dp(24),Math.max(dp(28),topInset+dp(20)),dp(24),Math.max(dp(28),bottomInset+dp(20)));
        LinearLayout card=new LinearLayout(this);card.setOrientation(LinearLayout.VERTICAL);card.setGravity(Gravity.CENTER_HORIZONTAL);
        card.setPadding(dp(22),dp(26),dp(22),dp(22));
        GradientDrawable cardBg=roundedRect(Color.WHITE,22);
        cardBg.setStroke(dp(1),Color.rgb(230,236,242));
        card.setBackground(cardBg);card.setElevation(dp(3));
        ImageView emblem=new ImageView(this);emblem.setImageResource(R.drawable.ic_first_connection_chat);
        emblem.setAlpha(0.92f);emblem.setImportantForAccessibility(View.IMPORTANT_FOR_ACCESSIBILITY_NO);
        card.addView(emblem,new LinearLayout.LayoutParams(dp(48),dp(48)));
        TextView heading=new TextView(this);heading.setText("暂时无法连接屁屁机");heading.setTextSize(18.5f);
        heading.setTextColor(Color.rgb(24,25,28));heading.setGravity(Gravity.CENTER_HORIZONTAL);
        heading.setTypeface(Typeface.create("sans-serif-medium",Typeface.NORMAL));
        LinearLayout.LayoutParams hParams=new LinearLayout.LayoutParams(-1,-2);hParams.topMargin=dp(14);
        card.addView(heading,hParams);
        TextView detail=text(message,14);detail.setGravity(Gravity.CENTER_HORIZONTAL);detail.setTextColor(Color.rgb(87,94,105));
        detail.setLineSpacing(0,1.35f);detail.setPadding(0,dp(8),0,dp(12));
        card.addView(detail,new LinearLayout.LayoutParams(-1,-2));
        TextView chip=new TextView(this);chip.setText(AppMode.isLocal(this)?"本机服务":origin.value);chip.setTextSize(12.5f);
        chip.setTextColor(Color.rgb(102,112,126));chip.setGravity(Gravity.CENTER);
        chip.setPadding(dp(12),dp(6),dp(12),dp(6));chip.setBackground(roundedRect(Color.rgb(242,245,249),999));
        LinearLayout.LayoutParams chipParams=new LinearLayout.LayoutParams(-2,-2);chipParams.bottomMargin=dp(20);
        card.addView(chip,chipParams);
        Button retry=styledButton("重新连接",Color.WHITE,Color.rgb(7,193,96));
        retry.setOnClickListener(view->{if(AppMode.isLocal(this))startLocalNode(true);else connect(null);});
        card.addView(retry,new LinearLayout.LayoutParams(-1,-2));
        Button settings=styledButton(AppMode.isLocal(this) ? "连接服务器" : "服务器连接",Color.rgb(42,48,58),Color.rgb(238,242,247));
        settings.setOnClickListener(view->showSettings());
        LinearLayout.LayoutParams setParams=new LinearLayout.LayoutParams(-1,-2);setParams.topMargin=dp(10);
        card.addView(settings,setParams);
        errorPanel.addView(card,new LinearLayout.LayoutParams(Math.min(getResources().getDisplayMetrics().widthPixels-dp(44),dp(368)),-2));
        surface.addView(errorPanel,new FrameLayout.LayoutParams(-1,-1));
    }
    private void hideError(){if(errorPanel!=null){surface.removeView(errorPanel);errorPanel=null;}}
    private Button styledButton(String label,int textColor,int bgColor){
        return NativeDialogStyle.styledButton(this,label,textColor,bgColor);
    }
    private Drawable settingsInputBackground(){
        StateListDrawable states=new StateListDrawable();
        GradientDrawable focused=roundedRect(Color.WHITE,12);focused.setStroke(dp(1.5f),NativeDialogStyle.isMoon(this) ? NativeDialogStyle.MOON_INK : Color.rgb(7,193,96));
        states.addState(new int[]{android.R.attr.state_focused},focused);
        GradientDrawable normal=roundedRect(NativeDialogStyle.isMoon(this) ? Color.rgb(233,235,223) : Color.rgb(244,246,249),12);
        states.addState(new int[]{},normal);
        return states;
    }
    private GradientDrawable roundedRect(int color,int radiusDp){
        GradientDrawable drawable=new GradientDrawable();drawable.setColor(color);drawable.setCornerRadius(dp(radiusDp));return drawable;
    }
    private TextView text(String value,float size){TextView label=new TextView(this);label.setText(value);label.setTextSize(size);label.setTextColor(Color.rgb(55,55,55));label.setLineSpacing(0,1.25f);label.setPadding(0,dp(6),0,dp(6));return label;}
    private int dp(float amount){return Math.round(amount*getResources().getDisplayMetrics().density);}
    private void toast(String message){Toast.makeText(this,message,Toast.LENGTH_LONG).show();}
}
