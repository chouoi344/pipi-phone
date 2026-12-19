// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict'),http=require('node:http');
const {setTimeout:wait,setImmediate:turn}=require('node:timers/promises');
const Providers=require('../lib/providers.cjs'),Models=require('../lib/engine/models.cjs'),Parser=require('../lib/provider-chat-stream.cjs');
const frame=(delta,finish_reason=null,index=0)=>({id:'stream-test',model:'local-chat',choices:[{index,delta,finish_reason}]});
const wire=(value,newline='\n')=>'data: '+(typeof value==='string'?value:JSON.stringify(value))+newline+newline;
async function until(check){const end=Date.now()+2500;while(!check()){if(Date.now()>end)throw Error('local stream probe timeout');await wait(2);}}
async function upstream(t,respond){
  const requests=[],server=http.createServer(async(req,res)=>{
    const chunks=[];for await(const chunk of req)chunks.push(chunk);
    const entry={headers:req.headers,url:req.url,body:JSON.parse(Buffer.concat(chunks))};requests.push(entry);
    try{await respond(entry,res,requests.length);}catch(error){res.destroy(error);}
  });
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  const previous=process.env.ALLOW_PRIVATE_PROVIDERS;process.env.ALLOW_PRIVATE_PROVIDERS='1';
  t.after(async()=>{server.closeAllConnections();await new Promise(resolve=>server.close(resolve));if(previous===undefined)delete process.env.ALLOW_PRIVATE_PROVIDERS;else process.env.ALLOW_PRIVATE_PROVIDERS=previous;});
  const c={id:'chat',baseUrl:'http://127.0.0.1:'+server.address().port+'/v1',key:'SYNTHETIC_STREAM_KEY',model:'local-chat',timeoutSeconds:2};
  return {c,requests,request:options=>Providers.request(c,'/chat/completions',{body:{model:c.model,stream:true,messages:[{role:'user',content:'本机隔离'}]},chatStream:true,...options})};
}
function state(c,extraBody={}){return {roles:[],settings:{ai:{sources:[{id:'local',name:'local',baseUrl:c.baseUrl,key:c.key,builtin:false}],models:[{id:'chat',sourceId:'local',model:c.model,kind:'chat',capabilities:['text','tool_use'],maxContextTokens:128000,timeoutSeconds:2,temperature:null,maxTokens:null,extraBody}],assign:{chat:'chat',chatFallbacks:[]}}}};}

test('actual HTTP emits reasoning/text before EOF and preserves UTF-8 fragments, mixed CR/LF and usage',async t=>{
  let release;const held=new Promise(resolve=>{release=resolve;});t.after(()=>release());
  const f=await upstream(t,async(_req,res)=>{
    res.writeHead(200,{'Content-Type':'text/event-stream; charset=utf-8'});
    const content='\uFEFF: heartbeat\r\n'+wire(frame({reasoning_content:'想一想'}),'\r\n')+wire(frame({content:'你好🧡'}),'\r');
    const bytes=Buffer.from(content),cut=bytes.indexOf(Buffer.from('你'))+1;
    for(const chunk of [bytes.subarray(0,5),bytes.subarray(5,cut),bytes.subarray(cut,cut+2),bytes.subarray(cut+2)]){res.write(chunk);await turn();}
    await held;res.end(wire(frame({},'stop'))+wire({choices:[],usage:{prompt_tokens:13,completion_tokens:7,total_tokens:20,prompt_tokens_details:{cached_tokens:4}}})+wire('[DONE]'));
  });
  const events=[];let finished=false;const pending=f.request({onStreamEvent:event=>events.push(event)}).then(value=>{finished=true;return value;});
  await until(()=>events.length===2);assert.equal(finished,false);assert.deepEqual(events,[{type:'reasoning',text:'想一想'},{type:'text',text:'你好🧡'}]);
  release();const result=await pending;assert.equal(result.choices[0].message.content,'你好🧡');assert.equal(result.choices[0].message.reasoning_content,'想一想');assert.equal(result.choices[0].finish_reason,'stop');assert.equal(result.usage.prompt_tokens_details.cached_tokens,4);
  assert.equal(f.requests[0].headers.authorization,'Bearer SYNTHETIC_STREAM_KEY');assert.equal(f.requests[0].headers.accept,'text/event-stream');
});

