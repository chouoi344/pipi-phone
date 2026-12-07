'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),S=require('../lib/state.cjs'),R=require('../lib/engine/registry.cjs'),A=require('../lib/engine/actions.cjs'),Life=require('../lib/engine/modules/life-moments.cjs');
const secret='我把蓝色方块藏在橡树下面了';
function fixture(){
 const s=S.initial();S.apply(s,'role.save',{name:'甲'});R.ensure(s);s.settings.timezone='UTC';const roleId=s.roles[0].id;
 Life.saveRoleSettings(s,roleId,{enabled:true});
 const at=Date.UTC(2026,10,20,10),ctx={getState:()=>s,mutate:fn=>({value:fn(s),state:s}),roleId,settings:R.values(s,'actions'),now:at,clock:()=>at,signal:new AbortController().signal,
 scheduleSnapshot:()=>({day:'2026-11-20',version:'v',phone:'free',mood:'平静',currentSlot:{activity:'阅读',startAt:at-60000,endAt:at+3600000}})};
 return {s,ctx,roleId};
}
module.exports={fixture};
for(const recalled of [false,true])test('公开动作拒绝私聊逐字引用，稀疏写入也拒绝：'+recalled,async()=>{
 const {s,ctx,roleId}=fixture();
 s.messages.push({id:'source',roleId,sender:'user',type:'text',content:recalled?'用户撤回了一条消息':secret,meta:recalled?{kind:'recalled',recalledBy:'user',recalledText:secret}:{}});
 s.moments.push({id:'moment',authorId:roleId,content:'动态',visibility:'all',comments:[],likes:[],mentions:[],createdAt:ctx.now});
 const sparse={...ctx,mutate:fn=>{const d={...s,messages:[]};return {value:fn(d),state:d};}};
 for(const [name,args]of [['post_moment',{text:secret}],['comment_moment',{text:secret,momentId:'moment'}]])
   await assert.rejects(A.execute(name,args,sparse),{code:'MOMENT_PRIVATE_QUOTE'});
 assert.equal(s.moments.length,1);assert.equal(s.moments[0].comments.length,0);
});
test('自动分享不保存抄原话的决定，下次允许换一种说法',async()=>{
 const {s,ctx,roleId}=fixture();S.message(s,s.roles[0],'user',secret);
 let calls=0;ctx.modelApi={call:async()=>({message:{content:JSON.stringify({skip:false,text:++calls===1?secret:'今天在户外散步，心情很好。'})}})};
 await assert.rejects(Life.runNow(ctx),{code:'MOMENT_PRIVATE_QUOTE'});
 const record=Object.values(s.engine.data.lifeMoments.records[roleId])[0];
 assert.equal(record.status,'failed');assert.equal(record.decision,undefined);assert.equal(s.moments.length,0);
 record.retryAt=0;await Life.runNow(ctx);assert.equal(s.moments.length,1);
});
test('标点和语音标签不绕过检查，只有五字相同可以发',()=>{
 const {s,roleId}=fixture();S.message(s,s.roles[0],'user',secret);
 assert.throws(()=>Life.assertNoPrivateQuote(s,roleId,'[轻笑]我 把，蓝色方块藏在橡树下面了。'),{code:'MOMENT_PRIVATE_QUOTE'});
 assert.doesNotThrow(()=>Life.assertNoPrivateQuote(s,roleId,'蓝色方块藏，今天换个地方吧。'));
});
