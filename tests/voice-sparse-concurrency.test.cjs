// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),os=require('node:os'),path=require('node:path'),crypto=require('node:crypto');
const store=require('../lib/message-store.cjs');
const {createFixture}=require('./fixtures/interaction-audit.cjs');

function client(origin){
  let cookie='',csrf='';
  return async(route,data,headers={},status=200)=>{
    const res=await fetch(origin+route,{
      method:data?'POST':'GET',headers:{'content-type':'application/json',origin,cookie,'x-csrf-token':csrf,...headers},
      body:data?JSON.stringify(data):undefined,
    });
    const body=await res.json();
    if(res.headers.has('set-cookie'))cookie=res.headers.get('set-cookie').split(';')[0];
    if(body.csrfToken)csrf=body.csrfToken;
    if(status===null)assert.ok(res.status>=400);
    else assert.equal(res.status,status,route+' '+(body.error||res.status));
    return body;
  };
}

test('两端同时转写只调用一次，失败后可以重试，分页客户端不需要加载完整历史',async t=>{
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'pipi-voice-pair-'));
  const previous=process.env.ALLOW_PRIVATE_PROVIDERS,create=store.create;
  let loads=0,calls=0,mode='fail',release,f;
  const block=new Promise(resolve=>{release=resolve;});
  t.after(async()=>{
    release();
    await f?.close();
    if(previous===undefined)delete process.env.ALLOW_PRIVATE_PROVIDERS;
    else process.env.ALLOW_PRIVATE_PROVIDERS=previous;
    fs.rmSync(dir,{recursive:true,force:true});
  });
  t.mock.method(store,'create',opts=>{
    const obj=create(opts),readAll=obj.messages;
    obj.messages=()=>{loads++;return readAll();};
    return obj;
  });
  f=await createFixture(dir,{onRequest:()=>calls++,mode:()=>mode,wait:()=>block});
  const a=client(f.origin),b=client(f.origin),password=crypto.randomUUID();
  const paged={'X-Pipi-State-Mode':'delta','X-Pipi-Message-Coverage':'pages'};
  await a('/api/setup',{password},paged);
  await b('/api/login',{password},paged);
  const start=await a('/api/sync',null,paged);
  const headers={...paged,'X-Pipi-Sync-Cursor':String(start.cursor)};
  loads=0;
  const route='/api/voice/transcribe',data={messageId:f.ids.voice};
  await a(route,data,headers,null);
  assert.ok(calls>0);
  const before=calls;
  mode='hold';
  let received=0;
  f.app.server.on('request',req=>{if(req.url===route&&++received===2)release();});
  const timer=setTimeout(release,5000);
  try{
    const [first,second]=await Promise.all([a(route,data,headers),b(route,data,headers)]);
    assert.equal(received,2);
    assert.equal(first.text,'这是本机回环识别的文字。');
    assert.equal(second.text,first.text);
    assert.ok(first.sync.revision>0);
    assert.equal(second.sync.revision,first.sync.revision);
    const cached=await a(route,data,headers);
    assert.equal(cached.text,first.text);
    assert.equal(cached.sync.revision,first.sync.revision);
    for(const url of [route,'/api/voice/speak','/api/chat/retry'])await a(url,{messageId:'absent'},headers,404);
    assert.equal(loads,0);
    const legacy=await b(route,data);
    assert.ok(legacy.state.messages.some(m=>m.id===f.ids.text));
    assert.equal(calls,before+1);
  }finally{clearTimeout(timer);}
});