test('every-byte parser handles interleaved tool/name/argument/signature fragments and multiline data fields',()=>{
  const parser=Parser.create();
  const values=[frame({tool_calls:[{index:1,id:'call-b',type:'function',function:{name:'other',arguments:'{"x":'}}]}),frame({tool_calls:[{index:0,id:'call-',function:{name:'pat_',arguments:'{'},extra_content:{google:{thought_signature:'sig-'}}}]}),frame({tool_calls:[{index:0,id:'a',function:{name:'user',arguments:'"n":1}'},extra_content:{google:{thought_signature:'tail'}}},{index:1,function:{arguments:'2}'}}]}),frame({},'tool_calls')];
  const content=values.map(value=>wire(value,'\r\n')).join('')+'data: {"choices": [],\rdata: "usage": {"total_tokens": 5}}\r\r'+wire('[DONE]');
  for(const byte of Buffer.from(content))parser.feed(Buffer.from([byte]));
  const result=parser.finish(),calls=result.choices[0].message.tool_calls;
  assert.deepEqual(calls.map(call=>[call.id,call.function.name,call.function.arguments]),[['call-a','pat_user','{"n":1}'],['call-b','other','{"x":2}']]);assert.equal(calls[0].extra_content.google.thought_signature,'sig-tail');assert.equal(result.usage.total_tokens,5);
});

test('normal EOF with an explicit finish reason is complete even when a relay omits DONE',async t=>{
  const f=await upstream(t,async(_req,res)=>{res.writeHead(200,{'Content-Type':'text/event-stream'});res.end(wire(frame({content:'完整回复。'}))+wire(frame({},'stop')));});
  assert.equal((await f.request()).choices[0].message.content,'完整回复。');
});

test('DONE releases the result and its socket without waiting for an upstream that holds HTTP open',async t=>{
  let closed=false,response;
  const f=await upstream(t,async(_req,res)=>{response=res;res.writeHead(200,{'Content-Type':'text/event-stream'});res.once('close',()=>{closed=true;});res.write(wire(frame({content:'已完整结束。'}))+wire('[DONE]'));});
  const result=await f.request({timeoutSeconds:1});assert.equal(result.choices[0].message.content,'已完整结束。');assert.equal(response.writableEnded,false);await until(()=>closed);assert.equal(closed,true);
});

test('repeated differential tool-name and thought-signature tokens are concatenated without losing bytes',async t=>{
  const f=await upstream(t,async(_req,res)=>{
    res.writeHead(200,{'Content-Type':'text/event-stream'});
    const events=[frame({tool_calls:[{index:0,id:'same',function:{name:'go',arguments:'{'},extra_content:{google:{thought_signature:'AA'}}}]}),frame({tool_calls:[{index:0,function:{name:'go',arguments:'"text":"你好"}'},extra_content:{google:{thought_signature:'AA'}}}]}),frame({},'tool_calls')];
    for(const value of events){const bytes=Buffer.from(wire(value,'\r\n')),middle=Math.floor(bytes.length/2);res.write(bytes.subarray(0,middle));await turn();res.write(bytes.subarray(middle));await turn();}res.end(wire('[DONE]'));
  });
  const call=(await f.request()).choices[0].message.tool_calls[0];assert.equal(call.function.name,'gogo');assert.equal(call.function.arguments,'{"text":"你好"}');assert.equal(call.extra_content.google.thought_signature,'AAAA');
});

