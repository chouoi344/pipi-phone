// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
// Offline consistency check. Never executes the binaries being inspected.
const fs=require('node:fs');
const path=require('node:path');
const {createHash}=require('node:crypto');
const {parseArgs,isDeepStrictEqual}=require('node:util');
const root=path.resolve(__dirname,'..');
const bytes=file=>fs.readFileSync(file);
const sha=value=>createHash('sha256').update(value).digest('hex');
const load=(base,file)=>bytes(path.join(base,file));
const string=(base,file)=>load(base,file).toString('utf8');
const json=(base,file)=>JSON.parse(string(base,file));
const guard=(ok,msg)=>{if(!ok)throw new Error(msg);};

// These values cover the reviewed upstream artifacts, not every development tool.
const caddy='caddy-2.11.9-MODULE-NOTICES.txt';
const libvips='sharp-libvips-1.3.4-SOURCES-AND-LICENSES.txt';
const common={
  'dexie-4.4.7-LICENSE':'cb5e8e7e5f4a3988e1063c142c60dc2df75605f4c46515e776e3aca6df976e14',
  'dexie-4.4.7-NOTICE':'6176d2e8a3fd8a881828a1a27bbcc5a9e03a75f437ce3c4ddbedd94fdac475c1'
};
const server={
  'web-push-3.6.7-LICENSE':'1fe5dbc03ffe518da23f1297de78ab5612532eddca93cca287a8dfaf4ad7ddce',
  'web-push-3.6.7-DEPENDENCY-NOTICES.txt':'266d1e8a540d9933d12e0cdcfcec63036a8ea6b4ebf33d837dc90267ea633523',
  [caddy]:'e2e266083a73fe7b8378e88fd552faeac49fe46a072778cf94c9de7841d5de8d',
  [libvips]:'2a1f41e3f799bd633275a523adb2b155d1d37babdc8b0f38125461a525635cc9',
  'Go-LICENSE':'911f8f5782931320f5b8d1160a76365b83aea6447ee6c04fa6d5591467db9dad',
  'Go-PATENTS':'96f408bfae65bf137fc2525d3ecb030271c50c1e90799f87abf8846d8dd505cc',
  'caddy-2.11.9-LICENSE':'cfc7749b96f63bd31c3c42b5c471bf756814053e847c10f3eb003417bc523d30',
  'sharp-libvips-1.3.4-THIRD-PARTY-NOTICES.md':'6f0d5086e3bcbee12bcdacf5878b31d1104002aeecaeb241d3fff466108082fe',
  'GPL-3.0.txt':'fb981668c18a279e285fc4d83fba1e836cc84dd4daa73c9697d3cfd2d8aca6e0',
  'LGPL-3.0.txt':'996af0513df21f7496288951c41428a03c174e9e4a9d63665c57d670f845ccb1',
  'sharp-0.35.5-LICENSE':'73ba74dfaa520b49a401b5d21459a8523a146f3b7518a833eea5efa85130bf68',
  'detect-libc-2.1.2-LICENSE':'b40930bbcf80744c86c46a12bc9da056641d722716c378f5659b9e555ef833e1',
  'semver-7.8.6-LICENSE':'4ec3d4c66cd87f5c8d8ad911b10f99bf27cb00cdfcff82621956e379186b016b',
  '@img-colour-1.1.0-LICENSE.md':'e2eaa4603c14cb26f301e88648c12a853fa3f0f5da6d4b0972958c666e7f2ab8'
};
const javet={
  LICENSE:'cfc7749b96f63bd31c3c42b5c471bf756814053e847c10f3eb003417bc523d30',
  'LICENSE.node':'148eacf7863ef4329224a29398623077200a27194aa075569faf4a0a85566ca5',
  'LICENSE.v8':'4af93c12062c58058378de2397dc1c92bbff9ddfb1d583a01c84127557ce97ca'
};
function verifyFiles(base,entries){
  for(const [name,expected] of Object.entries(entries)){
    guard(sha(load(base,name))===expected,'声明或制品与已复核版本不同，请检查 '+name);
  }
}
function checkInputs(pkg,lock,android,fcm,push){
  const rows=Object.entries(lock.packages).filter(([name,p])=>name&&!p.dev)
    .map(([name,p])=>[name,p.version,p.license,p.integrity]).sort();
  guard(isDeepStrictEqual(pkg.dependencies,lock.packages[''].dependencies)&&
    isDeepStrictEqual(pkg.dependencies,{dexie:'4.4.7',sharp:'0.35.5','web-push':'3.6.7'})&&!Object.keys(pkg.optionalDependencies||{}).length,
    '项目的生产依赖已变化');
  guard(sha(JSON.stringify(rows))==='2ec0aa8edbce9467ca0a6eb127d7300d6dfb06a69d84b02c4f87abb2e201134c',
    '生产依赖锁定项已变化，请重新核对许可和平台包');
  const list=text=>[...text.matchAll(/\b(?:api|implementation|runtimeOnly)\s*\(?\s*['"]([^'"]+)['"]/g)].map(m=>m[1]);
  guard(isDeepStrictEqual(list(android),['com.caoccao.javet:javet-node-android-i18n:5.0.11']),'普通安卓依赖已变化');
  guard(isDeepStrictEqual(list(fcm),['com.google.firebase:firebase-messaging:26.0.2'])&&
    sha(JSON.stringify(Object.entries(push).sort()))==='cc75bd682aeae39db8f584e9f64ef272d2acea81fe5153b4126d6d187a4e71d5',
    '可选推送依赖已变化，请重新核对 Maven 清单与随附声明');
  return {productionCandidates:rows.length,optionalPushComponents:Object.keys(push).length};
}
function checkLinux(base,go,vips){
  const app=path.join(base,'app');
  verifyFiles(path.join(app,'legal/common'),common);
  verifyFiles(path.join(app,'legal/server'),server);
  const binary=sha(load(base,'usr/bin/caddy'));
  const builds=[...go.matchAll(/^Linux (amd64|arm64) [^\n]+\nArchive SHA-512: \w+\nBinary SHA-256: (\w+)$/gm)];
  const match=builds.find(m=>m[2]===binary);
  guard(match,'Caddy 与已复核的两份 Linux 二进制均不匹配');
  const arch=match[1]==='amd64'?'x64':'arm64';
  const libraries=Object.fromEntries(vips.split('\n').filter(row=>row.startsWith('Binary\t'))
    .map(row=>row.split('\t')).filter(([,name])=>name.endsWith('-'+arch))
    .map(([,name,,resource,digest])=>[name+'/'+resource,digest]));
  guard(Object.keys(libraries).length===3,'缺少图像处理文件摘要');
  verifyFiles(path.join(app,'node_modules'),libraries);
  return {architecture:match[1],verified:['caddy',...Object.keys(libraries)]};
}
function check({linuxRoot}={}){
  const legal=path.join(root,'legal/server');
  verifyFiles(path.join(root,'legal/common'),common);
  verifyFiles(legal,server);
  verifyFiles(path.join(root,'legal/android/javet-5.0.11'),javet);
  const out=checkInputs(json(root,'package.json'),json(root,'package-lock.json'),string(root,'android/app/build.gradle'),
    string(root,'android/app/fcm.gradle'),json(root,'android/app/src/fcm/notices/components.json'));
  const docker=string(root,'Dockerfile');
  guard(/^FROM caddy:2\.11\.9-alpine AS gateway\s*$/m.test(docker)&&docker.includes('legal/common/ ./legal/common/')&&docker.includes('legal/server/ ./legal/server/'),
    '服务器镜像入口或声明复制规则有变');
  const go=string(legal,caddy),vips=string(legal,libvips);
  out.caddyModules=go.match(/^Module\t/gm).length;
  out.librarySourceEntries=vips.match(/^Source\t/gm).length;
  if(linuxRoot)out.linux=checkLinux(linuxRoot,go,vips);
  return out;
}
if(require.main===module){
  const {values}=parseArgs({options:{'linux-root':{type:'string'}}});
  console.log(JSON.stringify(check({linuxRoot:values['linux-root']}),null,2));
}
module.exports={check,checkInputs};
