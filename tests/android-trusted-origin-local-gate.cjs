'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const root = path.resolve(__dirname, '..');
const jdk = process.env.JAVA_HOME;
if (!jdk) throw new Error('JAVA_HOME is required to run TrustedOriginLocalGateTest');
const output = path.join(root, 'android', 'build', '016-trusted-origin-test');
const src = path.join(output, 'src');
const classes = path.join(output, 'classes');
for (const dir of [path.join(src,'android/os'),path.join(src,'android/net'),path.join(src,'com/pipiphone/app'),classes]) fs.mkdirSync(dir,{recursive:true});
const stubs = {
 'android/os/Build.java': `package android.os; public final class Build { public static String FINGERPRINT="test",MODEL="test",HARDWARE="test"; public static String[] SUPPORTED_ABIS={"x86_64"}; }`,
 'android/net/Uri.java': `package android.net; public final class Uri { final java.net.URI value; private Uri(String s){value=java.net.URI.create(s);} public static Uri parse(String s){return new Uri(s);} public String getScheme(){return value.getScheme();} public String getHost(){return value.getHost();} public int getPort(){return value.getPort();} public String getPath(){return value.getPath();} public String toString(){return value.toString();} }`,
 'com/pipiphone/app/LocalNodeServer.java': `package com.pipiphone.app; final class LocalNodeServer { static String origin,secret; static String gate(String value){return value!=null&&value.equals(origin)?secret:null;} }`
};
for (const [name,source] of Object.entries(stubs)) fs.writeFileSync(path.join(src,name),source);
const production = path.join(root,'android/app/src/main/java/com/pipiphone/app/TrustedOrigin.java');
execFileSync(path.join(jdk,'bin','javac'+(process.platform==='win32'?'.exe':'')),['-encoding','UTF-8','-d',classes,...Object.keys(stubs).map(name=>path.join(src,name)),production,path.join(root,'android/tests/TrustedOriginLocalGateTest.java')],{stdio:'inherit'});
execFileSync(path.join(jdk,'bin','java'+(process.platform==='win32'?'.exe':'')),['-cp',classes,'com.pipiphone.app.TrustedOriginLocalGateTest'],{stdio:'inherit'});
