// SPDX-License-Identifier: AGPL-3.0-only
package com.pipiphone.app;

import org.json.JSONObject;

/** Capability is explicit. Older paired profiles keep text-only semantics. */
final class PhoneSyncStatus {
    static final String UPGRADE = "请升级个人服务器后再同步图片和语音。";
    static boolean supported(JSONObject status) {
        return status.optBoolean("authenticated") && status.optInt("phoneSync")==1
                && status.optInt("phoneMediaSync")==1;
    }
    static String describe(JSONObject status) {
        boolean media=status.optBoolean("syncMedia");
        int pending=status.optInt("pending"), missing=status.optInt("unavailable"), skipped=status.optInt("skipped");
        String count=pending>0?"有 "+pending+(media?" 条消息待同步。":" 条文字待同步。"):"";
        if(missing>0)count+="有 "+missing+" 个附件无法补齐，请在原设备查看。";
        if(skipped>0)count+="有 "+skipped+" 条记录因好友已删除或拉黑，仅保留在原端。";
        if(status.optBoolean("paused"))return count+"请重新登录原服务器，再开启本机优先。";
        if(status.optBoolean("mediaUnsupported"))return count+"同步暂停。"+UPGRADE;
        if(status.optBoolean("offline"))return count+"暂时连不上个人服务器，恢复后会自动重试。";
        if(pending>0)return count+"联网后会自动补齐。";
        if(missing>0||skipped>0)return count;
        if(status.optLong("lastSync")<=0)return "正在和个人服务器核对聊天记录…";
        return media?"聊天文字、新图片和语音已同步。":"已完成的聊天文字已同步。";
    }
    private PhoneSyncStatus() {}
}
