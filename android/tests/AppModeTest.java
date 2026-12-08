package com.pipiphone.app;

import android.content.Context;
import android.content.SharedPreferences;
import java.util.HashMap;
import java.util.Map;

public final class AppModeTest {
    private static void check(boolean value, String message) {
        if (!value) throw new AssertionError(message);
    }

    private static final class Preferences implements SharedPreferences {
        private final Map<String, String> values = new HashMap<>();
        public boolean contains(String key) { return values.containsKey(key); }
        public String getString(String key, String fallback) { return values.getOrDefault(key, fallback); }
        public Editor edit() {
            return new Editor() {
                public Editor putString(String key, String value) { values.put(key, value); return this; }
                public boolean commit() { return true; }
                public void apply() {}
            };
        }
    }

    private static final class TestContext extends Context {
        final Preferences preferences = new Preferences();
        public SharedPreferences getSharedPreferences(String name, int mode) {
            check(AppMode.PREFS.equals(name) && mode == MODE_PRIVATE, "mode preference namespace");
            return preferences;
        }
    }

    public static void main(String[] args) {
        TestContext context = new TestContext();
        check(AppMode.current(context) == AppMode.Value.UNSET, "new install should request a mode");
        context.preferences.edit().putString("server_origin", "https://phone.example.test").apply();
        check(AppMode.current(context) == AppMode.Value.SERVER, "legacy server should migrate");
        check("server".equals(context.preferences.getString(AppMode.KEY, "")), "migration should persist");
        AppMode.setLocal(context);
        check(AppMode.isLocal(context), "local mode should persist");
        check("https://phone.example.test".equals(context.preferences.getString("server_origin", "")),
                "local mode must preserve saved server address");
        AppMode.setServer(context);
        check(AppMode.current(context) == AppMode.Value.SERVER, "server mode should switch back");
        System.out.println("PASS AppMode migration, selection and server-address isolation (6 checks)");
    }
}
