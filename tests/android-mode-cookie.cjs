'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const root = path.resolve(__dirname, '..');
const jdk = process.env.JAVA_HOME;
if (!jdk) throw new Error('JAVA_HOME is required to run ModeSessionCookiesTest');
const binary = name => path.join(jdk, 'bin', name + (process.platform === 'win32' ? '.exe' : ''));
const output = path.join(root, 'android', 'build', '016-mode-cookie-test');
const src = path.join(output, 'src');
const classes = path.join(output, 'classes');
for (const dir of [path.join(src, 'android/content'), path.join(src, 'android/webkit'), path.join(src, 'android/os'), path.join(src, 'com/pipiphone/app'), classes]) fs.mkdirSync(dir, { recursive: true });
const stubs = {
 'android/content/SharedPreferences.java': `package android.content; public interface SharedPreferences { boolean contains(String key); String getString(String key,String fallback); Editor edit(); interface Editor { Editor putString(String key,String value); Editor remove(String key); boolean commit(); void apply(); } }`,
 'android/content/Context.java': `package android.content; public abstract class Context { public static final int MODE_PRIVATE=0; public abstract SharedPreferences getSharedPreferences(String name,int mode); }`,
 'android/webkit/ValueCallback.java': `package android.webkit; public interface ValueCallback<T> { void onReceiveValue(T value); }`,
 'android/webkit/CookieManager.java': `package android.webkit; public final class CookieManager { private static final CookieManager INSTANCE=new CookieManager(); private final java.util.Map<String,String> values=new java.util.LinkedHashMap<>(); public static CookieManager getInstance(){return INSTANCE;} public String getCookie(String url){return String.join("; ",values.values());} public void setCookie(String url,String cookie,ValueCallback<Boolean> callback){int end=cookie.indexOf(';');String pair=end<0?cookie:cookie.substring(0,end);String name=pair.substring(0,pair.indexOf('='));if(cookie.contains("Max-Age=0"))values.remove(name);else values.put(name,pair);if(callback!=null)callback.onReceiveValue(true);} }`,
 'android/os/Build.java': `package android.os; public final class Build { public static String FINGERPRINT="test",MODEL="test",HARDWARE="test"; public static String[] SUPPORTED_ABIS={"x86_64"}; }`,
 'android/net/Uri.java': `package android.net; public final class Uri { final java.net.URI value; private Uri(String s){value=java.net.URI.create(s);} public static Uri parse(String s){return new Uri(s);} public String getScheme(){return value.getScheme();} public String getHost(){return value.getHost();} public String getPath(){return value.getPath();} public String toString(){return value.toString();} }`,
 'com/pipiphone/app/LocalNodeServer.java': `package com.pipiphone.app; final class LocalNodeServer { static String gate(String origin){return null;} }`
};
for (const [name, source] of Object.entries(stubs)) { const file=path.join(src,name);fs.mkdirSync(path.dirname(file),{recursive:true});fs.writeFileSync(file,source); }
const production = path.join(root, 'android/app/src/main/java/com/pipiphone/app');
execFileSync(binary('javac'), ['-encoding','UTF-8','-d',classes,
  ...Object.keys(stubs).map(name=>path.join(src,name)), path.join(production,'AppMode.java'), path.join(production,'ModeSessionCookies.java'), path.join(production,'TrustedOrigin.java'), path.join(root,'android/tests/ModeSessionCookiesTest.java')], {stdio:'inherit'});
execFileSync(binary('java'), ['-cp',classes,'com.pipiphone.app.ModeSessionCookiesTest'], {stdio:'inherit'});
