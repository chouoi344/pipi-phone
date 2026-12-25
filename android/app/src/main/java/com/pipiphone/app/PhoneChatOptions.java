// SPDX-License-Identifier: AGPL-3.0-only
package com.pipiphone.app;

import android.content.Context;
import android.text.Layout;
import android.widget.LinearLayout;
import android.widget.ScrollView;
import android.widget.TextView;

/** One scrollable confirmation, using the same native controls as the connection form. */
final class PhoneChatOptions extends ScrollView {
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
        intro.setText("首次会将角色、记忆、聊天（含已有图片和语音）和配置存到手机，密钥加密保存。个人服务器断开时仍能直连模型。\n\n联网后自动同步原有好友的新消息。手机和服务器都支持时，大图可以分批同步。部分大文件可能只保留在原设备。钱包和设置不同步，换机前请等同步完成。");
        body.addView(intro);
    }

    private int dp(int n){return Math.round(n*getResources().getDisplayMetrics().density);}
}
