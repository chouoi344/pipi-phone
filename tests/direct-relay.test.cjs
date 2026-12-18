// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm'),path=require('node:path');
const source=file=>fs.readFileSync(path.join(__dirname,'..',file),'utf8');
test('no key relay remains in browser, SSE, server or runtime',()=>{
  for(const file of ['lib/direct-relay.cjs','lib/routes/direct.cjs','public/direct-relay.js'])assert.ok(!fs.existsSync(path.join(__dirname,'..',file)));
  for(const file of ['server.cjs','lib/engine/runtime.cjs','lib/engine/models.cjs','lib/engine/pipeline.cjs','lib/local-mode-policy.cjs','public/index.html','public/engine-ui.js','public/model-settings.js']){
    assert.doesNotMatch(source(file),/directRelay|direct-relay|direct-request|direct-cancel|PipiDirectRelay|聊天连接方式|\/api\/direct\//i);
  }
  assert.match(source('server.cjs'),/connect-src 'self';/);
  assert.match(source('server.cjs'),/hasActiveSse,lastSseClosedAt/);
  assert.match(source('public/model-settings.js'),/记忆与检索[\s\S]*长对话整理策略/);
  assert.throws(()=>require('../lib/local-mode-policy.cjs').assertRoute(true,'POST','/api/push/visibility'),{status:403});
});
test('legacy preference cleanup is narrowly scoped and tolerates inaccessible storage',()=>{
  const cleanup=source('public/engine-ui.js').match(/^for\(const key of \['pipi\.phone-direct[\s\S]*?^\}/m)?.[0];
  assert.ok(cleanup,'Expected the legacy preference cleanup loop in engine-ui.js');
  const removed=[];vm.runInNewContext(cleanup,{localStorage:{removeItem:key=>removed.push(key)}});
  assert.deepEqual(removed,['pipi.phone-direct.v1','pipi.direct-probe.v1']);
  vm.runInNewContext(cleanup,{});
});
