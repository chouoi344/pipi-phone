'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),sharp=require('sharp');
const Stickers=require('../lib/engine/stickers.cjs'),{sampleState}=require('../scripts/sample-data.cjs');
test('429 retry-after pauses sticker queue and close interrupts the wait',async()=>{
 const state=sampleState();state.stickers=[];state.settings.ai.sources=[{id:'fixture',name:'fixture',baseUrl:'https://fixture.invalid/v1',key:'fixture-key',builtin:false}];state.settings.ai.models=[{id:'fixture-model',sourceId:'fixture',model:'fixture',kind:'chat',capabilities:['image'],maxContextTokens:128000}];state.settings.ai.assign.caption='fixture-model';
 for(let i=0;i<5;i++){const image='data:image/png;base64,'+(await sharp({create:{width:1,height:1,channels:4,background:{r:i*30,g:20,b:30,alpha:1}}}).png().toBuffer()).toString('base64');state.stickers.push({id:'sticker-'+i,name:'sticker-'+i,image});}
 Stickers.ensure(state);let calls=0;for(const image of state.stickers)Stickers.ensure(state)[Stickers.key(image.image)].status='queued';
 const queue=Stickers.create({getState:()=>state,mutate:fn=>fn(state),dataDir:null,modelApi:{call:async()=>{calls++;throw Object.assign(new Error('limited'),{upstreamStatus:429,resHeaders:{'retry-after':'2'}});}}});
 queue.recover();await new Promise(resolve=>setTimeout(resolve,1900));assert.equal(calls,1,'429 retry-after must pause later images');
 const started=Date.now();await queue.close();assert.ok(Date.now()-started<150,'close should interrupt retry wait');
});
