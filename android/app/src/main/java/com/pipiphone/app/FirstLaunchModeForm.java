package com.pipiphone.app;

import android.app.Activity;
import android.app.Dialog;
import android.graphics.Color;
import android.graphics.Typeface;
import android.graphics.drawable.GradientDrawable;
import android.os.Build;
import android.view.Gravity;
import android.view.View;
import android.view.ViewGroup;
import android.view.Window;
import android.view.WindowInsets;
import android.view.WindowManager;
import android.widget.Button;
import android.widget.FrameLayout;
import android.widget.ImageView;
import android.widget.LinearLayout;
import android.widget.ScrollView;
import android.widget.TextView;

/** First-install native chooser; mode selection happens before any web page is opened. */
final class FirstLaunchModeForm {
    interface Listener { void selected(AppMode.Value mode); }

    private static final int GREEN = Color.rgb(7, 193, 96);
    private final Activity activity;
    private final Listener listener;
    private Dialog dialog;
    private final float density;

    FirstLaunchModeForm(Activity activity, Listener listener) {
        this.activity = activity;
        this.listener = listener;
        density = activity.getResources().getDisplayMetrics().density;
    }

    void show() {
        FrameLayout root = new FrameLayout(activity);
        root.setBackground(new GradientDrawable(GradientDrawable.Orientation.TOP_BOTTOM,
                new int[]{Color.rgb(244, 250, 247), Color.rgb(247, 249, 252)}));

        ScrollView scroll = new ScrollView(activity);
        scroll.setFillViewport(true);
        scroll.setClipToPadding(false);
        scroll.setOverScrollMode(View.OVER_SCROLL_IF_CONTENT_SCROLLS);
        root.addView(scroll, new FrameLayout.LayoutParams(-1, -1));

        LinearLayout content = new LinearLayout(activity);
        content.setOrientation(LinearLayout.VERTICAL);
        content.setGravity(Gravity.CENTER_HORIZONTAL);
        content.setPadding(dp(22), dp(28), dp(22), dp(24));
        FrameLayout container = new FrameLayout(activity);
        container.addView(content, new FrameLayout.LayoutParams(-1, -2, Gravity.CENTER_VERTICAL | Gravity.CENTER_HORIZONTAL));
        scroll.addView(container, new ScrollView.LayoutParams(-1, -2));

        ImageView icon = new ImageView(activity);
        icon.setImageResource(R.drawable.ic_first_connection_chat);
        icon.setElevation(dp(4));
        content.addView(icon, new LinearLayout.LayoutParams(dp(56), dp(56)));
        TextView title = text("欢迎使用屁屁机", 23, Color.rgb(25, 25, 25), true);
        title.setGravity(Gravity.CENTER);
        LinearLayout.LayoutParams titleParams = new LinearLayout.LayoutParams(-1, -2);
        titleParams.topMargin = dp(14);
        content.addView(title, titleParams);
        TextView subtitle = text("选择使用方式，随时可在设置里切换", 13.5f, Color.rgb(122, 130, 142), false);
        subtitle.setGravity(Gravity.CENTER);
        LinearLayout.LayoutParams subtitleParams = new LinearLayout.LayoutParams(-1, -2);
        subtitleParams.topMargin = dp(6);
        subtitleParams.bottomMargin = dp(22);
        content.addView(subtitle, subtitleParams);

        content.addView(card("本机单机使用", "新手推荐",
                "资料保存在手机本地，无需部署服务器。开始聊天前，需要填写 AI 模型密钥。",
                "数据保存在本机，卸载会清空，记得定期备份",
                "开始单机使用", AppMode.Value.LOCAL));
        View gap = new View(activity);
        content.addView(gap, new LinearLayout.LayoutParams(1, dp(14)));
        content.addView(card("连接自己的服务器", "完整功能",
                "输入你的屁屁机网址和密码，开启 24 小时主动消息、朋友圈、定时提醒与锁屏推送。",
                null, "连接服务器", AppMode.Value.SERVER));

        TextView footer = text("两种模式数据完全隔离 · 备份文件可随时互通", 12, Color.rgb(138, 146, 158), false);
        footer.setGravity(Gravity.CENTER);
        LinearLayout.LayoutParams footerParams = new LinearLayout.LayoutParams(-1, -2);
        footerParams.topMargin = dp(20);
        content.addView(footer, footerParams);

        root.setOnApplyWindowInsetsListener((view, insets) -> {
            int left, top, right, bottom;
            if (Build.VERSION.SDK_INT >= 30) {
                android.graphics.Insets bars = insets.getInsets(WindowInsets.Type.systemBars() | WindowInsets.Type.displayCutout());
                left = bars.left; top = bars.top; right = bars.right; bottom = bars.bottom;
            } else {
                left = insets.getSystemWindowInsetLeft(); top = insets.getSystemWindowInsetTop();
                right = insets.getSystemWindowInsetRight(); bottom = insets.getSystemWindowInsetBottom();
            }
            root.setPadding(left, top, right, bottom);
            return insets;
        });

        dialog = new Dialog(activity, android.R.style.Theme_Material_Light_NoActionBar);
        dialog.requestWindowFeature(Window.FEATURE_NO_TITLE);
        dialog.setCancelable(false);
        dialog.setCanceledOnTouchOutside(false);
        dialog.setContentView(root);
        Window window = dialog.getWindow();
        if (window != null) {
            window.setBackgroundDrawableResource(android.R.color.transparent);
            window.clearFlags(WindowManager.LayoutParams.FLAG_DIM_BEHIND);
            window.setStatusBarColor(Color.TRANSPARENT);
            window.setNavigationBarColor(Color.TRANSPARENT);
            int flags = View.SYSTEM_UI_FLAG_LAYOUT_STABLE | View.SYSTEM_UI_FLAG_LAYOUT_FULLSCREEN
                    | View.SYSTEM_UI_FLAG_LAYOUT_HIDE_NAVIGATION | View.SYSTEM_UI_FLAG_LIGHT_STATUS_BAR;
            if (Build.VERSION.SDK_INT >= 26) flags |= View.SYSTEM_UI_FLAG_LIGHT_NAVIGATION_BAR;
            window.getDecorView().setSystemUiVisibility(flags);
            if (Build.VERSION.SDK_INT >= 28) {
                WindowManager.LayoutParams params = window.getAttributes();
                params.layoutInDisplayCutoutMode = WindowManager.LayoutParams.LAYOUT_IN_DISPLAY_CUTOUT_MODE_SHORT_EDGES;
                window.setAttributes(params);
            }
            if (Build.VERSION.SDK_INT >= 29) {
                window.setNavigationBarContrastEnforced(false);
                window.setStatusBarContrastEnforced(false);
            }
            if (Build.VERSION.SDK_INT >= 30) window.setDecorFitsSystemWindows(false);
        }
        dialog.show();
        if (window != null) window.setLayout(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT);
        root.requestApplyInsets();
    }

