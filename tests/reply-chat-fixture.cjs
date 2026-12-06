'use strict';
const S=require('../lib/state.cjs'),P=require('../lib/engine/pipeline.cjs'),R=require('../lib/engine/registry.cjs'),{fixture}=require('./reply-model-fixture.cjs');
function chat(t,respond=()=>({message:{content:'收到了。'}})){
  const f=fixture(t,respond),s=S.initial();s.settings.ai=f.s.settings.ai;S.apply(s,'role.save',{name:'甲'});const role=s.roles[0];R.ensure(s);
  const add=(sender,content)=>{S.message(s,role,sender,content);return s.messages.at(-1);};
  const opts={getState:()=>s,mutate:fn=>({value:fn(s),state:s}),roleId:role.id};
  return {...f,s,role,add,opts,run:(extra={})=>P.run({...opts,...extra})};
}
module.exports={chat};
