// SPDX-License-Identifier: MIT
'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const crypto=require('node:crypto');
const fs=require('node:fs');
const os=require('node:os');
const path=require('node:path');
const S=require('../lib/state.cjs');
const PresetActivation=require('../lib/preset-market-activation.cjs');
const {createApp}=require('../server.cjs');

async function startFixture(t,extraOptions={}){
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'pipi-pm-'));
  const app=createApp({dataDir:dir,host:'127.0.0.1',port:0,...extraOptions});
  await app.listen();
  const base='http://127.0.0.1:'+app.server.address().port;
  let cookie='',csrf='';
  async function request(route,body,headers={}){
    const response=await fetch(base+route,{
      method:body===undefined?'GET':'POST',
      headers:{Cookie:cookie,Origin:base,'Content-Type':'application/json','X-CSRF-Token':csrf,...headers},
      ...(body===undefined?{}:{body:JSON.stringify(body)}),
    });
    const value=await response.json();
    if(response.headers.get('set-cookie'))cookie=response.headers.get('set-cookie').split(';')[0];
    if(value.csrfToken)csrf=value.csrfToken;
    return {status:response.status,body:value};
  }
  t.after(async()=>{
    await app.close();
    fs.rmSync(dir,{recursive:true,force:true});
  });
  const setup=await request('/api/setup',{password:'Preset-market-2026!'});
  assert.equal(setup.status,200,JSON.stringify(setup.body));
  return {request,app};
}

test('preset market Ed25519 activation codes bind tightly to both installationId and presetId',()=>{
  const {publicKey,privateKey}=crypto.generateKeyPairSync('ed25519');
  const idA='8f4c2a91-3e7b-4d19-9c62-71a0e5b8d42f';
  const idB='11111111-2222-4333-8444-555555555555';
  const code=PresetActivation.signCode(idA,'preset_alpha',privateKey);
  assert.match(code,/^PIPI-P1-[A-Za-z0-9_-]{86}$/);
  assert.equal(PresetActivation.verifyCode(idA,'preset_alpha',code,publicKey),true);
  assert.equal(PresetActivation.verifyCode(idA.toUpperCase(),'preset_alpha',code,publicKey),true);
  assert.equal(PresetActivation.verifyCode(idB,'preset_alpha',code,publicKey),false);
  assert.equal(PresetActivation.verifyCode(idA,'preset_beta',code,publicKey),false);
  const tampered=code.slice(0,-1)+(code.endsWith('A')?'B':'A');
  assert.equal(PresetActivation.verifyCode(idA,'preset_alpha',tampered,publicKey),false);
  assert.equal(PresetActivation.verifyCode(idA,'preset_alpha','PIPI-W1-'+code.slice(8),publicKey),false);
});

test('without a remote address the market offers 哥哥 and does not activate a remote item',async t=>{
  const {request}=await startFixture(t,{presetMarketUrl:''});
  const res=await request('/api/preset-market');
  assert.equal(res.status,200);
  assert.equal(res.body.configured,false);
  assert.deepEqual(res.body.items,[]);
  assert.deepEqual(res.body.categories,[]);
  assert.deepEqual(res.body.activatedIds,[]);
  assert.deepEqual(res.body.builtins.map(p=>[p.id,p.name,p.city,p.personaId]),[['gege','哥哥','天行市','']]);
  assert.equal(Object.hasOwn(res.body.builtins[0],'prompt'),false);
  assert.match(res.body.installationId,/^[0-9a-f-]{36}$/i);
});

test('fast local listing skips remote fetch, failures leave the built-in usable and ids are namespaced',async t=>{
  let fetches=0;
  const {request}=await startFixture(t,{presetMarketUrl:'https://example.invalid/isolated',
    presetMarketFetch:async()=>{
      if(++fetches===1)return {ok:true,json:async()=>[{id:'gege',name:'同 ID 的远程卡',builtin:true,prompt:'远程受保护正文'}]};
      throw Object.assign(new Error('timeout'),{name:'AbortError'});
    }});
  const fast=(await request('/api/preset-market?scope=builtin')).body;
  assert.equal(fast.configured,true);
  assert.equal(fetches,0);
  const mixed=(await request('/api/preset-market')).body;
  assert.equal(mixed.items[0].id,mixed.builtins[0].id);
  assert.equal(mixed.items[0].builtin,undefined);
  assert.equal(mixed.items[0].activated,false);
  const failed=(await request('/api/preset-market?refresh=1')).body;
  assert.match(failed.error,/超时/);
  assert.deepEqual(failed.builtins,fast.builtins);
  const imported=await request('/api/preset-market/builtin/import',{presetId:'gege'});
  assert.equal(imported.status,200);
  assert.equal(imported.body.state.rolePersonas[0].name,'哥哥');
  assert.equal(fetches,2);
});

