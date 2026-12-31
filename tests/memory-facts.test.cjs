// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const S=require('../lib/state.cjs'),R=require('../lib/engine/registry.cjs');
const Store=require('../lib/engine/memory-store.cjs'),Memory=require('../lib/engine/modules/memory.cjs');

function fixture(t,disk=true){
  const s=S.initial();
  for(const name of ['林舟','方禾'])S.apply(s,'role.save',{name});
  R.ensure(s);
  R.apply(s,'memory',{enabled:true,useEmbedding:false});
  const [role,other]=s.roles,id=role.id;
  let dir;
  if(disk){
    dir=fs.mkdtempSync(path.join(os.tmpdir(),'pipi-facts-'));
    t.after(()=>{Store.close(dir);fs.rmSync(dir,{recursive:true,force:true,maxRetries:2});});
  }
  const ctx={getState:()=>s,mutate:fn=>({value:fn(s),state:s}),dataDir:dir,roleId:id,kind:'chat'};
  const user=(text,r=role)=>S.message(s,r,'user',text,'text',{status:'pending'});
  const tool=(name,args,m)=>Memory.tools[0].execute(name,args,{...ctx,roleId:m.roleId,targetId:m.id});
  const save=(content,m,extra)=>tool('memorize_memory',{content,...extra},m);
  const forget=(memoryId,m)=>tool('forget_memory',{memoryId},m);
  const cards=(status='active',who=id)=>Store.listCards(dir,s,who,{status});
  const get=key=>Store.getCard(dir,s,id,key);
  const status=(key,status)=>Store.setCardStatus(dir,s,id,key,{status});
  const profile=()=>Store.formatProfileText(Memory.profileForAI(dir,s,id));
  const recall=query=>Memory.recallForPrompt(s,id,query,ctx);
  let calls=0;
  const extract=async(memories,profileUpdates=[])=>{
    for(const msg of s.messages)msg.status='sent';
    return Memory.extractForRole({...ctx,manual:true,modelApi:{
      async call(){calls++;return {message:{content:JSON.stringify({memories,profileUpdates})}};},
      async embed(){assert.fail('未配置嵌入不应发请求');}
    }});
  };
  return {s,role,other,id,ctx,dir,user,save,forget,cards,get,status,profile,recall,extract,calls:()=>calls};
}
const linked=(content,m)=>({content,sourceMessageIds:[m.id]});
const birthday=(value,m)=>({section:'basic',field:'生日',value,sourceMessageIds:[m.id]});

