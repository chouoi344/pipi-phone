// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const S=require('../lib/state.cjs'),Models=require('../lib/engine/models.cjs');
const Chat=require('../public/chat-readiness.js'),Cache=require('../public/local-cache.js');
const {sampleState}=require('../scripts/sample-data.cjs');
function fixture(fields={}){
  const s=sampleState();
  const source={id:'old-site',name:'测试服务',baseUrl:'https://example.invalid/v1',key:'FAKE'};
  const model={id:'first',sourceId:source.id,model:'old-chat',maxContextTokens:8192,...fields};
  s.settings.ai={sources:[source],models:[model],assign:{chat:model.id}};
  return {s,source,model,ai:s.settings.ai};
}
test.beforeEach(t=>{
  const fetch=t.mock.method(globalThis,'fetch',async()=>assert.fail('no external metadata'));
  const request=t.mock.method(require('../lib/providers.cjs'),'request',async()=>assert.fail('no model calls'));
  t.after(()=>{assert.equal(fetch.mock.callCount(),0);assert.equal(request.mock.callCount(),0);});
});
for(const fields of [{},{type:'chat'},{kind:'chat'},{capabilities:['text','image']}]){
  test('legacy chat remains selected from raw state through load and resolution '+JSON.stringify(fields),async()=>{
    const {s,ai}=fixture(fields),before=structuredClone(ai);
    assert.equal(Chat.status(ai,{server:true}).ready,true);
    assert.equal(Models.hasReadyChatModel(s,{skipMock:true}),true);
    assert.equal(Chat.status(Models.sanitize(ai)).ready,true);
    assert.deepEqual(ai,before);
    S.defaults(s);S.defaults(s);
    const state=S.publicState(s);
    assert.equal(Chat.status(state.settings.ai).ready,true);
    assert.equal(Cache.displayState(state,[]).settings.ai.cachedChatReady,true);
    assert.equal(state.paymentAvailability.modelReady,true);
    for(const config of [Models.resolve(s),await Models.resolveChat(s,'chat',{primaryOnly:true}),await Models.resolveChat(s)]){
      assert.equal(config.id,'first');assert.equal(config.model,'old-chat');
      assert.equal(config.kind,'chat');assert.equal(config.timeoutSeconds,120);
      assert.deepEqual(config.capabilities,fields.capabilities||['text']);
    }
    const input=S.backupState(s);
    input.settings.ai.models=before.models;
    const restored=S.validateBackup({format:'pipi-phone',version:1,state:input},s);
    assert.equal(Models.resolve(restored).id,'first');
    assert.equal(Models.selectStationChat(s,[{model:'another',capabilities:['text']}]),'');
    assert.equal(ai.assign.chat,'first');assert.deepEqual(ai.assign.chatFallbacks,[]);
  });
}
test('legacy providers.chat still migrates without guessing a model from the source name',()=>{
  const {s}=fixture();delete s.settings.ai;
  s.settings.providers.chat={mode:'custom',baseUrl:'https://test.invalid',key:'FAKE',model:'legacy-only'};
  S.defaults(s);
  assert.equal(Models.hasReadyChatModel(s),true);
  assert.equal(Models.resolve(s).model,'legacy-only');
  delete s.settings.ai;delete s.settings.providers.chat.model;S.defaults(s);
  assert.equal(Models.hasReadyChatModel(s),false);
});
test('legacy defaults do not bypass the background job mock exclusion or backup validation',()=>{
  const {s,source}=fixture();
  for(const host of ['isolated','mock']){
    source.baseUrl='https://'+host+'.invalid';
    assert.equal(Models.hasReadyChatModel(s),true);
    assert.equal(Models.hasReadyChatModel(s,{skipMock:true}),false);
  }
  S.defaults(s);
  const old=S.backupState(s);
  old.settings.ai.models=[{id:'first',sourceId:'old-site',model:'old-chat',type:'image'}];
  const {settings:{ai}}=S.validateBackup({format:'pipi-phone',version:1,state:old},s);
  const isolated=ai.models[0];
  assert.equal(isolated.enabled,false);assert.equal(ai.assign.chat,'');
  assert.equal(ai.sources.find(x=>x.id===isolated.sourceId).key,'');
  for(const fields of [{kind:'chat',type:'image'},{model:''},{capabilities:[]}]){
    const input=S.backupState(s);
    input.settings.ai.models=[{id:'first',sourceId:'old-site',model:'old-chat',...fields}];
    assert.throws(()=>S.validateBackup({format:'pipi-phone',version:1,state:input},s),/模型/);
  }
});
for(const [name,fields,source] of [
  ['缺型号',{model:undefined}],['空白型号',{model:' '}],['禁止用名称凑型号',{model:'',name:'display'}],
  ['缺密钥',{}, {key:''}],['空白密钥',{}, {key:'   '}],['换行密钥',{}, {key:'x\ny'}],
  ['不可见密钥',{}, {key:'\u200b\u2060'}],
  ['关闭',{enabled:false}],['语音',{kind:'tts'}],['旧语音类型',{type:'tts'}],
  ['生图',{type:'image'}],['冲突类型',{kind:'chat',type:'image'}],['明确空类型',{kind:null}],
  ['没有文本',{capabilities:['image']}],['关闭全部能力',{capabilities:[]}],
  ['显式关闭文本',{capabilities:{text:false}}],['无效能力',{capabilities:null}],
  ['分组不符',{}, {kinds:['tts']}],['密钥未验证',{}, {chatKeyUnverified:true}],
  ['密钥无权使用',{}, {unlistedChatModels:['old-chat']}]
])test('非法旧聊天配置保持拦截 · '+name,async()=>{
  const f=fixture(fields);
  Object.assign(f.source,source);
  assert.equal(Models.hasReadyChatModel(f.s),false);
  assert.equal(Chat.status(Models.sanitize(f.ai)).ready,false);
  S.defaults(f.s);
  assert.equal(Models.hasReadyChatModel(f.s),false);
  assert.equal(Chat.status(S.publicState(f.s).settings.ai).ready,false);
  assert.throws(()=>Models.resolve(f.s),{code:'PROVIDER_UNCONFIGURED'});
  await assert.rejects(Models.resolveChat(f.s,'chat',{primaryOnly:true}),{code:'PROVIDER_UNCONFIGURED'});
  await assert.rejects(Models.resolveChat(f.s),{code:'PROVIDER_UNCONFIGURED'});
});
test('only a fallback never populates the primary, and a disabled primary stays selected',async()=>{
  const {s,ai}=fixture();
  ai.assign={chat:'',chatFallbacks:['first']};
  S.defaults(s);
  assert.equal(Models.hasReadyChatModel(s),false);
  assert.equal(Chat.status(Models.sanitize(ai)).ready,false);
  await assert.rejects(Models.resolveChat(s),{code:'PROVIDER_UNCONFIGURED'});
  ai.models.push({...ai.models[0],id:'paused',enabled:false});
  ai.assign.chat='paused';
  assert.equal(Models.hasReadyChatModel(s),false);
  await assert.rejects(Models.resolveChat(s,'chat',{primaryOnly:true}),{code:'PROVIDER_UNCONFIGURED'});
  assert.equal(Models.selectStationChat(s,[{model:'next',capabilities:['text']}]),'');
  assert.equal(ai.assign.chat,'paused');assert.deepEqual(ai.assign.chatFallbacks,['first']);
});

