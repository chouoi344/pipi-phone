// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),path=require('node:path'),{spawnSync}=require('node:child_process'),sharp=require('sharp');
const fs=require('node:fs'),os=require('node:os'),Models=require('../lib/engine/models.cjs'),Chat=require('../public/chat-readiness.js');
test('the four server sharp call sites use the Android bridge when sharp is absent',async t=>{
 const png=await sharp({create:{width:96,height:64,channels:4,background:{r:30,g:140,b:220,alpha:1}}}).png().toBuffer();
 const webp=await sharp(png).webp().toBuffer(),directory=fs.mkdtempSync(path.join(os.tmpdir(),'pipi-image-bridge-'));
 t.after(()=>fs.rmSync(directory,{recursive:true,force:true,maxRetries:3}));
 const result=spawnSync(process.execPath,[path.join(__dirname,'fixtures/local-image-processor-no-sharp.cjs'),png.toString('base64'),webp.toString('base64'),directory],{cwd:path.resolve(__dirname,'..'),encoding:'utf8',timeout:30000});
 assert.equal(result.status,0,result.stderr||result.stdout);
});
function configured(){
 const source={id:'site',baseUrl:'https://test.invalid/v1',key:'FAKE'};
 const model={id:'main',sourceId:'site',kind:'chat',model:'qa-vision',enabled:true,capabilities:['text','image']};
 const ai={sources:[source],models:[model],assign:{chat:model.id}};
 return {s:{settings:{ai}},ai,source,model};
}
test('dedicated caption stays separate from primary chat, even for stored image-only capabilities',()=>{
 const {s,ai,model}=configured();
 ai.models.push({...model,id:'caption',model:'qa-caption',capabilities:['image']});
 ai.assign.caption='caption';
 Models.migrate(s);
 assert.equal(Models.readyChatModel(s).id,model.id);
 const target=Models.resolveCaptionOrImageChat(s);
 assert.equal(target.model.id,'caption');assert.equal(target.modelId,undefined);
 ai.assign.chat='';
 assert.equal(Models.readyChatModel(s),null);
 assert.equal(Models.resolveCaptionOrImageChat(s).model.id,'caption');
 ai.assign.chat='main';ai.models[1].enabled=false;
 assert.equal(Models.resolveCaptionOrImageChat(s,{optional:true}),null);
 assert.equal(Models.readyChatModel(s).id,'main');
});
test('only a ready multimodal primary can substitute for an unassigned caption model',()=>{
 const {s,ai,model}=configured();
 Models.migrate(s);
 model.model='qa-image';
 assert.equal(Chat.status(Models.sanitize(ai)).ready,false);
 model.model='qa-vision';
 assert.equal(Chat.status(Models.sanitize(ai)).ready,true);
 assert.equal(Models.resolveCaptionOrImageChat(s).modelId,model.id);
 model.capabilities=['text'];
 assert.equal(Models.readyChatModel(s).id,model.id);
 assert.equal(Models.resolveCaptionOrImageChat(s,{optional:true}),null);
 for(const fields of [{capabilities:['image']},{kind:'image'},{kind:'tts'},{model:''},{enabled:false},{key:''},{fallback:true}]){
  const f=configured();
  if(fields.fallback)f.ai.assign={chat:'',chatFallbacks:['main']};
  else if('key' in fields)f.source.key=fields.key;
  else Object.assign(f.model,fields);
  Models.migrate(f.s);
  assert.equal(Chat.status(Models.sanitize(f.ai)).ready,false,JSON.stringify(fields));
  assert.equal(Models.readyChatModel(f.s),null);
  assert.equal(Models.resolveCaptionOrImageChat(f.s,{optional:true}),null);
 }
});
