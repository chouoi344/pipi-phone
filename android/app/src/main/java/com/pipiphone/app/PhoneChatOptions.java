// SPDX-License-Identifier: AGPL-3.0-only
package com.pipiphone.app;

import android.content.Context;
import android.content.res.ColorStateList;
import android.graphics.Color;
import android.graphics.Typeface;
import android.text.Layout;
import android.view.View;
import android.widget.LinearLayout;
import android.widget.ScrollView;
import android.widget.Switch;
import android.widget.TextView;

/** One scrollable confirmation, using the same native controls as the connection form. */
final class PhoneChatOptions extends ScrollView {
    private final Switch media;
    private final TextView detail;

    PhoneChatOptions(Context context) {
        super(context);
        LinearLayout body=new LinearLayout(context);
        body.setOrientation(LinearLayout.VERTICAL);
        body.setPadding(dp(24),dp(12),dp(24),dp(8));
        addView(body,new ScrollView.LayoutParams(-1,-2));
        TextView intro=new TextView(context);
        intro.setTextSize(15);
        intro.setTextColor(NativeDialogStyle.TEXT);
        intro.setLineSpacing(dp(3),1);
        intro.setBreakStrategy(Layout.BREAK_STRATEGY_BALANCED);
        intro.setText("首次会将角色、记忆、聊天（含已有图片和语音）和配置存到手机，密钥加密保存。个人服务器断开时仍能直连模型。\n\n联网后补齐原有好友的新文字。钱包和设置不同步，换机前请等同步完成。");
        body.addView(intro);
        media=new Switch(context);
        media.setText("同步新图片和语音");
        media.setTextSize(15);
        media.setTypeface(Typeface.create("sans-serif-medium",Typeface.NORMAL));
        media.setSwitchMinWidth(dp(50));
        media.setSwitchPadding(dp(8));
        media.setMinimumHeight(dp(48));
        media.setThumbTintList(ColorStateList.valueOf(Color.WHITE));
        media.setTrackTintList(new ColorStateList(
                new int[][]{new int[]{android.R.attr.state_checked},new int[]{}},
                new int[]{NativeDialogStyle.GREEN,Color.rgb(223,228,232)}));
        media.setTextColor(new ColorStateList(
                new int[][]{new int[]{android.R.attr.state_enabled},new int[]{}},
                new int[]{NativeDialogStyle.TEXT,Color.rgb(125,132,139)}));
        media.setChecked(false);
        media.setEnabled(false);
        LinearLayout.LayoutParams lp=new LinearLayout.LayoutParams(-1,-2);
        lp.topMargin=dp(8);
        body.addView(media,lp);
        detail=new TextView(context);
        detail.setTextColor(Color.rgb(95,107,122));
        detail.setTextSize(13);
        detail.setLineSpacing(dp(2),1);
        detail.setBreakStrategy(Layout.BREAK_STRATEGY_BALANCED);
        detail.setAccessibilityLiveRegion(View.ACCESSIBILITY_LIVE_REGION_POLITE);
        detail.setText("正在核对个人服务器…");
        body.addView(detail);
    }

    void setSupported(boolean supported) {
        media.setEnabled(supported);
        detail.setText(supported?"仅限开启后与原有好友收发的附件。超过 8\u00a0MB 或不可用的只留在原端。切回服务器再开启可调整。关闭后，撤回已同步的图片和语音仍对两端生效。"
                :PhoneSyncStatus.UPGRADE+"现在可以只同步文字。");
    }

    void unavailable() {
        detail.setText("暂时无法核对图片和语音同步，可先只同步文字。");
    }

    boolean syncMedia(){return media.isEnabled()&&media.isChecked();}
    private int dp(int n){return Math.round(n*getResources().getDisplayMetrics().density);}
}
