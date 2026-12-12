// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),{createHash}=require('node:crypto');
function verifyMergedAssets(directory){
  const phone=path.join(directory,'phone'),runtime=path.join(directory,'local-server');
  const webBytes=fs.readFileSync(path.join(phone,'bundle.json')),bundle=JSON.parse(webBytes);
  const manifest=JSON.parse(fs.readFileSync(path.join(runtime,'manifest.json'),'utf8'));
  const webHash=createHash('sha256');
  for(const [name,version]of Object.entries(bundle.assets).sort(([a],[b])=>a.localeCompare(b,'en'))){
    const bytes=fs.readFileSync(path.join(phone,name.slice(1)));
    assert.equal(createHash('sha256').update(bytes).digest('hex').slice(0,16),version,'Merged phone asset version: '+name);
    webHash.update(name.slice(1)+'\n').update(bytes).update('\n');
  }
  assert.equal(webHash.digest('hex'),bundle.sha256,'Merged phone bytes must match bundle.json');
  assert.equal(manifest.webSha256,bundle.sha256,'Local server and phone must use the same Web build');
  assert.deepEqual(manifest.web,['bundle.json',...Object.keys(bundle.assets).map(name=>name.slice(1))],'Local server must extract the complete phone bundle');
  for(const name of ['server.cjs','package.json','scripts/migrate-messages.cjs','public/emoji.js','public/moment-visibility.js','lib/android-assets.cjs'])assert.ok(manifest.files.includes(name),'Local server runtime includes '+name);
  const runtimeHash=createHash('sha256');
  for(const name of manifest.files)runtimeHash.update(name+'\0').update(fs.readFileSync(path.join(runtime,name))).update('\0');
  assert.equal(runtimeHash.update(webBytes).digest('hex'),manifest.sha256,'Merged runtime bytes and phone bundle must match local-server/manifest.json');
  return {directory,webSha256:bundle.sha256,runtimeSha256:manifest.sha256,webFiles:Object.keys(bundle.assets).length,runtimeFiles:manifest.files.length};
}
module.exports={verifyMergedAssets};