for(const disk of [false,true]){
  const env=disk?'SQLite':'旧内存状态';
  test(env+' 同一条消息中相同编号的不同事实分开，暗号复述与后台整理复用旧卡和向量',async t=>{
    const f=fixture(t,disk),m=f.user('记住暗号“海风239”，我的行李编号也叫“海风239”。');
    const first=await f.save('用户和我约定的暗号是海风239',m);
    Store.setCardVector(f.dir,f.s,first.memoryId,[1,2]);
    const duplicate=await f.save('双方约定口令为“海风239”',m);
    assert.equal(duplicate.duplicate,true);assert.equal(duplicate.memoryId,first.memoryId);
    assert.equal((await f.save('用户行李编号是海风239',m)).saved,true);
    const next=f.user('别忘了我们的暗号海风239');
    const reflected=await f.extract([linked('我们的暗号是海风239',next),linked('用户行李编号为海风239',m)]);
    assert.equal(f.calls(),1);assert.deepEqual(reflected,[]);assert.equal(f.cards().length,2);
    assert.deepEqual(f.get(first.memoryId).sourceMessageIds,[m.id,next.id]);
    assert.deepEqual(Store.getVectors(f.dir,f.s,[first.memoryId])[first.memoryId],[1,2]);
    const other=f.user('我们的暗号也是海风239',f.other);
    assert.equal((await f.save('我们的暗号是海风239',other)).saved,true);
    assert.equal(f.cards('active',f.other.id).length,1);
    assert.equal((await f.recall('暗号')).cards.filter(c=>c.id===first.memoryId).length,1);
  });
  test(env+' 补充同一事实保留卡号及原始来源，含义独立时保留新卡',async t=>{
    const f=fixture(t,disk),msg=f.user('我喜欢桂花茶');
    const old=await f.save('用户喜欢桂花茶',msg);
    Store.setCardVector(f.dir,f.s,old.memoryId,[4,5]);
    const detail=f.user('尤其是冰的');
    const result=await f.save('用户喜欢桂花茶，尤其是冰的',detail);
    assert.equal(result.memoryId,old.memoryId);assert.equal(result.memoryUpdated,true);
    assert.deepEqual(f.get(old.memoryId).sourceMessageIds,[msg.id,detail.id]);
    assert.equal(Store.getVectors(f.dir,f.s,[old.memoryId])[old.memoryId],undefined);
    const more=f.user('阿左不喜欢桂花茶，阿右喜欢桂花茶。');
    for(const text of ['阿左不喜欢桂花茶','阿右喜欢桂花茶','用户喜欢桂花茶，另外每天游泳'])assert.equal((await f.save(text,more)).saved,true);
    assert.equal(f.cards().length,4);
  });
  test(env+' 用户明确改生日，保存旧版本及替代关系。已归档日期不能回流到画像或提示',async t=>{
    const f=fixture(t,disk),first=f.user('我的生日是3月5日。');
    const [old]=await f.extract([linked('用户生日是3月5日',first)],[birthday('3月5日',first)]);
    assert.match(f.profile(),/3月5日/);
    const updated=f.user('更正一下，我的生日是4月8日。');
    const corrected=await f.save('用户的生日是4月8日',updated);
    assert.equal(corrected.memoryUpdated,true);
    assert.equal(f.get(old.id).status,'archived');assert.equal(f.get(old.id).supersededBy,corrected.memoryId);
    assert.equal(f.cards('archived')[0].supersededBy,corrected.memoryId);
    assert.equal(f.cards().length,1);assert.doesNotMatch(f.profile(),/3月5日/);
    assert.deepEqual(await f.extract([linked('用户生日是3月5日',updated)],[birthday('3月5日',updated)]),[]);
    const result=await f.recall('生日');
    assert.doesNotMatch(JSON.stringify(result.cards)+result.profileText,/3月5日/);
    assert.match(result.cards[0].content,/4月8日/);
    f.status(old.id,'active');assert.equal(f.get(old.id).supersededBy,undefined);
    assert.equal(f.cards().length,2);
  });
  test(env+' 后台更正与主动保存一致，锁定、非本人与含糊更正不覆盖原卡',async t=>{
    const f=fixture(t,disk),one=f.user('生日是3月5日。');
    const old=await f.save('用户的生日是3月5日',one);
    const next=f.user('我的生日不是3月5日，是4月8日');
    const [current]=await f.extract([linked('用户生日是4月8日',next)],[birthday('4月8日',next)]);
    assert.equal(f.get(old.memoryId).supersededBy,current.id);
    assert.match(f.profile(),/4月8日/);
    Store.setCardStatus(f.dir,f.s,f.id,current.id,{locked:true});
    const follow=f.user('我的生日改成4月9日');
    assert.equal((await f.save('用户生日是4月9日',follow)).locked,true);
    assert.equal((await f.forget(current.id,f.user('请忘掉4月8日'))).locked,true);
    assert.deepEqual(await f.extract([linked('用户生日是4月9日',follow)],[birthday('4月9日',follow)]),[]);
    assert.match(f.profile(),/4月8日/);assert.equal(f.cards().length,1);
    Store.setCardStatus(f.dir,f.s,f.id,current.id,{locked:false});
    const unsure=f.user('小周的生日改成4月10日');
    await f.save('用户生日是4月10日',unsure);
    assert.equal(f.get(current.id).status,'active');
  });
  test(env+' 已遗忘暗号换说法也不回流，显式恢复后可继续，彻底删除后仍受保护',async t=>{
    const f=fixture(t,disk),m=f.user('请记住暗号“冰茶123”');
    const saved=await f.save('我们的口令是冰茶123',m);
    f.s.engine.summaries[f.id]={text:'原话中的约定：暗号“冰茶123”、航班号“CA8899”'};
    const forwarded=f.user('请忘掉冰茶123');
    forwarded.meta={forwardedFromRole:f.other.id};
    assert.equal((await f.forget(saved.memoryId,forwarded)).forgotten,false);
    forwarded.status='sent';
    assert.equal((await f.forget(saved.memoryId,f.user('请忘掉冰茶123'))).forgotten,true);
    assert.doesNotMatch(f.s.engine.summaries[f.id].text,/冰茶123/);
    assert.match(f.s.engine.summaries[f.id].text,/CA8899/);
    const {withoutForgotten}=require('../lib/engine/summary-history.cjs');
    assert.doesNotMatch(withoutForgotten('之前的口令是冰茶123。',f.s.engine.data.memory.forgottenHashes[f.id]),/冰茶123/);
    const profile={section:'basic',field:'暗号',value:'冰茶123'};
    assert.deepEqual(await f.extract([linked('用户和我约定的暗号为冰茶123',m)],[profile]),[]);
    assert.equal(f.cards().length,0);assert.doesNotMatch(f.profile(),/冰茶123/);
    f.status(saved.memoryId,'active');
    assert.equal((await f.recall('冰茶123')).cards[0].id,saved.memoryId);
    assert.equal((await f.save('双方的暗号是冰茶123',m)).duplicate,true);
    Store.deleteCard(f.dir,f.s,f.id,saved.memoryId);
    f.user('之前说过冰茶123');
    assert.deepEqual(await f.extract(['双方的暗号为冰茶123'],[profile]),[]);
    assert.doesNotMatch(f.profile(),/冰茶123/);assert.equal(f.cards('all').length,0);
  });
}
for(const disk of [false,true]){
  for(const background of [false,true]){
    test((disk?'SQLite':'旧内存状态')+(background?' 后台提炼':' 主动保存')+' 明确改回原生日使用新卡和新来源，旧卡不复活',async t=>{
      const f=fixture(t,disk);
      async function write(content,m){
        if(background)return (await f.extract([linked(content,m)],[birthday(content.split('是')[1],m)]))[0]?.id;
        const result=await f.save(content,m);assert.equal(result.saved,true);return result.memoryId;
      }
      const first=await write('用户生日是3月5日',f.user('我的生日是3月5日'));
      const second=await write('用户生日是3月6日',f.user('更正一下，我的生日是3月6日'));
      const changed=f.user('再更正一下，我的生日改回3月5日。');
      const third=await write('用户生日是3月5日',changed);
      assert.ok(third);assert.notEqual(third,first);
      assert.deepEqual(f.cards().map(c=>c.id),[third]);
      assert.deepEqual(f.get(third).sourceMessageIds,[changed.id]);
      assert.equal(f.get(first).status,'archived');assert.equal(f.get(first).supersededBy,second);
      assert.equal(f.get(second).status,'archived');assert.equal(f.get(second).supersededBy,third);
      assert.deepEqual((await f.recall('生日')).cards.map(c=>c.id),[third]);
      if(background){assert.match(f.profile(),/3月5日/);assert.doesNotMatch(f.profile(),/3月6日/);}
    });
  }
  test((disk?'SQLite':'旧内存状态')+' 同批连续更正仅保留最新生日，不能凭后续角色回复或旧用户消息再改回',async t=>{
    const f=fixture(t,disk);
    const first=f.user('我的生日是3月5日'),next=f.user('我的生日改成3月6日'),back=f.user('我的生日改回3月5日');
    const cards=await f.extract([linked('用户生日是3月5日',first),linked('用户生日是3月6日',next),linked('用户生日是3月5日',back)]);
    assert.equal(cards.length,1);assert.deepEqual(cards[0].sourceMessageIds,[back.id]);
    assert.equal(f.cards('all').length,3);
    assert.equal((await f.save('用户生日是3月6日',next)).saved,false);
    const bot=S.message(f.s,f.role,'assistant','你的生日改成3月6日','text',{status:'sent'});
    assert.deepEqual(await f.extract([linked('用户生日是3月6日',bot)]),[]);
    const again=f.user('我的生日更正为3月6日');
    const result=await f.save('用户生日是3月6日',again);
    assert.equal(result.saved,true);assert.equal(result.memoryUpdated,true);
    const final=await f.save('用户生日是3月5日',f.user('我的生日更正为3月5日'));
    assert.equal(final.saved,true);assert.equal(f.cards('all').length,5);
    assert.deepEqual(f.cards().map(c=>c.id),[final.memoryId]);
  });
  test((disk?'SQLite':'旧内存状态')+' 旧日期普通复述、重放、锁定、遗忘、手动归档、非唯一匹配不能触发改回',async t=>{
    for(const reason of ['ordinary','replay','lockedOld','lockedCurrent','forgotten','deleted','manual','ambiguous']){
      const f=fixture(t,disk);
      const original=f.user('更正一下，我的生日是3月5日');
      const first=await f.save('用户生日是3月5日',original);
      const second=await f.save('用户生日是3月6日',f.user('更正一下，我的生日是3月6日'));
      if(reason==='lockedOld'||reason==='lockedCurrent')Store.setCardStatus(f.dir,f.s,f.id,reason==='lockedOld'?first.memoryId:second.memoryId,{locked:true});
      if(reason==='forgotten')f.status(first.memoryId,'forgotten');
      if(reason==='deleted')Store.deleteCard(f.dir,f.s,f.id,first.memoryId);
      if(reason==='manual')f.status(first.memoryId,'archived');
      if(reason==='ambiguous')Store.upsertCard(f.dir,f.s,f.id,{content:'用户生日是3月7日'});
      const source=reason==='replay'?original:f.user(reason==='ordinary'?'我的生日是3月5日':'我的生日更正为3月5日');
      const receipt=await f.save('用户生日是3月5日',source);
      assert.equal(receipt.saved,false,reason);assert.equal(f.get(second.memoryId).status,'active',reason);
      const result=await f.extract([linked('用户生日是3月5日',source)]);
      assert.deepEqual(result,[],reason);assert.equal(f.get(second.memoryId).status,'active',reason);
    }
  });
}
test('暗号换说法不靠编号猜测，其他人物和其他字段不会误合并',async t=>{
  const f=fixture(t),m=f.user('记住我们的暗号“海风239”');
  const first=await f.save('双方的暗号是海风239',m);
  for(const text of ['用户把海风239定为暗号','用户用海风239作暗号','海风239是用户与我之间的暗号','用户让我记住一个暗号：海风239']){
    const result=await f.save(text,m);
    assert.equal(result.duplicate,true,text);assert.equal(result.memoryId,first.memoryId);
  }
  for(const text of ['小舟的暗号为海风239','用户编号为海风239','用户编号为海风-239']){
    assert.equal((await f.save(text,m)).saved,true,text);
  }
  assert.equal(f.cards().length,4);
});
test('删除一个编号后保留大小写与连接符不同的其他编号',async t=>{
  const f=fixture(t),m=f.user('编号分别是 AB-456、AB456 和 ab-456');
  const first=await f.save('用户编号为AB-456',m);
  Store.deleteCard(f.dir,f.s,f.id,first.memoryId);
  assert.equal((await f.save('用户编号是AB-456',m)).archived,true);
  for(const text of ['用户编号为AB456','用户编号为ab-456'])assert.equal((await f.save(text,m)).saved,true,text);
});
test('同句更正两个日期时不能把另一个人的日期套在用户身上',async t=>{
  const f=fixture(t);
  const old=await f.save('用户的生日是4月8日',f.user('我的生日是4月8日'));
  const ambiguous=f.user('我的生日改成4月9日，另一个人的生日改成4月10日');
  await f.save('用户的生日是4月10日',ambiguous);
  assert.equal(f.get(old.memoryId).status,'active');
});
test('旧来源撤回后重新确认相同内容，重新记录的来源与召回互不影响',async t=>{
  const f=fixture(t);
  const old=f.user('我喜欢香菜');
  const first=await f.save('用户喜欢香菜',old);
  old.meta={kind:'recalled'};old.status='sent';
  const repeated=f.user('我还是喜欢香菜');
  const second=await f.save('用户喜欢香菜',repeated);
  assert.equal(second.saved,true);
  assert.notEqual(first.memoryId,second.memoryId);
  assert.deepEqual(f.get(second.memoryId).sourceMessageIds,[repeated.id]);
  assert.deepEqual((await f.recall('香菜')).cards.map(c=>c.id),[second.memoryId]);
});
test('永久删除后只有画像更新也不能恢复旧事实，同条消息的其他信息不受影响',async t=>{
  const f=fixture(t),m=f.user('我喜欢桂花茶，也会拉大提琴。');
  const drink={section:'preferences',field:'饮料',value:'桂花茶',sourceMessageIds:[m.id]};
  const hobby={section:'preferences',field:'特长',value:'大提琴',sourceMessageIds:[m.id]};
  const [old]=await f.extract([linked('用户喜欢桂花茶',m),linked('用户会拉大提琴',m)],[drink,hobby]);
  Store.deleteCard(f.dir,f.s,f.id,old.id);
  f.user('旧聊天有提过');
  await f.extract([],[drink]);
  assert.doesNotMatch(f.profile(),/桂花茶/);assert.match(f.profile(),/大提琴/);
});
test('定期整理不因长文本高度相似而归档不同人物、偏好与日期',t=>{
  const f=fixture(t);
  for(const term of ['小向喜欢','小向不喜欢','小文喜欢','小文不喜欢']){
    Store.upsertCard(f.dir,f.s,f.id,{content:term+'在星期天下午和朋友一起去图书馆看书再去老街吃蛋糕',origin:'auto'});
  }
  Memory.consolidateAndDecay(f.s,f.id,{dataDir:f.dir});assert.equal(f.cards().length,4);
});
for(const disk of [false,true]){
  test('记忆工具保留不同事实，同一来源的共同暗号换写法只存一次，锁定信任模型显式标记 '+disk,async t=>{
    const f=fixture(t,disk),msg=f.user('我们两个人约好的接头暗号是“海风123”。请记到长期记忆里，只记一次。');
    const variants=['用户和我的接头暗号是「海风123」，2026-12-12 约定','和对方约定：两人之间的接头暗号是「海风123」。','我与对方约定的接头暗号是「海风123」。','用户与我的接头暗号：海风123（只此一条，勿重复记录）','两个人约好的接头暗号是海风123','用户与我约定的接头暗号是「海风123」，2026-12-12 由用户提出，需长期记住。','用户与我约定的接头暗号是「海风123」（双方两人之间使用）','和对方约好的接头暗号是「海风123」，只此一条'];
    // 第 7 站 7.2 A：普通记住不传 locked；模型显式传 locked:true 时照锁且标记 lockSource='auto'
    for(const content of variants)await f.save(content,msg);
    assert.equal(f.cards().length,1);
    assert.equal(f.cards()[0].locked,false);
    assert.equal((await f.forget(f.cards()[0].id,f.user('请忘掉接头暗号。'))).forgotten,true);
    assert.equal(f.cards().length,0);
    const other=f.user('林舟和叶叶的接头暗号是海风123。');
    assert.equal((await f.save('林舟和叶叶的接头暗号是海风123',other)).saved,true);
    const lock=await f.save('我喜欢海风',f.user('永远记住我喜欢海风，千万不要忘！'),{locked:true});
    assert.equal(f.get(lock.memoryId).locked,true);
    assert.equal(f.get(lock.memoryId).lockSource,'auto');
    const free=await f.save('我喜欢红茶',f.user('不用锁定，我喜欢红茶。'),{locked:false});
    assert.equal(f.get(free.memoryId).locked,false);
    const late=f.user('我的生日是1月1日。');
    await f.extract([{...linked('用户生日是1月1日',late),importance:0.96}]);
    assert.equal(f.cards().find(c=>c.content.includes('1月1日')).locked,false);
    const lockedExtract=f.user('永远记住我对花生过敏，别忘了');
    await f.extract([{...linked('用户对花生过敏',lockedExtract),importance:0.95,locked:true}]);
    const peanut=f.cards().find(c=>c.content.includes('花生过敏'));
    assert.equal(peanut.locked,true);assert.equal(peanut.lockSource,'auto');
  });
}
test('第 7 站：锁定记忆按模型判断执行，不因“不要/别”撤锁，已存未锁卡可升级锁定且清空记录可清自动锁',async t=>{
  const f=fixture(t,true);
  const first=await f.save('用户对花生过敏',f.user('我对花生过敏'));
  assert.equal(f.get(first.memoryId).locked,false);
  const upgraded=await f.save('用户对花生过敏',f.user('永远记住我对花生过敏，千万不要忘！'),{locked:true});
  assert.equal(upgraded.saved,true);assert.equal(upgraded.memoryUpdated,true);
  assert.equal(f.get(first.memoryId).locked,true);assert.equal(f.get(first.memoryId).lockSource,'auto');
  const colloquial=await f.save('用户对海鲜过敏',f.user('我对海鲜过敏，给我锁死别删'),{locked:true});
  assert.equal(f.get(colloquial.memoryId).locked,true);
  const manualLocked=Store.upsertCard(f.dir,f.s,f.id,{content:'手动锁定事实',locked:true,lockSource:'manual',origin:'manual'});
  f.s[Symbol.for('pipi.mediaDir')]=f.dir;
  Store.clearLearned(f.s,f.id);
  assert.equal(f.get(first.memoryId),null);
  assert.equal(f.get(colloquial.memoryId),null);
  assert.equal(f.get(manualLocked.id)?.locked,true);
});

