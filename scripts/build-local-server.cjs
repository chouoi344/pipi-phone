// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
const fs=require('node:fs/promises'),path=require('node:path'),crypto=require('node:crypto');
const project=path.join(__dirname,'..');
const runtimeFiles=['server.cjs','package.json','scripts/migrate-messages.cjs','public/emoji.js','public/moment-visibility.js'];
async function build(output,phone){
  const names=[...runtimeFiles];
  async function walk(relative){
    for(const entry of await fs.readdir(path.join(project,relative),{withFileTypes:true})){
      const name=relative+'/'+entry.name;
      if(entry.isDirectory())await walk(name);else if(entry.isFile())names.push(name);
    }
  }
  await walk('lib');names.sort();
  const hash=crypto.createHash('sha256');
  for(const name of names){
    const bytes=await fs.readFile(path.join(project,name));
    hash.update(name+'\0').update(bytes).update('\0');
    await fs.mkdir(path.dirname(path.join(output,name)),{recursive:true});
    await fs.writeFile(path.join(output,name),bytes);
  }
  const web=await fs.readFile(path.join(phone,'bundle.json'));
  const manifest={sha256:hash.update(web).digest('hex'),files:names,web:['bundle.json',...Object.keys(JSON.parse(web).assets).map(name=>name.slice(1))]};
  await fs.writeFile(path.join(output,'manifest.json'),JSON.stringify(manifest));
  return manifest;
}
if(require.main===module){
  const assets=path.join(project,'android/app/src/main/assets');
  build(path.join(project,'android/app/build/generated/localAssets/local-server'),path.join(assets,'phone')).then(manifest=>console.log(manifest.sha256,manifest.files.length+' runtime files'));
}
module.exports={build};
