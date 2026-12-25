// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const {setTimeout:wait}=require('node:timers/promises');
const {sampleState}=require('../scripts/sample-data.cjs'),S=require('../lib/state.cjs');
const R=require('../lib/engine/registry.cjs'),P=require('../lib/engine/pipeline.cjs');
const Runtime=require('../lib/engine/runtime.cjs'),Text=require('../lib/engine/delivery-text.cjs');
const Delivery=require('../lib/engine/delivery.cjs'),Providers=require('../lib/providers.cjs');
const {fixture}=require('./reply-model-fixture.cjs');
const lines=[
  '小猫，今晚就把那些不开心的事放一放吧❤️',
  '床头的小夜灯可以留着，别摸黑找水喝',
  '明天醒来再慢慢讲给我听也不迟',
  '窗外那阵雨好像终于小了一点',
  '我也准备把手机放下去睡觉啦',
  '晚安，小猫。把被角掖好，闭上眼睛慢慢呼吸吧',
  '愿你今晚做个有橘子汽水的好梦❤️',
  '早呀小猫，今天拉开窗帘就是一片蓝天',
  '楼下那只橘猫又趴在自行车上晒太阳了',
  '它伸了个懒腰，差一点就从车筐里滚出来',
  '我去早餐店买了豆浆和两个热乎乎的包子',
  '差点忘了跟你讲，昨天那家花店又开门啦',
  '橱窗里摆着你喜欢的那种淡黄色小雏菊',
  '刚刚开完会，终于有时间坐下来喘口气',
  '这一上午过得也太快了吧，好像才刚出门',
  '我都已经闻到隔壁同事带来的饭菜香了',
  '小猫，你今天中午有没有想吃的东西呀',
  '我在纠结是点一碗番茄面还是去吃米饭',
  '听你这么一说我又有点想吃鸡腿饭了',
  '上次我们聊到的那家小店今天正好有优惠',
  '不过他家的辣椒是真的辣，我可不敢多放',
  '给自己加了个煎蛋，今天想吃溏心的',
  '刚拿到外卖，袋子里的汤居然一点都没洒',
  '先让我尝一口，看看这次有没有放太多盐',
  '嗯，这碗汤喝起来有一点点甜，还挺好喝',
  '你那边的午饭送到了吗，别光顾着忙呀',
  '这会儿吃完正好可以趴在桌上眯一会儿',
  '我打算把没吃完的橙子留到下午再吃',
  '等你午休起来，我们再聊那件有趣的事❤️',
];
const replay=lines.map((line,i)=>i&&i<=11?'\n'+line:line).join('\n');
const fresh='我也想你了。现在要不要听我讲个笑话？';
const tool=(name,args)=>({id:'one-'+name,type:'function',function:{name,arguments:JSON.stringify(args)}});
function phone(){
  const s=sampleState(),role=s.roles[0],roleId=role.id;
  s.messages=[];role.name='小夏';role.voiceMode='off';
  R.apply(s,'memory',{enabled:false});R.apply(s,'waiting',{enabled:false});
  R.apply(s,'segments',{enabled:true,minSeconds:0,maxSeconds:0});
  const add=(sender,content,extra={})=>S.message(s,role,sender,content,'text',extra);
  const bubbles=[];
  for(let i=0;i<14;i++){
    add('user','第'+(i+1)+'轮用户消息');
    for(const line of lines.slice(2*i,i===13?29:2*i+2))bubbles.push(add('assistant',line));
  }
  const anchor=bubbles[23];
  s.engine.summaries[roleId]={text:'此前聊过晚安和午饭。',coveredUntil:anchor.createdAt,coveredMessageId:anchor.id,updatedAt:anchor.createdAt};
  const mutate=fn=>({value:fn(s),state:s});
  return {s,role,roleId,bubbles,add,mutate,getState:()=>s};
}
function setup(t,responses,mode='off'){
  const f=phone(),events=[],spoken=[];
  const provider=fixture(t,(_body,n)=>{
    assert.ok(n<=responses.length,'重复请求了模型');
    return {message:structuredClone(responses[n-1])};
  });
  f.s.settings.ai=provider.s.settings.ai;
  f.role.voiceMode=mode;
  f.s.settings.ai.sources.push({...f.s.settings.ai.sources[0],id:'voice-src',kind:'tts'});
  f.s.settings.ai.models.push({id:'tts',sourceId:'voice-src',model:'test-tts',kind:'tts'});
  f.s.settings.ai.assign.tts='tts';
  t.mock.method(Providers,'speak',async(_state,text)=>{spoken.push(text);return 'data:audio/wav;base64,UklGRg==';});
  const rt=Runtime.create({...f,publish:(event,row)=>{if(event==='typing')events.push(row);}});
  t.after(()=>rt.close());
  async function send(user='我回来啦'){
    const m=f.add('user',user,{status:'pending'});
    rt.enqueue(f.roleId,m.id);
    const until=Date.now()+3000;
    while(rt.isBusy(f.roleId)){assert.ok(Date.now()<until,'回复未正常结束');await wait(5);}
    assert.equal(rt.chatProgress(f.roleId).phase,null);assert.equal(events.at(-1).typing,false);
    const exec=f.s.engine.data.execution;
    return {m,exec,run:Object.values(exec.runs).find(r=>r.targetId===m.id),delivered:f.s.messages.slice(f.s.messages.indexOf(m)+1)};
  }
  return {...f,requests:provider.requests,send,spoken};
}
test('14 轮 29 条原话完整回放，纯复读一次拦截，失败用户消息保留原编号、正文并退出输入状态',async t=>{
  assert.equal(lines.join('\n').length,524);assert.equal(replay.length,535);
  const f=setup(t,[{content:replay}],'emotional'),before=structuredClone(f.s.messages);
  const {m,run,delivered}=await f.send();
  assert.equal(f.requests.length,1);assert.deepEqual(f.spoken,[]);
  assert.equal(m.status,'error');assert.equal(m.content,'我回来啦');
  assert.equal(m.id,run.targetId);assert.equal(run.status,'failed');assert.match(run.error,/旧对白/);
  assert.equal(run.answer,undefined);assert.equal(run.deliveryItems?.length||0,0);assert.deepEqual(delivered,[]);
  assert.deepEqual(f.s.messages.slice(0,-1),before);
  const body=f.requests[0];
  assert.doesNotMatch(JSON.stringify(body),/小夜灯|橘子汽水|frequency_penalty|presence_penalty/);
  assert.match(body.messages[0].content,/不重演或拼接.*复述、回顾或续写/);
  assert.deepEqual(body.messages.map(m=>m.role),['system','user','assistant','user','assistant','user']);
});
for(const [name,user,content,length] of [
  ['空格拼接旧对白','我回来啦',lines.join(' '),524],
  ['要求原样发照片','把刚才那张照片原样发给我',replay,535],
  ['整段套引号','你在干嘛呀','“'+lines.join('\n')+'”',526],
])test(name+'时仍拦截 29 条旧话，不追加模型调用',async()=>{
  assert.equal(content.length,length);
  const f=phone(),target=f.add('user',user,{status:'pending'});
  const config={id:'isolated',maxContextTokens:128000,capabilities:['text']};
  let calls=0;
  const modelApi={resolve:()=>config,async call(_s,r){
    calls++;await r.prepareMessages(config,r.messages);
    return {model:config,message:{content}};
  }};
  await assert.rejects(P.run({...f,targetId:target.id,modelApi}),{code:'PROVIDER_REPEAT'});
  assert.equal(calls,1);assert.equal(f.s.messages.at(-1),target);
});
test('重发媒体不豁免文字复读，要求复述图片中的文字仍放行',()=>{
  const f=phone(),clean=userText=>Text.replyGuard({role:f.role,userText,rows:f.bubbles}).clean(replay);
  for(const media of ['照片','图片','自拍','语音','视频','表情包']){
    assert.equal(clean('把刚才的'+media+'原样发给我'),'');
    assert.equal(clean('再发一遍刚才的'+media),'');
  }
  assert.equal(clean('把那句语音原样发给我'),'');
  assert.equal(clean('把图片里的那两句话原样发给我'),replay);
  assert.equal(clean('请用语音复述刚才那几句'),replay);
});
test('空白与分隔标点均可隔开 29 条旧话，保留末尾新句和引号',()=>{
  const f=phone(),guard=Text.replyGuard({role:f.role,userText:'我在呢',rows:f.bubbles});
  for(const sep of [' ','\t','\u3000','\n','，','。','、','!','；','？！','……']){
    const old=lines.join(sep);
    assert.equal(guard.clean(old),'');
    assert.equal(guard.clean(old+sep+'“你好呀”'),'“你好呀”');
  }
  for(const [left,right] of ['“”','‘’','「」','『』','""',"''"]){
    const quoted=left+lines.join(' ')+right;
    assert.equal(guard.clean(quoted),'');
    assert.equal(Text.replyGuard({role:f.role,userText:'把你刚才那几句话原样发给我',rows:f.bubbles}).clean(quoted),quoted);
  }
});
for(const mode of ['off','emotional'])test('文字回复只留下新尾句，旧情绪设置也不擅自朗读 '+mode,async t=>{
  const f=setup(t,[{content:'  小夏：\n'+replay+'\r\n  '+fresh}],mode);
  const {m,run,delivered}=await f.send();
  assert.equal(f.requests.length,1);assert.equal(m.status,'sent');assert.equal(run.status,'completed');
  assert.equal(run.answer,fresh);assert.equal(run.deliveryItems.map(item=>item.message.content).join(''),fresh);
  assert.equal(delivered.map(row=>row.content).join(''),fresh);
  assert.deepEqual(f.spoken,[]);assert.deepEqual(delivered.map(m=>m.type),['text','text']);
});
test('旧情绪设置下角色选了语音，合成、队列和消息只保留新尾句',async t=>{
  const f=setup(t,[{content:null,tool_calls:[tool('send_voice',{text:replay+'\n'+fresh})]}],'emotional');
  const {m,run,delivered}=await f.send();
  assert.equal(f.requests.length,1);assert.equal(m.status,'sent');assert.equal(run.status,'completed');
  assert.deepEqual(f.spoken,[fresh]);assert.deepEqual(run.deliveryItems.map(item=>item.message.content),[fresh]);
  assert.deepEqual(delivered.map(row=>[row.type,row.content,row.meta.transcript]),[['voice',fresh,fresh]]);
});
test('独立 SQL 窗口可查已整理气泡，排除撤回、删除、失败、他人、当前目标之后的原话',async t=>{
  const f=phone(),before=f.bubbles[0];
  f.bubbles[1].type='voice';f.bubbles[1].meta={transcript:lines[1]};
  f.bubbles[1].content='[语音]';
  S.message(f.s,f.s.roles[1],'assistant','跨好友消息');
  const hidden=f.add('assistant','撤回的消息');hidden.meta={recalledBy:'assistant'};
  const removed=f.add('assistant','已经删除的消息');
  f.add('assistant','发送失败的消息',{status:'error'});
  const target=f.add('user','现在说点新的吧');f.add('assistant','目标之后的消息');
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'pipi-repeat-'));
  let app,readers;
  t.after(async()=>{await app?.close();assert.equal(path.dirname(dir),os.tmpdir());fs.rmSync(dir,{recursive:true,force:true});assert.equal(fs.existsSync(dir),false);});
  const create=Runtime.create;
  t.mock.method(Runtime,'create',opts=>{readers=opts;return create(opts);});
  app=require('../server.cjs').createApp({dataDir:dir,initialState:()=>f.s,mediaTimers:false});
  app.db.prepare('DELETE FROM messages WHERE id=?').run(removed.id);
  app.db.prepare('UPDATE messages SET created_at=? WHERE id=?').run(Date.now()+60000,before.id);
  const prior=readers.getRecentRoleMessages(f.roleId,'reply-history',target.id);
  assert.deepEqual(prior.map(m=>m.content),lines);
  assert.equal(readers.readChatContext(f.roleId,target.id).messages.some(m=>m.id===before.id),false);
  let calls=0;
  const config={id:'isolated',maxContextTokens:128000,capabilities:['text']};
  const api={resolve:()=>config,async call(s,r){
    calls++;const request=await r.prepareMessages(config,r.messages);
    assert.ok(!JSON.stringify(request).includes(lines[0]));return {model:config,message:{content:replay}};
  }};
  await assert.rejects(P.run({...readers,getState:()=>readers.readChatContext(f.roleId,target.id),roleId:f.roleId,targetId:target.id,modelApi:api}),{code:'PROVIDER_REPEAT'});
  assert.equal(calls,1);
});
test('仅 8 条，开头为 ❤️，精确保留尾句的引号、数字、表情与内部空白，不跳过中间气泡',()=>{
  const f=phone(),rows=f.bubbles.slice(0,8);
  const guard=Text.replyGuard({role:f.role,userText:'我在呢',rows});
  const suffix='“你好” 🐈  A  007\n\n下一行还在';
  const old=lines.slice(0,8);
  for(const prefix of ['','小夏: ','角色名：\n',' \n小夏 ： ']){
    const value=prefix+old.join(' \r\n\n ').replace('明天','明  天');
    assert.equal(guard.clean(value),'');assert.equal(guard.clean(value+'\n  '+suffix),suffix);
  }
  assert.equal(guard.clean('[轻笑]'+old.join('\n')+'\n[耳语]'+suffix),'[耳语]'+suffix);
  const codes=['请把箱子编号改成 AB 12','下午三点以前送到楼下大厅'];
  const codeGuard=Text.replyGuard({role:f.role,rows:codes.map(content=>f.add('assistant',content)),userText:'好'});
  assert.equal(codeGuard.clean(codes.join('\n')+fresh),codes.join('\n')+fresh);
  assert.equal(codeGuard.clean(codes.join('\n')+'\n'+fresh),fresh);
  const changed=codes.join('\n').replace('AB 12','AB12')+'\n'+fresh;
  assert.equal(codeGuard.clean(changed),changed);
  for(const sample of [old.slice(0,1).concat(old.slice(2)).join('\n'),old.slice().reverse().join(''),old[0]+fresh,old[0].repeat(5),old[0]+old[1].replace('别','要')]){
    assert.equal(guard.clean(sample),sample);
  }
});
test('同轮撤回先于首次历史读取，懒加载不能再把撤回原文纳入比对',()=>{
  const f=phone(),rows=f.bubbles.slice(0,2),guard=Text.replyGuard({role:f.role,userText:'好',rows});
  guard.recall(rows[0].id);
  const sample=rows.map(row=>row.content).join('\n');
  assert.equal(guard.clean(sample),sample);
});
test('无标点旧气泡不能切入连续中文、字母或数字，也不能绕过中间气泡的边界',()=>{
  const f=phone(),first='我带着两只杯子站在桥边。',second='你到路口的时候给我打个电话。';
  const guardFor=prior=>Text.replyGuard({role:f.role,userText:'明天呢',rows:prior.map(content=>f.add('assistant',content))});
  for(const [old,next] of [['我明天不去','办公室，直接去车站接你'],['我明天不去','A区'],['编号A','区'],['编号10','08'],['❤️','今天也想你']]){
    const guard=guardFor([first,second,old]),head=first+second+'\n';
    assert.equal(guard.clean(head+old+next),old+next);
    assert.equal(guard.clean(head+old+'\r\n\n'+next),next);
    assert.equal(guard.clean(head+old+'；'+next),next);
    assert.equal(guard.clean(head+old),'');
    const joined=old+next+'\n'+second;
    assert.equal(guardFor([old,next,second]).clean(joined),joined);
  }
  assert.equal(guardFor([first,second,'❤️','早，小猫。']).clean(first+second+'❤️\n早，小猫。'+fresh),fresh);
  assert.equal(guardFor([first,second]).clean(first+second+fresh),fresh);
});
test('用户要求原样重发两句话，原本就带引号的对白照常发出',async t=>{
  const quotes=['“我带着两只杯子站在桥边。”','“你到路口的时候给我打个电话。”'];
  const text=quotes.join('\n'),f=setup(t,[{content:text}]);
  for(const line of quotes)f.add('assistant',line);
  const {m,run,delivered}=await f.send('把你刚才那两句话原样发给我');
  assert.equal(f.requests.length,1);assert.equal(m.status,'sent');assert.equal(run.answer,text);
  assert.equal(delivered.map(row=>row.content).join(''),quotes.join(''));
});
test('原样、一字不差等明确请求放行，普通聊天中内嵌引号不能掩盖复读',()=>{
  const f=phone(),prior=['我今天买了一本叫“春日来信”的书。','你要看的那一页我也替你折好了。'];
  const rows=prior.map(content=>f.add('assistant',content)),copy=prior.join('\n');
  const clean=(userText,text)=>Text.replyGuard({role:f.role,userText,rows}).clean(text);
  for(const user of ['原样发给我','把你刚才那两句话原样发给我','刚才那几句再发一遍','一字不差发给我','原话发我','一字不落地给我发一遍']){
    assert.equal(clean(user,copy),copy);
  }
  assert.equal(clean('文件原样保存就好',copy),'');
  assert.equal(clean('请原样发货',copy),'');
  assert.equal(clean('我回来了',copy+'\n“你好呀”'),'“你好呀”');
  assert.equal(clean('我回来了','「'+copy+'」'),'');
  assert.equal(clean('把你刚才那两句话原样发给我','「'+copy+'」'),'「'+copy+'」');
  for(const quoted of [['「我带着两只杯子站在桥边。','你到路口的时候给我打个电话。」'],
    ['“我带着两只杯子站在桥边。”','“你到路口的时候给我打个电话。”']]){
    const guard=Text.replyGuard({role:f.role,userText:'我回来了',rows:quoted.map(content=>f.add('assistant',content))});
    assert.equal(guard.clean(quoted.join('\n')),'');
  }
});
test('最近用户主动要求复述时，真实请求和交付正常保留旧话',async t=>{
  const f=setup(t,[{content:replay}]);
  const {m,run,delivered}=await f.send('你刚才说了啥再发一遍');
  assert.equal(f.requests.length,1);assert.equal(m.status,'sent');assert.equal(run.answer,replay);
  assert.equal(delivered[0].content,replay);
});
test('高频短口头禅、单条、零散出现与最后一条显式复述、回顾、续写均放行',()=>{
  const f=phone(),short=['早，小猫。','晚安，小猫。','❤️','嗯嗯','好呀'];
  const rows=short.map(content=>f.add('assistant',content));
  const g=Text.replyGuard({role:f.role,userText:'今天怎么样',rows:[...rows,...rows,...f.bubbles]});
  for(const s of [...short,short.join('').repeat(4),short.join(fresh),lines[0],lines[0]+'\n'+fresh])assert.equal(g.clean(s),s);
  for(const userText of ['你刚才说了啥再发一遍','帮我复述一下','帮我回顾刚才发的','再说一遍','请续写','请引用原文']){
    assert.equal(Text.replyGuard({role:f.role,userText,rows:f.bubbles}).clean(replay),replay);
  }
});
test('先成功转账、模型再纯复读，正常完结，保留单笔交易及配对回执',async t=>{
  const transfer=tool('send_transfer',{amountYuan:1,note:'午饭'});
  const f=setup(t,[{content:null,tool_calls:[transfer]},{content:replay}]);
  const {m,run,exec,delivered}=await f.send('请给我一块钱');
  assert.equal(f.requests.length,2);assert.equal(m.status,'sent');assert.equal(run.status,'completed');assert.equal(run.answer,'');
  assert.deepEqual(delivered.map(row=>row.type),['transfer']);assert.equal(exec.actions.filter(row=>row.runId===run.id&&row.status==='completed').length,1);
  const block=exec.history[m.id].blocks[0];assert.equal(block.results[0].tool_call_id,transfer.id);
  const messages=f.requests[1].messages;
  assert.equal(messages.at(-2).tool_calls[0].id,transfer.id);assert.equal(messages.at(-1).tool_call_id,transfer.id);
});
test('复读正文伴随两笔转账，首笔成功、次笔余额不足，两份回执均送回模型再交付新回复',async t=>{
  const calls=[1,2].map(amountYuan=>({...tool('send_transfer',{amountYuan,note:'第'+amountYuan+'笔'}),id:'payment-'+amountYuan}));
  const answer='第一笔转好了，第二笔余额不足。';
  const f=setup(t,[{content:replay,tool_calls:calls},{content:answer}]);
  f.s.wallet.roleBalances[f.roleId]=100;
  const {m,run,exec,delivered}=await f.send('先转一元，再转两元');
  assert.equal(f.requests.length,2);
  const [step,ok,failed]=f.requests[1].messages.slice(-3);
  assert.equal(step.content,null);assert.deepEqual(step.tool_calls.map(c=>c.id),calls.map(c=>c.id));
  assert.deepEqual([ok.tool_call_id,failed.tool_call_id],calls.map(c=>c.id));
  assert.equal(JSON.parse(ok.content).ok,true);assert.equal(JSON.parse(failed.content).ok,false);
  assert.match(JSON.parse(failed.content).error,/余额不足/);
  assert.equal(f.s.wallet.roleBalances[f.roleId],0);
  assert.deepEqual(exec.history[m.id].blocks[0].results.map(r=>r.tool_call_id),calls.map(c=>c.id));
  assert.equal(run.status,'completed');assert.equal(m.status,'sent');assert.equal(run.answer,answer);
  assert.deepEqual(delivered.map(row=>row.type),['transfer','text']);assert.equal(delivered[0].meta.amountCents,100);
  assert.equal(delivered[1].content,answer);
});
test('复读正文伴随历史检索，读取回执后继续执行引用回复',async t=>{
  const lookup=tool('select_message_targets',{action:'reply_quote',query:'第1轮用户消息'});
  const responses=[{content:replay,tool_calls:[lookup]}],f=setup(t,responses);
  const target=f.s.messages[0],answer='找到了，是这一条。';
  responses.push({content:null,tool_calls:[tool('reply_quote',{messageId:target.id,text:answer})]});
  const {m,run,delivered}=await f.send('帮我找找最开始的那条消息');
  assert.equal(f.requests.length,2);
  const [step,receipt]=f.requests[1].messages.slice(-2);
  assert.equal(step.content,null);assert.equal(step.tool_calls[0].id,lookup.id);
  assert.equal(receipt.tool_call_id,lookup.id);assert.equal(JSON.parse(receipt.content).messages[0].messageId,target.id);
  assert.equal(m.status,'sent');assert.equal(run.status,'completed');
  assert.equal(delivered.length,1);assert.equal(delivered[0].content,answer);assert.equal(delivered[0].meta.quote.messageId,target.id);
});
for(const final of [replay,''])test('纯查询不算真实交付，读取回执后最终仍无新正文才拦截 '+(final?'复读':'空回复'),async t=>{
  const lookup=tool('select_message_targets',{action:'reply_quote'});
  const f=setup(t,[{content:replay,tool_calls:[lookup]},{content:final}]);
  const {m,run,delivered}=await f.send();
  assert.equal(f.requests.length,2);assert.equal(m.status,'error');assert.match(run.error,/旧对白/);assert.deepEqual(delivered,[]);
});
test('明确只要拍一拍时，同一步附带纯复读文字仍仅执行一次动作，不额外续调',async t=>{
  const f=setup(t,[{content:replay,tool_calls:[tool('pat_user',{})]}]);
  const {m,run,exec,delivered}=await f.send('只拍一拍我，不发文字。');
  assert.equal(f.requests.length,1);assert.equal(run.status,'completed');assert.equal(m.status,'sent');
  assert.equal(delivered.length,1);assert.equal(delivered[0].meta.kind,'pat');
  assert.equal(exec.history[m.id].blocks[0].assistant.content,null);
});
test('普通拍一拍附带旧话时清空正文，按原流程取回执，最终仍复读也不重做成功动作',async t=>{
  const f=setup(t,[{content:replay,tool_calls:[tool('pat_user',{})]},{content:replay}]);
  const {m,run,delivered}=await f.send();
  assert.equal(f.requests.length,2);assert.equal(f.requests[1].messages.at(-1).tool_call_id,'one-pat_user');
  assert.equal(m.status,'sent');assert.equal(run.status,'completed');assert.equal(run.answer,'');
  assert.deepEqual(delivered.map(row=>row.meta.kind),['pat']);
});
test('真实发圈工具已经落库，之后只有旧内容，保留动态和成对回执且不要求用户重试',async t=>{
  const post=tool('post_moment',{text:'今天窗台的小薄荷又长出了两片新叶子。'});
  const f=setup(t,[{content:null,tool_calls:[post]},{content:replay}]);
  const {m,run,exec,delivered}=await f.send('帮我发条关于薄荷的动态');
  assert.equal(f.requests.length,2);assert.equal(run.status,'completed');assert.equal(m.status,'sent');
  assert.equal(f.s.moments.filter(row=>row.content.includes('窗台的小薄荷')).length,1);
  assert.equal(exec.history[m.id].blocks[0].results[0].tool_call_id,post.id);
  assert.deepEqual(delivered,[]);assert.equal(run.answer,'');
});
test('语音参数及动作附带正文在工具记录、TTS 与入队前分别净化，不破坏工具签名',async t=>{
  const f=setup(t,[{content:replay+'\n这是另外一句。',tool_calls:[tool('send_voice',{text:replay+'\n'+fresh})]}],'on');
  const {m,run,exec,delivered}=await f.send('想听你说话');
  assert.equal(f.requests.length,1);assert.equal(run.status,'completed');assert.deepEqual(f.spoken,[fresh]);
  assert.deepEqual(delivered.map(row=>row.content),['这是另外一句。',fresh]);
  assert.doesNotMatch(JSON.stringify(exec.history[m.id]),/小夜灯|橘子汽水/);
  const guard=Text.replyGuard({role:f.role,userText:'好呢',rows:f.bubbles});
  const quote=tool('reply_quote',{messageId:m.id,text:replay+'\n'+fresh});quote.extra_content={google:{thought_signature:'signature'}};
  const photo=tool('send_photo',{mode:'scene',waitText:replay+'\n'+fresh});
  const {calls}=Delivery.cleanStep('',[quote,photo],guard);
  assert.deepEqual(JSON.parse(calls[0].function.arguments),{messageId:m.id,text:fresh});
  assert.deepEqual(calls[0].extra_content,quote.extra_content);
  assert.deepEqual(JSON.parse(calls[1].function.arguments),{mode:'scene',waitText:fresh});
});
test('纯复读语音参数不朗读、不入队、不追加聊天请求',async t=>{
  const f=setup(t,[{content:null,tool_calls:[tool('send_voice',{text:replay})]}],'on');
  const {run,delivered}=await f.send();
  assert.equal(f.requests.length,1);assert.deepEqual(f.spoken,[]);assert.match(run.error,/旧对白/);assert.deepEqual(delivered,[]);
});
test('语音合成失败只投递一次原话，结果反馈复读旧对白时不发出',async t=>{
  const f=setup(t,[{content:null,tool_calls:[tool('send_voice',{text:'要试着发这条语音。'})]},{content:replay}],'on');
  let calls=0;t.mock.method(Providers,'speak',async()=>{calls++;throw Error('本地模拟失败');});
  const {run,delivered}=await f.send();
  const end=Date.now()+3000;
  while(!run.feedbackFinished){assert.ok(Date.now()<end,'反馈未完成');await wait(5);}
  assert.equal(f.requests.length,2);assert.equal(calls,1);assert.equal(run.status,'completed');
  assert.deepEqual(delivered.filter(m=>m.sender==='assistant').map(m=>[m.type,m.content,m.meta?.degradedFromVoice]),[['text','要试着发这条语音。',true]]);
  assert.equal(f.s.messages.at(-1).sender,'system');assert.equal(f.s.messages.at(-1).content,'语音未发出，已改发文字');
});