test('preset market hides prompts before activation and unlocks editable persona on valid Ed25519 code',async t=>{
  const {publicKey,privateKey}=crypto.generateKeyPairSync('ed25519');
  const remoteCatalog={
    items:[
      {
        id:'senpai-01',
        name:'早八学姐',
        category:'傲娇毒舌',
        badge:'热门',
        tagline:'嘴上嫌弃你起不来，顺手帮你带了热美式',
        tags:['校园','反差萌'],
        accent:'#1485e5',
        prompt:'你是大三新闻系学姐，嘴硬心软，说话干脆利落。',
      },
    ],
  };
  const {request}=await startFixture(t,{
    presetMarketPublicKey:publicKey,
    presetMarketUrl:'https://market.example.test/presets.json',
    presetMarketFetch:async()=>({ok:true,status:200,json:async()=>remoteCatalog}),
  });

  const listed=await request('/api/preset-market');
  assert.equal(listed.status,200);
  assert.equal(listed.body.configured,true);
  assert.equal(listed.body.items.length,1);
  assert.equal(listed.body.items[0].id,'senpai-01');
  assert.equal(listed.body.items[0].activated,false);
  assert.equal(Object.hasOwn(listed.body.items[0],'prompt'),false);
  assert.deepEqual(listed.body.categories,['傲娇毒舌']);

  const bad=await request('/api/preset-market/activate',{presetId:'senpai-01',code:'bad-code'});
  assert.equal(bad.status,400);
  assert.equal(bad.body.code,'PRESET_CODE_INVALID');

  const wrongPresetCode=PresetActivation.signCode(listed.body.installationId,'other-id',privateKey);
  const mismatch=await request('/api/preset-market/activate',{presetId:'senpai-01',code:wrongPresetCode});
  assert.equal(mismatch.status,400);
  assert.equal(mismatch.body.code,'PRESET_CODE_MISMATCH');
  assert.match(mismatch.body.error,/本机设备码/);

  const validCode=PresetActivation.signCode(listed.body.installationId,'senpai-01',privateKey);
  const ok=await request('/api/preset-market/activate',{presetId:'senpai-01',code:validCode});
  assert.equal(ok.status,200);
  assert.equal(ok.body.activated,true);
  assert.deepEqual(ok.body.activatedIds,['senpai-01']);
  assert.equal(ok.body.persona.name,'早八学姐');
  assert.equal(ok.body.persona.prompt,'你是大三新闻系学姐，嘴硬心软，说话干脆利落。');
  assert.ok(Number.isSafeInteger(ok.body.state.revision));
  assert.ok(Array.isArray(ok.body.state.roles));
  assert.ok(Array.isArray(ok.body.state.messages));
  assert.equal(Object.hasOwn(ok.body.state,'state'),false);
  assert.equal(Object.hasOwn(ok.body.state,'sync'),false);

  const after=await request('/api/preset-market');
  assert.equal(after.body.items[0].activated,true);

  // Re-activating does not create duplicate copies
  const again=await request('/api/preset-market/activate',{presetId:'senpai-01',code:validCode});
  assert.equal(again.status,200);
  const state=await request('/api/state');
  const saved=state.body.rolePersonas.filter(p=>p.name==='早八学姐');
  assert.equal(saved.length,1);
  assert.equal(saved[0].prompt,'你是大三新闻系学姐，嘴硬心软，说话干脆利落。');
});

test('preset market activation returns the sync envelope at the top level for delta clients',async t=>{
  const {publicKey,privateKey}=crypto.generateKeyPairSync('ed25519');
  const preset={id:'market-sync',name:'同步设定',prompt:'同步后仍能查看的人设。'};
  const {request}=await startFixture(t,{presetMarketPublicKey:publicKey,presetMarketCatalog:[preset]});
  const listing=(await request('/api/preset-market')).body;
  const before=(await request('/api/sync')).body;
  const code=PresetActivation.signCode(listing.installationId,preset.id,privateKey);
  const activated=await request('/api/preset-market/activate',{presetId:preset.id,code},{'X-Pipi-State-Mode':'delta','X-Pipi-Sync-Cursor':before.cursor});
  assert.equal(activated.status,200,JSON.stringify(activated.body));
  assert.equal(Object.hasOwn(activated.body,'state'),false);
  assert.equal(activated.body.sync.mode,'delta');
  assert.ok(Number.isSafeInteger(activated.body.sync.revision));
  assert.ok(activated.body.sync.revision>before.revision);
  assert.equal(activated.body.sync.changes.replace.rolePersonas[0].prompt,preset.prompt);
  assert.equal(activated.body.activated,true);
  assert.deepEqual(activated.body.activatedIds,[preset.id]);
});

test('a full persona library does not register activation and the same code can be retried',async t=>{
  const {publicKey,privateKey}=crypto.generateKeyPairSync('ed25519');
  const preset={id:'market-atomic',name:'新设定',prompt:'街角书店的故事。'};
  const {app,request}=await startFixture(t,{
    presetMarketPublicKey:publicKey,presetMarketCatalog:[preset],
    initialState:()=>{
      const state=S.initial();
      for(let index=0;index<100;index++)S.apply(state,'rolePersona.save',{name:'现有设定 '+index,prompt:'用户已保存的正文。'});
      return state;
    },
  });
  const listing=(await request('/api/preset-market')).body;
  const code=PresetActivation.signCode(listing.installationId,preset.id,privateKey);
  const activate=()=>request('/api/preset-market/activate',{presetId:preset.id,code});
  const full=await activate();
  assert.equal(full.status,413,JSON.stringify(full.body));
  assert.equal(full.body.code,'LIMIT');
  assert.equal(full.body.error,'好友人设已达数量上限');
  assert.equal(app.db.prepare("SELECT value FROM meta WHERE key='presetMarketCodes'").get(),undefined);
  const unactivated=(await request('/api/preset-market')).body;
  assert.deepEqual(unactivated.activatedIds,[]);
  assert.equal(unactivated.items[0].activated,false);
  const original=(await request('/api/state')).body.rolePersonas;
  assert.equal(original.length,100);
  const freed=await request('/api/action',{type:'rolePersona.delete',payload:{id:original[0].id}});
  assert.equal(freed.status,200);
  const retried=await activate();
  assert.equal(retried.status,200,JSON.stringify(retried.body));
  assert.deepEqual(retried.body.activatedIds,[preset.id]);
  assert.equal(retried.body.persona.prompt,preset.prompt);
  assert.equal((await request('/api/state')).body.rolePersonas.length,100);
});
