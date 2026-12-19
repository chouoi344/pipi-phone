// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const S=require('../lib/state.cjs'),R=require('../lib/engine/registry.cjs'),P=require('../lib/engine/pipeline.cjs');
function fixture(){
  const s=S.initial();S.apply(s,'role.save',{name:'好友',quietStart:'00:00',quietEnd:'00:00'});
  const r=s.roles[0],now=Date.UTC(2026,8,1,5);
  R.apply(s,'outreach',{quietHoursEnabled:false});
  S.apply(s,'moment.create',{mentions:[r.id,r.id],content:'优先提醒'});
  const post=s.moments[0];
  for(let i=0;i<8;i++)S.apply(s,'moment.create',{content:'普通动态'+i});
  return {s,r,post,now};
}
test('Station 3 C08 priority survives eight posts and is consumed only by a successful visible model turn',async()=>{
  const {s,r,post,now}=fixture();
  assert.deepEqual(post.pendingMentions,[r.id]);
  const ids=[];assert.match(P.turnContext(s,r,now,{momentIds:ids}),/优先提醒/);assert.equal(ids[0],post.id);
  const target=S.message(s,r,'user','下午好'),config={id:'chat',kind:'chat',sourceId:'qa',model:'mock',capabilities:['text'],maxContextTokens:128000};
  s.settings.ai.sources.push({id:'qa',name:'QA',kind:'chat',key:'fake',baseUrl:'https://isolated.invalid/v1'});
  s.settings.ai.models.push(config);s.settings.ai.assign.chat=config.id;
  let success=false;
  const run=()=>P.run({getState:()=>s,roleId:r.id,mutate:fn=>({state:s,value:fn(s)}),targetId:target.id,now:()=>now,
    modelApi:{resolve:()=>config,call:async(_,req)=>{
      const messages=await req.prepareMessages(config,req.messages);
      assert.match(JSON.stringify(messages),/优先提醒/);
      if(!success)throw Error('模拟断线');
      return {message:{content:'下午好。'},model:config,modelId:'chat'};
    }}});
  await assert.rejects(run(),/模拟断线/);assert.deepEqual(post.pendingMentions,[r.id]);
  success=true;await run();assert.equal(post.pendingMentions,undefined);
  assert.doesNotMatch(P.turnContext(s,r,now),/优先提醒/);
});
for(const reason of ['blocked','onlyChat','hideMyMoments','mute','delete','visibility'])test('Station 3 C08 invalidation '+reason,()=>{
  const {s,r,post,now}=fixture();
  if(reason==='mute')S.apply(s,'conversation.mute',{roleId:r.id,muted:true});
  else if(reason==='delete')S.apply(s,'moment.delete',{id:post.id});
  else if(reason==='visibility')post.visibility=[];
  else S.apply(s,'role.save',{id:r.id,permissions:{[reason]:true}});
  assert.doesNotMatch(P.turnContext(s,s.roles[0],now),/优先提醒/);
  if(!['delete','visibility'].includes(reason))assert.equal(post.pendingMentions,undefined);
});
