// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),vm=require('node:vm');
const tick=()=>new Promise(resolve=>setImmediate(resolve));
const source=file=>fs.readFileSync(require.resolve('../'+file),'utf8');
const voices='/api/engine/voices',warehouse='/api/engine/voice-warehouse',market='/api/preset-market',metadata='/api/engine/models/metadata';
function fixture(){
  const ai={assign:{tts:'a'},models:['a','b'].map(id=>({id,sourceId:'provider',kind:'tts',model:'speech-'+id})),
    sources:[{id:'provider',baseUrl:'https://mock.invalid/v1',template:'minimax',keySet:true,keyRevision:'v1'}]};
  const state={revision:1,settings:{ai,modules:{}},roles:[],voiceAvailability:{enabled:true,modelReady:true},
    rolePersonas:[{id:'p',name:'小白',prompt:'角色正文'}]};
  let time=10000,root,control;
  const events={},calls=[],view={dataset:{route:'role-persona-detail'},querySelector:()=>null,querySelectorAll:()=>[control]};
  const document={querySelector:sel=>sel==='#view'?view:root};
  const P={getState:()=>state,esc:String,icons:{},refresh(){},showView(){},toast(){},updateTyping(){},
    openModal(title,body){
      if(root)root.isConnected=false;
      assert.match(body,/class="rp-voice-list"/);
      const list={innerHTML:'',querySelector:q=>q==='[data-rp-pick-default]'?{}:null,querySelectorAll:()=>[]};
      const status={textContent:''},filters={querySelectorAll:()=>[]};
      const nodes={'.rp-voice-list':list,'.rp-voice-status':status,'#rp-voice-filters':filters,
        '#rp-manual-voice-id':{},'#rp-manual-voice-name':{},'#rp-manual-error':{},
        '[data-rp-manual-preview]':{},'[data-rp-manual-apply]':{}};
      root={list,status,filters,isConnected:true,classList:new Set(),querySelector:q=>nodes[q]||null};
    },
    api:async (url,query)=>{
      calls.push(url);
      if(url===warehouse)return {activeTts:{modelId:ai.assign.tts,sourceId:'provider'},voices:[
        {id:'other',sourceId:'other',sourceName:'备用',voiceId:'v',name:'备用音色',matchesActiveTts:false},
        {id:'current',sourceId:'provider',sourceName:'当前',voiceId:'v',name:'仓库'+calls.length,matchesActiveTts:true}]};
      if(url===voices){
        assert.equal(query.voiceType,'all');
        return {modelId:ai.assign.tts,voices:[{voice_id:'v',name:'样本'+calls.length}]};
      }
      if(url==='/api/engine/config')return {ai,settings:{},modules:[]};
      if(url===metadata)return {models:query.models.map(()=>({capacity:{value:100000}}))};
      if(url.includes('scope=builtin'))return {configured:true,builtins:[{id:'one',name:'内置',faceReferences:[]}]};
      if(url.endsWith('/one'))return {id:'one',name:'内置',prompt:'详情',faceReferences:[]};
      return {configured:true,items:[]};
    }};
  const window={Pipi:P,addEventListener:(key,fn)=>events[key]=fn,PipiPicker:{select:()=>'',setOptions:(node,rows)=>node.rows=rows}};
  const context=vm.createContext({window,document,URLSearchParams,clearTimeout,Date:class extends Date{static now(){return time;}}});
  for(const file of ['public/engine-ui.js','public/personas.js','src/web/app/settings-pages.js'])vm.runInContext(source(file),context);
  const ui=window.PipiPersonas,engine=window.PipiEngine;
  function click(rpAction,tab){
    control={dataset:{rpAction,tab,id:'p'}};
    ui.bind(view.dataset.route,'p');control.onclick();
  }
  function enter(){
    ui.discardDraft();ui.render('role-persona-detail','p');click('switch','voice');click('voice');
    return root;
  }
  function openChannel(){
    const picker={isConnected:true},btn={isConnected:true},input={value:''};
    const fields={'#role-voice-picker':picker,'#role-voice-refresh':btn,'[name=voiceId]':input,'[name=voiceEnabled]':{}};
    const overlay={querySelector:sel=>fields[sel]||null};
    window.PipiAppModules.settingsPages({routes:new Map(),state,openModal(){},field:()=>'',overlay}).editRoleVoice({id:'r',voiceMode:'on'});
    return {picker,btn,input};
  }
  return {window,context,engine,ai,state,P,ui,enter,openChannel,click,view,calls,advance:ms=>time+=ms,
    change:()=>events['pipi:state-change']({detail:state})};
}

