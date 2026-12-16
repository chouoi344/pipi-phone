// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
const fs=require('node:fs/promises');
const path=require('node:path');
const {createHash}=require('node:crypto');
const S=require('../state.cjs');
const Media=require('../media-store.cjs');

// Resolve requests only through the packaged catalog, never through a client path.
const catalog=[require('./gege/manifest.json')];
const files=item=>[item.avatar,...item.faceReferences,...item.bodyReferences];
function find(id){
  const item=catalog.find(entry=>entry.id===id);
  if(!item)S.fail('未找到内置设定',404,'PRESET_NOT_FOUND');
  return item;
}
const linkKey=item=>'builtinPreset:'+item.id;
function existing(state,item,linkedId){
  return state.rolePersonas.find(p=>p.id===linkedId)||
    state.rolePersonas.find(p=>p.name===item.name&&p.prompt===item.prompt);
}
function mapImages(item,url){
  return {avatar:url(item.avatar),faceReferences:item.faceReferences.map(url),bodyReferences:item.bodyReferences.map(url)};
}
function describe(state,item,getMeta,detail=false){
  const {id,name,city,prompt}=item,linkedId=getMeta(linkKey(item));
  const persona=existing(state,item,linkedId);
  const images=mapImages(item,file=>'/api/preset-market/builtin/'+id+'/'+file+'?v='+item.sha256[file].slice(0,16));
  return {id,name,city,...images,...(detail?{prompt}:{snippet:prompt.trim().replace(/\s+/g,' ').slice(0,180)}),
    personaId:persona?.id||'',linked:Boolean(persona&&persona.id===linkedId)};
}
async function asset(item,file){
  if(!files(item).includes(file))S.fail('未找到设定图片',404,'NOT_FOUND');
  const bytes=await fs.readFile(path.join(__dirname,item.id,file));
  if(createHash('sha256').update(bytes).digest('hex')!==item.sha256[file]){
    S.fail('内置设定图片不完整',409,'PRESET_IMAGE_INVALID');
  }
  return bytes;
}
async function prepare(item){
  return Promise.all(files(item).map(async file=>({file,bytes:await asset(item,file)})));
}
function insert(state,item,images,dataDir){
  // Validate the persona and its quota before writing any media. The addresses
  // must be the ones produced by the same content-addressed store as uploads.
  const url=file=>'/api/media/'+item.sha256[file]+path.extname(file);
  const {name,prompt,city}=item;
  S.apply(state,'rolePersona.save',{name,prompt,city,...mapImages(item,url),folderId:''});
  for(const {file,bytes} of images){
    if(Media.saveImage(dataDir,bytes)!==url(file))S.fail('内置设定图片校验失败',409,'PRESET_IMAGE_INVALID');
  }
  return state.rolePersonas.at(-1);
}
module.exports={catalog,find,linkKey,existing,describe,asset,prepare,insert};
