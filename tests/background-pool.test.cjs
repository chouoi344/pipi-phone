// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
const {checkAbort}=require('../public/network-request.js');
const test=require('node:test'),assert=require('node:assert/strict');
const {setImmediate:turn}=require('node:timers/promises');
const Pool=require('../lib/engine/background-pool.cjs');
const deferred=()=>{let resolve;const promise=new Promise(r=>{resolve=r;});return {promise,resolve};};

test('two background slots stay bounded and a failed job immediately frees its slot',async()=>{
  const pool=Pool.create(),a=deferred(),b=deferred(),started=[];
  const first=pool.run(async()=>{started.push(1);await a.promise;throw Error('isolated failure');});
  const failure=assert.rejects(first,/isolated failure/);
  const second=pool.run(async()=>{started.push(2);await b.promise;});
  const third=pool.run(()=>{started.push(3);return 3;});
  await turn();assert.deepEqual(started,[1,2]);assert.equal(pool.active,2);assert.equal(pool.queued,1);
  a.resolve();await failure;assert.equal(await third,3);assert.deepEqual(started,[1,2,3]);
  b.resolve();await second;assert.equal(pool.active,0);await pool.close();
});
test('the same role/job key shares the original promise and can run again only after it finishes',async()=>{
  const pool=Pool.create(),hold=deferred();let calls=0;
  const first=pool.run(async()=>{calls++;await hold.promise;return 'saved';},{key:'daily:r',roleId:'r'});
  const duplicate=pool.run(()=>{calls++;},{key:'daily:r',roleId:'r'});
  assert.equal(first,duplicate);await turn();assert.equal(calls,1);hold.resolve();assert.equal(await duplicate,'saved');
  await pool.run(()=>{calls++;},{key:'daily:r',roleId:'r'});assert.equal(calls,2);await pool.close();
});
test('different jobs for one role serialize while an unrelated role uses the second slot',async()=>{
  const pool=Pool.create(),hold=deferred(),started=[];
  const first=pool.run(async()=>{started.push('r-memory');await hold.promise;},{roleId:'r'});
  const same=pool.run(()=>started.push('r-daily'),{roleId:'r'});
  const other=pool.run(()=>started.push('other'),{roleId:'other'});
  await other;assert.deepEqual(started,['r-memory','other']);assert.equal(pool.queued,1);
  hold.resolve();await Promise.all([first,same]);assert.deepEqual(started,['r-memory','other','r-daily']);await pool.close();
});
test('nested background preparation reuses its slot without deadlocking two occupied slots',async()=>{
  const pool=Pool.create(),hold=deferred(),entered=deferred();
  const first=pool.run(async()=>{await entered.promise;return pool.run(()=>42,{key:'same',roleId:'r'});},{key:'same',roleId:'r'});
  const second=pool.run(async()=>{entered.resolve();await hold.promise;},{roleId:'other'});
  assert.equal(await first,42);assert.equal(pool.active,1);hold.resolve();await second;await pool.close();
});
test('aborting queued work removes it and never invokes the job',async()=>{
  const pool=Pool.create(),hold=deferred(),controller=new AbortController();let calls=0;
  const a=pool.run(()=>hold.promise),b=pool.run(()=>hold.promise),queued=pool.run(()=>{calls++;},{signal:controller.signal});
  const cancelled=assert.rejects(queued,{name:'AbortError'});controller.abort();await cancelled;assert.equal(pool.queued,0);assert.equal(calls,0);
  hold.resolve();await Promise.all([a,b]);await pool.close();
});
test('shutdown rejects queued work deterministically and waits for running cleanup',async()=>{
  const pool=Pool.create(),hold=deferred();let signal,queuedCalls=0,closed=false;
  const running=pool.run(async s=>{signal=s;await hold.promise;checkAbort(s);});
  const cancelled=assert.rejects(running,{name:'AbortError',code:'BACKGROUND_STOPPED'});
  const second=pool.run(()=>hold.promise,{roleId:'other'});
  await turn();
  // The first two jobs are running. A third queue entry is cancelled on stop.
  const late=pool.run(()=>{queuedCalls++;});const lateResult=assert.rejects(late,{code:'BACKGROUND_STOPPED'});
  const closing=pool.close().then(()=>{closed=true;});await lateResult;
  assert.equal(signal.aborted,true);assert.equal(closed,false);assert.equal(queuedCalls,0);
  hold.resolve();await Promise.all([cancelled,second,closing]);assert.equal(closed,true);
  await assert.rejects(pool.run(()=>{}),{code:'BACKGROUND_STOPPED'});
});

test('foreground work pauses dispatch until an explicit pump resumes the queue',async()=>{
  let foreground=true,calls=0;
  const pool=Pool.create({canDispatch:()=>!foreground});
  const job=pool.run(()=>{calls++;return 42;});
  await turn();assert.equal(calls,0);assert.equal(pool.queued,1);assert.equal(pool.active,0);
  foreground=false;pool.pump();assert.equal(await job,42);assert.equal(calls,1);await pool.close();
});