test('人设每次打开重读音色仓库，好友弹窗独立缓存渠道列表并可手动刷新',async()=>{
  const f=fixture(),first=f.enter();
  assert.match(first.status.textContent,/正在读取音色仓库/);
  await tick();assert.equal(first.status.textContent,'');
  assert.match(first.list.innerHTML,/data-rp-pick-id="current".*仓库1.*data-rp-pick-id="other".*备用音色/);
  assert.match(first.filters.innerHTML,/data-rp-vf="provider".*data-rp-vf="other"/);
  const {picker,btn,input}=f.openChannel();
  assert.equal(btn.disabled,true);await tick();assert.equal(btn.disabled,false);
  assert.match(picker.rows[1][1],/样本2/);
  picker.value=picker.rows[1][0];picker.onchange();assert.equal(input.value,'v');
  f.state.revision++;f.change();
  const again=f.enter();
  assert.doesNotMatch(again.list.innerHTML,/样本|仓库1/);
  await tick();assert.match(again.list.innerHTML,/仓库3/);
  const reopened=f.openChannel();
  assert.match(reopened.picker.rows[1][1],/样本2/);
  assert.deepEqual(f.calls,[warehouse,voices,warehouse]);
  await reopened.btn.onclick();
  assert.match(f.openChannel().picker.rows[1][1],/样本4/);
  assert.deepEqual(f.calls,[warehouse,voices,warehouse,voices]);
});

test('语音模型、同 ID 型号、地址、协议、密钥、退出及过期逐次失效，换回旧模型也不复用',async()=>{
  const f=fixture(),source=f.ai.sources[0];
  for(const change of [()=>{},()=>f.ai.assign.tts='b',()=>f.ai.models[1].model='other',()=>source.baseUrl+='/proxy',
    ()=>source.template='qwen',()=>f.ai.models[1].protocol='custom',()=>source.keyRevision='v2',()=>f.engine.stop(),()=>f.advance(300001),
    ()=>{f.ai.assign.tts='a';f.change();f.ai.assign.tts='b';}]){
    const n=f.calls.length;change();f.change();const {picker}=f.openChannel();
    assert.match(picker.rows[0][1],/正在读取/);await tick();
    assert.equal(picker.rows[1][1],'样本'+(n+1)+' (v)');
    assert.deepEqual(f.openChannel().picker.rows,picker.rows);
    assert.deepEqual(f.calls.slice(n),[voices]);
  }
});

test('并发只发一次，改密钥前的慢响应不能回填，失败、空响应和模型不符均可重试',async()=>{
  const f=fixture(),old=Promise.withResolvers(),normal=f.P.api;
  let calls=0;
  f.P.api=()=>{calls++;return old.promise;};
  const first=f.openChannel(),second=f.openChannel();assert.equal(calls,1);
  f.ai.sources[0].keyRevision='next';f.change();f.P.api=normal;
  const current=f.openChannel();await tick();
  old.resolve({modelId:'a',voices:[{voice_id:'old',name:'旧数据'}]});await tick();
  for(const stale of [first,second])assert.match(stale.picker.rows[0][1],/语音模型已变化/);
  assert.match(current.picker.rows[1][1],/样本1/);
  assert.deepEqual(f.openChannel().picker.rows,current.picker.rows);assert.deepEqual(f.calls,[voices]);
  for(const [broken,message] of [[async()=>{throw Error('网络失败');},/网络失败/],
    [async()=>({}),/暂未读取到音色列表/],[async()=>({modelId:'b',voices:[]}),/语音模型已变化/]]){
    f.engine.clearListCache();f.P.api=broken;const failed=f.openChannel();await tick();
    assert.match(failed.picker.rows[0][1],message);assert.equal(failed.btn.disabled,false);
    f.P.api=normal;const n=f.calls.length,retry=f.openChannel();await tick();
    assert.match(retry.picker.rows[1][1],/样本/);assert.equal(f.calls.length,n+1);
  }
  f.P.api=async()=>({modelId:'a',voices:[]});await f.engine.voiceList(true);
  assert.match(f.openChannel().picker.rows[0][1],/账号里暂无音色/);
});

