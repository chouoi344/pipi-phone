'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),{fixture}=require('./reply-model-fixture.cjs');
test('只提高已填写的思考模型小额度，不改参数名、温度和保存的设置',async t=>{
  const f=fixture(t,()=>({message:{content:'好。'}})),m=f.s.settings.ai.models[0];
  for(const [model,maxTokens,extraBody,want] of [['deepseek-reasoner',300,{},4096],['gpt-5-mini',300,{},4096],['kimi-k2-thinking',800,{},4096],['gemini-4-hydrogen-按次',1000,{},4096],['gemini-2.5-flash',1000,{},4096],['my-model',512,{thinking:{type:'enabled'}},4096],['deepseek-chat',300,{},300],['qwen3-32b',128,{chat_template_kwargs:{enable_thinking:false}},128],['qwq-32b',5000,{},5000],['deepseek-reasoner',null,{},undefined],['deepseek-chat',null,{},undefined],['vendor/DeepSeek-R1-Instruct',500,{},500],['thinking',300,{reasoning:{enabled:true,effort:'none'}},300],['other',300,{reasoning:{max_tokens:200}},4096]]){
    Object.assign(m,{model,maxTokens,temperature:0.6,extraBody});const before=structuredClone(f.s.settings.ai.models);await f.call();const b=f.requests.at(-1),gpt=model==='gpt-5-mini';assert.equal(b[gpt?'max_completion_tokens':'max_tokens'],want,model);assert.ok(!Object.hasOwn(b,gpt?'max_tokens':'max_completion_tokens'));assert.equal(b.temperature,gpt?undefined:0.6);assert.deepEqual(f.s.settings.ai.models,before);
  }
});
test('备用模型单独判断额度',async t=>{const f=fixture(t,b=>{if(b.model==='deepseek-reasoner')throw Object.assign(new Error('busy'),{upstreamStatus:503});return {message:{content:'好'}};});const m=f.s.settings.ai.models[0];Object.assign(m,{model:'deepseek-reasoner',maxTokens:300});f.s.settings.ai.models.push({...m,id:'backup',model:'deepseek-chat',maxTokens:333});f.s.settings.ai.assign.chatFallbacks=['backup'];await f.call();assert.deepEqual(f.requests.map(b=>b.max_tokens),[4096,4096,333]);});

test('用量与日志的列表和详情按专码显示同一失败原因，保留上游思考 Token',async()=>{
  const row={at:Date.now(),model:'local-test',purpose:'chat',success:false,errorCode:'PROVIDER_THINKING_LIMIT',
    error:'模型返回格式无效',inputTokens:28,outputTokens:17,reasoningTokens:17,durationMs:300};
  let detail;
  const record={dataset:{usageRecord:'0'}},dialog={classList:{add(){}},querySelector:()=>null};
  const document={querySelector:q=>q==='#overlay > .page-editor'?dialog:null,querySelectorAll:q=>q==='[data-usage-record]'?[record]:[]};
  const window={Pipi:{icons:{},esc:String,api:async()=>({logs:{items:[row]},timezone:'UTC'}),openModal:(_,html)=>{detail=html;}}};
  require('node:vm').runInNewContext(require('node:fs').readFileSync(require.resolve('../public/usage-ui.js'),'utf8'),{window,document});
  await window.PipiUsage.restoreView({tab:'logs'});
  const html=window.PipiUsage.render();window.PipiUsage.bind();record.onclick();
  for(const view of [html,detail]){
    assert.match(view,/模型思考耗尽了最大回复长度/);
    assert.doesNotMatch(view,/模型返回格式无效/);
  }
  assert.match(detail,/思考用量.*17 Token/);
});