test('JSON Content-Type fallback remains a complete ordinary response with no fabricated incremental callbacks',async t=>{
  const expected={choices:[{message:{role:'assistant',content:'普通 JSON 完整回复'},finish_reason:'stop'}],usage:{prompt_tokens:11,completion_tokens:5}};
  const f=await upstream(t,async(_req,res)=>{res.setHeader('Content-Type','application/json');res.end(JSON.stringify(expected));});
  const events=[];assert.deepEqual(await f.request({onStreamEvent:event=>events.push(event)}),expected);assert.deepEqual(events,[]);
});

test('genuine reasoning events extend network idle beyond the original fixed deadline',async t=>{
  const f=await upstream(t,async(_req,res)=>{
    res.writeHead(200,{'Content-Type':'text/event-stream'});
    for(let index=0;index<6;index++){res.write(wire(frame({reasoning_content:'思'})));await wait(120);}
    res.end(wire(frame({content:'思考结束。'}))+wire(frame({},'stop'))+wire('[DONE]'));
  });
  const began=performance.now(),events=[];const result=await f.request({timeoutSeconds:.5,onStreamEvent:event=>events.push(event)});
  assert.ok(performance.now()-began>500);assert.equal(events.filter(event=>event.type==='reasoning').length,6);assert.equal(result.choices[0].message.content,'思考结束。');
});

for(const data of [': heartbeat\n\n','\n\n','data: garbage\n\n','data: {"ping":1}\n\n','data: {"choices":[]}\n\n'])test('heartbeat/empty/junk frames cannot keep idle alive: '+JSON.stringify(data),async t=>{
  const f=await upstream(t,async(_req,res)=>{res.writeHead(200,{'Content-Type':'text/event-stream'});res.write(data);const timer=setInterval(()=>res.write(data),10);res.once('close',()=>clearInterval(timer));});
  await assert.rejects(f.request({timeoutSeconds:.12}),{code:'PROVIDER_TIMEOUT'});
});

test('changing unknown usage metadata and empty content parts cannot act as idle keepalives',async t=>{
  const f=await upstream(t,async(_req,res)=>{res.writeHead(200,{'Content-Type':'text/event-stream'});let index=0;const timer=setInterval(()=>res.write(wire({choices:[{index:0,delta:{content:[{type:'text',text:''}]}}],usage:{ping:++index}})),10);res.once('close',()=>clearInterval(timer));});
  await assert.rejects(f.request({timeoutSeconds:.12}),{code:'PROVIDER_TIMEOUT'});
});

for(const [label,content]of [
  ['missing terminal',wire(frame({content:'不能提交的半句'}))],
  ['empty stream',': hello\n\n'+wire('[DONE]')],
  ['broken data between valid events',wire(frame({content:'前半句'}))+'data: {broken\n\n'+wire(frame({},'stop'))+wire('[DONE]')]
  ,['explicit SSE error event',wire(frame({content:'前半句'}))+'event: error\ndata: {"message":"failed"}\n\n'+wire('[DONE]')]
])test('no partial result escapes on '+label,async t=>{
  const f=await upstream(t,async(_req,res)=>{res.writeHead(200,{'Content-Type':'text/event-stream'});res.end(content);});
  await assert.rejects(f.request(),{code:'PROVIDER_RESPONSE'});
});
test('streaming discards unfinished malformed tool arguments without exposing the tool',async t=>{
  const content=wire(frame({tool_calls:[{index:0,id:'c',function:{name:'pat_user',arguments:'{"n":'}}]}))+wire(frame({},'tool_calls'))+wire('[DONE]');
  const f=await upstream(t,async(_req,res)=>{res.writeHead(200,{'Content-Type':'text/event-stream'});res.end(content);});
  const result=await f.request(),message=result.choices[0].message;
  assert.equal(message.content,null);assert.deepEqual(message.tool_calls,[]);
});

test('incomplete UTF-8 at EOF rejects instead of silently replacing a missing character',async t=>{
  const f=await upstream(t,async(_req,res)=>{res.writeHead(200,{'Content-Type':'text/event-stream'});res.end(Buffer.concat([Buffer.from('data: {"choices":[{"delta":{"content":"'),Buffer.from('你').subarray(0,2)]));});
  await assert.rejects(f.request(),{code:'PROVIDER_RESPONSE'});
});