test('设定市场内置、远程、详情复用，刷新、错误重进、到期和新会话会重读',async()=>{
  const f=fixture(),preview={builtinPreset:'one'},original=f.P.api;
  f.view.dataset.route='role-personas';
  const visit=async()=>{f.click('tab-mine');f.click('tab-market');await tick();};
  const detail=async()=>{f.ui.bind('role-persona-detail',preview);await tick();f.ui.discardDraft();};
  const local=market+'?scope=builtin',item=market+'/builtin/one';
  await visit();await detail();await visit();await detail();assert.deepEqual(f.calls,[local,market,item]);
  f.click('market-refresh');await tick();await detail();assert.deepEqual(f.calls.slice(3),[local,market+'?refresh=1',item]);
  f.advance(60001);await visit();assert.deepEqual(f.calls.slice(6),[local,market]);
  f.P.api=async url=>url.includes('refresh=1')?{error:'模拟失败',configured:true}:original(url);
  f.click('market-refresh');await tick();await visit();assert.deepEqual(f.calls.slice(8),[local,local,market]);
  f.ui.reset();await visit();assert.deepEqual(f.calls.slice(11),[local,market]);
});

test('渠道元信息合并请求，已解析后复用，手动获取、改密钥、失败和目录未就绪时重读',async()=>{
  const f=fixture(),query={sourceId:'provider',models:[{model:'chat'}]},read=()=>f.engine.modelMetadata(query,true);
  await Promise.all([read(),read()]);await read();assert.deepEqual(f.calls,[metadata]);
  f.engine.clearMetadata('provider');await read();f.ai.sources[0].keyRevision='next';await read();assert.equal(f.calls.length,3);
  f.advance(60001);const normal=f.P.api;
  f.P.api=async()=>{throw Error('中断');};await assert.rejects(read(),/中断/);
  f.P.api=async()=>({models:[{capacity:{},catalogPending:true}]});await read();
  f.P.api=normal;await read();await read();assert.equal(f.calls.length,4);
  f.engine.stop();await read();assert.equal(f.calls.length,5);
});

test('无关消息不让模型配置页重读，转述提示变更仍读取新配置',async()=>{
  const f=fixture();await f.engine.refreshConfig();
  f.window.PipiModels={renderPreferences:()=>''};
  f.state.revision++;f.engine.openSettings('engine-home');
  assert.doesNotMatch(f.engine.render('engine-home'),/data-config-loading/);
  f.state.revision++;f.state.settings.modules.caption={prompt:'新提示'};f.engine.openSettings('engine-home');
  assert.match(f.engine.render('engine-home'),/data-config-loading/);
});

test('相册日期页仅在同好友同版本复用，换页或失败不串数据',async()=>{
  const f=fixture(),file=source('public/life-ui.js');
  const read=vm.runInContext(file.replace('window.PipiLife={','window.PipiLife={albumRequest,')+';window.PipiLife.albumRequest',f.context);
  const open=(id='a',page=1)=>read(id,{day:'2026-12-01',page});
  await Promise.all([open(),open()]);await open();assert.equal(f.calls.length,1);
  await open('b');await open('a',2);f.state.revision++;await open('a',2);assert.equal(f.calls.length,4);
  const normal=f.P.api;f.P.api=async()=>{throw Error('失败');};await assert.rejects(open(),/失败/);
  f.P.api=normal;await open();assert.equal(f.calls.length,5);
});
