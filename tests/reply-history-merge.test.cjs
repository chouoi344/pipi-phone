'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),{chat}=require('./reply-chat-fixture.cjs');
test('欢迎语只保存在聊天中，连发的用户和角色气泡在请求里各占一条',async t=>{
  const f=chat(t),hello='你已添加了“甲”，现在可以开始聊天了。';f.add('system',hello);f.add('user','在吗');f.add('user','我今天好累');await f.run();
  const first=f.requests[0].messages.filter(x=>x.role==='user');assert.equal(first.length,1);assert.ok(first[0].content.startsWith('<turn_context>'));assert.ok(first[0].content.replace(/\n<message_time>[^<]+<\/message_time>/g,'').endsWith('\n在吗\n我今天好累'));assert.ok(!JSON.stringify(f.requests[0]).includes(hello));
  for(const x of ['抱抱','先坐下','慢慢说'])f.add('assistant',x);f.add('user','好呀');await f.run();assert.deepEqual(f.requests[1].messages.filter(x=>x.role==='assistant').map(x=>x.content),['抱抱\n先坐下\n慢慢说']);assert.deepEqual(f.s.messages.map(m=>m.content),[hello,'在吗','我今天好累','抱抱','先坐下','慢慢说','好呀']);
});
test('用户自己发出欢迎语原文时照发给模型',async t=>{const f=chat(t),text='你已添加了“甲”，现在可以开始聊天了。';f.add('user',text);await f.run();assert.ok(f.requests[0].messages.at(-1).content.includes(text));});
test('第 3 站：连发后语言判断看最后一条用户原话，AI 故意重复的长句不再被强行删行',async t=>{
  const story='**Planning the Trip**\nWe will take the early train and visit the old town before lunch.',p='今天的风特别大，我出门的时候差点被吹走了，路边的树叶一直哗啦啦地响个不停。';
  let content=story;const f=chat(t,()=>({message:{content}}));f.add('user','在吗');f.add('user','What do you think?');assert.equal(await f.run(),story);assert.equal(f.requests.length,1);
  f.add('assistant','好');f.add('user','再唱一遍');f.add('user','算了，说天气吧');content=p+'\n'+p;assert.equal(await f.run(),p+'\n'+p);
});
test('原生图片不和前后的文字合并',async t=>{
  const f=chat(t);f.s.settings.ai.models[0].capabilities.push('image');f.add('user','看这个');const image=f.add('user','data:image/png;base64,'+(await require('sharp')({create:{width:2,height:2,channels:3,background:'#eee'}}).png().toBuffer()).toString('base64'));image.type='image';f.add('user','好看吗');await f.run();const sent=f.requests[0].messages.filter(m=>m.role==='user');assert.equal(sent.length,3);assert.equal(sent[0].content.replace(/\n<message_time>[^<]+<\/message_time>/g,''),'看这个');assert.ok(sent[1].content.some(p=>p.type==='image_url'));assert.ok(sent[2].content.replace(/\n<message_time>[^<]+<\/message_time>/g,'').endsWith('好看吗'));
});
test('支持动作时保留回执边界；纯文字模型移除动作后合并相邻文字',async t=>{
  const f=chat(t),row=f.add('user','第一句'),H=require('../lib/engine/tool-history.cjs');require('../lib/engine/execution.cjs').data(f.s);const i=H.begin(f.s,f.role.id,row.id,'run',{role:'assistant',content:null,tool_calls:[{id:'p',type:'function',function:{name:'pat_user',arguments:'{}'}}]});H.result(f.s,row.id,i,{role:'tool',tool_call_id:'p',content:'{"ok":true}'});f.add('user','第二句');
  await f.run();assert.deepEqual(f.requests[0].messages.slice(1).map(m=>m.role),['user','assistant','tool','user']);f.s.settings.ai.models[0].capabilities=['text'];await f.run();assert.deepEqual(f.requests[1].messages.slice(1).map(m=>m.role),['user']);assert.ok(f.requests[1].messages.at(-1).content.startsWith('<turn_context>'));assert.ok(f.requests[1].messages.at(-1).content.replace(/\n<message_time>[^<]+<\/message_time>/g,'').endsWith('\n第一句\n第二句'));
});
