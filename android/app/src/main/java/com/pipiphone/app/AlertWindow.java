// SPDX-License-Identifier: AGPL-3.0-only
package com.pipiphone.app;

import java.util.HashMap;
import java.util.LinkedHashSet;
import java.util.Map;

/** Use monotonic time. A suppressed item never schedules a trailing alert. */
final class AlertWindow {
    private static final LinkedHashSet<String> seen=new LinkedHashSet<>();
    private static final Map<String,Long> lastMessage=new HashMap<>();
    private static long lastAlert=-2000;
    static synchronized boolean system(String id){
        if(!seen.add(id))return false;
        if(seen.size()>1024)seen.remove(seen.iterator().next());
        return true;
    }
    static synchronized boolean take(String role,String id,long now){
        if(!system(id))return false;
        lastMessage.values().removeIf(at->now-at>=4000);
        if(lastMessage.put(role,now)!=null||now-lastAlert<2000)return false;
        lastAlert=now;
        return true;
    }
    private AlertWindow(){}
}
