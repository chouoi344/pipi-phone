package com.pipiphone.app;

import android.app.ActivityManager;
import android.app.Application;

/** Starts local Node runtime and preloads static APK assets in parallel with Activity/WebView boot. */
public final class PipiApplication extends Application {
    private static boolean isForegroundLaunch() {
        try {
            ActivityManager.RunningAppProcessInfo info = new ActivityManager.RunningAppProcessInfo();
            ActivityManager.getMyMemoryState(info);
            return info.importance <= ActivityManager.RunningAppProcessInfo.IMPORTANCE_VISIBLE;
        } catch (Throwable ignored) {
            return true;
        }
    }

    @Override public void onCreate() {
        super.onCreate();
        if (!isForegroundLaunch()) return;
        AssetBundle.prewarm(getAssets());
        try {
            if (AppMode.isLocal(this)) LocalNodeServer.prewarm(this);
        } catch (Throwable ignored) {
            // Defer error reporting to MainActivity if preferences are corrupted.
        }
    }

    @Override public void onTrimMemory(int level) {
        super.onTrimMemory(level);
        if (level == TRIM_MEMORY_RUNNING_LOW || level == TRIM_MEMORY_RUNNING_CRITICAL || level >= TRIM_MEMORY_BACKGROUND) {
            try {
                if (AppMode.isLocal(this) && LocalNodeServer.isReady()) LocalNodeServer.trimMemory(this);
            } catch (Throwable ignored) {}
        }
    }
}