test('socket disconnect after visible deltas rejects the entire result',async t=>{
  const f=await upstream(t,async(_req,res)=>{res.writeHead(200,{'Content-Type':'text/event-stream'});res.write(wire(frame({content:'只供状态观察的半句'})));await wait(15);res.socket.destroy();});
  const events=[];await assert.rejects(f.request({onStreamEvent:event=>events.push(event)}),{code:'PROVIDER_NETWORK'});assert.equal(events[0].text,'只供状态观察的半句');
});

test('Abort and raw response limit remain enforced during SSE',async t=>{
  const f=await upstream(t,async(_req,res)=>{res.writeHead(200,{'Content-Type':'text/event-stream'});res.write(wire(frame({content:'第一块'})));const timer=setInterval(()=>res.write(': tick\n\n'),20);res.once('close',()=>clearInterval(timer));});
  const controller=new AbortController();await assert.rejects(f.request({signal:controller.signal,onStreamEvent:()=>controller.abort()}),{name:'AbortError'});
  await assert.rejects(f.request({maxBytes:16}),{code:'PROVIDER_RESPONSE_LIMIT'});
});

for(const status of [400,422])test('explicit stream rejection permits exactly one same-model downgrade '+status,async t=>{
  const f=await upstream(t,async(req,res)=>{
    if(req.body.stream!==false||req.body.stream_options!==undefined){res.writeHead(status);res.end('Unknown field stream');return;}
    res.setHeader('Content-Type','application/json');res.end(JSON.stringify({choices:[{message:{content:'JSON 直达成功。'},finish_reason:'stop'}]}));
  });
  const s=state(f.c,{presence_penalty:.2,stream:true,stream_options:{include_usage:true}}),extra=structuredClone(s.settings.ai.models[0].extraBody);let attempts=0,events=0;
  const result=await Models.call(s,{messages:[{role:'user',content:'测试'}],beforeRequest:()=>attempts++,onStreamEvent:()=>events++,retry:false});
  assert.equal(result.message.content,'JSON 直达成功。');assert.equal(f.requests.length,2);assert.equal(attempts,2);assert.equal(events,0);assert.deepEqual(f.requests.map(r=>r.body.stream),[true,false]);assert.deepEqual(f.requests[0].body.stream_options,{include_usage:true});assert.equal(f.requests[0].headers.accept,'text/event-stream');assert.notEqual(f.requests[1].headers.accept,'text/event-stream');assert.equal(f.requests[0].body.presence_penalty,.2);assert.deepEqual(s.settings.ai.models[0].extraBody,extra);
});
test('unrelated and named JSON 400 errors are not replayed',async t=>{
  for(const named of [false,true])await t.test(named?'named':'unrelated',async t=>{
    const f=await upstream(t,async(_req,res)=>{res.writeHead(400,{'Content-Type':'application/json'});res.end(JSON.stringify({error:{message:named?'Unknown stream_options':'Unknown model'}}));});
    await assert.rejects(Models.call(state(f.c),{messages:[{role:'user',content:'测试'}],retry:false}),{code:'PROVIDER_ERROR'});assert.equal(f.requests.length,1);
  });
});
test('an unrelated structured 400 echoing the request is returned once',async t=>{
  const f=await upstream(t,async(req,res)=>{res.writeHead(400,{'Content-Type':'application/json'});res.end(JSON.stringify({error:{message:'Invalid model'},request:req.body}));});
  await assert.rejects(Models.call(state(f.c),{messages:[{role:'user',content:'测试'}],retry:false}),{code:'PROVIDER_ERROR'});assert.equal(f.requests.length,1);
});
for(const status of [400,422])test('plain-text relay rejection '+status+' is returned without a stream negotiation retry',async t=>{
  const f=await upstream(t,async(_req,res)=>{res.writeHead(status,{'Content-Type':'text/plain'});res.end('Unknown field stream_options');});
  let attempts=0;await assert.rejects(Models.call(state(f.c),{messages:[{role:'user',content:'测试'}],beforeRequest:()=>attempts++,retry:false}),{code:'PROVIDER_ERROR'});assert.equal(f.requests.length,1);assert.equal(attempts,1);assert.equal(f.requests[0].body.stream_options,undefined);
});
test('nonstream JSON preserves the existing length-exhausted reasoning policy',async t=>{
  const f=await upstream(t,async(_req,res)=>{res.writeHead(200,{'Content-Type':'application/json'});res.end(JSON.stringify({choices:[{message:{content:null,reasoning_content:'只思考，没有正文'},finish_reason:'length'}]}));});
  await assert.rejects(Models.call(state(f.c),{messages:[{role:'user',content:'测试'}],retry:false}),/思考耗尽了最大回复长度/);assert.equal(f.requests.length,1);
});
test('streaming keeps redirect rejection and private destination checks ahead of transport',async t=>{
  const f=await upstream(t,async(_req,res)=>{res.writeHead(302,{Location:'http://192.168.0.1/private'});res.end();});
  await assert.rejects(f.request(),{code:'PROVIDER_REDIRECT'});assert.equal(f.requests.length,1);
  delete process.env.ALLOW_PRIVATE_PROVIDERS;await assert.rejects(f.request(),{code:'PROVIDER_SSRF'});assert.equal(f.requests.length,1);
});

