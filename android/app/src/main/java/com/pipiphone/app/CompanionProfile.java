// SPDX-License-Identifier: AGPL-3.0-only
package com.pipiphone.app;

import android.content.Context;
import android.content.SharedPreferences;
import android.security.keystore.KeyGenParameterSpec;
import android.security.keystore.KeyProperties;
import android.util.Base64;
import org.json.JSONObject;
import java.io.ByteArrayOutputStream;
import java.io.InputStream;
import java.io.IOException;
import java.net.HttpURLConnection;
import java.nio.charset.StandardCharsets;
import java.security.KeyStore;
import java.security.MessageDigest;
import java.security.SecureRandom;
import java.util.Arrays;
import javax.crypto.Cipher;
import javax.crypto.KeyGenerator;
import javax.crypto.SecretKey;
import javax.crypto.spec.GCMParameterSpec;

/** A dedicated local profile, separate from the ordinary standalone installation. */
final class CompanionProfile {
    private static final String MASTER = "pipi-paired-device-v1";
    private static final String ACTIVE = "paired_profile_id";
    private static final String ACCESS = "paired_access";
    private static final String LOCKED = "paired_session_cleared";
    private static final class CachedSession {
        final String id, token;
        CachedSession(String id, String token) { this.id = id; this.token = token; }
    }
    private static volatile CachedSession cached;
    private final String id, wrappedAccess, wrappedKey;
    private CompanionProfile(String id, String access, String key) {
        this.id=id;wrappedAccess=access;wrappedKey=key;
    }

