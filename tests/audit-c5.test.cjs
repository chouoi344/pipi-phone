// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const Wardrobe=require('../lib/engine/schedule-wardrobe.cjs');
const Decision=require('../lib/engine/system-one.cjs');
const ModelTest=require('../lib/engine/model-test.cjs');
const Models=require('../lib/engine/models.cjs');
const Providers=require('../lib/providers.cjs');
const S=require('../lib/state.cjs');

const clothing={description:'印有「{风}」和 "S" 的白色外套',category:'外出',seasons:['春','秋']};
const json=JSON.stringify(clothing);
const fence=(body,lang='json')=>'```'+lang+'\r\n'+body+'\r\n```';
const invalid=error=>error.status===502&&error.code==='PROVIDER_RESPONSE'&&!error.message.includes('PRIVATE_FIXTURE');

test('F-61 衣柜只读唯一对象，支持前言、完整围栏和带括号引号的描述',()=>{
  for(const content of [json,'好的，我来识别这张图片：\n'+json,fence(json,''),'识别结果如下：\n'+fence(json,'JSON'),
    [{type:'reasoning',text:'{"description":"草稿"}'},{type:'text',text:'识别结果：'},{type:'text',text:fence(json)}]]){
    const {id,image,...item}=Wardrobe.parseIdentifiedClothing({content});
    assert.deepEqual(item,clothing);
    assert.match(id,/^wardrobe-/);
    assert.equal(image,'');
  }
  assert.throws(()=>Wardrobe.parseIdentifiedClothing({content:'结果：'+fence(JSON.stringify({...clothing,description:' '}))}),
    {status:422,code:'NO_CLOTHING'});
});

test('F-61 衣柜拒绝多对象、错误外壳、缺字段和无效枚举，不回显模型原文',()=>{
  for(const content of [json+json,fence(json)+'\n'+fence(json),fence(json,'js'),'[ '+json+' ]',JSON.stringify(json),
    'null','false','0','{"result":'+json+'}','{}','{"description":"衣服"}','{"category":"外出","seasons":["春"]}',
    '{"description":"衣服","category":"居家"}','{"description":"衣服","seasons":["秋"]}',
    JSON.stringify({...clothing,category:'未知'}),JSON.stringify({...clothing,seasons:[]}),
    JSON.stringify({...clothing,seasons:['秋','未知']}),JSON.stringify({...clothing,description:42}),
    '{"description":"别的衣服",'+json.slice(1),'PRIVATE_FIXTURE 不是结果','{"description":PRIVATE_FIXTURE}']){
    assert.throws(()=>Wardrobe.parseIdentifiedClothing({content}),invalid,content);
  }
});

test('F-61 衣柜不接受模型指定的图片、好友、系统或工具回显',()=>{
  for(const extra of [{image:'PRIVATE_FIXTURE'},{id:'PRIVATE_FIXTURE'},{roleId:'PRIVATE_FIXTURE'},{tool_calls:[{}]},
    {description:'<turn_context>PRIVATE_FIXTURE</turn_context>'},{description:'<life_rules>PRIVATE_FIXTURE</life_rules>'},
    {description:'<tool_call>PRIVATE_FIXTURE</tool_call>'},{description:'send_selfie()'}]){
    assert.throws(()=>Wardrobe.parseIdentifiedClothing({content:JSON.stringify({...clothing,...extra})}),invalid);
  }
  for(const message of [{content:'<character_life>'+json+'</character_life>'},{content:'<tool_result>PRIVATE_FIXTURE</tool_result>'+json},
    {content:json,tool_calls:[{type:'function'}]},{role:'system',content:json},
    {content:[{type:'text',text:json},{type:'tool_use',name:'PRIVATE_FIXTURE'}]}]){
    assert.throws(()=>Wardrobe.parseIdentifiedClothing(message),invalid);
  }
});