for(const disk of [true,false]){
  test('本人改口只替代同一件事，后续再改回来仍保留各自的原话 disk='+disk,async t=>{
    const f=fixture(t,disk);
    const original=f.user('我喜欢香菜');
    const [first]=await f.extract([linked('用户喜欢香菜',original)],
      [{section:'preferences',field:'饮食',value:'香菜',sourceMessageIds:[original.id]}]);
    const tea=await f.save('用户喜欢红茶',f.user('我也喜欢红茶'));
    const foreign=await f.save('用户喜欢香菜',f.user('我喜欢香菜',f.other));
    const change=f.user('我现在不喜欢香菜了。');
    const second=await f.save('用户不喜欢香菜',change);
    assert.equal(f.get(first.id).status,'archived');
    assert.equal(f.get(first.id).supersededBy,second.memoryId);
    assert.equal(f.get(tea.memoryId).status,'active');
    assert.doesNotMatch(f.profile(),/香菜/);
    assert.deepEqual(f.cards('active',f.other.id).map(c=>c.id),[foreign.memoryId]);
    assert.equal((await f.save('用户喜欢香菜',original)).saved,false);
    const back=f.user(disk?'我又喜欢香菜了':'我现在喜欢香菜了');
    const [third]=await f.extract([linked('用户喜欢香菜',back)]);
    assert.notEqual(third.id,first.id);
    assert.deepEqual(third.sourceMessageIds,[back.id]);
    assert.equal(f.get(second.memoryId).supersededBy,third.id);
    assert.equal(f.get(first.id).content,'用户喜欢香菜');
    assert.equal(original.content,'我喜欢香菜');
  });
  test('转述、疑问、不同口味或不同人没有权限归档原偏好，手动、导入和锁定内容不动 disk='+disk,async t=>{
    for(const [line,content,extra] of [
      ['朋友说我不喜欢香菜','用户不喜欢香菜'],['我不喜欢香菜吗？','用户不喜欢香菜'],
      ['如果我不喜欢香菜呢','用户不喜欢香菜'],['我现在不喜欢香菜面了','用户不喜欢香菜面'],
      ['妹妹不喜欢香菜','妹妹不喜欢香菜'],['我不喜欢香菜','用户不喜欢香菜',{origin:'manual'}],
      ['我不喜欢香菜','用户不喜欢香菜',{origin:'livingmemory_import'}],['我不喜欢香菜','用户不喜欢香菜',{locked:true}]
    ]){
      const f=fixture(t,disk);
      const old=Store.upsertCard(f.dir,f.s,f.id,{content:'用户喜欢香菜',origin:'auto',...extra});
      await f.save(content,f.user(line));
      assert.equal(f.get(old.id).status,'active',line);
    }
  });
  test('记忆提炼按模型的选择保存卡片或画像，不按如果的位置改结果 disk='+disk,async t=>{
    for(const text of ['如果我以后搬到青枫市呢？','我以后如果搬到青枫市呢？','假如我搬到青枫市，你会来看我吗？']){
      const f=fixture(t,disk);
      const m=f.user(text);
      const address={section:'basic',field:'现居地',value:'青枫市',sourceMessageIds:[m.id]};
      await f.extract([linked('用户住在青枫市',m)],[address]);
      assert.deepEqual(f.cards().map(c=>c.content),['用户住在青枫市'],text);
      assert.match(f.profile(),/青枫市/);
      assert.equal(m.content,text);
      assert.equal(f.calls(),1);
    }
    const f=fixture(t,disk);
    const m=f.user('如果我以后搬到青枫市呢？');
    await f.extract([],[{section:'basic',field:'现居地',value:'青枫市',sourceMessageIds:[m.id]}]);
    assert.match(f.profile(),/青枫市/);
    assert.equal(f.cards().length,0);
    const yes=f.user('如果我搬到青枫市呢？其实我已经住在青枫市了。');
    await f.extract([linked('用户住在青枫市',yes)]);
    assert.deepEqual(f.cards().map(c=>c.content),['用户住在青枫市']);
  });
  test('同一句原话，模型可不记、按原文记计划或直接用工具保存，程序不另设句式门槛 disk='+disk,async t=>{
    const text='如果我以后搬到青枫市呢？';
    const plan='用户说以后可能搬到青枫市';
    const none=fixture(t,disk);
    await none.save('用户住在银杏市',none.user('我住在银杏市'));
    none.user(text);
    await none.extract([]);
    assert.deepEqual(none.cards().map(c=>c.content),['用户住在银杏市']);
    assert.doesNotMatch(none.profile(),/青枫市/);
    const proposed=fixture(t,disk),m=proposed.user(text);
    await proposed.extract([{...linked(plan,m),memoryType:'PLAN'}]);
    assert.deepEqual(proposed.cards().map(c=>[c.content,c.memoryType]),[[plan,'PLAN']]);
    assert.doesNotMatch(proposed.profile(),/青枫市/);
    const direct=fixture(t,disk),question=direct.user(text);
    const result=await direct.save('用户住在青枫市',question);
    assert.equal(result.saved,true);
    assert.equal(direct.get(result.memoryId).content,'用户住在青枫市');
    assert.deepEqual(direct.get(result.memoryId).sourceMessageIds,[question.id]);
    assert.equal(question.content,text);
    assert.equal(direct.calls(),0);
  });
  test('明确对照过去和现在、更新暗号仍能替代旧卡 disk='+disk,async t=>{
    const f=fixture(t,disk);
    const home=await f.save('用户住在银杏市',f.user('我住在银杏市'));
    const moved=await f.save('用户住在青枫市',f.user('我以前住在银杏市，现在搬到青枫市了。'));
    assert.equal(f.get(home.memoryId).supersededBy,moved.memoryId);
    const code=await f.save('双方的暗号是纸飞机',f.user('我们的暗号是纸飞机'));
    const change=await f.save('双方的暗号是海星糖',f.user('把暗号改成海星糖'));
    assert.equal(f.get(code.memoryId).supersededBy,change.memoryId);
  });
}
test('同主体住所和职业以明确新证据替代，锁卡及可并存偏好不动',async t=>{
  const f=fixture(t);
  const home=await f.save('用户住在北京',f.user('我住在北京'));
  const lock=await f.save('用户职业是画家',f.user('我的职业是画家'));
  Store.setCardStatus(f.dir,f.s,f.id,lock.memoryId,{locked:true});
  const other=await f.save('角色住在北京',f.user('角色住在北京'));
  await f.save('用户喜欢猫',f.user('我喜欢猫'));
  const changed=f.user('我现在住在上海'),job=f.user('我的职业是老师'),like=f.user('我喜欢狗');
  await f.extract([linked('用户现居上海',changed),linked('用户职业是老师',job),linked('用户喜欢狗',like)]);
  assert.equal(f.get(home.memoryId).status,'archived');
  assert.equal(f.get(f.get(home.memoryId).supersededBy).content,'用户现居上海');
  const back=f.user('我现在住在北京');
  await f.extract([linked('用户住在北京',back)]);
  assert.ok(f.cards().some(c=>c.content==='用户住在北京'));
  assert.ok(f.cards('archived').some(c=>c.content==='用户现居上海'));
  for(const id of [lock.memoryId,other.memoryId])assert.equal(f.get(id).status,'active');
  for(const x of ['用户喜欢猫','用户喜欢狗','用户职业是老师'])assert.ok(f.cards().some(c=>c.content===x));
  const role=S.message(f.s,f.role,'assistant','我现在住在杭州');
  await f.extract([linked('角色住在杭州',role)]);
  assert.equal(f.get(other.memoryId).status,'archived');
  const moved=f.user('我不再喜欢猫，现在喜欢兔子');
  await f.extract([linked('用户喜欢兔子',moved)]);
  assert.ok(f.cards('archived').some(c=>c.content==='用户喜欢猫'));
  assert.ok(f.cards().some(c=>c.content==='用户喜欢狗'));
});

