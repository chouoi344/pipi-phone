// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
// Compare *local* build inputs with a clean, already extracted distribution.
// No network access, no copying, no reading deployment config, accounts, or signing keys.
const fs=require('node:fs');
const path=require('node:path');
const {createHash}=require('node:crypto');
const root=path.resolve(__dirname,'..');
const required=[
  'server.cjs','package.json','package-lock.json','LICENSE','LICENSE-MIT.txt','THIRD_PARTY_NOTICES.md',
  'Dockerfile','.dockerignore','README.md','INSTALL.zh-CN.md','start.cmd','start.sh',
  'compose.yaml','compose.https.yaml','compose.fcm.yaml','compose.updates.yaml',
  'scripts/build-assets.cjs','scripts/build-local-server.cjs','scripts/build-license-notices.cjs',
  'scripts/install-https.py','scripts/compose-updater.cjs','scripts/migrate-messages.cjs',
  'scripts/render-phone-icons.cjs','scripts/prepare-icons.cjs','scripts/check-source-match.cjs',
  'android/gradlew','android/gradlew.bat','android/build.gradle','android/settings.gradle',
  'android/gradle.properties','android/app/build.gradle','android/app/fcm.gradle',
  'android/write-manifest.cjs','android/README.md','android/FCM.md'
];
const trees=['lib','public','src/web','legal','deploy','android/gradle/wrapper','android/app/src'];
const privateName=/(?:^|\/)(?:\.env(?:\..*)?|google-services\.json|local\.properties|.*\.(?:jks|keystore|key|p12|sqlite|sqlite3|db|log))$/i;
const sha=b=>createHash('sha256').update(b).digest('hex');
function inputs(base=root){
  base=fs.realpathSync(base);
  const result={};
  function safe(name){
    const full=path.join(base,name);
    const rel=path.relative(base,fs.realpathSync(full));
    if(rel.startsWith('..')||path.isAbsolute(rel)||fs.lstatSync(full).isSymbolicLink())throw Error('拒绝链接 '+name);
    return full;
  }
  function add(name){
    if(privateName.test(name)||(/\.pem$/i.test(name)&&!name.endsWith('/waterdrop-public.pem')))throw Error('请移出本地配置或密钥文件 '+name);
    const file=safe(name);
    if(!fs.statSync(file).isFile())throw Error('缺少普通文件 '+name);
    let bytes=fs.readFileSync(file);
    // Ignore Git checkout line endings for text only. Preserve media, jars and fonts byte for byte.
    if((/\.(?:txt|js|cjs|css|md|java|gradle|svg|xml|json|html|webmanifest|py|properties|yaml|sh|cmd|bat|pem)$/i.test(name)||/(?:^|\/)(?:Dockerfile|Caddyfile|gradlew|LICENSE|\.dockerignore|.*-LICENSE)$/.test(name))&&!bytes.includes(0)){
      bytes=Buffer.from(bytes.toString('utf8').replace(/\r\n/g,'\n'));
      if(/-----BEGIN (?:RSA |EC |OPENSSH |ENCRYPTED )?PRIVATE KEY-----/.test(bytes.toString()))throw Error('源码内含私钥 '+name);
    }
    result[name]=sha(bytes);
  }
  function visit(dir){
    for(const ent of fs.readdirSync(safe(dir),{withFileTypes:true})){
      const name=dir+'/'+ent.name;
      if(name==='android/app/src/main/assets/phone'||name==='android/app/src/main/assets/local-server')continue;
      if(ent.isDirectory())visit(name);
      else add(name);
    }
  }
  required.forEach(add);
  trees.forEach(visit);
  return Object.fromEntries(Object.entries(result).sort(([a],[b])=>a<b?-1:a>b?1:0));
}
function compare(expected,candidate){
  const differences=[...new Set([...Object.keys(expected),...Object.keys(candidate)])].filter(k=>candidate[k]!==expected[k]);
  if(differences.length)throw Error('源码输入不一致 '+differences.length+' 项\n'+differences.slice(0,20).join('\n'));
}
if(require.main===module){
  const other=process.argv[2],map=inputs();
  if(other&&other!=='--json'){
    if(fs.realpathSync(other)===fs.realpathSync(root))throw Error('请指定另一份解压后的源码目录');
    compare(map,inputs(other));
  }
  console.log(JSON.stringify({files:Object.keys(map).length,sha256:sha(JSON.stringify(map)),matched:other&&other!=='--json'?true:undefined,inputs:other==='--json'?map:undefined},null,2));
}
module.exports={inputs,compare};
