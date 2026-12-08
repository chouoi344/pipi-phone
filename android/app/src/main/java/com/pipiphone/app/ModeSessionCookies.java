package com.pipiphone.app;

import android.content.Context;
import android.content.SharedPreferences;
import android.webkit.CookieManager;
import android.webkit.ValueCallback;

/** Keeps loopback sessions separate because WebView cookies do not distinguish ports. */
final class ModeSessionCookies {
    private static final String PREFS = AppMode.PREFS;
    private static final String LOCAL_SESSION = "local_session_cookie";

    private ModeSessionCookies() {}

    static void saveLocalSession(Context context, String origin) { save(context, origin, LOCAL_SESSION); }
    static void clearLocalSession(Context context) {
        context.getSharedPreferences(PREFS, Context.MODE_PRIVATE).edit().remove(LOCAL_SESSION).apply();
    }

    private static void save(Context context, String origin, String key) {
        String session = sessionCookie(CookieManager.getInstance().getCookie(origin + "/"));
        SharedPreferences.Editor editor = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE).edit();
        if (session == null) editor.remove(key);
        else editor.putString(key, session);
        editor.apply();
    }

    static void activateLocalSession(Context context, TrustedOrigin origin, ValueCallback<Boolean> completed) {
        SharedPreferences preferences = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE);
        String session = preferences.getString(LOCAL_SESSION, null);
        CookieManager cookies = CookieManager.getInstance();
        cookies.setCookie(origin.value + "/", "pipi_session=; Path=/; HttpOnly; SameSite=Strict; Max-Age=0", cleared -> {
            if (!cleared || session == null) { completed.onReceiveValue(cleared); return; }
            cookies.setCookie(origin.value + "/", session + "; Path=/; HttpOnly; SameSite=Strict; Max-Age=2592000", completed);
        });
    }

    private static String sessionCookie(String cookies) {
        if (cookies == null) return null;
        for (String part : cookies.split(";")) {
            String value = part.trim();
            if (value.matches("pipi_session=[a-f0-9]{64}")) return value;
        }
        return null;
    }
}