test('streaming normalizes relay thinking/reasoning_details and multipart thought parts without leaking into visible content',()=>{
  const events=[],parser=Parser.create({onStreamEvent:e=>events.push(e)});
  const frames=[
    frame({thinking:'中转思考1'}),
    frame({reasoning_details:[{type:'reasoning.text',text:'中转思考2'}]}),
    frame({content:[{type:'text',thought:true,text:'分段草稿'},{type:'text',text:'真正回复。'}]}),
    frame({},'stop')
  ];
  parser.feed(Buffer.from(frames.map(v=>wire(v)).join('')+wire('[DONE]')));
  const result=parser.finish();
  assert.equal(result.choices[0].message.reasoning_content,'中转思考1中转思考2分段草稿');
  assert.deepEqual(result.choices[0].message.content,[{type:'text',text:'真正回复。'}]);
  assert.deepEqual(events.map(e=>e.type),['reasoning','reasoning','reasoning','text']);
});

test('wrong content types work in both directions without a probe',async t=>{
  for(const stream of [true,false]){
    const f=await upstream(t,async(_req,res)=>{
      res.setHeader('Content-Type',stream?'application/json':'text/event-stream');
      if(stream){res.write('da');res.end('ta: '+JSON.stringify(frame({content:'拼好了。'},'stop'))+'\n\ndata: [DONE]\n\n');}
      else res.end(JSON.stringify({choices:[{message:{content:'拼好了。'}}]}));
    });
    const result=await Models.call(state(f.c),{messages:[{role:'user',content:'测试'}]});
    assert.equal(result.message.content,'拼好了。');assert.equal(f.requests.length,1);
    assert.equal(f.requests[0].body.stream,true);
  }
});

test('a relay mentioning stream after generated output cannot trigger a downgrade',async t=>{
  for(const sse of [false,true])await t.test(sse?'SSE':'wrapped JSON',async t=>{
    const f=await upstream(t,async(req,res)=>{
      const error={code:400,message:'Unsupported parameter stream'};
      if(sse)res.end(wire(frame({content:'不能投递'}))+wire({error}));
      else res.end(JSON.stringify({error,choices:[{message:{content:'不能投递'}}]}));
    });
    await assert.rejects(Models.call(state(f.c),{messages:[]}));
    assert.deepEqual(f.requests.map(x=>x.body.stream),[true]);
  });
});
test('a 5xx after a single explicit downgrade cannot cause repeated non-stream calls',async t=>{
  const f=await upstream(t,async(req,res)=>{
    res.writeHead(req.body.stream?400:503);
    res.end(req.body.stream?'Unknown field stream':'Service unavailable');
  });
  await assert.rejects(Models.call(state(f.c),{messages:[]}),{upstreamStatus:503});
  assert.deepEqual(f.requests.map(x=>x.body.stream),[true,false]);
});

