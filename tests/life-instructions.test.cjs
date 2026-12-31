// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const photos=require('../lib/engine/photo-core.cjs');
const schedule=require('../lib/engine/schedule-core.cjs');
const outreach=require('../lib/engine/modules/outreach.cjs');
const moments=require('../lib/engine/modules/life-moments.cjs');

test('同框续拍按实际图片顺序认人，来源、体态和重复参考不被误分给另一人',()=>{
  const role={faceReferences:['正脸','侧脸','正脸'],bodyReferences:['体态']};
  const [shot]=photos.buildShotPrompts({
    role,mode:'edit',sourceImage:'原片',userImage:'合照对象',userText:'我们一起拍',rawPrompt:'合照'
  });
  assert.deepEqual(shot.references,['正脸','侧脸','体态','原片','合照对象']);
  assert.match(shot.prompt,/^严格保持参考图1/);
  assert.match(shot.prompt,/参考图2只补/);
  assert.match(shot.prompt,/身份复核：角色对照参考图1，另一人对照参考图5/);
  const [same]=photos.buildShotPrompts({role,userImage:'正脸',userText:'一起拍'});
  assert.doesNotMatch(same.prompt,/另一人对照/);
});

test('重新应用人物要求时，历史格式、追加的用户要求和新提示都可重放',()=>{
  const old='严格保持参考图3中人物特征\n窗边拍照\n再次强调：人物的脸必须与旧样图一致\n用户补充：蓝衬衫';
  const revised=photos.applyFaceLock(old,[1,2]);
  assert.equal(photos.applyFaceLock(revised,[1,2]),revised);
  assert.match(revised,/窗边拍照\n用户补充：蓝衬衫/);
  assert.doesNotMatch(revised,/旧样图|参考图3/);
  assert.equal(photos.applyFaceLock('仅有风景',[]),'仅有风景');
});

test('每张照片仅补充本次机位相关的取景说明，空景没有人物拍摄要求',()=>{
  const shots=photos.buildShotPrompts({
    count:4,rawPrompt:'窗边的自然光。第一张定时自拍。第二张对镜。第三张近景。第四张全身。'
  });
  for(const [i,text] of ['相机本身留在','镜中反射','手臂自然伸出','容纳整个人'].entries()){
    assert.ok(shots[i].prompt.includes(text));
    assert.equal(shots.filter(x=>x.prompt.includes(text)).length,1);
    assert.equal(shots[i].prompt.split(photos.CAPTURE_POLICY).length,2);
  }
  assert.equal(photos.buildShotPrompts({noPerson:true,rawPrompt:'窗外雨景'})[0].prompt.includes(photos.CAPTURE_POLICY),false);
});

test('美食描述原样保留，不改淡菜色或热气，不强加美食广告限制',()=>{
  const rawPrompt='一碗面，色泽红亮，油光明显，大量蒸汽';
  const plain=photos.buildShotPrompts({kind:'food',rawPrompt})[0].prompt;
  assert.equal(plain,rawPrompt);
  assert.ok(!plain.includes(photos.FOOD_GUIDANCE));
  assert.equal(photos.sanitizeFoodPrompt('面条冒着腾腾热气'),'面条冒着腾腾热气');
});

test('尺寸与画幅先考虑明确要求，排除否定的比例及显示器描述',()=>{
  for(const x of ['不要再拍成','不用','别按比例：','不想要采用比例为']){
    assert.equal(photos.requestedRatio(x+'9:16','9:16','3:4'),'3:4');
  }
  assert.equal(photos.requestedRatio('宽屏电视旁的猫','4:5'),'4:5');
  assert.equal(photos.requestedRatio('竖屏，3比2','9:16'),'3:2');
  assert.equal(photos.requestedRatio('不要16:9，拍横图','16:9'),'4:3');
  assert.equal(photos.requestedRatio('保持上张的比例','5:4'),'5:4');
  assert.equal(photos.shotSizes('1024x1024','')[0].size,'1024x1024');
  assert.equal(photos.shotSizes('1024x1024','1:1')[0].size,'1024x1024');
  assert.equal(photos.shotSizes('1024x1024','16:9')[0].size,'2048x1152');
  assert.equal(photos.mediaSummary(photos.buildShotPrompts({role:{},rawPrompt:'窗边听雨'})[0].prompt),'窗边听雨');
  assert.equal(photos.buildShotPrompts({kind:'outfit',rawPrompt:'不用拍全身，只要半身'})[0].spec.framing,undefined);
});