    static final class Failure extends Exception {
        Failure(String message) { super(message); }
    }
    private static SharedPreferences prefs(Context context) {
        return context.getSharedPreferences(AppMode.PREFS,Context.MODE_PRIVATE);
    }
    static boolean enabled(Context context) {
        return AppMode.isLocal(context) && prefs(context).contains(ACTIVE);
    }
    static void leave(SharedPreferences.Editor editor) {
        synchronized(CompanionProfile.class) {
            cached=null;
            editor.remove(ACTIVE).remove(ACCESS).remove(LOCKED);
        }
    }
    static String session(Context context) {
        SharedPreferences p=prefs(context);
        String id=p.getString(ACTIVE,null);
        if(id==null || p.getBoolean(LOCKED,false)) return null;
        CachedSession hit=cached;
        if(hit!=null && id.equals(hit.id)) return "pipi_session="+hit.token;
        synchronized(CompanionProfile.class) {
            if(p.getBoolean(LOCKED,false)) return null;
            id=p.getString(ACTIVE,null);
            if(id==null || !id.matches("[a-f0-9]{64}")) return null;
            hit=cached;
            if(hit!=null && id.equals(hit.id)) return "pipi_session="+hit.token;
            String wrapped=p.getString(ACCESS,"");
            if(wrapped.isEmpty()) return null;
            try {
                SecretKey master=master(false);
                JSONObject profile=new JSONObject(unwrap(master,"access:"+id,wrapped));
                if(!profile.getString("origin").equals(p.getString("server_origin",""))) return null;
                String restored=profile.optString("localToken","");
                if(!restored.matches("[a-f0-9]{64}")) return null;
                if(p.getBoolean(LOCKED,false) || !id.equals(p.getString(ACTIVE,null))) return null;
                cached=new CachedSession(id,restored);
                return "pipi_session="+restored;
            } catch(Exception error) {
                android.util.Log.w("PipiCompanion","无法恢复本机配对会话",error);
                return null;
            }
        }
    }
    static void lock(Context context) {
        synchronized(CompanionProfile.class) {
            cached=null;
            prefs(context).edit().putBoolean(LOCKED,true).apply();
        }
        LocalWakeAlarm.cancel(context);
    }
    private static String hex(byte[] bytes) {
        StringBuilder out=new StringBuilder(64);
        for(byte b:bytes)out.append(Character.forDigit((b&255)>>>4,16)).append(Character.forDigit(b&15,16));
        return out.toString();
    }
    private static String random() {
        byte[] bytes=new byte[32];new SecureRandom().nextBytes(bytes);return hex(bytes);
    }
    private static SecretKey master(boolean create) throws Exception {
        KeyStore store=KeyStore.getInstance("AndroidKeyStore");store.load(null);
        if(store.containsAlias(MASTER))return (SecretKey)store.getKey(MASTER,null);
        if(!create)throw new IOException("无法读取本机保护密钥");
        KeyGenerator gen=KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES,"AndroidKeyStore");
        gen.init(new KeyGenParameterSpec.Builder(MASTER,KeyProperties.PURPOSE_ENCRYPT|KeyProperties.PURPOSE_DECRYPT)
                .setBlockModes(KeyProperties.BLOCK_MODE_GCM).setKeySize(256)
                .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE).build());
        return gen.generateKey();
    }
    private static String wrap(SecretKey key,String label,String plain) throws Exception {
        Cipher cipher=Cipher.getInstance("AES/GCM/NoPadding");
        cipher.init(Cipher.ENCRYPT_MODE,key);
        cipher.updateAAD(label.getBytes(StandardCharsets.UTF_8));
        byte[] iv=cipher.getIV(),data=cipher.doFinal(plain.getBytes(StandardCharsets.UTF_8));
        if(iv.length!=12)throw new IOException("本机加密不可用");
        byte[] bytes=Arrays.copyOf(iv,iv.length+data.length);
        System.arraycopy(data,0,bytes,iv.length,data.length);
        return Base64.encodeToString(bytes,Base64.NO_WRAP);
    }
    private static String unwrap(SecretKey key,String label,String envelope) throws Exception {
        byte[] bytes=Base64.decode(envelope,Base64.NO_WRAP);
        Cipher cipher=Cipher.getInstance("AES/GCM/NoPadding");
        cipher.init(Cipher.DECRYPT_MODE,key,new GCMParameterSpec(128,bytes,0,12));
        cipher.updateAAD(label.getBytes(StandardCharsets.UTF_8));
        return new String(cipher.doFinal(bytes,12,bytes.length-12),StandardCharsets.UTF_8);
    }
    private static JSONObject read(HttpURLConnection c) throws Exception {
        c.setConnectTimeout(8000);c.setReadTimeout(8000);c.setUseCaches(false);
        try{
            if(c.getResponseCode()!=200)throw new IOException("暂时无法连接");
            try(InputStream in=c.getInputStream();ByteArrayOutputStream out=new ByteArrayOutputStream()){
                byte[] bytes=new byte[4096];int n;
                while((n=in.read(bytes))!=-1){
                    if(out.size()+n>65536)throw new IOException("设置响应过大");
                    out.write(bytes,0,n);
                }
                return new JSONObject(out.toString("UTF-8"));
            }
        }finally{c.disconnect();}
    }
    private static JSONObject serverStatus(TrustedOrigin origin,String cookie) throws Exception {
        if(!origin.value.startsWith("https://"))throw new Failure("本机聊天需要安全连接，请使用 HTTPS 服务器网址。");
        if(cookie==null)throw new Failure("请先登录服务器。");
        HttpURLConnection c=origin.open("/api/status");
        c.setRequestProperty("Cookie",cookie);
        JSONObject status=read(c);
        if(!status.optBoolean("authenticated"))throw new Failure("登录已过期，请重新登录服务器。");
        if(status.optInt("phoneSync")!=1)throw new Failure("当前服务器还不支持本机聊天，请先升级服务器。");
        return status;
    }
    static CompanionProfile prepare(Context context,TrustedOrigin origin,String cookie) throws Exception {
        JSONObject status=serverStatus(origin,cookie);
        String installation=status.getJSONObject("appearance").getString("installationId");
        String scope=status.getString("appSessionScope");
        String version=status.getString("phoneDataVersion");
        if(!version.matches("[a-zA-Z0-9_-]{8,100}"))throw new IOException("无法核对资料版本");
        if(!installation.matches("[a-zA-Z0-9_-]{8,100}")||!scope.matches("[a-f0-9]{64}"))throw new IOException("无法核对服务器信息");
        String id=hex(MessageDigest.getInstance("SHA-256").digest((origin.value+"\n"+installation+"\n"+version).getBytes(StandardCharsets.UTF_8)));
        String key=prefs(context).getString("paired_key_"+id,null);
        SecretKey master=master(key==null);
        if(key==null)key=wrap(master,"data:"+id,random());
        else unwrap(master,"data:"+id,key);
        JSONObject credentials=new JSONObject().put("origin",origin.value).put("cookie",cookie)
                .put("installationId",installation).put("dataVersion",version).put("session",scope).put("localToken",random());
        return new CompanionProfile(id,wrap(master,"access:"+id,credentials.toString()),key);
    }
    boolean activate(Context context) {
        synchronized(CompanionProfile.class) {
            cached=null;
            return prefs(context).edit().putString(ACTIVE,id).putString(ACCESS,wrappedAccess)
                .putString("paired_key_"+id,wrappedKey).remove(LOCKED).putString(AppMode.KEY,"local").commit();
        }
    }
    static void configure(Context context,JSONObject config) throws Exception {
        if(!enabled(context))return;
        SharedPreferences p=prefs(context);
        String id=p.getString(ACTIVE,"");
        if(!id.matches("[a-f0-9]{64}"))throw new IOException("本机记录不匹配");
        SecretKey master=master(false);
        JSONObject profile=new JSONObject(unwrap(master,"access:"+id,p.getString(ACCESS,"")));
        if(!profile.getString("origin").equals(p.getString("server_origin","")))throw new IOException("本机记录属于其他服务器");
        profile.put("key",unwrap(master,"data:"+id,p.getString("paired_key_"+id,"")));
        config.put("phoneProfile",profile).put("data",new java.io.File(context.getFilesDir(),"phone-local/"+id).getAbsolutePath());
        synchronized(CompanionProfile.class) {
            if(!p.getBoolean(LOCKED,false) && id.equals(p.getString(ACTIVE,null))) {
                cached=new CachedSession(id,profile.getString("localToken"));
            }
        }
    }
    static String status(String origin) throws Exception {
        TrustedOrigin local=TrustedOrigin.parse(origin);
        String gate=LocalNodeServer.gate(local.value);
        if(gate==null)throw new IOException("本机正在启动");
        HttpURLConnection c=local.open("/__local/phone-status");
        c.setRequestMethod("POST");c.setRequestProperty("X-Pipi-Local-Gate",gate);
        return PhoneSyncStatus.describe(read(c));
    }
}
