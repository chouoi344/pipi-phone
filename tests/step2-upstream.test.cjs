'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),http=require('node:http'),dns=require('node:dns').promises;
const P=require('../lib/providers.cjs'),U=require('../lib/engine/usage.cjs');
const png='iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aWVQAAAAASUVORK5CYII=';
const audio='data:audio/wav;base64,'+Buffer.from('RIFF0000WAVE'+'.'.repeat(80)).toString('base64');
async function fixture(t,handler){
  const seen=[],server=http.createServer(async(req,res)=>{
    const chunks=[];for await(const chunk of req)chunks.push(chunk);
    const raw=Buffer.concat(chunks).toString(),entry={url:req.url,headers:req.headers,raw,body:raw.startsWith('{')?JSON.parse(raw):null,socket:req.socket};
    seen.push(entry);handler(entry,res,seen.length);
  });
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  const previous=process.env.ALLOW_PRIVATE_PROVIDERS;process.env.ALLOW_PRIVATE_PROVIDERS='1';
  t.after(async()=>{P.destroyAgents();if(previous===undefined)delete process.env.ALLOW_PRIVATE_PROVIDERS;else process.env.ALLOW_PRIVATE_PROVIDERS=previous;server.closeAllConnections();await new Promise(resolve=>server.close(resolve));});
  const c={baseUrl:'http://127.0.0.1:'+server.address().port+'/v1',key:'short-key!',model:'qwen3.8-omni-flash',timeoutSeconds:2};
  const state=(kind,model=c.model)=>({roles:[],settings:{ai:{sources:[{id:'s',name:'本机隔离',baseUrl:c.baseUrl,key:c.key}],models:[{id:'m',sourceId:'s',model,kind,protocol:kind==='stt'?'audio-chat':'auto',extraBody:{},capabilities:[]}],assign:{stt:'m',voiceUnderstanding:'m',image:'m'}}}});
  return {seen,server,c,state};
}
test('上游 JSON、账号状态和 HTML/WAF 原因统一显示中文，任意回显凭据均不进日志',()=>{
  const cases=[
    [403,JSON.stringify({error:{message:'this key has no permission in group voice'}}),/分组密钥无权限/],
    [403,'<!doctype html><html><body>Cloudflare WAF forbidden</body></html>',/防火墙拦截/],
    [402,JSON.stringify({error:{message:'insufficient balance'}}),/余额或额度不足/],
    [401,JSON.stringify({error:{message:'invalid token'}}),/令牌无效/],
    [403,JSON.stringify({error:{message:'account disabled; access denied'}}),/账户已停用/],
    [429,'Too many requests',/模型限流/],
    [429,JSON.stringify({error:{message:'please check your billing details',code:'insufficient_quota'}}),/余额或额度不足/],
    [503,'<html>Bad gateway</html>',/暂时故障/]
  ];
  for(const [upstreamStatus,rawBody,reason]of cases){
    const error={upstreamStatus,rawBody};
    const message=P.friendlyUpstreamReason(error);assert.match(message,reason);assert.equal(U.safeError(error),message);assert.equal(U.displayError(message),message);
  }
  const rawBody=JSON.stringify({error:{message:'private transcript; password 猫; API Key: x; token q; secret-value; short-key!; arbitraryLabel=pw; insufficient balance'},account:{name:'private-account'}});
  const message=U.safeError({upstreamStatus:402,rawBody},'short-key!');
  assert.match(message,/余额/);assert.doesNotMatch(message,/猫|secret-value|short-key|pw|transcript|private-account/);
  assert.equal(U.displayError('模型服务请求失败（HTTP 400） · short-unlabelled-password'),'模型服务请求失败（HTTP 400）');
});
test('语音 401/403 立即失败，原始响应留在 Error 内部，聊天与用量都只展示安全原因',async t=>{
  const waits=[];t.mock.method(require('node:timers/promises'),'setTimeout',async ms=>waits.push(ms));
  let status=403;
  const raw='<!doctype html><html>WAF short-key! password=private</html>';
  const f=await fixture(t,(_,res)=>{res.writeHead(status);res.end(raw);});
  for(const run of [P.transcribe,P.understandVoice])for(status of [401,403]){
    const logs=[],before=f.seen.length;
    await assert.rejects(run(f.state('stt'),audio,{onUsage:row=>logs.push(row)}),error=>{
      assert.equal(error.rawBody,raw);assert.equal(error.upstreamStatus,status);assert.match(error.message,/防火墙拦截/);assert.doesNotMatch(JSON.stringify(error),/password|short-key|rawBody/);return true;
    });
    assert.equal(f.seen.length,before+1);assert.equal(logs.length,1);assert.match(U.displayError(logs[0].error),/防火墙拦截/);assert.equal(f.seen.at(-1).headers['user-agent'],undefined);
  }
  assert.deepEqual(waits,[]);
});
test('转写和理解遇明确 408、429 可重试，已提交断线不重发，每次单独记用量',async t=>{
  const waits=[];t.mock.method(require('node:timers/promises'),'setTimeout',async ms=>waits.push(ms));
  for(const [run,status]of [[P.transcribe,408],[P.understandVoice,429],[P.transcribe,'network']]){
    const f=await fixture(t,(_,res,n)=>{
      if(n<3){if(status==='network')return res.destroy();res.writeHead(status);return res.end('{}');}
      res.end(JSON.stringify({choices:[{message:{content:run===P.understandVoice?'{"text":"收到","voiceEmotion":"","contentEmotion":""}':'收到'}}]}));
    }),logs=[],before=waits.length;
    if(status==='network'){
      await assert.rejects(run(f.state('stt'),audio,{onUsage:row=>logs.push(row)}),{resultUnknown:true});
      assert.equal(f.seen.length,1);assert.equal(waits.length,before);assert.equal(logs.length,1);continue;
    }
    const result=await run(f.state('stt'),audio,{onUsage:row=>logs.push(row)});
    assert.equal(typeof result==='string'?result:result.text,'收到');assert.equal(f.seen.length,3);assert.deepEqual(waits.slice(before),[1000,2000]);assert.deepEqual(logs.map(row=>row.success),[false,false,true]);
  }
});
test('GPT 生图及改图直接用最高原生比例和 high，其他模型保留 4K，临时失败只重试一次',async t=>{
  const waits=[];t.mock.method(require('node:timers/promises'),'setTimeout',async ms=>waits.push(ms));
  let transient=0,status=503;
  const f=await fixture(t,(_,res)=>{if(transient-- >0){res.writeHead(status);return res.end('{}');}res.end(JSON.stringify({data:[{b64_json:png}]}));});
  for(const [size,expected]of [['2448x3264','1024x1536'],['3840x2160','1536x1024'],['2880x2880','1024x1024']]){
    const infos=[];await P.generateImage(f.state('image','gpt-image-1.5'),'测试',{size,onImageInfo:info=>infos.push(info)});
    assert.equal(f.seen.at(-1).body.size,expected);assert.equal(f.seen.at(-1).body.quality,'high');assert.equal(f.seen.at(-1).body.response_format,undefined);assert.deepEqual(infos,[{width:1,height:1}]);
  }
  await P.generateImage(f.state('image','chatgpt-image-latest'),'改图',{size:'3840x2160',references:['data:image/png;base64,'+png]});
  const edit=f.seen.at(-1);assert.equal(edit.url,'/v1/images/edits');assert.match(edit.raw,/name="size"\r\n\r\n1536x1024/);assert.match(edit.raw,/name="quality"\r\n\r\nhigh/);assert.doesNotMatch(edit.raw,/name="response_format"/);
  await P.generateImage(f.state('image','supports-4k'),'测试',{size:'2448x3264'});assert.equal(f.seen.at(-1).body.size,'2448x3264');
  for(status of [429,503]){
    transient=1;const logs=[],before=f.seen.length;
    await P.generateImage(f.state('image','gpt-image-1.5'),'测试',{size:'2448x3264',onUsage:row=>logs.push(row)});
    assert.equal(f.seen.length,before+2);assert.deepEqual(logs.map(row=>row.success),[false,true]);assert.equal(f.seen.at(-1).body.size,'1024x1536');
  }
  transient=3;const before=f.seen.length;
  await assert.rejects(P.generateImage(f.state('image','gpt-image-1.5'),'测试'),{upstreamStatus:503});assert.equal(f.seen.length,before+2);assert.deepEqual(waits,[1000,1000,1000]);
});
test('每次重新校验 DNS，同一 pinned IP 复用连接，换 IP 分池，回环不保活，关闭释放连接',async t=>{
  const f=await fixture(t,(_,res)=>res.end('{}'));
  const original=http.request,chosen=[],optionsSeen=[];let address='8.8.8.8',lookups=0;
  t.mock.method(dns,'lookup',async()=>{lookups++;return [{address,family:4}];});
  t.mock.method(http,'request',(url,options,callback)=>{
    optionsSeen.push(options);
    return original(url,{...options,lookup:(host,opts,done)=>options.lookup(host,opts,(error,value,family)=>{
      assert.equal(error,null);chosen.push(Array.isArray(value)?value[0].address:value);
      if(opts?.all)done(null,[{address:'127.0.0.1',family:4}]);else done(null,'127.0.0.1',4);
    })},callback);
  });
  const c={...f.c,baseUrl:'http://pinned-test.invalid:'+f.server.address().port};
  await P.request(c,'/one');await P.request(c,'/two');assert.equal(f.seen[0].socket,f.seen[1].socket);assert.equal(lookups,2);assert.deepEqual(chosen,['8.8.8.8']);
  const agent=optionsSeen[0].agent;assert.equal(agent.options.keepAlive,true);assert.equal(agent.options.keepAliveMsecs,15000);assert.equal(agent.maxFreeSockets,8);assert.equal(agent.scheduling,'lifo');
  address='1.1.1.1';await P.request(c,'/other-ip');assert.notEqual(f.seen[2].socket,f.seen[1].socket);assert.deepEqual(chosen,['8.8.8.8','1.1.1.1']);
  address='127.0.0.1';await P.request(c,'/loopback');await P.request(c,'/loopback-again');assert.equal(optionsSeen.at(-1).agent,false);assert.notEqual(f.seen[3].socket,f.seen[4].socket);
  address='0:0:0:0:0:ffff:7f00:1';await P.request(c,'/mapped-loopback');assert.equal(optionsSeen.at(-1).agent,false);
  delete process.env.ALLOW_PRIVATE_PROVIDERS;const count=f.seen.length;
  await assert.rejects(P.request(c,'/blocked'),{code:'PROVIDER_SSRF'});assert.equal(f.seen.length,count);
  P.destroyAgents();assert.ok(Object.values(agent.freeSockets).flat().every(socket=>socket.destroyed));
});
test('单轮三段时间戳只保留最近 100 条和指定字段',()=>{
  const state={settings:{timezone:'UTC'},engine:{usage:[]}};
  for(let id=0;id<102;id++)U.recordRound(state,{id:String(id),roleId:'r',kind:'chat',acceptedAt:id,modelCompletedAt:id+1,deliveredAt:id+2,password:'private',key:'short-key'});
  assert.equal(state.engine.roundTimings.length,100);assert.equal(state.engine.roundTimings[0].id,'2');
  assert.deepEqual(U.report(state).rounds.at(-1),{id:'101',roleId:'r',kind:'chat',acceptedAt:101,modelCompletedAt:102,deliveredAt:103});assert.doesNotMatch(JSON.stringify(state),/password|short-key|private/);
});
