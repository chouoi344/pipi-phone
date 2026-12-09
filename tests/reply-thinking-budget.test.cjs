'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),{fixture}=require('./reply-model-fixture.cjs');
test('只提高已填写的思考模型小额度，不改参数名、温度和保存的设置',async t=>{
  const f=fixture(t,()=>({message:{content:'好。'}})),m=f.s.settings.ai.models[0];
  for(const [model,maxTokens,extraBody,want] of [['deepseek-reasoner',300,{},4096],['gpt-5-mini',300,{},4096],['kimi-k2-thinking',800,{},4096],['gemini-4-hydrogen-按次',1000,{},4096],['gemini-2.5-flash',1000,{},4096],['my-model',512,{thinking:{type:'enabled'}},4096],['deepseek-chat',300,{},300],['qwen3-32b',128,{chat_template_kwargs:{enable_thinking:false}},128],['qwq-32b',5000,{},5000],['deepseek-reasoner',null,{},undefined],['deepseek-chat',null,{},undefined],['vendor/DeepSeek-R1-Instruct',500,{},500],['thinking',300,{reasoning:{enabled:true,effort:'none'}},300],['other',300,{reasoning:{max_tokens:200}},4096]]){
    Object.assign(m,{model,maxTokens,temperature:0.6,extraBody});const before=structuredClone(f.s.settings.ai.models);await f.call();const b=f.requests.at(-1),gpt=model==='gpt-5-mini';assert.equal(b[gpt?'max_completion_tokens':'max_tokens'],want,model);assert.ok(!Object.hasOwn(b,gpt?'max_tokens':'max_completion_tokens'));assert.equal(b.temperature,gpt?undefined:0.6);assert.deepEqual(f.s.settings.ai.models,before);
  }
});
test('备用模型单独判断额度',async t=>{const f=fixture(t,b=>{if(b.model==='deepseek-reasoner')throw Object.assign(new Error('busy'),{upstreamStatus:503});return {message:{content:'好'}};});const m=f.s.settings.ai.models[0];Object.assign(m,{model:'deepseek-reasoner',maxTokens:300});f.s.settings.ai.models.push({...m,id:'backup',model:'deepseek-chat',maxTokens:333});f.s.settings.ai.assign.chatFallbacks=['backup'];await f.call();assert.deepEqual(f.requests.map(b=>b.max_tokens),[4096,4096,333]);});