for(const disk of [false,true])test('来源与事实主体分开核对，单次提炼保留有依据的记忆和画像 disk='+disk,async t=>{
  const f=fixture(t,disk);f.role.name='林舟';
  const role=S.message(f.s,f.role,'assistant','我最喜欢蓝色。');
  const friend=f.user('朋友小夏喜欢粉色，不是我。'),me=f.user('我喜欢绿色。');
  const profile=(value,m)=>({section:'preferences',field:'颜色',value,sourceMessageIds:[m.id]});
  await f.extract([linked('用户最喜欢蓝色',role),linked('用户喜欢粉色',friend),
    {...linked('林舟最喜欢蓝色',role),subject:'role'},
    {...linked('朋友小夏喜欢粉色',friend),subject:'other'},linked('用户喜欢绿色',me),
    {...linked('用户喜欢绿色茶杯',me),subject:'other'},
    {content:'用户喜欢紫色',subject:'user',sourceMessageIds:['unknown']}],
    [profile('粉色',friend),profile('蓝色',role),profile('绿色',me)]);
  assert.equal(f.calls(),1);
  assert.deepEqual(f.cards().map(c=>c.content).sort(),['林舟最喜欢蓝色','朋友小夏喜欢粉色','用户喜欢绿色'].sort());
  assert.doesNotMatch(f.profile(),/粉色|蓝色/);assert.match(f.profile(),/绿色/);
  assert.equal((await f.save('用户喜欢粉色',friend)).saved,false);
  const both=f.user('我朋友小夏喜欢苹果，我也喜欢苹果。');
  assert.equal((await f.save('用户喜欢苹果',both)).saved,true);
});

test('失败旧批补扫不能覆盖同好友更晚的单值证据',async t=>{
  const f=fixture(t);
  const early=f.user('我住在南京'),late=f.user('我现在住在武汉');
  const current=await f.save('用户现居武汉',late);
  await f.extract([linked('用户住在南京',early)]);
  assert.equal(f.get(current.memoryId).status,'active');
  assert.deepEqual(f.cards().map(c=>c.content),['用户现居武汉']);
});