for(const delta of [null,{content:'partial'},{reasoning_content:'draft'},{tool_calls:[{index:0,id:'called'}]}])
test('context refusal is classified only before any SSE output '+(delta?Object.keys(delta)[0]:'initial'),async t=>{
  const f=await upstream(t,(_,res)=>{
    res.writeHead(200,{'Content-Type':'text/event-stream'});
    res.end((delta?wire(frame(delta)):'')+wire({error:{code:'context_length_exceeded',status:400}}));
  });
  await assert.rejects(f.request(),error=>{
    assert.equal(error.partialStream,!!delta);
    const result=require('../lib/engine/context-budget.cjs').providerError(error);
    if(delta)assert.equal(result,error);
    else assert.equal(result.refusal.type,'context');
    return true;
  });
  assert.equal(f.requests.length,1);
});

for(const stream of [true,false])test('实际 HTTP 清洗无标签分析、行首前缀与辅助结果，同时只记录思考数量 '+(stream?'SSE':'JSON'),async t=>{
  const secret='SENTINEL9832',logs=[];
  let content,finish='stop',thought=true;
  const f=await upstream(t,async(_req,res)=>{
    const metadata=thought?{reasoning:secret,reasoning_content:secret,private_extension:{text:secret}}:{};
    const usage={prompt_tokens:32,completion_tokens:21,completion_tokens_details:{reasoning_tokens:17}};
    if(stream){
      res.writeHead(200,{'Content-Type':'text/event-stream'});
      res.end(wire(frame(metadata))+wire(frame({content:content.slice(0,3)}))+wire(frame({content:content.slice(3)},finish))+wire({choices:[],usage})+wire('[DONE]'));
    }else{
      res.writeHead(200,{'Content-Type':'application/json'});
      res.end(JSON.stringify({choices:[{message:{...metadata,content},finish_reason:finish}],usage}));
    }
  });
  const call=(options={})=>Models.call(state(f.c),{messages:[{role:'user',content:'聊两句'}],stopOnDraft:true,onUsage:r=>logs.push(r),...options});
  for(const prefix of ['最终回复：','正式回复: ','**Final Response:** ','Final Reply：','正式回答：\n']){
    content='先分析用户的意图：'+secret+'\n根据人设应该保持温柔口吻来回答。\n'+prefix+'今天很开心。';
    const result=await call({completeChatReply:true});
    assert.deepEqual(result.message,{role:'assistant',content:'今天很开心。'});
  }
  content='<THINK>'+secret+'</THINK>最终回复：'+JSON.stringify({memories:[{content:'正式回复：喜欢花',reasoning:secret}]});
  const auxiliary=await call({purpose:'compress',validateResponse:m=>JSON.parse(m.content)});
  assert.deepEqual(auxiliary.parsed,{memories:[{content:'喜欢花'}]});
  assert.ok(!JSON.stringify(auxiliary).includes(secret));
  content='';finish='length';thought=false;
  await assert.rejects(call({completeChatReply:true}),{code:'PROVIDER_THINKING_LIMIT',message:'模型思考耗尽了最大回复长度'});
  assert.equal(logs.at(-1).error,'模型思考耗尽了最大回复长度');
  assert.equal(logs.at(-1).errorCode,'PROVIDER_THINKING_LIMIT');
  assert.ok(logs.every(r=>r.reasoningTokens===17));
  assert.ok(!JSON.stringify(logs).includes(secret));
  assert.ok(f.requests.every(r=>!('thinking' in r.body)&&!('enable_thinking' in r.body)));
  assert.equal(f.requests.length,7);
});
