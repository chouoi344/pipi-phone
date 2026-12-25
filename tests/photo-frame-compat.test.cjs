// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {applyFaceLock,faceLockLines}=require('../lib/engine/photo-core.cjs');

test('0.16.3 全身和近景共用同一套身份说明，侧面只补充角度，组照不混入新模板',()=>{
  const core=require('../lib/engine/photo-core.cjs');
  const role={faceReferences:['正脸','左侧','右侧'],bodyReferences:['体态']};
  const [shot]=core.buildShotPrompts({role,rawPrompt:'本人穿绿毛衣端着咖啡，正面全身照。',privateRequest:true});
  const [close]=core.buildShotPrompts({role,rawPrompt:'近景自拍',privateRequest:true});
  assert.deepEqual(shot.references,['正脸','左侧','右侧','体态']);
  assert.equal(shot.prompt.split('\n')[0],close.prompt.split('\n')[0]);
  assert.equal(shot.prompt.split('\n').at(-1),close.prompt.split('\n').at(-1));
  assert.match(shot.prompt,/^严格保持参考图1对应人物的长相。.*参考图2、3只补主参考图看不到的脸部角度和遮挡细节，不能把几张脸合成一个新长相/);
  assert.match(shot.prompt,/参考图1：角色身份：主脸锚点，权重最高/);
  assert.match(shot.prompt,/身份复核：即使换了角度和表情，仍能从五官和下颌认出参考图1里的本人。$/);
  assert.doesNotMatch(shot.prompt,/【出镜人物】|【人物核对】|未指定新造型|年龄感|【随附图片】/);
  assert.equal(core.mediaSummary(shot.prompt),'本人穿绿毛衣端着咖啡，正面全身照。');
  assert.equal(applyFaceLock(shot.prompt,shot.faceIndices),shot.prompt);
  const group=core.withGroupReference(shot.prompt);
  assert.equal(core.withGroupReference(group),group);
  const kept=core.reindexReferencePrompt(group,[0,1,2,4]);
  assert.equal(kept.split('严格保持参考图').length,2);
  assert.match(kept,/身份复核：.*参考图1里的本人。\n最后一张参考图为本组首张成片，.*原始身份图继续决定人物长相，.*$/);
  assert.doesNotMatch(core.reindexReferencePrompt(shot.prompt,[3]),/主脸锚点|身份复核/);
});

test('全身合照达到上限仍保留合影身份复核和首张衔接说明',()=>{
  const core=require('../lib/engine/photo-core.cjs');
  const role={faceReferences:['本人']};
  const [shot]=core.buildShotPrompts({role,userImage:'同伴',userText:'一起拍全身合照',rawPrompt:'扎起头发，换上白衬衫。'.padEnd(8300,'好')});
  const prompt=core.withGroupReference(shot.prompt);
  assert.equal(prompt.length,8000);
  assert.match(prompt,/扎起头发，换上白衬衫/);
  assert.match(prompt,/身份复核：角色对照参考图1，另一人对照参考图2，各自应能单独认出。\n最后一张参考图为本组首张成片/);
  assert.equal(core.withGroupReference(prompt),prompt);
});

test('旧全身照的组照说明只保留一次，重新编号时不重复添加人物要求',()=>{
  const core=require('../lib/engine/photo-core.cjs');
  const old='【出镜人物】参考图1提供角色的脸型、五官比例和相对位置。以主脸图为准，准确还原脸部轮廓、下巴形状、双眼间距和口鼻位置。主脸只用于本人，合照中其他人的长相各自独立。全身取景时，主脸图是角色本人唯一的长相依据。保持原有眉眼形状、鼻唇轮廓、下颌线和面部质感，按本张角度和遮挡还原可见细节。参考图2补足侧面或遮挡区域。仅补主脸图看不到的部分，不混合多张脸的五官。表情与视线响应本次动作，光线和风格由拍摄要求决定。\n具体画面（模型补充）：扎起头发，窗边全身照\n【人物核对】角色对应参考图1。即使人物在画面中较小，仍应能从可见的眉眼、五官比例和下颌认出主脸图里的本人。';
  assert.equal(core.mediaSummary(old),'扎起头发，窗边全身照');
  const group=core.withGroupReference(old);
  const revised=applyFaceLock(group,[2,3]);
  assert.equal(revised.split('严格保持参考图').length,2);
  assert.equal(revised.split('身份复核：').length,2);
  assert.equal(revised.split('最后一张参考图为本组首张成片').length,2);
  assert.match(revised,/严格保持参考图2对应人物的长相/);
  assert.match(revised,/扎起头发，窗边全身照/);
  assert.doesNotMatch(revised,/参考图1|全身取景时/);
});