test('旧快照隔离已选图片、误标为对话的生图型号，正常对话别名和独立生图分配保留',()=>{
  const {s,ai,source}=fixture({model:'vendor/claude-sonnet'});
  source.kinds=['chat','image','tts'];
  ai.models.push({id:'picture',sourceId:source.id,model:'gpt-image-1',kind:'image'},
    {id:'wrong',sourceId:source.id,model:'flux-pro',kind:'chat'});
  Object.assign(ai.assign,{chat:'wrong',chatSelections:['picture','first','wrong'],chatFallbacks:['picture','wrong','first'],image:'picture'});
  S.defaults(s);
  const snapshot=structuredClone(ai);S.defaults(s);assert.deepEqual(ai,snapshot);
  assert.equal(ai.assign.chat,'');assert.deepEqual(ai.assign.chatSelections,['first']);assert.deepEqual(ai.assign.chatFallbacks,['first']);
  assert.equal(ai.models.find(m=>m.id==='wrong').enabled,false);
  assert.equal(Models.resolve(s,'image').id,'picture');
  assert.equal(Models.resolve(s,'chat',{modelId:'first'}).model,'vendor/claude-sonnet');
  assert.throws(()=>Models.saveAssignments(s,{chatFallbacks:['wrong']}),/能力不符/);
  assert.throws(()=>Models.saveAssignments(s,{chat:'picture'}),/能力不符/);
  assert.equal(Models.saveAssignments(s,{chat:'first'}).assign.chat,'first');
});

test('明确标为生图的渠道不因残留多选字段放行对话或转交原密钥',()=>{
  const {s,ai,source}=fixture({kind:'chat',model:'my-relay/deepseek-v3'});
  Object.assign(source,{kind:'image',kinds:['chat','image']});
  Object.assign(ai.assign,{chatSelections:['first'],chatFallbacks:['first']});
  S.defaults(s);
  assert.equal(source.kind,'image');assert.equal(source.kinds,undefined);
  assert.equal(source.key,'FAKE');
  const model=ai.models[0],isolated=ai.sources.find(candidate=>candidate.id===model.sourceId);
  assert.equal(isolated.kind,'chat');assert.equal(isolated.key,'');assert.equal(model.enabled,false);
  assert.equal(ai.assign.chat,'');assert.deepEqual(ai.assign.chatSelections,[]);assert.deepEqual(ai.assign.chatFallbacks,[]);
  assert.equal(Models.isPersonaChatModel(model,ai),false);
  assert.throws(()=>Models.resolve(s,'chat',{modelId:model.id}),{code:'PROVIDER_UNCONFIGURED'});
});
