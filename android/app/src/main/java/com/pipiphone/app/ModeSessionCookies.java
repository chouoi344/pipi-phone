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

    static void saveLocalSession(Context context, String origin) {
        if (!CompanionProfile.enabled(context)) save(context, origin, LOCAL_SESSION);
    }
    static String savedLocalSession(Context context) {
        if (CompanionProfile.enabled(context)) return CompanionProfile.session(context);
        String session = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE).getString(LOCAL_SESSION, null);
        return session != null && session.matches("pipi_session=[a-f0-9]{64}") ? session : null;
    }
    static void clearLocalSession(Context context) {
        LocalWakeAlarm.cancel(context);
        if (CompanionProfile.enabled(context)) { CompanionProfile.lock(context); return; }
        context.getSharedPreferences(PREFS, Context.MODE_PRIVATE).edit().remove(LOCAL_SESSION).apply();
    }

    private static void save(Context context, String origin, String key) {
        String session = sessionCookie(CookieManager.getInstance().getCookie(origin + "/"));
        SharedPreferences preferences = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE);
        String existing = preferences.getString(key, null);
        if (session == null ? existing == null : session.equals(existing)) return;
        SharedPreferences.Editor editor = preferences.edit();
        if (session == null) editor.remove(key);
        else editor.putString(key, session);
        editor.apply();
    }

    static void activateLocalSession(Context context, TrustedOrigin origin, ValueCallback<Boolean> completed) {
        String session = savedLocalSession(context);
        CookieManager cookies = CookieManager.getInstance();
        if (session != null) {
            cookies.setCookie(origin.value + "/", session + "; Path=/; HttpOnly; SameSite=Strict; Max-Age=2592000", completed);
            return;
        }
        cookies.setCookie(origin.value + "/", "pipi_session=; Path=/; HttpOnly; SameSite=Strict; Max-Age=0", completed);
    }

    static String sessionCookie(String cookies) {
        if (cookies == null) return null;
        for (String part : cookies.split(";")) {
            String value = part.trim();
            if (value.matches("pipi_session=[a-f0-9]{64}")) return value;
        }
        return null;
    }
}
