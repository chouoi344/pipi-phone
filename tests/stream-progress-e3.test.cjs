// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {streamProgress}=require('../lib/engine/response.cjs');
test('流式状态只发思考/书写两种信号，能跨片识别完整和嵌套的思考标签',()=>{
  for(const tag of ['think','THINKING','thought','thoughts']){
    const labels=[],receive=streamProgress(p=>labels.push(p));
    for(const ch of '<'+tag+' version="1">私密推理<think>嵌套推理</think>仍在推理</'+tag+'>')receive({type:'text',text:ch});
    assert.deepEqual(labels,['reasoning']);
    for(const text of [' ','\n','好','哇'])receive({type:'text',text});
    assert.deepEqual(labels,['reasoning','writing']);
  }
});
test('原生 reasoning delta 在正文前可任意多次，普通比较符、英文和中文立即识别',()=>{
  for(const parts of [['<','3'],['不错'],[' hello']]){
    const labels=[],receive=streamProgress(p=>labels.push(p));
    receive({type:'reasoning',text:'第一步'});receive({type:'reasoning',text:'第二步'});receive({type:'text',text:''});
    parts.forEach(text=>receive({type:'text',text}));assert.deepEqual(labels,['reasoning','writing']);
  }
});
