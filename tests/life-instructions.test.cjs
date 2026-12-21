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
  assert.match(shot.prompt,/^【出镜人物】参考图1/);
  assert.match(shot.prompt,/参考图2补足/);
  assert.match(shot.prompt,/【人物核对】角色对应参考图1，同伴对应参考图5/);
  const [same]=photos.buildShotPrompts({role,userImage:'正脸',userText:'一起拍'});
  assert.doesNotMatch(same.prompt,/同伴对应/);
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
    count:4,userText:'第一张定时自拍。第二张对镜。第三张近景。第四张全身。',
    rawPrompt:'窗边的自然光'
  });
  for(const [i,text] of ['相机本身留在','镜中反射','手臂自然伸出','容纳整个人'].entries()){
    assert.ok(shots[i].prompt.includes(text));
    assert.equal(shots.filter(x=>x.prompt.includes(text)).length,1);
    assert.equal(shots[i].prompt.split(photos.CAPTURE_POLICY).length,2);
  }
  assert.equal(photos.buildShotPrompts({userText:'不要人物'})[0].prompt.includes(photos.CAPTURE_POLICY),false);
});

test('明确的美食风格要求优先，普通餐照保留主体并避免额外的广告效果',()=>{
  const rawPrompt='一碗面，油光明显，大量蒸汽';
  const photo=userText=>photos.buildShotPrompts({kind:'food',userText,rawPrompt})[0].prompt;
  const plain=photo('拍下我的午餐');
  assert.match(plain,/一碗面/);
  assert.doesNotMatch(plain,/油光明显|大量蒸汽/);
  assert.ok(plain.includes(photos.FOOD_GUIDANCE));
  assert.equal(photos.sanitizeFoodPrompt('面条冒着腾腾热气','拍午餐'),'面条冒着少许热气');
  const request=photo('按美食海报布光');
  assert.ok(request.includes(rawPrompt));
  assert.ok(!request.includes(photos.FOOD_GUIDANCE));
});

test('尺寸与画幅先考虑明确要求，排除否定的比例及显示器描述',()=>{
  for(const x of ['不要再拍成','不用','别按比例：','不想要采用比例为']){
    assert.equal(photos.requestedRatio(x+'9:16','9:16','3:4'),'3:4');
  }
  assert.equal(photos.requestedRatio('宽屏电视旁的猫','4:5'),'4:5');
  assert.equal(photos.requestedRatio('竖屏，3比2','9:16'),'3:2');
  assert.equal(photos.requestedRatio('不要16:9，拍横图','16:9'),'4:3');
  assert.equal(photos.requestedRatio('保持上张的比例','5:4'),'5:4');
  assert.equal(photos.buildShotPrompts({userText:'不用拍全身'})[0].spec.framing,undefined);
});

test('等候状态处理转述、直接引语及后续覆盖',()=>{
  for(const text of ['他说：等我30分钟后再聊','“等我”','等我忙完，不过我回来了','等我。先聊会儿吧','晚安']){
    assert.equal(outreach.contactHold(text),false,text);
  }
  for(const text of ['他们讲过，等我。先等我忙完','我忙完来找你','等我半小时后再聊呀','先聊，但是等我有空了再找你']){
    assert.equal(outreach.contactHold(text),true,text);
  }
});

test('朋友圈公开文本统一拦截私密信息，不误伤短数字或普通词语',()=>{
  for(const text of ['验证码','身份证','家庭住址','手机号','详细地址','密码','数字 123456','https://example.test',
    'admin+user@example.test','api-key : demo','access_token=demo','Secret：demo','Authorization: demo','COOKIE=demo']){
    assert.throws(()=>moments.publicText(text),/公开分享包含隐私内容/);
  }
  for(const text of ['书上第 12345 行','新烤好的 Cookie','@一朵花'])assert.equal(moments.publicText(text),text);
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
