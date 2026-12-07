'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),S=require('../lib/state.cjs'),R=require('../lib/engine/registry.cjs'),Life=require('../lib/engine/modules/life-moments.cjs'),A=require('../lib/engine/actions.cjs');
function fixture(){
 const s=S.initial();S.apply(s,'role.save',{name:'甲'});R.ensure(s);const roleId=s.roles[0].id,at=Date.UTC(2026,10,20,10);
 Life.saveRoleSettings(s,roleId,{enabled:true});s.moments.push({id:'m',authorId:roleId,content:'读书的一天',visibility:'all',comments:['c1','c2'].map(id=>({id,authorId:'me',content:'今天很好',createdAt:at})),likes:[],mentions:[],createdAt:at});
 const ctx={getState:()=>s,mutate:fn=>({value:fn(s),state:s}),roleId,settings:R.values(s,'actions'),now:at,clock:()=>at,signal:new AbortController().signal,scheduleSnapshot:()=>({day:'2026-11-20',phone:'free',currentSlot:{startAt:at,endAt:at+3600000}}),modelApi:{call:async()=>({message:{content:'{"skip":false,"text":"今天很好"}'}})}};
 return {s,ctx,roleId};
}
test('自动回复评论记录回复谁，同次保存就有未读提醒',async()=>{
 const {s,ctx}=fixture();await Life.respondComments(ctx);const reply=s.moments[0].comments.at(-1);
 assert.equal(reply.replyTo,'c1');assert.equal(reply.replyToAuthorId,'me');
 assert.equal(s.momentNotifications[0].id,'comment:m:'+reply.id);assert.equal(s.momentNotifications[0].read,false);
 const restored=structuredClone(s);S.validateBackup({format:'pipi-phone',version:1,state:S.backupState(restored)},s);assert.equal(restored.moments[0].comments.at(-1).replyTo,'c1');
});
test('过期的内部评论目标拒绝；普通评论没有回复标记',async()=>{
 const {s,ctx}=fixture();await assert.rejects(A.execute('comment_moment',{momentId:'m',text:'今天不错。'},{...ctx,momentReply:{momentId:'m',commentId:'gone'}}),/评论回复机会已失效/);
 await A.execute('comment_moment',{momentId:'m',text:'今天不错。'},ctx);assert.equal(s.moments[0].comments.at(-1).replyTo,undefined);
});
test('角色点赞用户动态，同一次写入生成提醒',async()=>{
 const {s,ctx}=fixture();s.moments[0].authorId='me';await A.execute('like_moment',{momentId:'m'},ctx);assert.equal(s.momentNotifications[0].type,'like');
});
