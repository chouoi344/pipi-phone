// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {applyFaceLock,faceLockLines}=require('../lib/engine/photo-core.cjs');

test('拍照描述的第一句就算像人物提示，也不能直接丢掉',()=>{
  const [head,tail]=faceLockLines([2]);
  for(const request of [
    '严格保持参考图1的人物在左侧，背景用湖面。',
    '严格保持每位人物站在原来的位置。\n远处是操场。',
    '严格保持参考图1中人物特征\n第二张拍侧脸。\n身份复核：衣服颜色看用户补图。',
    '严格保持参考图1中人物特征\n再次强调：人物的脸不要被参考图中的帽子遮住。',
    '严格保持参考图1对应人物的长相。\n身份复核：角色对照参考图1的小鹿随身包。'
  ]){
    const framed=applyFaceLock(request,[2]);
    assert.equal(framed,[head,request,tail].join('\n'));
    assert.equal(applyFaceLock(framed,[2]),framed);
  }
});

test('旧版同框记录可按本轮编号重排，保留换行及用户补充',()=>{
  const saved=['严格保持每位人物的身份识别特征（参考图7、8）','一前一后散步','再次强调：每位人物的脸必须与旧样图一致','用户补充：路边有积水'].join('\r\n');
  const [head,tail]=faceLockLines([1,3],{multiPerson:true});
  const actual=applyFaceLock(saved,[1,3],{multiPerson:true});
  assert.equal(actual,[head,'一前一后散步\r\n用户补充：路边有积水',tail].join('\n'));
  assert.equal(applyFaceLock(actual,[1,3],{multiPerson:true}),actual);
  assert.equal(applyFaceLock(saved,[]),saved);
});

test('重新编号时只更新本机生成的校验行，不误删同名前缀的后续文字',()=>{
  const raw='室内自然光\n\n两个人分站两边';
  const append='身份复核：蓝色外套的应在右边';
  const old=applyFaceLock(raw,[1,2],{multiPerson:true})+'\n'+append;
  const [head,tail]=faceLockLines([3,4],{multiPerson:true});
  assert.equal(applyFaceLock(old,[3,4],{multiPerson:true}),[head,raw,append,tail].join('\n'));
});

const legacyHead='严格保持参考图7对应人物的长相。以脸部轮廓、下巴形状、双眼间距和口鼻位置识别角色。脸部参考图只用来认长相。身份参考图不决定打光、构图、画风和修饰效果。让眉眼、视线和嘴角跟随这次的动作和心情，无需模仿样片里的神情。';
const legacyTail='身份复核：即使换了角度和表情，仍能从五官和下颌认出参考图7里的本人。';
test('完整旧框和可验证的 8000 字截断可重排，近似框和边界换行保留原文',()=>{
  const [head,tail]=faceLockLines([1]);
  const note='\n最后一张参考图为本组首张成片，只延续可见衣服、主体与环境；原始身份图继续决定人物长相，本张角度动作表情以本张方案为准。';
  for(const suffix of ['',note]){
    const fragment=legacyTail.slice(0,13);
    const body='窗台'.padEnd(8000-legacyHead.length-2-fragment.length-suffix.length,'花');
    const cut=[legacyHead,body,fragment].join('\n')+suffix;
    assert.equal(cut.length,8000);
    assert.equal(applyFaceLock(cut),[head,body+suffix,tail].join('\n'));
    assert.equal(applyFaceLock([legacyHead,body,legacyTail].join('\n')),[head,body,tail].join('\n'));
    for(const raw of [cut+'!',cut.slice(1),legacyHead+'\n'+body,legacyHead+'\n'+legacyTail+'手记',
      legacyHead+'附记\n正文\n'+legacyTail,head+'\n正文\n'+tail+'补充','引文\n'+tail+'\n结束','\n\n一行\r\n二行\n\n']){
      const framed=[head,raw,tail].join('\n');
      assert.equal(applyFaceLock(raw),framed);
      assert.equal(applyFaceLock(framed),framed);
    }
  }
});
test('组合画风仅替换被指定的部分，保留多轴同句中的主体、其他要求和原换行',()=>{
  const core=require('../lib/engine/photo-core.cjs');
  const stylePrompt='窗边硬光黑白保留毛孔\n二楼小书店';
  const [a,b]=core.buildShotPrompts({count:2,stylePrompt,userText:'第一张请用自然光。第二张不要磨皮。'});
  assert.ok(a.prompt.includes('窗边黑白保留毛孔\n二楼小书店'));
  assert.ok(b.prompt.includes('窗边硬光黑白\n二楼小书店'));
  for(const shot of [a,b])assert.doesNotMatch(shot.prompt,/严格保持|再次强调|身份复核/);
});
test('空位去重和重复来源仍保护必需图，满额不以首张挤掉用户图',()=>{
  const core=require('../lib/engine/photo-core.cjs');
  const role={faceReferences:['a','a','b','c','d'],bodyReferences:['a','e','f','g','h']};
  const plan=core.selectReferences(role,{outfitImage:'衣',userImage:'用户',sourceImage:'原片'});
  assert.deepEqual(plan.references,['a','b','c','e','f','g','原片','用户']);
  assert.deepEqual(plan.requiredReferences,['a','b','c','原片','用户']);
  const duplicate=core.selectReferences(role,{sourceImage:'e',userImage:'g'});
  assert.deepEqual(duplicate.requiredReferences,['a','b','c','e','g']);
});

