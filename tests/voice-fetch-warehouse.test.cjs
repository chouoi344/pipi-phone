// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),http=require('node:http');
const P=require('../lib/providers.cjs');
process.env.ALLOW_PRIVATE_PROVIDERS='1';
async function fixture(t,handler){
  const seen=[],server=http.createServer((req,res)=>{
    seen.push({url:req.url,headers:req.headers});
    res.setHeader('content-type','application/json');
    handler(req.url,res);
  });
  await new Promise(r=>server.listen(0,'127.0.0.1',r));
  t.after(()=>new Promise(r=>{server.closeAllConnections();server.close(r);}));
  const base='http://127.0.0.1:'+server.address().port;
  const state={roles:[],settings:{ai:{sources:[
    {id:'relay',kind:'tts',name:'中转站',baseUrl:base+'/relay/v1',key:'ISOLATED',template:'pipi'},
    {id:'mini',kind:'tts',name:'MiniMax',baseUrl:base+'/mini/v1',key:'ISOLATED',template:'minimax'},
    {id:'off',kind:'tts',name:'停用',baseUrl:base+'/off/v1',key:'ISOLATED',template:'pipi'}],
    models:[
      {id:'rb',sourceId:'relay',kind:'tts',model:'breeze-tts-2',voice:'',enabled:true,extraBody:{},capabilities:[]},
      {id:'o1',sourceId:'mini',kind:'tts',model:'speech-02-hd',voice:'',enabled:true,extraBody:{},capabilities:[]},
      {id:'off1',sourceId:'off',kind:'tts',model:'breeze-tts-2',voice:'',enabled:false,extraBody:{},capabilities:[]}],
    assign:{tts:'rb',chatFallbacks:[]}}}};
  return {seen,base,state};
}
test('中转站音色列表兼容多种返回格式，只保留有效音色 ID',async t=>{
  const f=await fixture(t,(url,res)=>{
    if(url.startsWith('/relay/v1/voices?'))return res.end(JSON.stringify({data:[{id:'Cherry',name:'樱桃'},{voice_id:'Serena'},{name:'Momo'},{name:''},{id:'x'.repeat(201)},null,42]}));
    res.statusCode=404;res.end('{}');
  });
  const result=await P.listSpeechVoices(f.state);
  assert.equal(result.modelId,'rb');
  assert.deepEqual(result.voices.map(v=>[v.voice_id,v.name]),[['Cherry','樱桃'],['Momo','Momo'],['Serena','Serena']]);
  const req=f.seen.find(item=>item.url.startsWith('/relay/v1/voices?'));
  assert.match(req.url,/voice_type=all/);assert.match(req.url,/page=1/);assert.match(req.url,/page_size=100/);
  assert.equal(req.headers['xi-api-key'],'ISOLATED');assert.match(req.headers.authorization,/^Bearer /);
});
test('voices 字段里的 voice_name（OpenAI 风格 id）也能识别',async t=>{
  const f=await fixture(t,(url,res)=>res.end(JSON.stringify({voices:[{voice_id:'v1',voice_name:'清甜'},{id:'v2',voice_name:'温柔'}]})));
  const {voices}=await P.listSpeechVoices(f.state);
  assert.deepEqual(voices.map(v=>[v.voice_id,v.name]),[['v1','清甜'],['v2','温柔']]);
});
test('可按指定渠道取音色，停用或不存在时报清楚的原因',async t=>{
  const f=await fixture(t,(url,res)=>{
    if(url.startsWith('/mini/v1/get_voice'))return res.end(JSON.stringify({base_resp:{status_code:0},system_voice:[{voice_id:'sys-a',voice_name:'系统甲'}],voice_cloning:[],voice_generation:[]}));
    res.statusCode=404;res.end('{}');
  });
  const mini=await P.listSpeechVoices(f.state,{sourceId:'mini'});
  assert.deepEqual(mini.voices.map(v=>v.voice_id),['sys-a']);
  assert.ok(!f.seen.some(item=>item.url.startsWith('/relay/v1/voices')));
  for(const sourceId of ['off','missing']){
    await assert.rejects(P.listSpeechVoices(f.state,{sourceId}),{code:'PROVIDER_UNCONFIGURED',message:'这个渠道还没有启用的语音模型，请先在模型仓库启用后再获取音色'});
  }
  assert.equal(f.seen.length,1);
});
