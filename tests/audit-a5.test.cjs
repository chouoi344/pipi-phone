// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const S=require('../lib/state.cjs');
const Models=require('../lib/engine/models.cjs');
const Moments=require('../lib/engine/modules/life-moments.cjs');

// Keep photo permission and captioning available so a text-only post cannot pass
// just because the role was forbidden to share photos.
for(const scenario of [
  {name:'只有识图模型，聊天仍返回配图提示',image:'missing',prompt:'公园树木'},
  {name:'指定的生图模型停用，聊天仍返回配图提示',image:'disabled',prompt:'公园树木'},
  {name:'生图模型可用，聊天没有请求配图',image:'ready'}
]){
  test('生活朋友圈只发文字且不调用生图或识图：'+scenario.name,async()=>{
    const s=S.initial();
    S.apply(s,'role.save',{name:'散步好友',momentsAutoEnabled:true,momentsPhotoMode:'on'});
    const roleId=s.roles[0].id;
    const ai=Models.sanitize(s.settings.ai);
    const models=[{id:'vision',sourceId:'fixture',kind:'chat',model:'vision',capabilities:['text','image']}];
    if(scenario.image!=='missing'){
      models.push({id:'draw',sourceId:'image',kind:'image',model:'draw',enabled:scenario.image==='ready',capabilities:[]});
    }
    Models.save(s,{
      sources:[...ai.sources,...models.map(({kind,sourceId})=>({id:sourceId,kind,name:'模拟渠道',baseUrl:'https://isolated.invalid/v1',key:'fixture-only'}))],
      models,assign:{...ai.assign,chat:'vision',caption:'vision',image:scenario.image==='missing'?'':'draw'}
    });
    assert.equal(Moments.canAttachPhoto(s,roleId),true);
    assert.equal(Models.resolve(s,'caption').id,'vision');
    assert.equal(Moments.hasReadyImageModel(s),scenario.image==='ready');
    const now=Date.parse('2026-11-17T10:00:00Z');
    const currentSlot={startAt:now-60000,endAt:now+3600000,activity:'散步',scene:'公园',restType:'none'};
    const calls=[];
    const ctx={
      roleId,now,clock:()=>now,getState:()=>s,mutate:fn=>({value:fn(s)}),
      scheduleSnapshot:()=>({day:'2026-11-17',version:'v1',phone:'free',currentSlot,mood:'平静'}),
      modelApi:{call:async(_s,req)=>{
        calls.push(req.purpose);
        return {message:JSON.stringify({skip:false,text:'出来走走。',imagePrompt:scenario.prompt})};
      }},
      generateRolePhoto:async()=>assert.fail('文字动态不应调用生图')
    };
    assert.equal((await Moments.runNow(ctx)).status,'published');
    await Moments.runNow(ctx);
    assert.deepEqual(calls,['chat']);
    assert.deepEqual(s.moments.map(m=>[m.authorId,m.content,m.images]),[[roleId,'出来走走。',[]]]);
    assert.equal(s.engine.data.selfie?.photos?.[roleId]?.length||0,0);
    assert.equal(s.messages.length,0);
  });
}