function fixture(t){
  const s=S.initial(),ai=Models.migrate(s);
  ai.sources.push({id:'local',name:'模拟渠道',baseUrl:'https://isolated.invalid/v1',key:'fixture-only'});
  ai.models.push({id:'legacy',sourceId:'local',model:'legacy-judge',kind:'decision',protocol:'chat',extraBody:{}});
  ai.assign.decision='legacy';
  const usage=[],requests=[];
  let reply;
  t.mock.method(Providers,'request',async(_config,path)=>{requests.push(path);return reply;});
  return {s,requests,usage,options:{modelId:'legacy',onUsage:row=>usage.push(row)},
    response:body=>{reply=body;},message:(content,extra={})=>{reply={choices:[{message:{content,...extra}}]};}};
}

test('F-61 旧评分仅采信明确结果，步骤或错误编号不覆盖评分，保留原有评分格式',async t=>{
  const f=fixture(t);
  for(const [content,expected] of [
    ['Step 1: Check... probability is 0.2',0.2],['Error 1. Recovered.\n'+fence('{"probability":0.2}'),0.2],
    ['步骤 1：检查完毕，概率：0.3',0.3],['评分：'+fence('{"probability":0.4}'),0.4],['{"score":0.9}',0.9],['{"noul":0}',0],
    ['{"complete":false}',0.15],['{"complete":true,"probability":0.95}',0.95],
    ['0.8',0.8],['1',1],['0',0],['完整',0.95],['incomplete',0.15]
  ]){
    f.message(content);
    assert.deepEqual(await Decision.evaluateCompleteness(f.s,f.options),{probability:expected,complete:expected>=0.8},content);
  }
});

test('F-61 旧评分拒绝孤立的步骤号、含糊结果、错误结构和越权回显',async t=>{
  const f=fixture(t);
  for(const content of ['Step 1: Check...','Error 0: invalid','错误编号 1','1.2','-0.3','0.8 or 0.1','yes or no','not sure',
    'score: 0.1 probability: 1','{"probability":1.2}','{"probability":"0.9"}','{"error":0}','[{"probability":1}]',
    '{"score":1,"probability":0.1}','{"probability":0.1,"probability":1}','{"probability":1} {"probability":0}',
    '{"probability":0.8,"tool_calls":[{}]}','<tool_call>PRIVATE_FIXTURE</tool_call>{"probability":1}',
    'PRIVATE_FIXTURE {"probability":0.1','{"complete":true,"probability":0.1}',
    'score: 0.8 {"probability":0.1}',fence('Error: [probability:1]'),
    [{type:'text',text:'1'},{type:'tool_use',name:'PRIVATE_FIXTURE'}]]){
    f.message(content);
    await assert.rejects(Decision.evaluateCompleteness(f.s,f.options),invalid,content);
  }
  f.message('{"probability":1}',{tool_calls:[{type:'function'}]});
  await assert.rejects(Decision.evaluateCompleteness(f.s,f.options),invalid);
  assert.ok(f.usage.every(row=>!row.success&&!JSON.stringify(row).includes('PRIVATE_FIXTURE')));
});

test('F-61 从手动测试入口核对旧模型的真实返回值、用量和失败提示，不追加请求',async t=>{
  const f=fixture(t),before=structuredClone(f.s.settings.ai);
  f.message('Step 1: Check... probability is 0.2');
  const result=await ModelTest.testConnection(f.s,'legacy',f.options);
  assert.equal(result.detail,'返回完整度评分 0.2');
  f.message('Error 1: PRIVATE_FIXTURE');
  await assert.rejects(ModelTest.testConnection(f.s,'legacy',f.options),invalid);
  assert.deepEqual(f.requests,['/chat/completions','/chat/completions']);
  assert.deepEqual(f.usage.map(x=>[x.purpose,x.success]),[['test',true],['test',false]]);
  assert.deepEqual(f.s.settings.ai,before);
  f.s.settings.ai.models.find(m=>m.id==='legacy').protocol='system-one';
  f.response({answers:{complete:{noul:0.92}}});
  assert.equal((await ModelTest.testConnection(f.s,'legacy',f.options)).detail,'返回完整度评分 0.92');
});
