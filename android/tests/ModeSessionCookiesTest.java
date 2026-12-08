package com.pipiphone.app;

import android.content.Context;
import android.content.SharedPreferences;
import android.webkit.CookieManager;
import android.webkit.ValueCallback;
import java.util.HashMap;
import java.util.Map;

public final class ModeSessionCookiesTest {
    private static void check(boolean value, String message) {
        if (!value) throw new AssertionError(message);
    }

    private static final class Preferences implements SharedPreferences {
        final Map<String, String> values = new HashMap<>();
        public boolean contains(String key) { return values.containsKey(key); }
        public String getString(String key, String fallback) { return values.getOrDefault(key, fallback); }
        public Editor edit() {
            return new Editor() {
                public Editor putString(String key, String value) { values.put(key, value); return this; }
                public Editor remove(String key) { values.remove(key); return this; }
                public boolean commit() { return true; }
                public void apply() {}
            };
        }
    }

    private static final class TestContext extends Context {
        final Preferences preferences = new Preferences();
        public SharedPreferences getSharedPreferences(String name, int mode) { return preferences; }
    }

    public static void main(String[] args) {
        TestContext context = new TestContext();
        TrustedOrigin origin = TrustedOrigin.parse("http://127.0.0.1:28766");
        CookieManager cookies = CookieManager.getInstance();
        cookies.setCookie(origin.value + "/", "pipi_local_gate=gate-secret; Path=/; HttpOnly", null);
        cookies.setCookie(origin.value + "/", "pipi_session=" + "b".repeat(64) + "; Path=/", null);
        ModeSessionCookies.saveLocalSession(context, origin.value);
        check(context.preferences.getString("local_session_cookie", "").equals("pipi_session=" + "b".repeat(64)),
                "save only the validated local session cookie");

        context.preferences.edit().putString("local_session_cookie", "pipi_session=" + "a".repeat(64)).apply();
        final boolean[] completed = {false};
        ModeSessionCookies.activateLocalSession(context, origin, new ValueCallback<Boolean>() {
            public void onReceiveValue(Boolean value) { completed[0] = Boolean.TRUE.equals(value); }
        });
        check(completed[0], "complete cookie activation");
        String current = cookies.getCookie(origin.value + "/");
        check(current.contains("pipi_session=" + "a".repeat(64)) && !current.contains("pipi_session=" + "b".repeat(64)),
                "restore local cookie instead of a same-host server cookie");
        check(current.contains("pipi_local_gate=gate-secret"), "retain the local request gate during session switching");

        context.preferences.edit().remove("local_session_cookie").apply();
        ModeSessionCookies.activateLocalSession(context, origin, value -> completed[0] = Boolean.TRUE.equals(value));
        check(completed[0] && !cookies.getCookie(origin.value + "/").contains("pipi_session="),
                "clear the server session when local mode has no saved login");
        ModeSessionCookies.clearLocalSession(context);
        check(!context.preferences.contains("local_session_cookie"), "logout clears the saved local browser session");
        System.out.println("PASS mode-specific WebView session isolation (6 checks)");
    }
}