test('等候状态不再按死词表误锁，由 pause_outreach 工具设置并在新消息时自动解除',async()=>{
  const S=require('../lib/state.cjs'),R=require('../lib/engine/registry.cjs');
  const s=S.initial();R.ensure(s);s.settings.timezone='Asia/Shanghai';
  S.apply(s,'role.save',{name:'林舟',outreachEnabled:true});
  const role=s.roles[0],now=Date.parse('2026-12-30T14:00:00+08:00');
  const ctx={roleId:role.id,getState:()=>s,mutate:fn=>({value:fn(s),state:s}),now:()=>now,liveChat:true};
  for(const text of ['刚才跟同事约好，两小时后再聊，你不用等，随时找我。','老板说，两小时后再聊，结果他自己先跑了。','等我忙完，但我有空了。','等我半小时后再聊呀']){
    S.message(s,role,'user',text,'text',{status:'pending',createdAt:now});
    outreach.hooks.afterReceive({...ctx,now});
    s.messages.at(-1).status='sent';
    assert.equal(s.engine.data.outreach?.holds?.[role.id],undefined,text);
  }
  const paused=await R.executeTool('pause_outreach',{minutes:90,reason:'去开会'},ctx);
  assert.equal(paused.paused,true);assert.equal(paused.minutes,90);
  assert.equal(s.engine.data.outreach.holds[role.id].dueAt,now+90*60000);
  S.message(s,role,'user','开完会啦','text',{status:'pending',createdAt:now+60000});
  outreach.hooks.afterReceive({...ctx,now:now+60000});
  assert.equal(s.engine.data.outreach.holds[role.id],undefined);
});

test('朋友圈公开文本只拦截真正隐私信息，不误伤普通词语或普通数字',()=>{
  for(const text of ['验证码 492018','验证码：3812','身份证：110101199001011234','家庭住址：阳光路12号','手机号：13812345678','详细地址 朝阳区星海路88号','密码是 88481234','WiFi密码abc123','https://example.test',
    'admin+user@example.test','api-key : demo','access_token=demo','Secret：demo','Authorization: demo','COOKIE=demo',
    '139 0000 0000','１３９－００００－００００','139\u200b0000\u200b0000','证件 110 101 1990 0101 1234','密钥：sk-demo','password: demo']){
    assert.throws(()=>moments.publicText(text),/公开分享包含隐私内容/,text);
  }
  for(const text of ['书上第 12345 行','新烤好的 Cookie','@一朵花','2026-12-31 去跨年','刚看完《幸福的密码》','摸到流量密码了','今天游戏打上 100000 分了！','打卡 20261230','明天去补办身份证','收了三次验证码才登进去','刚填完家庭住址表单'])assert.equal(moments.publicText(text),text,text);
});

test('日程针对本人及同伴区分线上边界，用户手机状态不由角色日程代入',()=>{
  assert.equal(schedule.containsForbidden('跟同事一起看电影'),false);
  assert.equal(schedule.containsForbidden('不能去你家'),false);
  assert.equal(schedule.containsForbidden('和你一起看电影'),false);
  assert.equal(schedule.hasChangeTrigger('记得一小时后发消息',''),true);
  assert.equal(schedule.hasChangeTrigger('下午做什么？',''),false);
  for(const profile of Object.keys(schedule.SLEEP_PROFILES)){
    const prompt=schedule.buildOnlineRules('忙碌',true,profile);
    assert.match(prompt,/通过手机线上交流.*居住地点.*按角色设定.*实时语音或视频通话/);
    assert.match(prompt,/手机状态「忙碌」.*已经读到/);
    assert.match(prompt,/character_life.*属于你/);
  }
});
