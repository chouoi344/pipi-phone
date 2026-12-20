// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const os=require('node:os');
const path=require('node:path');
const {execFile}=require('node:child_process');
const {promisify}=require('node:util');
const execFileAsync=promisify(execFile);
const {createApp}=require('../server.cjs');
const MemoryStore=require('../lib/engine/memory-store.cjs');

test('Dockerfile and compose.yaml configure lightweight healthcheck, memory trim and graceful stop',()=>{
  const dockerfile=fs.readFileSync(path.join(__dirname,'..','Dockerfile'),'utf8');
  assert.match(dockerfile,/MALLOC_TRIM_THRESHOLD_=131072/);
  assert.match(dockerfile,/HEALTHCHECK --interval=60s --timeout=5s --start-period=120s --retries=3 CMD \["\/bin\/bash", "-c"/);
  assert.doesNotMatch(dockerfile,/HEALTHCHECK[^\n]*"node",\s*"-e"/);
  const compose=fs.readFileSync(path.join(__dirname,'..','compose.yaml'),'utf8');
  assert.match(compose,/^name: pipi-phone$/m);
  assert.doesNotMatch(compose,/\b(?:REQUIRE_SETUP_TOKEN|RESET_PASSWORD)\b/);
  assert.match(compose,/stop_grace_period:\s*15s/);
  assert.match(compose,/MALLOC_TRIM_THRESHOLD_:\s*"\$\{MALLOC_TRIM_THRESHOLD_:-131072\}"/);
});

test('SQLite WAL size limit, requests pruning, expired session cleanup and shutdown checkpoint work cleanly',async t=>{
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'pipi-stability-018-'));
  let prunedCount=0;
  assert.equal(MemoryStore.checkpointIfOpen(dir,'PASSIVE'),null);
  const app=createApp({
    dataDir:dir,
    mediaTimers:false,
    requestsRetentionLimit:100,
    pushTransports:{
      probe:{
        publishChanges(){},
        removeSession(){},
        prune(){prunedCount++;},
        close(){},
      }
    }
  });
  t.after(async()=>{
    try{await app.close();}catch{}
    fs.rmSync(dir,{recursive:true,force:true});
  });

  // Verify WAL journal_size_limit on main db and livingmemory db
  assert.equal(app.db.prepare('PRAGMA journal_size_limit').get().journal_size_limit,67108864);
  assert.equal(MemoryStore.checkpointIfOpen(dir,'PASSIVE').busy,0);
  assert.ok(MemoryStore.checkpoint(dir));
  assert.ok(MemoryStore.checkpointIfOpen(dir,'PASSIVE'));

  // Insert 125 rows into requests and verify housekeeping keeps latest 100
  const insertReq=app.db.prepare('INSERT INTO requests(id,roleId,signature,messageId) VALUES(?,?,?,?)');
  for(let i=1;i<=125;i++){
    insertReq.run('req-'+String(i).padStart(4,'0'),'role-1','sig-'+i,'msg-'+i);
  }
  const now=Date.now();
  app.db.prepare('INSERT INTO sessions(hash,csrf,expires) VALUES(?,?,?)').run('expired-1','c1',now-1000);
  app.db.prepare('INSERT INTO sessions(hash,csrf,expires) VALUES(?,?,?)').run('active-1','c2',now+60000);

  const beforePrune=prunedCount;
  const result=app.runHousekeeping(now);
  assert.equal(result.prunedRequests,25);
  assert.equal(result.prunedSessions,1);
  assert.ok(prunedCount>beforePrune);
  assert.equal(app.db.prepare('SELECT count(*) AS n FROM requests').get().n,100);
  assert.equal(app.db.prepare('SELECT id FROM requests ORDER BY rowid ASC LIMIT 1').get().id,'req-0026');
  assert.equal(app.db.prepare('SELECT id FROM requests ORDER BY rowid DESC LIMIT 1').get().id,'req-0125');
  assert.equal(app.db.prepare('SELECT count(*) AS n FROM sessions').get().n,1);

  // Calling again under threshold does zero deletes
  const second=app.runHousekeeping(now);
  assert.equal(second.prunedRequests,0);
  assert.equal(second.prunedSessions,0);

  // Verify bash /dev/tcp healthcheck probe against live server on Linux/WSL
  if(process.platform!=='win32'){
    const addr=await app.listen(0,'127.0.0.1');
    const dockerfile=fs.readFileSync(path.join(__dirname,'..','Dockerfile'),'utf8');
    const match=dockerfile.match(/HEALTHCHECK[^\n]*CMD (\[[^\n]+\])/);
    assert.ok(match,'Dockerfile healthcheck bash command should exist');
    const argv=JSON.parse(match[1]);
    assert.equal(argv[0],'/bin/bash');
    assert.equal(argv[1],'-c');
    await execFileAsync(argv[0],[argv[1],argv[2]],{env:{...process.env,PORT:String(addr.port)},timeout:5000});
    await app.close();
    await assert.rejects(execFileAsync(argv[0],[argv[1],argv[2]],{env:{...process.env,PORT:String(addr.port)},timeout:5000}));
  }else{
    await app.close();
  }
});
