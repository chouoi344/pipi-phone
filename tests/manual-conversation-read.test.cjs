'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),vm=require('node:vm');
const S=require('../lib/state.cjs'),Pages=require('../public/message-pages.js'),Sync=require('../public/state-sync.js');
const {appFunction}=require('./fixtures/app-source.cjs');

function fixture({unread=2,empty=false,fail=false,replace=false,firstInFlight=false}={}){
  const state=S.initial();
  for(const name of ['甲','乙'])S.apply(state,'role.save',{name});
  const [a,b]=state.roles;
  const create=(role,at)=>({...S.message(state,role,'assistant','合成测试消息'),createdAt:at});
  const first=create(a,200),head=create(a,100),other=create(b,100);
  state.messages=empty?[other]:[first,head,other];a.unread=unread;b.unread=1;
  const pages=Pages.create(),index=Sync.createIndex();
  pages.heads(empty?[other]:[head,other]);
  if(!empty)pages.around(a.id,{messages:[],hasMore:false},first);
  const deps={authEpoch:1,state:{messages:pages.flatten(a.id),roles:state.roles}};
  const calls=[],cleared=[];let choice;
  const context=vm.createContext({
    deps,icons:{chat:'',contacts:''},roleName:r=>r.name,
    messagesForRole:id=>index.read(deps.state).messagesByRole.get(id)||[],
    actionSheet:(title,items)=>{choice=items[1];},refresh(){},
    act:async(type,payload)=>{
      calls.push([type,{...payload}]);
      if(fail)throw Error('offline');
      if(firstInFlight){create(a,110);a.unread++;}
      S.apply(state,type,{...payload});
      if(replace)deps.authEpoch++;
    },
    window:{PipiChatNotice:{navigated:id=>cleared.push(id)}}
  });
  vm.runInContext(appFunction('conversationMenu','chat-actions'),context);
  context.conversationMenu(a);
  return {a,b,head,first,calls,cleared,choice,deps,pages,reply(){
    const row=create(a,100);a.unread++;deps.state.messages=deps.state.messages.concat(row);
  }};
}
test('manual read uses the captured list head, including detached search and non-monotonic timestamps',async()=>{
  const f=fixture();
  assert.equal(f.pages.info(f.a.id).endId,f.first.id);
  assert.equal(f.deps.state.messages.findLast(m=>m.roleId===f.a.id).id,f.head.id);
  await f.choice.run();
  assert.deepEqual(f.calls,[['conversation.read',{roleId:f.a.id,throughMessageId:f.head.id}]]);
  assert.equal(f.a.unread,0);assert.equal(f.b.unread,1);assert.deepEqual(f.cleared,[f.a.id]);
});
test('a message received while the action sheet is open keeps its badge and notification',async()=>{
  const f=fixture();f.reply();await f.choice.run();
  assert.equal(f.calls[0][1].throughMessageId,f.head.id);
  assert.equal(f.a.unread,1);assert.deepEqual(f.cleared,[]);
});
test('failed reads or a session change cannot clear notifications',async()=>{
  const failure=fixture({fail:true});await assert.rejects(failure.choice.run(),/offline/);assert.deepEqual(failure.cleared,[]);
  const before=fixture();before.deps.authEpoch++;await before.choice.run();assert.deepEqual(before.calls,[]);
  const during=fixture({replace:true});await during.choice.run();assert.deepEqual(during.cleared,[]);
});
test('manual unread retains the original contract and an empty conversation cannot consume a new arrival',async()=>{
  const f=fixture({unread:0});await f.choice.run();
  assert.deepEqual(f.calls,[['conversation.unread',{roleId:f.a.id}]]);assert.deepEqual(f.cleared,[]);
  const empty=fixture({empty:true,unread:1});empty.reply();await empty.choice.run();
  assert.deepEqual(empty.calls,[]);assert.deepEqual(empty.cleared,[]);
});
test('explicitly empty reads clear only an unchanged empty list, never a first message delivered in flight',async()=>{
  for(const firstInFlight of [false,true]){
    const f=fixture({empty:true,unread:1,firstInFlight});await f.choice.run();
    assert.deepEqual(f.calls,[['conversation.read',{roleId:f.a.id,throughMessageId:null}]]);
    assert.equal(f.a.unread>0,firstInFlight);assert.equal(f.b.unread,1);
    assert.deepEqual(f.cleared,firstInFlight?[]:[f.a.id]);
  }
});
