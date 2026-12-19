// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
const fs=require('node:fs/promises'),path=require('node:path'),crypto=require('node:crypto');
const project=path.join(__dirname,'..');
const runtimeFiles=['server.cjs','package.json','scripts/migrate-messages.cjs','public/emoji.js','public/chat-text.js','public/moment-visibility.js','public/worldbook-patterns.js','public/chat-readiness.js','public/model-protocols.js','public/network-request.js'];
async function build(output,phone){
  output=path.resolve(output);phone=await fs.realpath(phone);
  const contains=(root,file)=>{const relative=path.relative(root,file);return !relative||(!path.isAbsolute(relative)&&relative!=='..'&&!relative.startsWith('..'+path.sep));};
  function checkOutput(){
    if(contains(output,project)||contains(output,phone)||contains(phone,output)||contains(path.join(project,'lib'),output))throw Error('Local server output must be separate from source and phone assets: '+output);
  }
  checkOutput();
  const web=await fs.readFile(path.join(phone,'bundle.json')),bundle=JSON.parse(web);
  const names=[...runtimeFiles];
  async function walk(relative){
    for(const entry of await fs.readdir(path.join(project,relative),{withFileTypes:true})){
      const name=relative+'/'+entry.name;
      if(entry.isDirectory())await walk(name);else if(entry.isFile())names.push(name);
    }
  }
  await walk('lib');names.sort();
  if(!names.includes('lib/engine/usage-store.cjs'))throw Error('Missing usage ledger runtime');
  if(!names.includes('lib/phone-chunks.cjs'))throw Error('Missing paired transfer runtime');
  await fs.mkdir(output,{recursive:true});output=await fs.realpath(output);checkOutput();
  async function outputFile(name){
    if(typeof name!=='string'||!name||name.includes('\\')||path.isAbsolute(name)||name.split('/').some(part=>!part||part==='.'||part==='..'))throw Error('Invalid generated runtime path: '+name);
    const target=path.resolve(output,name);
    if(!contains(output,target))throw Error('Invalid generated runtime path: '+name);
    let current=output;
    for(const part of name.split('/')){
      current=path.join(current,part);
      try{if((await fs.lstat(current)).isSymbolicLink())throw Error('Generated runtime path must not use a symbolic link: '+current);}
      catch(error){if(error.code==='ENOENT')break;throw error;}
    }
    return target;
  }
  let previous;
  try{previous=JSON.parse(await fs.readFile(await outputFile('manifest.json'),'utf8'));}catch(error){if(error.code!=='ENOENT')throw error;}
  if(previous&&!Array.isArray(previous.files))throw Error('Invalid previous local server manifest');
  // Only retire files owned by the previous manifest; keep unowned user files.
  const stale=await Promise.all((previous?.files||[]).filter(name=>!names.includes(name)).map(outputFile));
  for(const file of stale)await fs.rm(file,{force:true});
  const hash=crypto.createHash('sha256');
  for(const name of names){
    const bytes=await fs.readFile(path.join(project,name));
    hash.update(name+'\0').update(bytes).update('\0');
    const file=await outputFile(name);
    await fs.mkdir(path.dirname(file),{recursive:true});
    await fs.writeFile(file,bytes);
  }
  const manifest={sha256:hash.update(web).digest('hex'),webSha256:bundle.sha256,files:names,web:['bundle.json',...Object.keys(bundle.assets).map(name=>name.slice(1))]};
  await fs.writeFile(await outputFile('manifest.json'),JSON.stringify(manifest)+'\n');
  return manifest;
}
if(require.main===module){
  const {parseArgs}=require('node:util'),{values}=parseArgs({options:{out:{type:'string'},phone:{type:'string'}}});
  build(values.out||path.join(project,'android/app/build/generated/localAssets/local-server'),values.phone||path.join(project,'android/app/src/main/assets/phone')).then(manifest=>console.log(manifest.sha256,manifest.files.length+' runtime files')).catch(error=>{console.error(error);process.exitCode=1;});
}
module.exports={build};
