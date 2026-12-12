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

test('超长保存记录缺少末尾复核时也能重绑参考图',()=>{
  const [first]=faceLockLines([7]);
  const truncated=first+'\n'+'请保持室内光线。'.repeat(1000);
  const revised=applyFaceLock(truncated,[1]);
  assert.doesNotMatch(revised,/参考图7/);
  assert.equal(revised,applyFaceLock(revised,[1]));
  assert.equal((revised.match(/请保持室内光线/g)||[]).length,1000);
});
