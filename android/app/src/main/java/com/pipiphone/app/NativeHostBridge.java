/* SPDX-License-Identifier: AGPL-3.0-only */
package com.pipiphone.app;

import org.json.JSONException;
import org.json.JSONObject;

/** Only MainActivity's token-bound WebMessagePort passes commands here. */
final class NativeHostBridge {
    interface Host {
        void emit(JSONObject event);
        String invoke(JSONObject message, boolean trusted);
    }

    private final Host host;
    private boolean connected;

    NativeHostBridge(Host host) { this.host=host; }
    boolean connected() { return connected; }
    void disconnect() { connected=false; }

    String receive(String command, boolean trusted) {
        if (command==null || command.length()>512) return null;
        try {
            JSONObject value=new JSONObject(command);
            if ("native-info".equals(value.optString("action"))) {
                connected=true;
                host.emit(event("host-capabilities","haptics",true,"keyboardInsets",true,"audioRoute",true,"mediaCompress",true,"statusBar",true,"canBack",true));
                return "ok";
            }
            return connected ? host.invoke(value,trusted) : null;
        } catch (JSONException invalid) {
            return null;
        }
    }

    static JSONObject event(String type,Object... fields) {
        try {
            JSONObject value=new JSONObject().put("event",type);
            for (int i=0;i<fields.length;i+=2) value.put((String)fields[i],fields[i+1]);
            return value;
        } catch (JSONException error) {
            throw new IllegalArgumentException("Invalid native event",error);
        }
    }
}
