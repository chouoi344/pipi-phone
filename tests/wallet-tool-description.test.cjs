// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const S=require('../lib/state.cjs'),R=require('../lib/engine/registry.cjs');

test('钱包工具分清角色付钱、转账方式和接收用户的钱',()=>{
  const s=S.initial();S.apply(s,'role.save',{name:'甲'});const role=s.roles[0];
  const tool=R.tools(s,role,{capabilities:['text','tool_use']}).find(t=>t.function.name==='wallet_action');
  const schema=JSON.stringify(tool);
  for(const sentence of [
    '你主动从自己的虚拟零钱发红包给用户。只在你自己想给用户钱时用；用户发给你的红包不要用这个',
    '你主动从自己的虚拟零钱转账给用户。红包和转账是两种东西，用户说转账就用转账，说红包就用红包',
    '收下或退还用户发给你的待处理红包或转账，要填聊天里那一笔的交易标识。用户给你钱时只用这个，不要自己再发一笔',
    '管理你的虚拟零钱。先分清方向：你给用户钱，用 send_redpacket 或 send_transfer；用户给你钱，用 handle_payment。'
  ])assert.ok(schema.includes(sentence),sentence);
});