test('全身只对本张生效，保留画风、远景、遮挡及无脸图的选择',()=>{
  const core=require('../lib/engine/photo-core.cjs'),role={faceReferences:['主脸']};
  const make=opts=>core.buildShotPrompts({role,...opts})[0].prompt;
  const shots=core.buildShotPrompts({role,count:2,kind:'outfit',userText:'第一张半身。第二张全身。'});
  assert.doesNotMatch(shots[0].prompt,/用足够的拍摄距离/);
  assert.match(shots[1].prompt,/用足够的拍摄距离/);
  assert.doesNotMatch(shots[1].prompt,/只补主参考图/);
  const back=make({stylePrompt:'水彩画',rawPrompt:'远景，背影全身照，人物很小'});
  assert.match(back,/水彩画/);
  assert.match(back,/远景，背影全身照，人物很小/);
  assert.doesNotMatch(back,/面向镜头|正对镜头|放大人物/);
  for(const opts of [
    {kind:'outfit',rawPrompt:'半身穿搭'},{kind:'selfie',rawPrompt:'近景自拍'},
    {kind:'outfit',userText:'不用拍全身',rawPrompt:'窗边的穿搭'}
  ])assert.doesNotMatch(make(opts),/用足够的拍摄距离/);
  for(const opts of [
    {rawPrompt:'全身照',role:{bodyReferences:['身材']}}, {rawPrompt:'全身照',userText:'不要人物'},
    {rawPrompt:'全身照',kind:'edit',userImage:'原图'}, {rawPrompt:'拍一位陌生人的全身照',othersOnly:true}
  ])assert.doesNotMatch(make(opts),/严格保持参考图|身份复核/);
});

test('已有成片的短版人物说明可重新编号，合照角色和同伴的参考图各自独立',()=>{
  const core=require('../lib/engine/photo-core.cjs');
  const head='【出镜人物】参考图1提供角色的脸型、五官比例和相对位置。参考图2补足侧面或遮挡区域。同伴取自参考图4，分别绘制两人的面部特征与服装。表情与视线响应本次动作，光线和风格由拍摄要求决定。';
  const saved=head+'\n窗边合照\n【人物核对】角色对应参考图1，同伴对应参考图4。';
  const current=applyFaceLock(saved,[1,2,3],{multiPerson:true});
  assert.equal(core.mediaSummary(current),'窗边合照');
  assert.equal(current.split('严格保持参考图').length,2);
  assert.match(current,/两个人的脸和衣服分别对应，不能互换/);
  assert.match(current,/同框的另一人按参考图3识别/);
  assert.doesNotMatch(current,/参考图4/);
  const queued=saved.replace('窗边合照',[
    '【随附图片】','参考图1：角色身份：正面特征与面部比例','参考图2：角色身份：其他角度的面部细节',
    '参考图3：角色体态：身形、肩宽与四肢比例，忽略穿着和姿势',
    '参考图4：用户身份或互动参考：独立识别合影对象或互动元素','【图片说明结束】','具体画面（模型补充）：窗边合照'
  ].join('\n'));
  const resumed=core.reindexReferencePrompt(queued,[0,1,3]);
  assert.equal(core.mediaSummary(resumed),'窗边合照');
  assert.match(resumed,/参考图3：用户身份或互动参考/);
  assert.match(resumed,/同框的另一人按参考图3识别/);
  assert.doesNotMatch(resumed,/参考图4|角色体态|【随附图片】|【出镜人物】/);
  const shot=core.buildShotPrompts({role:{faceReferences:['主脸','侧面'],bodyReferences:['身材']},userImage:'同伴',rawPrompt:'两人合照'})[0];
  assert.deepEqual(shot.references,['主脸','侧面','身材','同伴']);
  const withoutBody=core.reindexReferencePrompt(shot.prompt,[0,1,3]);
  assert.match(withoutBody,/双眼间距和口鼻位置/);
  assert.match(withoutBody,/同框的另一人按参考图3识别/);
  assert.doesNotMatch(withoutBody,/参考图4|角色体态/);
  assert.equal(core.withGroupReference(withoutBody).split('严格保持参考图').length,2);
});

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
