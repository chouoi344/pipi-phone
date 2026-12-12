package com.pipiphone.app;

import android.content.Context;
import android.content.SharedPreferences;

/** Stores the selected data source without overwriting the user's saved server address. */
final class AppMode {
    static final String PREFS = "pipi_phone_android";
    static final String KEY = "app_mode";
    enum Value { UNSET, LOCAL, SERVER }

    private AppMode() {}

    static Value resolve(SharedPreferences preferences) {
        if (!preferences.contains(KEY)) {
            if (preferences.contains("server_origin")) {
                if (!preferences.edit().putString(KEY, "server").commit())
                    throw new IllegalStateException("旧服务器模式迁移没有保存成功");
                return Value.SERVER;
            }
            return Value.UNSET;
        }
        String value = preferences.getString(KEY, "unset");
        if ("local".equals(value)) return Value.LOCAL;
        if ("server".equals(value)) return Value.SERVER;
        if ("unset".equals(value)) return Value.UNSET;
        throw new IllegalStateException("未知的 App 使用模式：" + value);
    }

    static Value current(Context context) {
        return resolve(context.getSharedPreferences(PREFS, Context.MODE_PRIVATE));
    }

    static boolean isLocal(Context context) { return current(context) == Value.LOCAL; }
    static void setLocal(Context context) { set(context, "local"); }
    static void setServer(Context context) { set(context, "server"); }

    private static void set(Context context, String value) {
        SharedPreferences.Editor editor=context.getSharedPreferences(PREFS, Context.MODE_PRIVATE).edit().putString(KEY, value);
        CompanionProfile.leave(editor);
        if (!editor.commit())
            throw new IllegalStateException("App 使用模式没有保存成功");
    }
}