test('F-71 混写的否定短语随同被覆盖的维度移除，保留其他画面和换行',()=>{
  const {buildShotPrompts}=require('../lib/engine/photo-core.cjs');
  const userText='拍两张自拍，第一张用硬光，第二张要彩色。';
  for(const ban of ['不要','别','禁用','避免','不要再使用','禁止使用','不想要','别加','别开','请勿添加','不要套用']){
    const [hard,color]=buildShotPrompts({
      count:2,privateRequest:true,userText,stylePrompt:'窗边自然光'+ban+'黑白滤镜保留毛孔\n二楼小书店',
      rawPrompt:'窗边，使用黑白滤镜',shotPlan:[{action:'拿起书，黑白滤镜'},{action:'翻页，黑白滤镜'}]
    });
    assert.ok(hard.prompt.includes('拍摄质感与画风：窗边'+ban+'黑白滤镜保留毛孔\n二楼小书店'),ban);
    assert.ok(color.prompt.includes('拍摄质感与画风：窗边自然光保留毛孔\n二楼小书店'),ban);
    assert.doesNotMatch(hard.prompt.replace(ban+'黑白滤镜',''),/黑白|滤镜/);
    assert.doesNotMatch(color.prompt,/黑白|滤镜|不要|别|禁用/);
    assert.deepEqual([hard.spec,color.spec],[{action:'拿起书'},{action:'翻页'}]);
  }
});

test('F-71 模型补充与分镜区分画风的允许和禁止，否定不扩散到下一维度',()=>{
  const {buildShotPrompts}=require('../lib/engine/photo-core.cjs');
  const shot=(stylePrompt,userText='拍张自拍')=>buildShotPrompts({
    privateRequest:true,stylePrompt,userText,rawPrompt:'窗边，使用黑白滤镜，自然光',
    shotPlan:[{action:'读书，黑白滤镜',angle:'自然光'}]
  })[0];
  const allowed=shot('自然光黑白滤镜');
  assert.match(allowed.prompt,/具体画面（模型补充）：窗边，使用黑白滤镜，自然光/);
  assert.equal(allowed.spec.action,'读书，黑白滤镜');
  for(const denied of [shot('不要黑白滤镜自然光'),shot('自然光','拍张自拍，禁用黑白滤镜')]){
    assert.match(denied.prompt,/具体画面（模型补充）：窗边，自然光/);
    assert.deepEqual(denied.spec,{action:'读书',angle:'自然光'});
  }
});

test('F-71 共享否定词只随被覆盖的对象迁移，保留模型同句中的动作',()=>{
  const {buildShotPrompts}=require('../lib/engine/photo-core.cjs');
  const [color,skin]=buildShotPrompts({
    privateRequest:true,count:2,stylePrompt:'自然光、不要黑白滤镜和磨皮',
    userText:'拍两张自拍，第一张彩色，第二张保留毛孔。',
    rawPrompt:'站在窗边使用黑白滤镜',shotPlan:[{action:'倚着书架使用黑白滤镜'},{action:'翻页使用黑白滤镜'}]
  });
  assert.match(color.prompt,/拍摄质感与画风：自然光、不要磨皮\n/);
  assert.match(skin.prompt,/拍摄质感与画风：自然光、不要黑白滤镜\n/);
  for(const shot of [color,skin])assert.match(shot.prompt,/具体画面（模型补充）：站在窗边\n/);
  assert.deepEqual([color.spec,skin.spec],[{action:'倚着书架'},{action:'翻页'}]);
});