    private View card(String headingText, String badgeText, String description, String note,
                      String buttonText, AppMode.Value mode) {
        LinearLayout card = new LinearLayout(activity);
        card.setOrientation(LinearLayout.VERTICAL);
        card.setPadding(dp(20), dp(18), dp(20), dp(18));
        GradientDrawable background = new GradientDrawable();
        background.setColor(Color.WHITE);
        background.setCornerRadius(dp(20));
        background.setStroke(dp(1), Color.rgb(230, 236, 242));
        card.setBackground(background);
        card.setElevation(dp(2));

        LinearLayout heading = new LinearLayout(activity);
        heading.setGravity(Gravity.CENTER_VERTICAL);
        TextView title = text(headingText, 17, Color.rgb(25, 25, 25), true);
        heading.addView(title, new LinearLayout.LayoutParams(0, -2, 1));
        if (badgeText != null) {
            TextView badge = text(badgeText, 11.5f, Color.rgb(101, 110, 123), false);
            badge.setPadding(dp(9), dp(4), dp(9), dp(4));
            GradientDrawable badgeBackground = new GradientDrawable();
            badgeBackground.setColor(Color.rgb(240, 243, 247));
            badgeBackground.setCornerRadius(dp(20));
            badge.setBackground(badgeBackground);
            heading.addView(badge);
        }
        card.addView(heading);

        TextView copy = text(description, 13.5f, Color.rgb(90, 98, 112), false);
        copy.setLineSpacing(0, 1.28f);
        LinearLayout.LayoutParams copyParams = new LinearLayout.LayoutParams(-1, -2);
        copyParams.topMargin = dp(8);
        card.addView(copy, copyParams);
        if (note != null) {
            TextView hint = text(note, 11.5f, Color.rgb(91, 99, 112), false);
            hint.setPadding(dp(10), dp(8), dp(10), dp(8));
            GradientDrawable hintBackground = new GradientDrawable();
            hintBackground.setColor(Color.rgb(244, 246, 249));
            hintBackground.setCornerRadius(dp(10));
            hint.setBackground(hintBackground);
            LinearLayout.LayoutParams hintParams = new LinearLayout.LayoutParams(-1, -2);
            hintParams.topMargin = dp(11);
            card.addView(hint, hintParams);
        }
        Button button = NativeDialogStyle.styledButton(activity, buttonText, Color.WHITE, GREEN);
        LinearLayout.LayoutParams buttonParams = new LinearLayout.LayoutParams(-1, -2);
        buttonParams.topMargin = dp(14);
        card.addView(button, buttonParams);
        card.setOnClickListener(view -> select(mode));
        button.setOnClickListener(view -> select(mode));
        return card;
    }

    private void select(AppMode.Value mode) {
        if (dialog != null && dialog.isShowing()) dialog.dismiss();
        listener.selected(mode);
    }

    private TextView text(String value, float size, int color, boolean medium) {
        TextView view = new TextView(activity);
        view.setText(value);
        view.setTextSize(size);
        view.setTextColor(color);
        if (medium) view.setTypeface(Typeface.create("sans-serif-medium", Typeface.NORMAL));
        return view;
    }

    private int dp(float value) { return Math.round(value * density); }
}
