// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
for(const key of ['pipi.phone-direct.v1','pipi.direct-probe.v1']){
  try{localStorage.removeItem(key);}catch{}
}
(() => {
  const P = () => window.Pipi;
  const esc = value => P().esc(value);
  const safeMedia = value => (/^\/api\/media\/[a-f\d]{32,64}\.(png|jpg|jpeg|webp|gif)$/i.test(String(value||'').trim()) || /^data:image\/(png|jpeg|webp|gif);base64,/i.test(String(value||'').trim())) ? String(value).trim() : '';
  const ui = {
    config:null, configRevision:null, readOnEntry:false, loading:null, sourceId:'pipi', moduleDrafts:{},
    typing:new Set(), activity:new Map(), events:null, started:false, syncing:false, resync:false,connected:false,lastEventAt:0,syncFailed:false,
    memTab:'cards', memStatus:'active', memQuery:'', memCache:new Map(), memLoading:new Map(), memExpanded:new Set(),
    memRecallResults:new Map(), lifeMemoryViews:new Map(), lifeStickerEditing:new Set(), importState:null, importWrites:new Map(), importInputs:new WeakMap(), scheduleSaving:false, voiceSaving:false, outreachSaving:false
  };
  const names = new Set(['engine-home','providers','engine-usage','engine-functions','engine-module','role-stickers','role-reminders','role-references','role-schedule','memories']);
  const moduleDraft=id=>({...ui.moduleDrafts[id]});
  const hasModuleDraft=id=>Object.keys(moduleDraft(id)).length>0;
  const discardModuleDraft=id=>{delete ui.moduleDrafts[id];};
  try{
    for(const key of ['pipi.voice-settings-draft','pipi.outreach-settings-draft','pipi.schedule-parameters-draft'])sessionStorage.removeItem(key);
  }catch{}
  const scheduleFields=[
    {key:'boundary',label:'日程换日时间',type:'time',hint:'按屁屁机设置的时区。格式如 07:00。'},
    {key:'routineJitterMinutes',label:'起床和入睡浮动',unit:'分钟',hint:'每天略有变化，填 0 则不浮动。'},
    {key:'surpriseProbability',label:'生活小插曲概率',unit:'%',hint:'日程有合适空档时，角色有机会临时改变安排。'},
    {key:'chatChangeEnabled',label:'聊天可调整日程',type:'checkbox',hint:'比如聊着说好早点睡，角色可以调整晚上的安排。'},
    {key:'outfitNoRepeatDays',label:'穿搭避重复',unit:'天',hint:'衣柜有合适的备选时，优先选最近没穿过的。'},
    {key:'referenceHistoryDays',label:'参考过去的日程',unit:'天',hint:'生成时参考最近的日程记录，延续之前的安排。'}
  ];
  const toScheduleInput=(key,value)=>key==='chatChangeEnabled'?value:String(key==='surpriseProbability'?Math.round(value*100):value);
  const readSessionJson=key=>{try{return JSON.parse(sessionStorage.getItem(key)||'{}')||{};}catch{return {};}};
  const writeSessionJson=(key,value)=>{try{sessionStorage.setItem(key,JSON.stringify(value));}catch{}};
  const getScheduleDraft=()=>moduleDraft('schedule');
  const moduleChoices = (_id,setting) => setting.options;
  const MEM_TYPE_LABELS = {FACT:'个人事实',PREFERENCE:'喜好忌口',EVENT:'重要经历',RELATIONSHIP:'关系点滴',PLAN:'约定计划',GENERAL:'共同记忆'};
  const MEMORY_PAGE_SIZE = 20;
  const memoryBrowseKey=roleId=>'pipi.life.memory.'+roleId;
  const memoryNumber = new Intl.NumberFormat('zh-CN');
  const defaultTimezone = Intl.DateTimeFormat().resolvedOptions().timeZone;
  const timezones = [
    {value:'Asia/Shanghai',label:'中国（北京时间）'},
    {value:'Asia/Tokyo',label:'日本（东京）'},
    {value:'Asia/Seoul',label:'韩国（首尔）'},
    {value:'Asia/Singapore',label:'新加坡'},
    {value:'America/Los_Angeles',label:'美国（洛杉矶）'},
    {value:'America/Toronto',label:'加拿大（多伦多）'},
    {value:'Europe/London',label:'英国（伦敦）'},
    {value:'Europe/Paris',label:'法国（巴黎）'},
    {value:'Europe/Berlin',label:'德国（柏林）'},
    {value:'Australia/Sydney',label:'澳大利亚（悉尼）'}
  ];
  const timezoneLabel = value => {const found=timezones.find(item=>item.value===value);if(found)return found.label;try{return new Intl.DateTimeFormat('zh-CN',{timeZone:value,timeZoneName:'long'}).formatToParts().find(part=>part.type==='timeZoneName')?.value||String(value||'');}catch{return String(value||'');}};
  const state = () => P().getState();
  const ai = () => ui.config.ai;
  // Public source revisions change on key replacement, without exposing the key.
  const sourceKey=source=>[source?.id,source?.template,source?.baseUrl,source?.keySet,source?.keyRevision];
  function voiceKey(){
    const current=state(),settings=current?.settings?.ai,id=settings?.assign?.tts;
    if(!current?.voiceAvailability?.modelReady||!id)return '';
    const model=settings.models?.find(item=>item.id===id);
    const source=settings.sources?.find(item=>item.id===model?.sourceId);
    return JSON.stringify([id,model?.sourceId,model?.model,model?.protocol,model?.voice,sourceKey(source)]);
  }
  let voices=null;
  const metadata=new Map();
  function clearListCache(){voices=null;metadata.clear();ui.configRevision=null;ui.modelPageKey=null;}
  window.addEventListener?.('pipi:state-change',()=>{
    if(voices&&voices.key!==voiceKey())voices=null;
  });
  // A hit is synchronous so opening a picker never paints a loading placeholder.
  function voiceList(force=false){
    const key=voiceKey();
    if(!key){voices=null;return [];}
    if(!force&&voices?.key===key){
      if(voices.pending)return voices.pending;
      if(voices.until>Date.now())return voices.items;
    }
    const modelId=state().settings.ai.assign.tts,entry=voices={key};
    entry.pending=P().api('/api/engine/voices',{voiceType:'all'}).then(result=>{
      if(voices!==entry||voiceKey()!==key||result.modelId&&result.modelId!==modelId)throw new Error('语音模型已变化，请重新打开。');
      if(!Array.isArray(result.voices)||result.error)throw new Error(result.error||'暂未读取到音色列表');
      entry.pending=null;entry.until=Date.now()+300000;
      return entry.items=result.voices;
    }).catch(error=>{
      if(voices===entry)voices=null;
      throw error;
    });
    return entry.pending;
  }
  function clearMetadata(sourceId){
    for(const [key,entry] of metadata)if(entry.sourceId===sourceId)metadata.delete(key);
  }
  function modelMetadata(query,quiet=false,force=false){
    const {waitForCatalog,...params}=query;
    const source=(state()?.settings?.ai||ui.config?.ai)?.sources?.find(item=>item.id===query.sourceId);
    const key=JSON.stringify([sourceKey(source),params]);
    const prior=metadata.get(key);
    if(!force&&prior&&(prior.until>Date.now()||prior.pending&&prior.wait===!!waitForCatalog))return prior.request;
    const entry={sourceId:query.sourceId,wait:!!waitForCatalog,pending:true};
    const route='/api/engine/models/metadata';
    const request=quiet?P().api(route,query,'POST',false,{suppressFailure:true}):P().api(route,query);
    entry.request=request.then(result=>{
      entry.pending=false;
      const rows=query.models?result.models:[result];
      if(Array.isArray(rows)&&rows.length===(query.models?.length??1)&&rows.every(row=>
        row&&!row.catalogPending&&!row.warning&&!row.error&&
        (query.kind&&query.kind!=='chat'?row.timeoutSeconds:row.capacity)
      ))entry.until=Date.now()+60000;
      else if(metadata.get(key)===entry)metadata.delete(key);
      return result;
    },error=>{
      if(metadata.get(key)===entry)metadata.delete(key);
      throw error;
    });
    metadata.set(key,entry);
    if(metadata.size>64)metadata.delete(metadata.keys().next().value);
    return entry.request;
  }
  const modelName = model => `${ai().sources.find(source => source.id===model.sourceId)?.name || ''} · ${model.model}`;
  const heading = (title,right='',singleIcon=false) => `<header class="topbar${!right?' back-only':singleIcon?' single-action':''}"><div class="header-leading"><button class="back-btn" data-action="back" aria-label="返回">${P().icons.back}</button></div><h2 class="title-centered">${esc(title)}</h2><div class="header-actions">${right}</div></header>`;
  const row = (title,action,value='',attrs='') => `<button type="button" class="cell plain-cell" data-engine-action="${esc(action)}" ${attrs}><span class="cell-body cell-title">${esc(title)}</span>${value?`<span class="cell-value">${esc(value)}</span>`:''}${P().icons.chevron}</button>`;
  const section = rows => `<section class="section">${rows}</section>`;
  const page = (title,body,right='',singleIcon=false) => heading(title,right,singleIcon)+`<div class="content page-content engine-content pt-config-content${title==='发语音'?' pt-voice-content':''}">${body}</div>`;
  const note = text => `<p class="page-note">${esc(text)}</p>`;
  const select = (label,name,value,items) => window.PipiPicker.select(items.map(item=>[item.value,item.label]),value,{name,label});
  const field = (label,name,value='',type='text',hint='') => `<label class="form-field"><span class="field-label">${esc(label)}</span>${type==='textarea'?`<textarea name="${esc(name)}" maxlength="20000">${esc(value)}</textarea>`:`<input name="${esc(name)}" type="${type}" value="${esc(value)}" ${type==='password'?'autocomplete="new-password"':'autocomplete="off"'} ${type==='number'?'step="any"':''}>`}${hint?`<span class="field-help">${esc(hint)}</span>`:''}</label>`;
  const button = (title,action,primary=false,attrs='') => `<button type="button" class="${primary?'primary-btn weui-btn weui-btn_primary':'secondary-btn'}" data-engine-action="${action}" ${attrs}>${title}</button>`;
  const modelOptions = (kind='chat',empty='跟随聊天模型',capability='') => [{value:'',label:empty},...ai().models.filter(model=>model.kind===kind&&(kind!=='chat'||window.PipiChatReadiness.isChatModel(model,ai().sources.find(source=>source.id===model.sourceId)))&&(!capability||model.capabilities.includes(capability))).map(model=>({value:model.id,label:modelName(model)}))];
  async function task(work) { try { await work(); } catch(error) { P().toast(error.message); } }
  // A chat receipt changes the phone revision, but not these model page settings.
  const modelPageKey=settings=>JSON.stringify([settings?.ai?.sources,settings?.modules?.compression,settings?.modules?.caption]);
  async function load() {
    if(ui.loading)return ui.loading;
    const previousAI=ui.config?.ai,{revision,settings}=state(),key=modelPageKey(settings);
    const request=P().api('/api/engine/config').then(config=>{
      if(ui.loading!==request)return config;
      if(ui.config&&ui.config.ai!==previousAI)config.ai=ui.config.ai;
      ui.configRevision=revision;ui.modelPageKey=key;ui.readOnEntry=false;
      ui.config=config;return config;
    }).finally(()=>{if(ui.loading===request)ui.loading=null;});
    ui.loading=request;
    return request;
  }
  function openSettings(name,arg) {
    const latest=state();
    ui.readOnEntry=ui.configRevision!==latest.revision;
    // The model list is already included in the synchronized phone state.
    if(ui.config&&ui.readOnEntry&&(name==='providers'||name==='engine-home'&&ui.modelPageKey===modelPageKey(latest.settings))){
      ui.config.ai=latest.settings.ai;
      ui.config.timezone=latest.settings.timezone;
      ui.readOnEntry=false;
    }
    P().showView(name,arg);
  }
  function readPageConfig(panel) {
    const status=panel.querySelector('[role="status"]'),retry=panel.querySelector('button');
    status.textContent='正在读取设置…';retry.parentElement.hidden=true;
    load().then(()=>{
      if(panel.isConnected)P().refresh();
    },error=>{
      if(!panel.isConnected)return;
      status.textContent=error.message;retry.parentElement.hidden=false;
      retry.onclick=()=>readPageConfig(panel);
    });
  }
  function acceptConfig(result) {
    P().setState(result.state);
    ui.config.ai=state().settings.ai;
    return ui.config;
  }
  async function saveAI(next) {
    return acceptConfig(await P().api('/api/engine/models',{ai:next}));
  }

  const FN_GROUPS=[
    {title:'陪伴与互动',items:['outreach','scheduler','schedule','actions']},
    {title:'声音、拍照与记忆',items:['voice','selfie','memory']},
    {title:'聊天手感',items:['waiting','segments']}
  ];
  const FN_META={
    outreach:{
      title:'主动找我聊',desc:'按作息或间隔主动发消息关心你',tone:'green',
      icon:'<path d="M21 11.5a8.38 8.38 0 0 1-.9 3.8 8.5 8.5 0 0 1-7.6 4.7 8.38 8.38 0 0 1-3.8-.9L3 21l1.9-5.7a8.38 8.38 0 0 1-.9-3.8 8.5 8.5 0 0 1 4.7-7.6 8.38 8.38 0 0 1 3.8-.9h.5a8.48 8.48 0 0 1 8 8v.5z"/>',
      intro:'控制好友平时什么时候主动给你发消息。按下方预设一键选好即可，单个好友也可在「好友配置」里单独调整。'
    },
    scheduler:{
      title:'定时提醒',desc:'到点自动提醒你重要事项',tone:'amber',
      icon:'<circle cx="12" cy="13" r="8"/><path d="M12 9v4l2.5 1.5M5 3L2 6M22 6l-3-3"/>',
      intro:'好友帮你记下的未来事项都会在这里汇总，到点自动在聊天里提醒你。'
    },
    schedule:{
      title:'日常生活与穿搭',desc:'让 TA 有自己的作息、天气和每日穿搭',tone:'blue',
      icon:'<rect x="3" y="4" width="18" height="18" rx="2"/><path d="M16 2v4M8 2v4M3 10h18"/>',
      intro:'这些规则适用于开启日程的好友。天气和衣柜可在各自的「好友配置」里调整，所在地区请在对应「人设档案」中设置。'
    },
    actions:{
      title:'TA 的互动能力',desc:'发图、表情、拍一拍、红包、朋友圈',tone:'purple',
      icon:'<path d="M12 2l2.4 7.4H22l-6.2 4.5 2.4 7.4L12 16.8l-6.2 4.5 2.4-7.4L2 9.4h7.6z"/>',
      intro:'控制好友在聊天中可以做哪些事。默认全部开启，按喜好关闭不需要的即可。'
    },
    voice:{
      title:'发语音',desc:'聊天时用声音回复你',tone:'teal',
      icon:'<path d="M12 1a3 3 0 0 0-3 3v8a3 3 0 0 0 6 0V4a3 3 0 0 0-3-3z"/><path d="M19 10v2a7 7 0 0 1-14 0v-2M12 19v4M8 23h8"/>',
      intro:'开启后，可在「好友配置 → 基础配置 → 启用语音」中为好友开启，语音音色自动使用人设卡里的配置。'
    },
    selfie:{
      title:'拍照与自拍',desc:'结合穿搭与场景拍生活照、发圈配图',tone:'rose',
      icon:'<path d="M23 19a2 2 0 0 1-2 2H3a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h4l2-3h6l2 3h4a2 2 0 0 1 2 2z"/><circle cx="12" cy="13" r="4"/>',
      intro:'配置生图模型后，TA 可以结合今天的穿搭和场景给你拍生活照或发朋友圈配图。'
    },
    memory:{
      title:'长期记忆',desc:'记住你的喜好、经历和重要约定',tone:'blue',
      icon:'<path d="M4 19.5A2.5 2.5 0 0 1 6.5 17H20"/><path d="M6.5 2H20v20H6.5A2.5 2.5 0 0 1 4 19.5v-15A2.5 2.5 0 0 1 6.5 2z"/>',
      intro:'开启后，TA 会自动记住你的喜好、习惯和聊过的重点，聊得越久越懂你。'
    },
    waiting:{
      title:'等我说完再回',desc:'连续发多条消息时合并后再一起回复',tone:'green',
      icon:'<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',
      intro:'感知你是否还在打字，自动把你连续发出去的几句话合并后再自然一起回复。'
    },
    segments:{
      title:'像真人一样分段发',desc:'把长回复拆成几条气泡陆续发出来',tone:'purple',
      icon:'<path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"/><path d="M8 9h8M8 13h5"/>',
      intro:'把较长的回复自动拆成几条消息依次发出来，聊天更像真人打字。'
    }
  };
  const OUTREACH_PRESETS=[
    {id:'quiet',title:'安静少打扰',sub:'2~4小时\n每日最多2次',minIdleMinutes:120,maxIdleMinutes:240,dailyMaxPerRole:2},
    {id:'normal',title:'适中推荐',sub:'1~1.5小时\n每日最多5次',minIdleMinutes:60,maxIdleMinutes:90,dailyMaxPerRole:5},
    {id:'lively',title:'热情黏人',sub:'25~45分钟\n每日最多10次',minIdleMinutes:25,maxIdleMinutes:45,dailyMaxPerRole:10}
  ];
  const SEGMENT_PRESETS=[
    {id:'fast',title:'稍快',sub:'0.6~1.5 秒',minSeconds:0.6,maxSeconds:1.5},
    {id:'normal',title:'自然适中',sub:'1.5~3.5 秒',minSeconds:1.5,maxSeconds:3.5},
    {id:'slow',title:'慢一点',sub:'3.0~6.0 秒',minSeconds:3,maxSeconds:6}
  ];
  const MEMORY_PRESETS=[
    {value:'light',count:5,title:'精简省流',sub:'最多 5 条'},
    {value:'balanced',count:8,title:'均衡推荐',sub:'最多 8 条'},
    {value:'deep',count:12,title:'细腻详尽',sub:'最多 12 条'}
  ];
  const memoryPreset=values=>values.maxInjectCount==null
    ?MEMORY_PRESETS.find(p=>p.value===(values.detailPreset||'balanced'))
    :MEMORY_PRESETS.find(p=>p.count===Number(values.maxInjectCount));
  const ACTION_COPY={
    allowImages:['发照片与自拍','选好生图模型后，聊天中可拍照发图'],
    allowStickers:['发表情包','根据聊天氛围从表情库里挑表情发送'],
    allowPat:['拍一拍你','在聊天窗口里调皮地拍一拍你'],
    allowQuote:['引用回复','引用你说过的某句话针对性回复'],
    allowRecall:['撤回消息','两分钟内可以撤回自己发出的消息'],
    allowMoments:['朋友圈互动','自己发朋友圈，或给你点赞和评论'],
    allowReminders:['安排定时提醒','记住你拜托的事并到点主动提醒你'],
    allowPayments:['虚拟红包与转账','使用屁屁机内的虚拟零钱互动'],
    allowProfile:['更换自己的资料','偶尔更新自己的签名、拍一拍或封面']
  };
  const FN_FRIENDLY_HINTS={
    'segments.maxSegments':'即使按句切出很多条，也会自动合并到不超过该条数，防止刷屏。'
  };

  function outreachPresetId(vals){
    const hit=OUTREACH_PRESETS.find(p=>Number(vals.minIdleMinutes)===p.minIdleMinutes&&Number(vals.maxIdleMinutes)===p.maxIdleMinutes&&Number(vals.dailyMaxPerRole)===p.dailyMaxPerRole);
    return hit?hit.id:'';
  }
  function segmentPresetId(vals){
    if(vals.intervalMode&&vals.intervalMode!=='random')return '';
    const hit=SEGMENT_PRESETS.find(p=>Math.abs(Number(vals.minSeconds)-p.minSeconds)<0.05&&Math.abs(Number(vals.maxSeconds)-p.maxSeconds)<0.05);
    return hit?hit.id:'';
  }
  function functionStatusBadge(id){
    const s=ui.config?.settings?.[id]||{};
    if(id==='voice'){
      const avail=state()?.voiceAvailability;
      if(!avail?.modelReady)return {label:'需配模型',cls:'st-warn'};
      return avail.enabled?{label:'已开启',cls:'st-on'}:{label:'已关闭',cls:'st-off'};
    }
    if(id==='outreach'){
      const hit=OUTREACH_PRESETS.find(p=>p.id===outreachPresetId(s));
      return {label:hit?hit.title.replace('推荐',''):'自定义',cls:'st-on'};
    }
    if(id==='memory'){
      if(s.enabled===false)return {label:'已关闭',cls:'st-off'};
      const preset=memoryPreset(s);
      return {label:preset?preset.title.replace('推荐',''):'自定义 · 最多 '+s.maxInjectCount+' 条',cls:'st-on'};
    }
    if(id==='segments'){
      if(s.enabled===false)return {label:'已关闭',cls:'st-off'};
      const hit=SEGMENT_PRESETS.find(p=>p.id===segmentPresetId(s));
      return {label:hit?hit.title:'已开启',cls:'st-on'};
    }
    if(id==='actions'){
      const keys=Object.keys(ACTION_COPY);
      const count=keys.filter(k=>s[k]!==false).length;
      return count?{label:count+'项开启',cls:'st-on'}:{label:'全关闭',cls:'st-off'};
    }
    if(id==='selfie'&&s.enabled!==false&&!state()?.imageAvailability?.modelReady)return {label:'需配模型',cls:'st-warn'};
    if(id==='selfie'||id==='waiting'){
      return s.enabled===false?{label:'已关闭',cls:'st-off'}:{label:'已开启',cls:'st-on'};
    }
    return {label:'已开启',cls:'st-on'};
  }
  function renderFunctionsHub(){
    const available=new Set((ui.config?.modules||[]).map(m=>m.id));
    const groups=FN_GROUPS.map(group=>{
      const rows=group.items.filter(id=>available.has(id)).map(id=>{
        const meta=FN_META[id];
        const remote=P().isPaired?.()&&['outreach','schedule'].includes(id);
        const status=remote?{label:'服务器控制 · 未同步',cls:'st-off'}:functionStatusBadge(id);
        return `<button type="button" class="fn-hub-row" ${remote?'disabled':''} data-engine-action="module" data-module="${esc(id)}">
          <span class="fn-hub-icon ic-${esc(meta.tone)}" aria-hidden="true"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round">${meta.icon}</svg></span>
          <span class="fn-hub-body"><span class="fn-hub-title">${esc(meta.title)}</span><span class="fn-hub-desc">${esc(meta.desc)}</span></span>
          <span class="fn-hub-status ${esc(status.cls)}">${esc(status.label)}</span>
          ${P().icons.chevron}
        </button>`;
      }).join('');
      return rows?`<h3 class="section-title fn-group-title">${esc(group.title)}</h3><section class="section fn-hub-card">${rows}</section>`:'';
    }).join('');
    return page('陪伴功能',`<div class="fn-hub">${groups}</div>`);
  }
  function render(name,arg) {
    if(name==='engine-module'&&arg==='caption')name='engine-home';
    if((name==='life-workbench'||name==='role-config'&&P().rolePanelAvailable?.())&&window.PipiLife)return window.PipiLife.render(arg,name==='life-workbench');
    if(!names.has(name))return null;
    if(name==='engine-usage')return window.PipiUsage.render();
    if(name==='role-stickers')return renderStickers(arg);
    if(name==='role-reminders')return renderReminders(arg);
    if(name==='role-references')return renderRoleReferences(arg);
    if(name==='role-schedule')return window.PipiSchedule.render(arg);
    if(name==='memories')return renderRoleMemories(arg);
    if(!ui.config||ui.readOnEntry){
      const titles={'engine-home':'模型配置',providers:'模型仓库','engine-functions':'陪伴功能','engine-module':'陪伴功能'};
      return page(titles[name],'<div data-config-loading><p class="page-note" role="status">正在读取设置…</p><div hidden><button type="button" class="secondary-btn">重新读取</button></div></div>');
    }
    if(name==='engine-home')return page('模型配置',window.PipiModels.renderPreferences(ui.config,{timezoneLabel:timezoneLabel(ui.config.timezone||defaultTimezone)}));
    if(name==='providers')return renderModels();
    if(name==='engine-functions')return renderFunctionsHub();
    if(name==='engine-module')return renderModule(arg);
  }
  function renderModels() { return window.PipiModels.render(ui.config); }
  function renderSetting(setting,value) {
    const type=setting.type;
    if(type==='boolean')return `<label class="check-row"><input type="checkbox" class="switch" role="switch" name="${esc(setting.key)}" ${value?'checked':''}>${esc(setting.label)}</label>${setting.hint?note(setting.hint):''}`;
    if(type==='select'||setting.options)return select(setting.label,setting.key,value,setting.options.map(option=>typeof option==='object'?option:{value:option,label:String(option)}))+(setting.hint?note(setting.hint):'');
    if(type==='number'||type==='integer'){
      const yuan=setting.unit==='yuan',scale=yuan?100:1;
      const step=yuan?'0.01':type==='integer'||setting.integer?'1':'any';
      return `<label class="form-field"><span class="field-label">${esc(setting.label)}</span><input name="${esc(setting.key)}" type="number" step="${step}" value="${esc(yuan?value/scale:value)}" ${setting.min===undefined?'':`min="${setting.min/scale}"`} ${setting.max===undefined?'':`max="${setting.max/scale}"`} ${yuan?'inputmode="decimal" required':''}>${setting.hint?`<span class="field-help">${esc(setting.hint)}</span>`:''}</label>`;
    }
    return field(setting.label,setting.key,value,type==='textarea'||type==='longtext'?'textarea':'text',setting.hint);
  }
  const voiceDraft=()=>moduleDraft('voice');
  const outreachDraft=()=>moduleDraft('outreach');
  const currentVoiceModel=()=>window.PipiModels.ttsModels(ui.config).find(model=>model.id===state().settings.ai.assign.tts);
  function fnSwitchRow(label,hint,name,checked){
    if(P().isPaired?.()&&name==='autoExtract')hint='本机聊天后整理，服务器后台整理设置未同步';
    if(P().isPaired?.()&&name==='autoMomentsPhoto')return `<div class="fn-set-row"><span class="fn-set-copy"><strong>${esc(label)}</strong><small>服务器控制 · 未同步</small></span></div>`;
    return `<label class="fn-set-row"><span class="fn-set-copy"><strong>${esc(label)}</strong>${hint?`<small>${esc(hint)}</small>`:''}</span><input type="checkbox" class="switch weui-switch" role="switch" name="${esc(name)}" ${checked?'checked':''}></label>`;
  }
  function fnFieldRow(id,module,setting,values){
    const key=setting.key,value=values[key]??setting.default;
    if(P().isPaired?.()&&id==='memory'&&['idleReflectMinutes','enableDecay'].includes(key))
      return `<div class="fn-set-row"><span class="fn-set-copy"><strong>${esc(setting.label)}</strong><small>服务器控制 · 未同步</small></span></div>`;
    const hint=FN_FRIENDLY_HINTS[id+'.'+key]??setting.hint??'';
    const when=setting.showWhen;
    const wrap=inner=>{
      if(!when)return inner;
      const selected=values[when.key]??module.settings.find(item=>item.key===when.key)?.default;
      return `<div class="fn-conditional" data-setting-mode="${esc(when.key)}" data-setting-value="${esc(when.value)}" ${selected===when.value?'':'hidden'}>${inner}</div>`;
    };
    if(setting.type==='boolean'){
      const copy=id==='actions'?ACTION_COPY[key]:null;
      return wrap(fnSwitchRow(copy?copy[0]:setting.label,copy?copy[1]:hint,key,Boolean(value)));
    }
    if(setting.type==='select'||setting.options){
      const opts=moduleChoices(id,setting).map(o=>typeof o==='object'?o:{value:o,label:String(o)});
      const current=opts.find(o=>o.value===value)||opts[0];
      return wrap(`<div class="fn-choice-wrap"><input type="hidden" name="${esc(key)}" value="${esc(value)}">${row(setting.label,'module-choice',current?current.label:'','data-setting="'+esc(key)+'" aria-haspopup="dialog"')}${hint?`<p class="fn-row-hint">${esc(hint)}</p>`:''}</div>`);
    }
    if(setting.type==='number'||setting.type==='integer'){
      const yuan=setting.unit==='yuan',scale=yuan?100:1;
      const step=yuan?'0.01':setting.type==='integer'||setting.integer?'1':'any';
      const mode=yuan?'inputmode="decimal" required':id==='selfie'&&key==='maxGroupCount'?'inputmode="numeric" required':'';
      return wrap(`<label class="fn-set-row"><span class="fn-set-copy"><strong>${esc(setting.label)}</strong>${hint?`<small>${esc(hint)}</small>`:''}</span><span class="fn-val-box"><input name="${esc(key)}" type="number" step="${step}" value="${esc(yuan?value/scale:value)}" ${setting.min===undefined?'':`min="${setting.min/scale}"`} ${setting.max===undefined?'':`max="${setting.max/scale}"`} ${mode}></span></label>`);
    }
    if(setting.type==='textarea'||setting.type==='longtext'){
      return wrap(`<label class="fn-text-row"><span class="fn-set-copy"><strong>${esc(setting.label)}</strong>${hint?`<small>${esc(hint)}</small>`:''}</span><textarea name="${esc(key)}" rows="3" maxlength="${setting.maxLength||20000}">${esc(value)}</textarea></label>`);
    }
    return wrap(`<label class="fn-text-row"><span class="fn-set-copy"><strong>${esc(setting.label)}</strong>${hint?`<small>${esc(hint)}</small>`:''}</span><input name="${esc(key)}" type="text" value="${esc(value)}" autocomplete="off"></label>`);
  }
  function fnAdvDetails(label,body){
    return `<details class="engine-details fn-adv"><summary><span>${esc(label)}</span><span class="fn-adv-tag">默认已调好</span>${P().icons.chevron}</summary><div class="fn-adv-body">${body}</div></details>`;
  }
  function fnPresetGrid(kind,items,activeValue){
    return `<div class="fn-preset-grid" data-fn-presets="${esc(kind)}">${items.map(item=>{
      const id=item.id??item.value;
      const active=id===activeValue;
      return `<button type="button" class="fn-preset-btn${active?' is-active':''}" data-fn-preset="${esc(id)}" aria-pressed="${active}"><strong>${esc(item.title)}</strong><span>${esc(item.sub)}</span></button>`;
    }).join('')}</div>`;
  }
  function renderFriendlyModule(id,module,values,faultNote){
    const meta=FN_META[id];
    if(!meta)return null;
    const intro=note(meta.intro)+faultNote;
    const byKey=key=>module.settings.find(s=>s.key===key);
    const renderKeys=keys=>keys.map(byKey).filter(Boolean).map(s=>fnFieldRow(id,module,s,values)).join('');
    if(id==='actions'){
      const chatKeys=['allowImages','allowStickers','allowPat','allowQuote','allowRecall'];
      const lifeKeys=['allowMoments','allowReminders','allowPayments','allowProfile'];
      const advKeys=['initialBalanceCents','redpacketMaxCents','dailyRedpacketLimit','dailyTransferLimit','maxSteps','refundHours'];
      return page(meta.title,intro+`<form id="engine-module-form" data-module="actions" class="fn-module-form">
        <h3 class="section-title fn-group-title">聊天常用互动</h3>
        <section class="section fn-card">${renderKeys(chatKeys)}</section>
        <h3 class="section-title fn-group-title">生活与社交</h3>
        <section class="section fn-card">${renderKeys(lifeKeys)}</section>
        ${fnAdvDetails('零钱额度与进阶设置',renderKeys(advKeys))}
        <div class="fn-save-wrap"><button type="submit" class="primary-btn weui-btn weui-btn_primary">保存设置</button></div>
      </form>`);
    }
    if(id==='segments'){
      const activePreset=segmentPresetId(values);
      const advKeys=['intervalMode','minSeconds','maxSeconds','logBase','noSplitAbove','maxSegments','splitMode','sentencePattern','splitWords','cleanupPattern','onlyLlmResult'];
      return page(meta.title,intro+`<form id="engine-module-form" data-module="segments" class="fn-module-form">
        <section class="section fn-card">${fnSwitchRow('开启分段回复','关闭后，每次回复会合并成一整条发出','enabled',values.enabled!==false)}</section>
        <h3 class="section-title fn-group-title">发送节奏</h3>
        <section class="section fn-card"><div class="fn-card-head">气泡之间的停顿速度</div>${fnPresetGrid('segments',SEGMENT_PRESETS,activePreset)}</section>
        ${fnAdvDetails('进阶微调（分段方式与文字清理）',renderKeys(advKeys))}
        <div class="fn-save-wrap"><button type="submit" class="primary-btn weui-btn weui-btn_primary">保存设置</button></div>
      </form>`);
    }
    if(id==='memory'){
      const activePreset=memoryPreset(values)?.value;
      const advKeys=['extractEveryRounds','idleReflectMinutes','maxInjectCount','useEmbedding','enableDecay'];
      return page(meta.title,intro+`<form id="engine-module-form" data-module="memory" class="fn-module-form">
        <input type="hidden" name="detailPreset" value="${esc(activePreset||values.detailPreset||'balanced')}">
        <section class="section fn-card">
          ${fnSwitchRow('开启长期记忆','聊天时自动回忆与你相关的点滴','enabled',values.enabled!==false)}
          ${fnSwitchRow('聊完自动整理新记忆','定期从聊天中提炼重点并更新对你的印象','autoExtract',values.autoExtract!==false)}
        </section>
        <h3 class="section-title fn-group-title">记忆细致度</h3>
        <section class="section fn-card"><div class="fn-card-head" data-memory-count>${activePreset?'每次聊天带入多少回忆':'自定义 · 最多 '+esc(values.maxInjectCount)+' 条'}</div>${fnPresetGrid('memory',MEMORY_PRESETS,activePreset)}</section>
        ${fnAdvDetails('进阶微调（提炼、淡忘与检索）',renderKeys(advKeys))}
        <div class="fn-save-wrap"><button type="submit" class="primary-btn weui-btn weui-btn_primary">保存设置</button></div>
      </form>`);
    }
    if(id==='selfie'){
      const advKeys=['defaultSize','useScheduleOutfit','maxGroupCount','stylePrompt'];
      const saved=state().settings.modules?.selfie?.maxGroupCount;
      const warning=Number.isFinite(saved)&&!Number.isInteger(saved)
        ?`<p class="page-note" data-old-photo-cap>旧设置为 ${esc(saved)} 张，实际最多拍 ${Math.trunc(saved)} 张。保存后会采用下方设置的整数。</p>`:'';
      return page(meta.title,intro+`<form id="engine-module-form" data-module="selfie" class="fn-module-form">
        <section class="section fn-card">
          ${fnSwitchRow('开启日常拍照与自拍','允许好友在聊天时为你生成生活照片','enabled',values.enabled!==false)}
          ${fnSwitchRow('发朋友圈时偶尔附上照片','自动发朋友圈时可自然配上生活照','autoMomentsPhoto',values.autoMomentsPhoto!==false)}
        </section>
        ${warning}${fnAdvDetails('画风描述与进阶参数（比例、连拍张数）',renderKeys(advKeys))}
        <div class="fn-save-wrap"><button type="submit" class="primary-btn weui-btn weui-btn_primary">保存设置</button></div>
      </form>`);
    }
    if(id==='waiting'){
      const advKeys=['idleSeconds','draftHoldSeconds','maxWaitSeconds'];
      return page(meta.title,intro+`<form id="engine-module-form" data-module="waiting" class="fn-module-form">
        <section class="section fn-card">
          ${fnSwitchRow('开启连发合并','你连续发多条消息时，等停顿后再一起回复','enabled',values.enabled!==false)}
          ${fnSwitchRow('中途有新消息时重新组织回答','TA 正在打字时如果你又补充了一句，会合并新内容一起答','cancelOnNewMessage',values.cancelOnNewMessage!==false)}
        </section>
        ${fnAdvDetails('进阶微调（停顿缓冲、最长等待秒数）',renderKeys(advKeys))}
        <div class="fn-save-wrap"><button type="submit" class="primary-btn weui-btn weui-btn_primary">保存设置</button></div>
      </form>`);
    }
    if(id==='scheduler'){
      const advKeys=['maxJobs','minIntervalHours','lateGraceHours'];
      return page(meta.title,intro+window.PipiReminders.renderOverview()+`<form id="engine-module-form" data-module="scheduler" class="fn-module-form">
        ${fnAdvDetails('提醒规则与上限设置',renderKeys(advKeys))}
        <div class="fn-save-wrap"><button type="submit" class="primary-btn weui-btn weui-btn_primary">保存设置</button></div>
      </form>`);
    }
    return null;
  }
  // Closing a choice sheet redraws its parent, even on cancel. Carry over only
  // the current form for that redraw, without changing the saved configuration.
  const moduleChoiceParents=new WeakSet();
  function moduleViewValues(id,module){
    // A sync event can redraw this page before the save request reloads config.
    const latest=id==='compression'?state():null;
    const saved=(latest?.revision>ui.configRevision&&latest.settings?.modules?.compression)||ui.config.settings?.[id]||{};
    const form=document.querySelector('#view #engine-module-form');
    if(form?.dataset.module!==id||!moduleChoiceParents.delete(form)){
      // HTML drops the first line break immediately after the opening textarea tag.
      if(id==='selfie'&&/^[\r\n]/.test(saved.stylePrompt))return {...saved,stylePrompt:'\n'+saved.stylePrompt};
      return saved;
    }
    const values={...saved};
    for(const {key} of module.settings){
      const input=form.elements[key];
      if(!input)continue;
      values[key]=input.type==='checkbox'?input.checked:input.value;
      // HTML consumes the first newline immediately after a textarea's opening tag.
      if(input.type==='textarea'&&input.value.startsWith('\n'))values[key]='\n'+input.value;
    }
    return values;
  }
  function renderModule(id) {
    if(id==='voice'){
      const availability=state().voiceAvailability,draft=voiceDraft(),model=currentVoiceModel(),ready=Boolean(model);
      return page('发语音',note(FN_META.voice.intro)+`<form id="engine-module-form" data-module="voice" class="model-ui schedule-parameters pt-voice-form">
        <fieldset ${ui.voiceSaving?'disabled':''}><section class="pt-settings-group"><label class="model-preference-row pt-voice-toggle"><span class="preference-copy"><strong>开启发语音功能</strong><small id="voice-model-hint">${ready?'当前发语音模型：'+esc(model.model):window.PipiModels.voiceSetupHint(ui.config.ai)}</small></span>
        <input type="checkbox" name="enabled" class="switch weui-switch" role="switch" aria-label="开启发语音功能" ${ready&&(draft.enabled??availability.enabled)?'checked':''} ${ready?'':'disabled aria-describedby="voice-model-hint"'}></label>
        </section></fieldset>
        <div class="button-area"><button type="submit" class="primary" ${ready&&!ui.voiceSaving?'':'disabled'}>保存设置</button></div></form>`);
    }
    if(id==='schedule')return renderScheduleSettings();
    const module=ui.config.modules.find(item=>item.id===id);if(!module)return page('功能',note('找不到这个功能。'));
    const values=moduleViewValues(id,module);
    const err=ui.config.moduleErrors?.[id];
    const faultNote=err?.message?note(`最近组件异常提示：${err.message}（已自动隔离降级，未影响正常聊天）`):'';
    if(id==='outreach')return renderOutreachSettings(module,values,faultNote);
    const friendly=renderFriendlyModule(id,module,values,faultNote);
    if(friendly)return friendly;
    if(id==='life-moments'&&!module.settings.length)return page(module.name,note(module.description)+faultNote);
    const controls=advanced=>module.settings.filter(setting=>!(id==='actions'&&setting.key==='allowVoice')&&!!setting.advanced===advanced).map(setting=>{
      const value=values[setting.key]??setting.default;
      if(['segments','memory'].includes(id)&&setting.type==='select'){
        const label=moduleChoices(id,setting).find(option=>option.value===value).label;
        return `<input type="hidden" name="${esc(setting.key)}" value="${esc(value)}">`+row(setting.label,'module-choice',label,`data-setting="${esc(setting.key)}" aria-haspopup="dialog"`)+(setting.hint?note(setting.hint):'');
      }
      const html=renderSetting(setting,value),when=setting.showWhen;
      if(!when)return html;
      const selected=values[when.key]??module.settings.find(item=>item.key===when.key).default;
      return `<div data-setting-mode="${esc(when.key)}" data-setting-value="${esc(when.value)}" ${selected===when.value?'':'hidden'}>${html}</div>`;
    }).join('');
    const advanced=controls(true);
    const overview=id==='scheduler'?window.PipiReminders.renderOverview():'';
    return page(module.name,note(module.description)+faultNote+`<form id="engine-module-form" data-module="${esc(id)}" class="form-section">${controls(false)}${advanced?`<details class="engine-details"><summary>专业微调（不懂无需修改）</summary>${advanced}</details>`:''}<button type="submit" class="primary-btn weui-btn weui-btn_primary">保存设置</button></form>`+overview);
  }

  function renderOutreachSettings(module,saved,faultNote){
    const draft=outreachDraft(),value=key=>draft[key]??saved[key];
    const current={minIdleMinutes:value('minIdleMinutes'),maxIdleMinutes:value('maxIdleMinutes'),dailyMaxPerRole:value('dailyMaxPerRole')};
    const activePreset=outreachPresetId(current);
    const prompt=module.settings.find(setting=>setting.key==='customPrompt');
    const promptText=value(prompt.key);
    const rowInput=(label,hint,input)=>`<label class="fn-set-row"><span class="fn-set-copy"><strong>${esc(label)}</strong>${hint?`<small>${esc(hint)}</small>`:''}</span>${input}</label>`;
    const toggle=(label,hint,key)=>rowInput(label,hint,`<input name="${key}" type="checkbox" class="switch weui-switch" role="switch" ${value(key)?'checked':''}>`);
    const time=(label,key)=>rowInput(label,'',`<span class="fn-val-box"><input name="${key}" value="${esc(value(key))}" type="text" pattern="(?:[01][0-9]|2[0-3]):[0-5][0-9]" maxlength="5" autocomplete="off" required></span>`);
    const advNumeric=module.settings.filter(setting=>!setting.advanced&&setting.type==='number').map(setting=>
      rowInput(setting.label,setting.key==='historyCount'?'填 0 不带入聊天原文。人设、摘要和长期记忆仍按设置使用。':'',`<span class="fn-val-box"><input name="${setting.key}" type="number" value="${esc(value(setting.key))}" min="${setting.min}" max="${setting.max}" step="1" inputmode="numeric" required></span>`)
    ).join('');
    const advPrompt=`<label class="fn-text-row"><span class="fn-set-copy"><strong>${esc(prompt.label)}</strong><small>选填，不懂可以留空</small></span><textarea name="${prompt.key}" placeholder="填写补充要求（选填）" rows="2" maxlength="${prompt.maxLength}">${esc(promptText)}</textarea></label>`;
    return page(FN_META.outreach.title,note(FN_META.outreach.intro)+faultNote+`<form id="engine-module-form" data-module="outreach" class="fn-module-form outreach-settings">
      <fieldset ${ui.outreachSaving?'disabled':''}>
        <h3 class="section-title fn-group-title">夜间免打扰</h3>
        <section class="section fn-card">
          ${toggle('开启免打扰时段','暂停普通主动消息和回访，定时提醒照常执行','quietHoursEnabled')}
          ${time('开始时间','quietStart')}
          ${time('结束时间','quietEnd')}
        </section>
        <h3 class="section-title fn-group-title">联系频率（点一下自动配好）</h3>
        <section class="section fn-card">
          <div class="fn-card-head">选择 TA 主动找你的节奏</div>
          ${fnPresetGrid('outreach',OUTREACH_PRESETS,activePreset)}
          ${toggle('允许主动发语音','配置语音模型后，主动问候可发语音','voiceEnabled')}
          ${toggle('允许主动发照片','话题合适时偶尔附上一张日常照片','photoEnabled')}
        </section>
        ${fnAdvDetails('进阶微调（间隔分钟、上限、补充提示词）',advNumeric+advPrompt)}
      </fieldset>
      <div class="fn-save-wrap"><button type="submit" class="primary-btn weui-btn weui-btn_primary" ${ui.outreachSaving||!Object.keys(draft).length?'disabled':''}>保存设置</button></div>
    </form>`);
  }

  function bindOutreachSettings(form){
    const button=form.querySelector('[type="submit"]');
    const syncPresetButtons=()=>{
      const box=form.querySelector('[data-fn-presets="outreach"]');if(!box)return;
      const active=outreachPresetId({minIdleMinutes:form.elements.minIdleMinutes?.value,maxIdleMinutes:form.elements.maxIdleMinutes?.value,dailyMaxPerRole:form.elements.dailyMaxPerRole?.value});
      for(const btn of box.querySelectorAll('[data-fn-preset]')){
        const hit=btn.dataset.fnPreset===active;
        btn.classList.toggle('is-active',hit);
        btn.setAttribute('aria-pressed',String(hit));
      }
    };
    const recordField=(name,val)=>{
      const saved=ui.config.settings.outreach[name];
      const draft=outreachDraft();
      if(val===(typeof saved==='boolean'?saved:String(saved)))delete draft[name];
      else draft[name]=val;
      ui.moduleDrafts.outreach=draft;
      button.disabled=!Object.keys(draft).length;
    };
    for(const btn of form.querySelectorAll('[data-fn-presets="outreach"] [data-fn-preset]'))btn.onclick=()=>{
      const preset=OUTREACH_PRESETS.find(p=>p.id===btn.dataset.fnPreset);if(!preset)return;
      for(const key of ['minIdleMinutes','maxIdleMinutes','dailyMaxPerRole']){
        if(form.elements[key])form.elements[key].value=String(preset[key]);
        recordField(key,String(preset[key]));
      }
      syncPresetButtons();
    };
    form.oninput=({target:input})=>{
      if(!input?.name)return;
      const value=input.type==='checkbox'?input.checked:input.value;
      recordField(input.name,value);
      syncPresetButtons();
    };
    form.onsubmit=event=>{
      event.preventDefault();
      if(ui.outreachSaving||button.disabled)return;
      return task(async()=>{
        const values=outreachDraft();
        for(const key of Object.keys(values))if(form.elements[key].type==='number')values[key]=form.elements[key].valueAsNumber;
        ui.outreachSaving=true;
        form.querySelector('fieldset').disabled=true;
        button.disabled=true;
        try{
          const result=await P().api('/api/engine/modules',{id:'outreach',values});
          discardModuleDraft('outreach');
          if(ui.config)Object.assign(ui.config.settings.outreach,result.state.settings.modules.outreach);
          P().setState(result.state);
          P().toast('设置已保存');
        }finally{
          ui.outreachSaving=false;
          if(document.querySelector('#engine-module-form[data-module="outreach"]'))P().refresh();
        }
      });
    };
  }

  function renderScheduleSettings(){
    const draft=getScheduleDraft(),saved=ui.config.settings.schedule;
    const settings=ui.config.modules.find(module=>module.id==='schedule').settings;
    const renderRow=({key,label,hint,unit,type='number'})=>{
      const value=draft[key]??toScheduleInput(key,saved[key]);
      const setting=settings.find(item=>item.key===key),percent=unit==='%';
      const input=type==='checkbox'
        ?`<input name="${key}" type="checkbox" class="switch weui-switch" role="switch" ${value?'checked':''}>`
        :`<span class="fn-val-box"><input name="${key}" value="${esc(value)}" ${type==='time'?`type="text" pattern="(?:[01][0-9]|2[0-3]):[0-5][0-9]" maxlength="5" autocomplete="off"`:`type="number" min="${percent?0:setting.min}" max="${percent?100:setting.max}" step="1" inputmode="numeric"`} required>${unit?`<span class="fn-unit">${unit}</span>`:''}</span>`;
      return `<label class="fn-set-row"><span class="fn-set-copy"><strong>${esc(label)}</strong><small>${esc(hint)}</small></span>${input}</label>`;
    };
    const basic=scheduleFields.filter(f=>['chatChangeEnabled','boundary'].includes(f.key)).map(renderRow).join('');
    const adv=scheduleFields.filter(f=>!['chatChangeEnabled','boundary'].includes(f.key)).map(renderRow).join('');
    return page(FN_META.schedule.title,note(FN_META.schedule.intro)+`<form id="schedule-parameters-form" class="fn-module-form schedule-parameters"><fieldset ${ui.scheduleSaving?'disabled':''}>
      <h3 class="section-title fn-group-title">常用设置</h3>
      <section class="section fn-card">${basic}</section>
      ${fnAdvDetails('进阶微调（作息浮动、小插曲、穿搭避重复）',adv)}
    </fieldset><div class="fn-save-wrap"><button type="submit" class="primary-btn weui-btn weui-btn_primary" ${ui.scheduleSaving||!Object.keys(draft).length?'disabled':''}>保存设置</button></div></form>`);
  }

  function bindScheduleSettings(){
    const form=document.querySelector('#schedule-parameters-form');
    if(!form)return;
    const button=form.querySelector('[type="submit"]');
    form.oninput=event=>{
      const input=event.target,value=input.type==='checkbox'?input.checked:input.value,draft=getScheduleDraft();
      if(value===toScheduleInput(input.name,ui.config.settings.schedule[input.name]))delete draft[input.name];
      else draft[input.name]=value;
      ui.moduleDrafts.schedule=draft;
      button.disabled=!Object.keys(draft).length;
    };
    form.onsubmit=event=>{
      event.preventDefault();
      if(ui.scheduleSaving||button.disabled)return;
      return task(async()=>{
        const draft=getScheduleDraft(),values={};
        for(const {key,type} of scheduleFields)if(Object.hasOwn(draft,key)){
          values[key]=type==='checkbox'||type==='time'?draft[key]:Number(draft[key])/(key==='surpriseProbability'?100:1);
        }
        ui.scheduleSaving=true;
        button.disabled=true;
        form.querySelector('fieldset').disabled=true;
        try{
          const result=await P().api('/api/engine/modules',{id:'schedule',values});
          P().setState(result.state);
          Object.assign(ui.config.settings.schedule,values);
          discardModuleDraft('schedule');
          P().toast('设置已保存');
        }finally{
          ui.scheduleSaving=false;
          if(document.querySelector('#schedule-parameters-form'))P().refresh();
        }
      });
    };
  }

  function renderRefSlots(list,kindLabel,fieldKey){
    const slots=[0,1,2].map(idx=>{
      const url=safeMedia(list?.[idx]);
      if(url){
        return `<div class="ref-slot has-img"><img src="${esc(url)}" alt="${esc(kindLabel)}${idx+1}">${idx===0&&fieldKey==='faceReferences'?'<span class="ref-badge">主脸锚点</span>':''}<div class="ref-actions">${idx>0?`<button type="button" data-ref-primary="${fieldKey}:${idx}">设为主图</button>`:''}<button type="button" class="danger" data-ref-remove="${fieldKey}:${idx}">删除</button></div></div>`;
      }
      return `<div class="ref-slot"><button type="button" class="ref-slot-add" data-ref-upload="${fieldKey}:${idx}"><span>${window.Pipi.uiIcon('plus')}</span><span>上传<span class="ref-kind">${esc(kindLabel)}</span></span></button></div>`;
    }).join('');
    return `<div class="ref-grid">${slots}</div>`;
  }

  function renderRoleReferences(roleId,inline=false){
    const r=state()?.roles?.find(x=>x.id===roleId);
    if(!r)return page('人物参考图与自拍',note('找不到这位好友。'));
    if(r.rolePersonaId)return page('形象参考',note('请在当前人设卡中编辑形象参考。')+'<button class="primary-btn" data-open-identity>当前人设卡</button>');
    const faceRefs=(r.faceReferences||[]).filter(safeMedia),bodyRefs=(r.bodyReferences||[]).filter(safeMedia);
    const fileInput='<input type="file" id="ref-image-input" accept="image/*" hidden>';
    if(inline)return '<div class="ref-inline">'+[['脸部参考图',faceRefs,'faceReferences'],['全身身材图',bodyRefs,'bodyReferences']].map(([label,list,key])=>
      `<div class="ref-inline-row"><div class="ref-inline-label">${label}<span>${list.length}/3${key==='bodyReferences'?' · 选填':''}</span></div><div class="ref-inline-images">${list.map((url,idx)=>`<button type="button" class="ref-inline-thumb" data-ref-menu="${key}:${idx}" aria-label="${label}${idx+1}${idx===0?'，主图':''}，管理"><img src="${esc(url)}" alt="${label}${idx+1}">${idx===0?'<span>主图</span>':''}</button>`).join('')}${list.length<3?`<button type="button" class="ref-inline-add" data-ref-upload="${key}:${list.length}" aria-label="上传${label}">${window.Pipi.uiIcon('plus')}</button>`:''}</div></div>`
    ).join('')+'</div>'+fileInput;
    const faceBlock=`<p class="section-title">脸部参考图（${faceRefs.length}/3）</p>${renderRefSlots(faceRefs,'脸部参考图','faceReferences')}`;
    const bodyBlock=`<p class="section-title">全身身材图（${bodyRefs.length}/3，选填）</p>${renderRefSlots(bodyRefs,'全身身材图','bodyReferences')}`;
    const content=faceBlock+bodyBlock+fileInput;
    const intro=note('上传清晰的脸部参考图后，TA 发自拍与朋友圈人像照都会自动锁定同一张脸；全身身材图只在拍全身或今日穿搭时启用。');
    return page(`${r.remark||r.name} · 人物参考图与生图`,intro+content);
  }

  // Keep the actual search field (including selection and IME) while delayed results arrive.
  function updateMemoryResults(roleId,life,owner){
    const active=document.querySelector('#view');
    if(owner&&owner!==active)owner.dataset.keepAliveDirty='true';
    const results=active?.querySelector(life?'[data-life-panel="memory"] [data-lm-results]':'[data-route="memories"] [data-lm-results]');
    if(results?.dataset.lmResults!==roleId)return;
    results.innerHTML=life?renderLifeMemoryResults(roleId,life.response):renderMemoryCards(roleId);
    for(const button of results.parentElement.querySelectorAll('[data-mem-status]')){
      button.setAttribute('aria-pressed',String(button.dataset.memStatus===(life?life.status:ui.memStatus)));
    }
    bindMemoryResults(roleId,results,life);
    P().optimizeListRows?.(results);
  }

  function ensureMemLoaded(roleId){
    const owner=document.querySelector('#view');
    const key=`${roleId}:${ui.memStatus}:${ui.memQuery}`;
    if(ui.memLoading.has(key))return ui.memLoading.get(key);
    const current=()=>ui.memLoading.get(key)===request&&key===`${roleId}:${ui.memStatus}:${ui.memQuery}`;
    const request=P().api(`/api/engine/memory/state?roleId=${encodeURIComponent(roleId)}&status=${encodeURIComponent(ui.memStatus)}&q=${encodeURIComponent(ui.memQuery)}`).then(res=>{
      if(current())ui.memCache.set(roleId,{key,cards:res.cards});
    }).catch(error=>{if(current())ui.memCache.set(roleId,{key,error:error.message});}).finally(()=>{
      const refresh=current();
      if(ui.memLoading.get(key)===request)ui.memLoading.delete(key);
      if(refresh)updateMemoryResults(roleId,null,owner);
    });
    ui.memLoading.set(key,request);
    return request;
  }

  function refreshMemoryCards(roleId){
    ui.memCache.delete(roleId);
    const life=ui.lifeMemoryViews.get(roleId);
    if(life){
      if(document.querySelector('[data-life-root]')?.dataset.lifeRoot===roleId)return loadLifeMemories(roleId);
      life.response=null;
      life.request=null;
    }
    P().refresh();
  }

  function lifeMemoryView(roleId){
    if(!ui.lifeMemoryViews.has(roleId)){
      const saved=readSessionJson(memoryBrowseKey(roleId));
      ui.lifeMemoryViews.set(roleId,{
        status:saved.status||'active',query:saved.query||'',searchOffset:saved.searchOffset||0,
        browse:saved.browse||{active:{month:null,offset:0},archived:{month:null,offset:0}},response:null,request:null
      });
    }
    return ui.lifeMemoryViews.get(roleId);
  }

  function loadLifeMemories(roleId){
    const owner=document.querySelector('#view');
    const view=lifeMemoryView(roleId),{status,query}=view,browse=view.browse[status];
    const offset=query?view.searchOffset:browse.offset;
    const params=new URLSearchParams({roleId,status,q:query,group:'month',limit:MEMORY_PAGE_SIZE,offset});
    if(!query&&browse.month)params.set('month',browse.month);
    const request={};
    view.request=request;
    return P().api('/api/engine/memory/state?'+params).then(response=>{
      if(view.request!==request)return;
      const lastOffset=Math.max(0,Math.ceil(response.total/MEMORY_PAGE_SIZE)-1)*MEMORY_PAGE_SIZE;
      if(!query){
        if(browse.month!==response.month&&browse.month!==null)browse.offset=0;
        browse.month=response.month;
      }
      const validOffset=Math.min(query?offset:browse.offset,lastOffset);
      if(validOffset!==offset){
        if(query)view.searchOffset=validOffset;else browse.offset=validOffset;
        return loadLifeMemories(roleId);
      }
      view.response={...response,status,query,offset};
      writeSessionJson(memoryBrowseKey(roleId),{status,query,searchOffset:view.searchOffset,browse:view.browse});
    }).catch(error=>{if(view.request===request)view.response={error:error.message,status,query};}).finally(()=>{
      if(view.request!==request)return;
      view.request=null;
      updateMemoryResults(roleId,view,owner);
    });
  }

  function memoryMonthLabel(month,includeYear=true){
    if(month==='unknown')return '日期未记录';
    const [year,value]=month.split('-');
    return (includeYear?year+'年':'')+Number(value)+'月';
  }

  function renderLifeMemoryCard(roleId,card,dateFormat){
    const id=esc(card.id);
    const opened=ui.memExpanded.has(roleId+':'+card.id);
    const date=new Date(card.createdAt);
    const dateLabel=card.createdAt>0&&Number.isFinite(date.getTime())?dateFormat.format(date):'日期未记录';
    return `<details class="life-memory-card" data-life-memory-id="${id}" ${opened?'open':''}>
      <summary><span class="life-memory-text">
        <span class="life-memory-meta"><span>${esc(dateLabel)}</span>${card.memoryType!=='GENERAL'?'<span>'+esc(MEM_TYPE_LABELS[card.memoryType]||'共同记忆')+'</span>':''}${card.locked?'<span class="life-memory-lock">已锁定</span>':''}${card.status==='forgotten'?'<span class="life-memory-badge is-forgotten">已遗忘</span>':''}${card.status!=='active'&&card.lastMentionedAt>0?'<span>最近聊到过</span>':''}</span>
        <span class="lm-card-body">${esc(card.content)}</span>
      </span></summary>
      <div class="life-memory-actions">
        ${card.status==='active'?'':'<button type="button" data-lm-restore="'+id+'">恢复记忆</button>'}
        <button type="button" data-lm-edit="${id}">编辑</button>
        <button type="button" data-lm-lock="${id}" aria-pressed="${!!card.locked}">${card.locked?'解锁':'锁定'}</button>
        <button type="button" class="danger" data-lm-delete="${id}">删除</button>
      </div>
    </details>`;
  }

  function renderMemoryMonths(response){
    if(response.query||!response.months.length)return '';
    const displayed=response.months.slice(0,3);
    const selected=response.months.find(item=>item.month===response.month);
    if(selected&&!displayed.includes(selected))displayed[2]=selected;
    displayed.sort((a,b)=>a.month==='recent'?-1:b.month==='recent'?1:a.month.localeCompare(b.month));
    const years=new Set(response.months.filter(item=>!['unknown','recent'].includes(item.month)).map(item=>item.month.slice(0,4)));
    return `<div class="life-memory-months" aria-label="查看月份">${displayed.map(item=>
      `<button type="button" data-lm-month="${esc(item.month)}" aria-pressed="${response.month===item.month}">
        <span>${esc(item.label||memoryMonthLabel(item.month,years.size>1))}</span><small> · ${memoryNumber.format(item.count)}</small>
      </button>`).join('')}</div>`;
  }

  function renderLifeMemoryResults(roleId,response){
    let list=note('正在读取记忆…');
    if(response?.error)list=`<div class="lm-feedback" role="alert"><p>${esc(response.error)}</p><button type="button" id="lm-retry">重新读取</button></div>`;
    else if(response){
      const {cards,total,offset,query,nextOffset,months}=response;
      const page=Math.floor(offset/MEMORY_PAGE_SIZE)+1;
      const pages=Math.ceil(total/MEMORY_PAGE_SIZE);
      const dateFormat=new Intl.DateTimeFormat('zh-CN',{timeZone:state().settings.timezone||defaultTimezone,month:'long',day:'numeric',...(query?{year:'numeric'}:{})});
      list=`<section class="life-memory-browse" aria-label="浏览记忆">
        ${renderMemoryMonths(response)}
        <div class="life-memory-count" aria-live="polite">
          <span>${query?'全部月份 · 找到 ':'共 '}${memoryNumber.format(total)} 条</span>
          ${!query&&months.length>3?'<button type="button" data-lm-all-months>更多月份</button>':cards.length?`<span>${memoryNumber.format(offset+1)}–${memoryNumber.format(offset+cards.length)} 条</span>`:''}
        </div>
        ${pages>1?`<nav class="life-memory-pager" aria-label="记忆分页">
          <button type="button" data-lm-offset="${offset-MEMORY_PAGE_SIZE}" ${offset===0?'disabled':''}>上页</button>
          <span>${page} / ${pages} 页</span>
          <button type="button" data-lm-offset="${nextOffset}" ${nextOffset===null?'disabled':''}>下页</button>
        </nav>`:''}
        <div class="life-memory-list">
          ${cards.length?cards.map(card=>renderLifeMemoryCard(roleId,card,dateFormat)).join(''):
            `<div class="life-memory-empty">${query?'没有找到相关记忆':response.status==='archived'?'暂无已归档的记忆':'还没有共同记忆'}</div>`}
        </div>
      </section>`;
    }
    return list;
  }

  function renderLifeMemories(roleId){
    const view=lifeMemoryView(roleId),response=view.response;
    if(!response&&!view.request)loadLifeMemories(roleId);
    const filters=[['active','当前记忆'],['archived','已归档']].map(([id,label])=>`<button type="button" data-mem-status="${id}" aria-pressed="${(response?.status||view.status)===id}">${label}</button>`).join('');
    return `<section class="engine-content life-library-panel life-memory-panel">
      <div class="life-memory-toolbar">
        <div class="life-memory-heading"><h3>共同记忆</h3><button type="button" class="life-memory-add" data-engine-action="lm-add-memory">${window.Pipi.uiIcon('plus')} 添加记忆</button></div>
        <form id="lm-search-form" class="lm-toolbar"><input type="search" id="lm-search-input" maxlength="200" value="${esc(view.query)}" placeholder="搜索记忆" aria-label="搜索记忆" enterkeyhint="search"><button type="submit">搜索</button></form>
        <div class="life-memory-tools"><div class="lm-filters" aria-label="记忆状态">${filters}</div><button type="button" data-lm-manage>管理</button></div>
      </div>
      <div data-lm-results="${esc(roleId)}">${renderLifeMemoryResults(roleId,response)}</div>
    </section>`;
  }

  function renderMemoryCards(roleId){
    const cached=ui.memCache.get(roleId);
    if(cached?.key!==`${roleId}:${ui.memStatus}:${ui.memQuery}`){
      ensureMemLoaded(roleId);
      return note('正在读取记忆…');
    }
    const cards=cached?.cards||[];
    if(cached.error)return `<div class="lm-feedback" role="alert"><p>${esc(cached.error)}</p><button type="button" id="lm-retry">重新读取</button></div>`;
    else return cards.length?cards.map(c=>`<article class="lm-card"><div class="lm-card-top"><span class="lm-tag">${esc(MEM_TYPE_LABELS[c.memoryType]||'共同记忆')}</span>${c.status==='forgotten'?'<span class="lm-tag is-forgotten">已遗忘</span>':''}<button type="button" class="lm-lock-btn ${c.locked?'locked':''}" aria-pressed="${!!c.locked}" data-lm-lock="${esc(c.id)}">${c.locked?'已锁定':'锁定'}</button></div><div class="lm-card-body">${esc(c.content)}</div><div class="lm-card-meta"><span>${c.status!=='active'&&c.lastMentionedAt>0?'最近聊到过':c.accessCount?`唤起 ${c.accessCount} 次`:''}</span><span class="tools">${c.status==='active'?'':'<button type="button" data-lm-restore="'+esc(c.id)+'">恢复记忆</button>'}<button type="button" data-lm-edit="${esc(c.id)}">编辑</button><button type="button" class="danger" data-lm-delete="${esc(c.id)}">删除</button></span></div></article>`).join(''):`<div class="lm-empty"><p>${ui.memQuery?'没有找到相关记忆':ui.memStatus==='archived'?'暂无已归档的记忆':'还没有共同记忆'}</p><span>${ui.memQuery?'换个关键词试试':'可从右上角添加，或从“导入与备份”导入。'}</span></div>`;
  }

  function recallCards(cards){
    if(!cards)return '';
    if(!cards.length)return note('这句话暂时没有匹配到相关记忆。');
    return cards.map(c=>`<article class="lm-card"><div class="lm-card-top"><span class="lm-tag">${esc(MEM_TYPE_LABELS[c.memoryType]||'共同记忆')}</span></div><div class="lm-card-body">${esc(c.content)}</div></article>`).join('');
  }
  function renderRoleMemories(roleId,inline=false){
    const r=state()?.roles?.find(x=>x.id===roleId);
    if(!r)return page('共同记忆与迁移',note('找不到这位好友。'));
    if(inline&&ui.memTab==='cards')return renderLifeMemories(roleId);
    let body='';
    if(ui.memTab==='cards'){
      body=`<form id="lm-search-form" class="lm-toolbar"><input type="search" id="lm-search-input" value="${esc(ui.memQuery)}" placeholder="搜索记忆" aria-label="搜索记忆" enterkeyhint="search"><button type="submit">搜索</button></form><div class="lm-controls"><div class="lm-filters" aria-label="记忆状态">${[['active','有效'],['archived','已归档']].map(([id,label])=>`<button type="button" data-mem-status="${id}" aria-pressed="${ui.memStatus===id}">${label}</button>`).join('')}</div><div class="lm-actions">${button('提炼记忆','lm-extract',false,`data-role-id="${esc(roleId)}"`)}${button('整理去重','lm-consolidate',false,`data-role-id="${esc(roleId)}"`)}</div></div><div data-lm-results="${esc(roleId)}">${renderMemoryCards(roleId)}</div>`;
    }else if(ui.memTab==='recall'){
      const result=ui.memRecallResults.get(roleId);
      body=`${note('输入一句话，看看 TA 会想起哪些共同记忆。')}<form id="lm-recall-form" class="form-section">${field('测试语句','query',result?.query||'','text','例如：还记得我喜欢喝什么吗？')}<button type="submit" class="primary-btn weui-btn weui-btn_primary">测试回忆</button></form><div data-recall-results aria-live="polite">${recallCards(result?.cards)}</div>`;
    }else{
      const imp=memoryImport(roleId);
      let previewHtml='';
      if(imp?.preview){
        const p=imp.preview;
        const groupsHtml=(p.groups||[]).map((g,idx)=>`<label class="lm-scope-row"><input type="checkbox" name="importScope" value="${esc(g.scopeKey)}" checked><span><b>${esc(g.personaId)} · ${esc(g.sessionId)}</b> (${g.activeCount}/${g.count} 条)<small>示例：${esc(g.sample)}</small></span></label>`).join('');
        previewHtml=`<p class="section-title">已解析文件：${esc(imp.fileName)}（共 ${p.validCount} 条有效记忆）</p><form id="lm-import-exec-form"><div class="section">${groupsHtml||note('文件中没有发现可导入分组')}</div><div class="form-section"><label class="check-row"><input type="checkbox" name="includeArchived">同时导入已归档/旧记忆</label><button type="submit" class="primary-btn weui-btn weui-btn_primary">导入勾选分组到当前角色</button></div></form>`;
      }
      body=`${note('导入 JSON / CSV 记忆文件，最大 128 MB。')}<div class="form-section">${button('选择文件','lm-pick-import',true)}${button('导出这位好友的记忆','lm-export-json',false,`data-role-id="${esc(roleId)}"`)}<input type="file" id="lm-import-file" accept=".json,.csv,application/json,text/csv" hidden></div>${previewHtml}`;
    }
    if(inline)return `<section class="engine-content life-library-panel life-memory-panel">
      <div class="life-memory-tool-heading"><button type="button" data-mem-tab="cards">${P().icons.back} 共同记忆</button><h3>${ui.memTab==='recall'?'测试回忆':'导入与备份'}</h3></div>
      ${body}
    </section>`;
    const tabs=`<div class="engine-subtabs" role="tablist" aria-label="共同记忆">${[['cards','记忆卡片'],['recall','测试回忆'],['migrate','导入与备份']].map(([id,label])=>`<button type="button" role="tab" aria-selected="${ui.memTab===id}" class="${ui.memTab===id?'active':''}" data-mem-tab="${id}">${label}</button>`).join('')}</div>`;
    const rightBtn=ui.memTab==='cards'?`<button type="button" class="icon-btn" data-engine-action="lm-add-memory" data-role-id="${esc(roleId)}" aria-label="添加记忆">${P().icons.add}</button>`:'';
    return page(`${r.remark||r.name} · 共同记忆`,tabs+body,rightBtn,true);
  }

  function renderStickers(roleId,inline=false) {
    const role=state().roles.find(item=>item.id===roleId);if(!role)return page('TA 的表情库',note('找不到这位朋友。'));
    const stickers=role.stickers||[],editing=ui.lifeStickerEditing.has(roleId),canRemove=!inline||editing;
    const summary=window.PipiStickers?.roleSummary?.(role)??`共 ${stickers.length} 张`;
    const reason=role.stickerReadyCount<stickers.length?note('未标注含义的表情暂不可用。'):'';
    const addTile=`<button type="button" class="add-sticker" data-engine-action="add-role-sticker" aria-label="${inline?'从我的表情库添加':'从我的表情包库添加'}">${P().uiIcon('plus')}</button>`;
    const thumbs=stickers.map((sticker,index)=>{
      const name=sticker.name||'表情 '+(index+1);
      return `<button type="button" data-role-sticker="${esc(sticker.id)}" aria-label="${canRemove?'移除':'查看'}表情：${esc(name)}"><img src="${esc(sticker.image)}" alt="" loading="lazy">${canRemove?`<span class="sticker-delete-mark" aria-hidden="true">${P().uiIcon('close')}</span>`:''}</button>`;
    }).join('');
    if(inline){
      return `<section class="life-library-panel life-stickers sticker-manager">
        <div class="life-sticker-heading"><h3>TA 的表情库 <small>${summary}</small></h3>${stickers.length?`<button type="button" data-role-stickers-edit>${editing?'完成':'管理'}</button>`:''}</div>
        ${reason}
        <div class="sticker-grid">${addTile}${thumbs||'<p>从我的表情库选择，可一次添加多张</p>'}</div>
      </section>`;
    }
    return page('TA 的表情库',`<div class="sticker-manager"><div class="sticker-library-tools">${summary}</div>${reason}<div class="sticker-grid">${addTile}${thumbs}</div></div>${note('点按可移除，不会删除我的表情包库中的原图。')}`);
  }
  function renderReminders(roleId) {
    const {body,action}=window.PipiReminders.render(roleId);
    return page('TA 的提醒',body,action);
  }
  function newModel(sourceId,model,info={}) {
    const kind=info.kind||'chat',discovery=kind==='chat'&&info.discovery;
    const capabilities=kind!=='chat'?[]:info.known===false&&!discovery?['text']:info.capabilities||['text'];
    return {id:crypto.randomUUID(),sourceId,model,kind,protocol:'auto',...(kind==='image'&&{imageProtocol:info.imageProtocol||'auto'}),capabilities,...(discovery&&{discovery}),maxContextTokens:0,temperature:null,maxTokens:null,timeoutSeconds:null,extraBody:{},voice:''};
  }
  function editSource(id) {
    const source=ai().sources.find(item=>item.id===id)||{id:crypto.randomUUID(),name:'',baseUrl:'',keySet:false,builtin:false};
    P().openPage(id?'服务商':'添加其他服务商',`${source.builtin?note(source.name)+(source.baseUrl?note(source.baseUrl):note('尚未配置地址')):note('支持 OpenAI 兼容接口（与 OpenAI 相同的请求格式）。请填写服务商提供的地址和密钥。')+field('服务商名称','name',source.name)+field('接口地址','baseUrl',source.baseUrl,'url')}${field('API Key','key','','password',source.keySet?'已保存；留空保留':'也可先留空，回到模型页粘贴密钥并获取模型。')}<label class="check-row"><input type="checkbox" name="clearKey">清除已保存的密钥</label>`,async form=>{const values=Object.fromEntries(new FormData(form));const next={...source,...(source.builtin?{}:{name:values.name,baseUrl:values.baseUrl}),key:values.key,clearKey:!!form.elements.clearKey.checked};if(!next.baseUrl&&next.key)throw new Error('尚未配置地址，不能保存密钥');await saveAI({...ai(),sources:id?ai().sources.map(item=>item.id===id?next:item):[...ai().sources,next]});if(!id)ui.sourceId=next.id;P().closePage();P().refresh();P().toast('服务商已保存，可获取模型');},'保存');
  }
  const modelProtocols={
    stt:[['transcription','OpenAI 语音转写'],['mimo-asr','MiMo 语音识别'],['qwen-omni','千问 Omni'],['audio-chat','音频对话']],
    tts:[['openai-speech','OpenAI 兼容语音'],['minimax','MiniMax'],['breezeblue','BreezeBlue'],['elevenlabs','ElevenLabs']]
  };
  const legacyTtsLabels={qwen:'千问语音合成','qwen-tts':'千问语音合成','fish-audio':'Fish Audio','volcengine-tts':'火山引擎 TTS','gpt-sovits':'GPT-SoVITS','azure-tts':'Azure 官方语音','custom-http':'自定义 HTTP'};
  const imageProtocolOptions=[
    {value:'auto',label:'自动识别（推荐）'},
    {value:'openai-images',label:'标准图片接口'},
    {value:'chat-image',label:'聊天接口出图'},
    {value:'gemini-native-image',label:'Gemini 原生出图'},
    {value:'async-task',label:'异步任务轮询'}
  ];
  function protocolOptions({kind,protocol}){
    const options=[{value:'auto',label:kind==='tts'?'自动识别（推荐）':'自动识别（按服务商与模型名）'},
      ...modelProtocols[kind].map(([value,label])=>({value,label}))];
    if(kind==='tts'&&Object.prototype.hasOwnProperty.call(legacyTtsLabels,protocol))options.push({value:protocol,label:legacyTtsLabels[protocol]});
    return options;
  }
  function modelNumber(value,min,max,label,integer=false) {
    const number=Number(value);
    if(!Number.isFinite(number)||number<min||number>max||integer&&!Number.isSafeInteger(number)){
      throw new Error(`${label}范围为 ${min} 到 ${max}${integer?' 的整数':''}`);
    }
    return number;
  }
  function editModel(id,{nested=false,draftModel,source:draftSource,onConfirm,fixedName=false,initialKnown}={}) {
    const model=draftModel||ai().models.find(item=>item.id===id)||newModel(ui.sourceId,'');
    const knownInitial=initialKnown!==undefined?Boolean(initialKnown):Boolean(id);
    const editedCapabilities=new Map();
    let discovery=model.discovery;
    const source=draftSource||ai().sources.find(item=>item.id===model.sourceId);
    const savedSource=ai().sources.find(item=>item.id===model.sourceId);
    const sameEndpoint=()=>model.discovery?.endpoint&&discovery?.endpoint?model.discovery.endpoint===discovery.endpoint:
      !savedSource||savedSource.baseUrl?.replace(/\/+$/,'')===source.baseUrl?.replace(/\/+$/,'');
    function overrides(name){
      let original;
      if(id&&name===model.model&&sameEndpoint())original=window.PipiModels?.savedPins?.(model);
      return {...original,...editedCapabilities.get(name)};
    }
    const kindNames={chat:'对话',stt:'语音转文字',tts:'文字转语音',image:'生成图片',embedding:'嵌入',decision:'判断',rerank:'重排序'};
    const chat=model.kind==='chat',image=model.kind==='image',tts=model.kind==='tts';
    const identity=`<p class="model-identity">${esc(source.name)} · ${kindNames[model.kind]}</p>`;
    const capabilities=chat?`<div class="engine-capabilities"><p class="field-label">模型能力</p>${[['text','文本'],['image','识图'],['audio','音频'],['tool_use','工具使用']].map(([key,label])=>`<label class="check-row"><input type="checkbox" name="capabilities" value="${key}" ${key==='text'?'checked disabled':model.capabilities.includes(key)?'checked':''}>${label}</label>`).join('')}<p class="capability-note">说明：语音条识别由「语音转文字 / 语音条理解」负责，此处「音频」仅表示对话模型原生支持音频输入。</p></div>`:'';
    const imageMethod=image?select('出图方式','imageProtocol',model.imageProtocol||'auto',imageProtocolOptions):'';
    const defaultVoice=tts?field('默认音色 ID（选填）','voice',model.voice||'','text','好友未单独设置音色时使用此默认音色'):'';
    const capacity=chat?field('上下文容量','maxContextTokens',model.maxContextTokens??0,'number','0 = 自动识别')+'<p class="model-capacity-status" id="model-capacity-status" role="status">正在读取容量…</p>':'';
    const parameters=`<label class="form-field"><span class="field-label">${onConfirm?'请求参数（JSON）':'额外参数（JSON）'}</span><textarea name="extraBody">${esc(JSON.stringify(model.extraBody||{},null,2))}</textarea></label>`;
    const advanced=(modelProtocols[model.kind]?select('调用方式','protocol',model.protocol||'auto',protocolOptions(model)):'')+(chat?field('温度','temperature',model.temperature??'','number','留空使用服务商默认值')+field('最大回复长度','maxTokens',model.maxTokens??'','number','留空自动，单位为 Token'):'')+field('超时（秒）','timeoutSeconds',model.timeoutSeconds??'','number','留空使用默认超时')+parameters;
    const modelName=fixedName?`<div class="form-field"><span class="field-label">模型 ID</span><span>${esc(model.model)}</span><input type="hidden" name="model" value="${esc(model.model)}"></div>`:field('模型名称','model',model.model);
    const body=identity+`<div class="model-edit-group">${modelName}${imageMethod}${defaultVoice}${capabilities}${capacity}</div><details class="engine-details model-parameters"><summary>${onConfirm?'更多参数（一般无需修改）':'更多参数'}</summary><div class="model-edit-group">${advanced}</div></details>`;
    const open=onConfirm?P().openModal:nested?P().openNestedPage:P().openPage;
    open(onConfirm?(id?'模型参数':'自定义模型'):id?'编辑模型':fixedName?'添加模型':'手动添加模型',body,async form=>{
      const values=Object.fromEntries(new FormData(form));
      let extraBody;try{extraBody=JSON.parse(values.extraBody);}catch{throw new Error('额外参数应为 JSON 对象');}
      if(!extraBody||Array.isArray(extraBody)||typeof extraBody!=='object')throw new Error('额外参数应为 JSON 对象');
      if(JSON.stringify(extraBody).length>32768)throw new Error('额外参数最多 32768 字符');
      const name=values.model.trim();if(!name)throw new Error('请填写模型名称');
      if(chat&&window.PipiChatReadiness?.nonChat?.(name,discovery))throw new Error('该型号不能用于对话，请检查模型名称和渠道分类');
      const next={...model,model:name,extraBody};
      next.timeoutSeconds=values.timeoutSeconds===''?null:modelNumber(values.timeoutSeconds,1,600,'超时');
      if(modelProtocols[model.kind])next.protocol=values.protocol;
      if(image)next.imageProtocol=values.imageProtocol||'auto';
      if(tts){
        const voice=String(values.voice??'').trim();
        if(voice.length>200)throw new Error('默认音色 ID 最多 200 字符');
        next.voice=voice;
      }
      if(chat){
        next.maxContextTokens=modelNumber(values.maxContextTokens,0,100000000,'上下文容量',true);
        next.temperature=values.temperature===''?null:modelNumber(values.temperature,0,2,'温度');
        next.maxTokens=values.maxTokens===''?null:modelNumber(values.maxTokens,1,10000000,'最大回复长度',true);
        await refreshMetadata(name,next.maxContextTokens,!metadataInFlight&&!metadataKnown);
        if(!form.isConnected||!isCurrent())return;
        next.capabilities=[...new Set(['text',...[...form.querySelectorAll('[name="capabilities"]:checked')].map(input=>input.value)])];
        if(discovery?.model===name){
          next.discovery={...discovery};
          const manual=overrides(name);
          if(Object.keys(manual).length){next.discovery.manualCapabilities=true;next.discovery.capabilityOverrides=manual;}
          if(manual.tool_use!==undefined||!next.capabilities.includes('tool_use'))delete next.discovery.toolMode;
        }else delete next.discovery;
      }
      if(onConfirm){await onConfirm(next);if(form.isConnected&&isCurrent())P().closePage(false);return;}
      const models=id?ai().models.map(item=>item.id===id?next:item):[...ai().models,next];
      await saveAI({...ai(),models});
      if(!form.isConnected||!isCurrent())return;
      P().closePage();P().refresh();P().toast('模型已保存');
    },onConfirm?'确认':'保存',undefined,onConfirm?'cancel':undefined,{lockWhileSaving:Boolean(onConfirm)});
    const root=document.querySelector('#overlay > .page-editor');
    const isCurrent=()=>root.isConnected&&root===document.querySelector('#overlay > .page-editor');
    root.classList.add('model-parameter-page');
    if(onConfirm){
      root.classList.add('model-sheet','model-ui','provider-model-sheet','repo-sheet');
    }
    let metadataKey='',metadataName=model.model.trim(),metadataReady=Promise.resolve(),metadataKnown=knownInitial,metadataInFlight=false,requestSeq=0,catalogWait;
    function refreshMetadata(name,limit,force=false){
      const protocol=root.querySelector('[name="protocol"]')?.value||'auto';
      const key=JSON.stringify([name.trim(),limit,protocol]);if(!force&&key===metadataKey)return metadataReady;
      metadataKey=key;const token=++requestSeq;
      if(metadataName!==name.trim()){
        metadataName=name.trim();metadataKnown=false;
        discovery=metadataName===model.model?model.discovery:undefined;
      }
      const status=root.querySelector('#model-capacity-status');
      if(status)status.textContent=name.trim()?'正在读取容量…':'填写型号后自动识别';
      metadataInFlight=true;
      const query={model:name.trim(),kind:model.kind,protocol,sourceId:model.sourceId,...(draftSource?{baseUrl:source.baseUrl,template:source.template}:{}),maxContextTokens:limit,...(chat&&{discovery:discovery||null})};
      const applyMetadata=info=>{
        root.querySelector('[name="timeoutSeconds"]').placeholder=`默认 ${info.timeoutSeconds} 秒`;
        if(!status||!name.trim())return;
        const recognized=info.known!==undefined?Boolean(info.known):Boolean(info.matchedModel||info.capacity?.recognized);
        discovery=info.discovery;
        // A temporary unknown name must never leave its checkboxes on a restored ID.
        // Read pending user edits after awaiting metadata, including edits made in flight.
        const manual=overrides(metadataName);
        const selected=info.known!==false||discovery?info.capabilities:['text'];
        if(Array.isArray(selected))root.querySelectorAll('[name="capabilities"]').forEach(input=>{
          input.checked=input.value==='text'||(manual[input.value]??selected.includes(input.value));
        });
        metadataKnown=recognized&&!info.catalogPending;
        const matched=info.matchedModel||info.capacity?.matchedModel;
        const paintStatus=()=>{
          const summary=window.PipiModels?.modelSummary?.({...info,capabilities:selected},overrides(metadataName));
          if(!summary){status.textContent='';return;}
          const {context,labels,limits}=summary;
          const alias=matched&&matched!==name.trim()?matched:'';
          const hint=info.needsChoice&&info.capacity.source!=='manual'?'型号不明确，可补充具体型号':'';
          status.textContent=[alias,context,...limits,...labels,hint].filter(Boolean).join(' · ');
        };
        updateStatus=paintStatus;paintStatus();
      };
      metadataReady=modelMetadata(query,false,force).then(info=>{
        if(token!==requestSeq||!isCurrent())return;
        metadataInFlight=false;
        applyMetadata(info);
        if(info.warning)P().toast(info.warning);
        if(!info.catalogPending)return;
        // Only the background refresh waits for the directory. Share one wait
        // across edits, and never include it in the promise used by Save.
        const current=()=>token===requestSeq&&isCurrent()&&nameInput.value.trim()===query.model;
        const quietly=body=>modelMetadata(body,true);
        if(!catalogWait)catalogWait=quietly({...query,waitForCatalog:true}).then(result=>({query,result}));
        catalogWait.then(async loaded=>{
          if(!current())return;
          const fresh=loaded.query===query?loaded.result:await quietly(query);
          if(current())applyMetadata(fresh);
        }).catch(()=>{}); // Retain the available local settings when offline.
      }).catch(error=>{
        if(token!==requestSeq||!isCurrent())return;
        metadataInFlight=false;
        metadataKey='';if(status)status.textContent='容量读取失败：'+error.message;
        throw error;
      });
      return metadataReady;
    }
    let updateStatus=()=>{};
    const nameInput=root.querySelector('[name="model"]'),capacityInput=root.querySelector('[name="maxContextTokens"]'),protocolInput=root.querySelector('[name="protocol"]');
    const update=()=>task(()=>refreshMetadata(nameInput.value,Number(capacityInput?.value||0)));
    root.querySelectorAll('[name="capabilities"]').forEach(input=>input.onchange=()=>{
      if(input.value==='text'){input.checked=true;return;}
      const name=nameInput.value.trim();
      editedCapabilities.set(name,{...editedCapabilities.get(name),[input.value]:input.checked});
      updateStatus();
    });
    nameInput.onchange=update;if(capacityInput)capacityInput.oninput=update;if(protocolInput)protocolInput.onchange=update;
    update();
  }

  function bindVoiceSettings(form){
    form.elements.enabled.onchange=()=>{
      const enabled=form.elements.enabled.checked;
      if(enabled===state().voiceAvailability.enabled)discardModuleDraft('voice');
      else ui.moduleDrafts.voice={enabled};
    };
    form.onsubmit=event=>{
      event.preventDefault();
      if(ui.voiceSaving||!currentVoiceModel())return;
      const values={enabled:form.elements.enabled.checked};
      ui.voiceSaving=true;
      form.querySelector('fieldset').disabled=true;
      form.querySelector('[type="submit"]').disabled=true;
      task(async()=>{
        try{
          const result=await P().api('/api/engine/modules',{id:'voice',values});
          discardModuleDraft('voice');
          if(ui.config)acceptConfig(result);
          P().toast('设置已保存');
        }finally{
          ui.voiceSaving=false;
          if(document.querySelector('#engine-module-form[data-module="voice"]'))P().refresh();
        }
      });
    };
  }

  function bind(name,arg) {
    if(name==='engine-module'&&arg==='caption')name='engine-home';
    if(name==='life-workbench'||name==='role-config'&&P().rolePanelAvailable?.()&&window.PipiLife){
      window.PipiLife?.bind(arg);return;
    }
    if(!names.has(name))return;
    const pending=document.querySelector('#view [data-config-loading]');
    if(pending){readPageConfig(pending);return;}
    if(name==='engine-usage'){window.PipiUsage.bind();return;}
    if(name==='providers'){window.PipiModels.bind();return;}
    if(name==='engine-home')window.PipiModels.bindPreferences({chooseChat:P().takeChatModelGuide?.()});
    if(name==='engine-module'&&arg==='schedule')bindScheduleSettings();
    if(name==='engine-module'&&arg==='scheduler')window.PipiReminders.bindOverview();
    bindEngineActions(document,arg);
    const moduleForm=document.querySelector('#engine-module-form');
    if(moduleForm?.dataset.module==='voice')bindVoiceSettings(moduleForm);
    else if(moduleForm?.dataset.module==='outreach')bindOutreachSettings(moduleForm);
    else if(moduleForm){
      moduleForm.querySelectorAll?.('[data-engine-action="module-choice"],.pipi-picker-trigger').forEach(trigger=>{
        trigger.addEventListener('click',()=>moduleChoiceParents.add(moduleForm));
      });
      moduleForm.addEventListener?.('change',({target})=>{
        if(!target?.name)return;
        moduleForm.querySelectorAll?.(`[data-setting-mode="${target.name}"]`).forEach(area=>{area.hidden=area.dataset.settingValue!==target.value;});
      });
      const presetBox=moduleForm.querySelector?.('[data-fn-presets]');
      if(presetBox){
        const kind=presetBox.dataset.fnPresets;
        const setActive=val=>{
          for(const btn of presetBox.querySelectorAll('[data-fn-preset]')){
            const hit=btn.dataset.fnPreset===val;
            btn.classList.toggle('is-active',hit);
            btn.setAttribute('aria-pressed',String(hit));
          }
        };
        const syncMemoryPreset=()=>{
          const count=Number(moduleForm.elements.maxInjectCount?.value);
          const preset=memoryPreset({maxInjectCount:count});
          if(preset&&moduleForm.elements.detailPreset)moduleForm.elements.detailPreset.value=preset.value;
          setActive(preset?.value);
          const title=moduleForm.querySelector('[data-memory-count]');
          if(title)title.textContent=preset||!count?'每次聊天带入多少回忆':'自定义 · 最多 '+count+' 条';
        };
        if(kind==='memory')moduleForm.elements.maxInjectCount?.addEventListener('input',syncMemoryPreset);
        for(const btn of presetBox.querySelectorAll('[data-fn-preset]'))btn.onclick=()=>{
          const picked=btn.dataset.fnPreset;
          if(kind==='memory'){
            const preset=MEMORY_PRESETS.find(p=>p.value===picked);
            if(!preset||!moduleForm.elements.maxInjectCount)return;
            moduleForm.elements.maxInjectCount.value=String(preset.count);
            syncMemoryPreset();
          }else if(kind==='segments'){
            const preset=SEGMENT_PRESETS.find(p=>p.id===picked);if(!preset)return;
            if(moduleForm.elements.intervalMode)moduleForm.elements.intervalMode.value='random';
            const modeChoice=moduleForm.querySelector('[data-setting="intervalMode"] .cell-value');
            if(modeChoice)modeChoice.textContent='随机间隔';
            for(const area of moduleForm.querySelectorAll('[data-setting-mode="intervalMode"]'))area.hidden=area.dataset.settingValue!=='random';
            if(moduleForm.elements.minSeconds)moduleForm.elements.minSeconds.value=String(preset.minSeconds);
            if(moduleForm.elements.maxSeconds)moduleForm.elements.maxSeconds.value=String(preset.maxSeconds);
            setActive(picked);
          }
        };
        if(kind==='segments')moduleForm.addEventListener?.('input',()=>{
          setActive(segmentPresetId({intervalMode:moduleForm.elements.intervalMode?.value,minSeconds:moduleForm.elements.minSeconds?.value,maxSeconds:moduleForm.elements.maxSeconds?.value}));
        });
      }
      moduleForm.onsubmit=event=>{
      event.preventDefault();
      task(async()=>{
        const id=moduleForm.dataset.module,module=ui.config.modules.find(item=>item.id===id),values={};
        for(const setting of module.settings){
          if(id==='actions'&&setting.key==='allowVoice')continue;
          const input=moduleForm.elements[setting.key];
          if(!input)continue;
          if(id==='selfie'&&setting.key==='stylePrompt'){
            const saved=ui.config.settings.selfie.stylePrompt;
            values.stylePrompt=input.value===saved.replace(/\r\n?/g,'\n')?saved:input.value;
          }else if(setting.unit==='yuan'){
            const amount=input.valueAsNumber,cents=Math.round(amount*100);
            if(cents/100!==amount)throw new Error(`${setting.label}最多填写两位小数`);
            values[setting.key]=cents;
          }else if(id==='selfie'&&setting.key==='maxGroupCount'){
            values[setting.key]=modelNumber(input.value,setting.min,setting.max,setting.label,true);
          }else values[setting.key]=setting.type==='boolean'?input.checked:['number','integer'].includes(setting.type)?Number(input.value):input.value;
        }
        const result=await P().api('/api/engine/modules',{id,values});
        if(result.state)P().setState(result.state);
        if(id==='selfie')moduleForm.querySelector('[data-old-photo-cap]')?.remove();
        await load();P().toast('设置已保存');
      });
      };
    }
    if(name==='role-reminders')window.PipiReminders.bind(arg);
    if(name==='role-stickers')bindRoleStickers(arg,document);

    if(name==='role-references')bindReferences(arg);
    if(name==='role-schedule')window.PipiSchedule.bind(arg);
    if(name==='memories')bindMemories(arg);
  }

  function bindEngineActions(root,roleId){
    root.querySelectorAll('[data-engine-action]').forEach(control=>control.onclick=()=>task(()=>action(control.dataset.engineAction,control,roleId)));
  }
  function bindRoleStickers(roleId,root,preview){
    const edit=root.querySelector('[data-role-stickers-edit]');
    if(edit)edit.onclick=()=>{
      if(ui.lifeStickerEditing.has(roleId))ui.lifeStickerEditing.delete(roleId);
      else ui.lifeStickerEditing.add(roleId);
      P().refresh();
    };
    root.querySelectorAll('[data-role-sticker]').forEach(control=>control.onclick=()=>{
      const id=control.dataset.roleSticker;
      const role=()=>state().roles.find(item=>item.id===roleId);
      if(preview&&!ui.lifeStickerEditing.has(roleId)){
        preview(role().stickers.find(item=>item.id===id).image);
        return;
      }
      P().confirmDialog('移除这张表情？','只从这位好友的表情库移除。',async()=>{
        await P().act('role.save',{id:roleId,stickers:role().stickers.filter(item=>item.id!==id)});
        if(!role().stickers.length)ui.lifeStickerEditing.delete(roleId);
      },'移除');
    });
  }
  function renderRoleLibrary(kind,roleId){
    return kind==='memory'?renderRoleMemories(roleId,true):renderStickers(roleId,true);
  }
  function bindRoleLibrary(kind,roleId,root,previewSticker){
    bindEngineActions(root,roleId);
    if(kind==='memory')bindMemories(roleId,root);
    else bindRoleStickers(roleId,root,previewSticker);
  }

  // Keep selection order across redraws. A failed operation must reject its
  // own caller without blocking the next file in the same gallery.
  const referenceQueues=new Map();
  async function queueReference(key,work){
    const previous=referenceQueues.get(key)||Promise.resolve();
    const next=previous.then(work,work);
    referenceQueues.set(key,next);
    try{return await next;}
    finally{if(referenceQueues.get(key)===next)referenceQueues.delete(key);}
  }
  function bindReferences(roleId,root=document){
    const role=state()?.roles?.find(r=>r.id===roleId);if(!role)return;
    if(role.rolePersonaId){
      const link=root.querySelector('[data-open-identity]');
      if(link)link.onclick=()=>window.PipiPersonas.editRolePrompt(roleId);
      return;
    }
    const session=globalThis.PipiStateSync?.client;
    function currentRole(){
      if(globalThis.PipiStateSync?.client!==session)throw new Error('登录状态已变化，请重新操作');
      const current=state()?.roles?.find(r=>r.id===roleId);
      if(!current)throw new Error('找不到这位好友');
      return current;
    }
    function updateReference(field,action,source){
      return queueReference(roleId+':'+field,async()=>{
        const current=currentRole();
        let url=source;
        if(action==='add'){
          if(current[field]?.length>=3)throw new Error('这组参考图已满，最多 3 张，请先移除一张');
          const blob=await P().readImage(source,false,true);
          currentRole();
          url=await P().uploadMedia(blob,{requireUrl:true});
          currentRole();
        }
        await P().act('role.save',{id:roleId,[field]:{action,url}});
        P().refresh();
        P().toast(action==='remove'?'已移除参考图':action==='primary'?'已设为主图':'参考图已上传');
      });
    }
    const input=root.querySelector('#ref-image-input');
    let targetField;
    root.querySelectorAll('[data-ref-upload]').forEach(btn=>btn.onclick=()=>{
      [targetField]=btn.dataset.refUpload.split(':');
      input.click();
    });
    if(input)input.onchange=()=>{
      const file=input.files[0],fieldKey=targetField;
      input.value='';if(!file||!fieldKey)return;
      return task(()=>updateReference(fieldKey,'add',file));
    };
    root.querySelectorAll('[data-ref-primary],[data-ref-remove],[data-ref-menu]').forEach(btn=>{
      const {refPrimary,refRemove,refMenu}=btn.dataset;
      const [key,index]=(refPrimary||refRemove||refMenu).split(':');
      // Capture the displayed image before a delayed confirmation or a reorder.
      const url=(role[key]||[]).filter(safeMedia)[Number(index)];
      const primary=()=>updateReference(key,'primary',url);
      const remove=()=>P().confirmDialog('移除这张参考图？','移除后，生图将不再使用这张参考图。',()=>updateReference(key,'remove',url),'移除',{destructive:true});
      if(refPrimary)btn.onclick=()=>task(primary);
      else if(refRemove)btn.onclick=remove;
      else btn.onclick=()=>{
        const actions=[];
        if(Number(index)>0)actions.push({label:'设为主图',run:primary});
        actions.push({label:'移除',danger:true,run:remove});
        P().actionSheet((key==='faceReferences'?'脸部参考图':'全身身材图')+' · 第'+(Number(index)+1)+'张',actions);
      };
    });
  }

  function bindMemoryResults(roleId,root,life){
    const retry=root.querySelector('#lm-retry');
    if(retry)retry.onclick=()=>refreshMemoryCards(roleId);
    root.querySelectorAll('[data-life-memory-id]').forEach(card=>card.ontoggle=()=>{
      const key=roleId+':'+card.dataset.lifeMemoryId;
      if(card.open)ui.memExpanded.add(key);else ui.memExpanded.delete(key);
    });
    if(life){
      const chooseMonth=month=>{
        const browse=life.browse[life.status];
        if(browse.month===month)return;
        browse.month=month;browse.offset=0;
        return loadLifeMemories(roleId);
      };
      root.querySelectorAll('[data-lm-month]').forEach(btn=>btn.onclick=()=>chooseMonth(btn.dataset.lmMonth));
      root.querySelectorAll('[data-lm-offset]').forEach(btn=>btn.onclick=()=>{
        const offset=Number(btn.dataset.lmOffset);
        if(life.query)life.searchOffset=offset;else life.browse[life.status].offset=offset;
        loadLifeMemories(roleId);
      });
      const moreMonths=root.querySelector('[data-lm-all-months]');
      if(moreMonths)moreMonths.onclick=()=>{
        P().actionSheet('选择月份',life.response.months.map(({month,count,label})=>({
          label:(label||memoryMonthLabel(month))+' · '+memoryNumber.format(count)+' 条',run:()=>chooseMonth(month)
        })));
        document.querySelector('#overlay .sheet-actions').classList.add('life-memory-month-picker');
      };
    }
    root.querySelectorAll('[data-lm-restore]').forEach(btn=>btn.onclick=()=>task(async()=>{
      const res=await P().api('/api/engine/memory',{roleId,action:'restore',id:btn.dataset.lmRestore});
      P().setState(res.state);await refreshMemoryCards(roleId);P().toast('已恢复到当前记忆');
    }));
    const cards=life?life.response?.cards:ui.memCache.get(roleId)?.cards;
    root.querySelectorAll('[data-lm-lock]').forEach(btn=>{
      const id=btn.dataset.lmLock,card=cards?.find(c=>c.id===id);
      const locked=!card?.locked,expectedUpdatedAt=card?.updatedAt;
      btn.onclick=()=>task(async()=>{
        if(!card)throw Error('记忆不存在，请刷新后核对');
        const res=await P().api('/api/engine/memory',{roleId,action:'toggleLock',id,locked,expectedUpdatedAt});
        if(res.card?.id!==id||res.card.locked!==locked)throw Error('记忆锁定状态未更新，请刷新后核对');
        P().setState(res.state);await refreshMemoryCards(roleId);
      });
    });
    root.querySelectorAll('[data-lm-edit]').forEach(btn=>btn.onclick=()=>{
      const cards=life?life.response?.cards:ui.memCache.get(roleId)?.cards;
      const card=cards?.find(c=>c.id===btn.dataset.lmEdit);if(!card)return;
      const types=Object.entries(MEM_TYPE_LABELS).filter(([value])=>value!=='GENERAL'||card.memoryType==='GENERAL').map(([value,label])=>({value,label}));
      P().openModal('编辑记忆',field('记忆内容','content',card.content,'textarea')+select('分类','memoryType',card.memoryType||'FACT',types),async form=>{
        const content=form.elements.content.value.trim();if(!content)throw new Error('记忆内容不能为空');
        const res=await P().api('/api/engine/memory',{roleId,action:'update',id:card.id,content,memoryType:form.elements.memoryType.value,importance:card.importance,locked:card.locked});
        P().setState(res.state);P().closeModal();await refreshMemoryCards(roleId);P().toast('记忆已更新');
      });
    });
    root.querySelectorAll('[data-lm-delete]').forEach(btn=>btn.onclick=()=>P().confirmDialog('删除这条记忆？','删除后 TA 将不再从共同记忆里读取这条记录。',async()=>{
      const res=await P().api('/api/engine/memory',{roleId,action:'delete',id:btn.dataset.lmDelete});
      if(res.deleted!==true)throw Error('记忆未删除，请刷新后核对');
      P().setState(res.state);await refreshMemoryCards(roleId);
    },'删除'));
  }

  function bindRecall(roleId,root,form){
    const input=form.elements.query,output=root.querySelector('[data-recall-results]');
    const draft=()=>{
      // A new object also invalidates a pending request for the exact same text.
      const entry={query:input.value};
      ui.memRecallResults.set(roleId,entry);
      if(output)output.replaceChildren();
      return entry;
    };
    input.oninput=draft;
    form.onsubmit=event=>{
      event.preventDefault();
      task(async()=>{
        const entry=draft(),owner=document.querySelector('#view');
        // The back stack can restore the very same form. Losing the active
        // view id ends this visit even if it is restored before the reply.
        let left=false;
        const observer=window.MutationObserver&&new window.MutationObserver(()=>{left=true;});
        observer?.observe(owner,{attributes:true,attributeFilter:['id']});
        const current=()=>!left&&ui.memRecallResults.get(roleId)===entry
          &&owner===document.querySelector('#view')&&(root===document||!root.hidden)&&root.querySelector('#lm-recall-form')===form
          &&input.value===entry.query;
        try{
          const res=await P().api('/api/engine/memory',{roleId,action:'recall',query:entry.query});
          if(!current())return;
          entry.cards=res.cards;
          if(output)output.innerHTML=recallCards(res.cards);
        }catch(error){if(current())throw error;}
        finally{observer?.disconnect();}
      });
    };
  }
  function bindMemories(roleId,root=document){
    const inline=root!==document;
    const life=inline?lifeMemoryView(roleId):null;
    const chooseTab=tab=>{ui.memTab=tab;P().refresh({resetScroll:true});};
    root.querySelectorAll('[data-mem-tab]').forEach(btn=>btn.onclick=()=>chooseTab(btn.dataset.memTab));
    const manage=root.querySelector('[data-lm-manage]');
    if(manage)manage.onclick=()=>P().actionSheet('记忆管理',[
      {label:'测试回忆',run:()=>chooseTab('recall')},
      {label:'导入与备份',run:()=>chooseTab('migrate')},
      {label:'提炼记忆',run:()=>action('lm-extract',manage,roleId)},
      {label:'整理去重',run:()=>action('lm-consolidate',manage,roleId)}
    ]);
    bindMemoryResults(roleId,root,life);
    const search=root.querySelector('#lm-search-input'),searchForm=root.querySelector('#lm-search-form');
    const searchCards=()=>{
      const query=search.value.trim();
      if(life){
        if(query===life.query)return;
        life.query=query;life.searchOffset=0;
        loadLifeMemories(roleId);
      }else if(query!==ui.memQuery){ui.memQuery=query;updateMemoryResults(roleId);}
    };
    if(searchForm)searchForm.onsubmit=event=>{event.preventDefault();searchCards();};
    if(search)search.onsearch=searchCards;
    if(search&&life)search.oninput=()=>{if(!search.value&&life.query)searchCards();};
    root.querySelectorAll('[data-mem-status]').forEach(btn=>btn.onclick=()=>{
      const status=btn.dataset.memStatus;
      if(life){
        if(status===life.status)return;
        life.status=status;life.searchOffset=0;
        loadLifeMemories(roleId);
      }else if(status!==ui.memStatus){ui.memStatus=status;updateMemoryResults(roleId);}
    });
    const recForm=root.querySelector('#lm-recall-form');
    if(recForm)bindRecall(roleId,root,recForm);
    bindMemoryImport(roleId,root);
  }

  // A sync may replace the entire form while a file is being read or written.
  // Keep the selection in this session, never in the persistent memory data.
  function memoryImport(roleId){
    return ui.importWrites.get(roleId)||(ui.importState?.roleId===roleId?ui.importState:null);
  }
  function bindMemoryImport(roleId,root){
    let fileInput=root.querySelector('#lm-import-file');
    const pick=root.querySelector('[data-engine-action="lm-pick-import"]');
    if(!fileInput||!pick)return;
    // The OS sends a picker result to the input that opened it. A sync can
    // rebuild the form while the chooser is still open. Rebind that same
    // input only within this view and this friend's import panel.
    const view=fileInput.closest('#view');
    const previous=ui.importInputs.get(view);
    if(previous?.dataset.importRole===roleId&&!previous.isConnected){
      fileInput.replaceWith(previous);
      fileInput=previous;
    }
    fileInput.dataset.importRole=roleId;
    if(view)ui.importInputs.set(view,fileInput);
    const currentInput=()=>{
      const input=document.querySelector('#view #lm-import-file');
      return input?.dataset.importRole===roleId&&!input.parentElement.closest('[hidden]')?input:null;
    };
    const form=root.querySelector('#lm-import-exec-form');
    const submit=form?.querySelector('button[type="submit"]');
    const selected=memoryImport(roleId);
    const boxes=form?.querySelectorAll('[name=importScope]')||[];
    // Restore both the choices and the busy state on each redraw.
    if(form&&selected?.preview){
      for(const box of boxes)box.checked=!selected.excluded.has(box.value);
      form.elements.includeArchived.checked=selected.includeArchived;
      form.onchange=({target})=>{
        if(selected!==memoryImport(roleId)||ui.importWrites.has(roleId))return;
        if(target.name==='includeArchived')selected.includeArchived=target.checked;
        if(target.name==='importScope'){
          if(target.checked)selected.excluded.delete(target.value);
          else selected.excluded.add(target.value);
        }
      };
    }
    if(selected?.error){
      const notice=document.createElement('p');
      notice.className='lm-import-error';
      notice.setAttribute('role','alert');
      notice.textContent=selected.error;
      pick.after(notice);
    }
    function lock(writing){
      pick.disabled=true;
      if(submit)submit.disabled=true;
      if(writing)for(const input of form.querySelectorAll('input'))input.disabled=true;
      const button=writing?submit:pick;
      button.setAttribute('aria-busy','true');
      button.textContent=writing?'正在写入记忆库…':'正在解析文件…';
    }
    if(selected?.reading)lock(false);
    else if(submit&&ui.importWrites.has(roleId))lock(true);

    fileInput.onchange=async()=>{
      if(pick.disabled||fileInput!==currentInput()||ui.importWrites.has(roleId))return;
      const file=fileInput.files?.[0];fileInput.value='';if(!file)return;
      // Cancelling the picker leaves the existing selection intact. A new file
      // replaces it before validation, even if the new file cannot be parsed.
      const selection={roleId,reading:true};
      ui.importState=selection;
      if(form){
        const title=form.previousElementSibling;
        if(title?.matches('.section-title'))title.remove();
        form.remove();
      }
      root.querySelector('.lm-import-error')?.remove();
      lock(false);
      const format=file.name.toLowerCase().endsWith('.csv')?'csv':'json';
      try{
        if(file.size>128*1024*1024)throw new Error('导入文件不能超过 128 MB');
        const res=await P().apiRaw('/api/engine/memory/import?mode=preview&format='+format,file,'application/octet-stream');
        Object.assign(selection,{file,fileName:file.name,format,preview:res.preview,excluded:new Set(),includeArchived:false});
      }catch(error){selection.error=error.message||'文件读取失败，请重新选择';}
      selection.reading=false;
      if(ui.importState!==selection||!currentInput())return;
      P().refresh();
      if(selection.error)document.querySelector('#view .lm-import-error')?.scrollIntoView({block:'center',inline:'nearest',behavior:'instant'});
    };
    if(form)form.onsubmit=event=>{event.preventDefault();task(async()=>{
      if(fileInput!==currentInput()||!form.isConnected||!submit||submit.disabled||ui.importWrites.has(roleId))return;
      if(selected!==memoryImport(roleId)||!selected?.file||!selected.preview)throw new Error('请先选择导入文件');
      const groups=selected.preview.groups||[];
      const scopes=new Set([...boxes].filter(box=>box.checked).map(box=>box.value));
      if(!scopes.size&&groups.length)throw new Error('请至少勾选一个分组');
      const qs=new URLSearchParams({mode:'execute',format:selected.format,roleId,includeArchived:form.elements.includeArchived.checked?'1':'0'});
      let body=selected.file;
      if(scopes.size<groups.length){
        qs.set('scopes','mask');
        body=new Blob([groups.map(g=>scopes.has(g.scopeKey)?'1':'0').join(''),'\n',body]);
      }
      ui.importWrites.set(roleId,selected);
      lock(true);
      let res;
      try{
        res=await P().apiRaw('/api/engine/memory/import?'+qs,body,'application/octet-stream');
      }catch(error){
        if(ui.importWrites.get(roleId)!==selected)return;
        ui.importWrites.delete(roleId);
        if(currentInput()){P().refresh();throw error;}
        return;
      }
      if(ui.importWrites.get(roleId)!==selected)return;
      ui.importWrites.delete(roleId);
      if(ui.importState===selected)ui.importState=null;
      P().setState(res.state);
      ui.memCache.delete(roleId);
      const life=ui.lifeMemoryViews.get(roleId);
      if(life){life.response=null;life.request=null;}
      if(!currentInput())return;
      ui.memTab='cards';
      P().refresh();
      P().toast('已成功导入 '+res.result.importedCount+' 条记忆'+(res.result.skippedDuplicateCount?'（跳过重复 '+res.result.skippedDuplicateCount+' 条）':''));
    });};
  }

  function addRoleStickers(roleId) {
    const role=state().roles.find(item=>item.id===roleId),stickers=state().stickers;
    P().openPage('我的表情包库',stickers.length?`<div class="engine-sticker-picker">${stickers.map((sticker,index)=>{
      const added=role.stickers.some(item=>item.image===sticker.image),name=sticker.name||'表情 '+(index+1);
      return `<label class="engine-sticker-choice${added?' is-added':''}"><input type="checkbox" name="stickerIds" value="${esc(sticker.id)}" ${added?'disabled':''}><span class="engine-sticker-thumb"><img src="${esc(sticker.image)}" alt="${esc(name)}"><span class="engine-sticker-check" aria-hidden="true">${P().icons.check}</span>${added?'<span class="engine-sticker-added">已添加</span>':''}</span><span class="engine-sticker-name">${esc(name)}</span></label>`;
    }).join('')}</div>`:note('表情包库还是空的，先去添加表情。'),stickers.length?async form=>{
      const stickerIds=new FormData(form).getAll('stickerIds');
      await P().act('role.stickers.add',{roleId,stickerIds});
      if(form.isConnected){P().closePage();P().refresh();}
    }:null,'添加');
    const form=document.querySelector('#overlay .modal-form'),submit=form.querySelector('[type=submit]');
    if(submit){
      const update=()=>{const count=form.querySelectorAll('[name=stickerIds]:checked').length;submit.disabled=!count;submit.textContent=count?'添加 ('+count+')':'添加';};
      form.addEventListener('change',update);update();
    }else{
      const control=document.createElement('button');control.type='button';control.className='secondary-btn block-btn';control.textContent='添加表情';
      control.onclick=()=>{P().closePage();P().showView('stickers');};form.querySelector('.modal-body').append(control);
    }
  }
  async function action(action,control,arg) {
    if(action==='usage'){await window.PipiUsage.open();return;}
    const routes={models:'providers',functions:'engine-functions'};
    if(routes[action]){openSettings(routes[action]);return;}
    if(action==='moments-settings'){window.PipiFeatures?.manageMoments?.();return;}
    if(action==='timezone'){pickTimezone();return;}
    if(action==='module-choice'){
      const form=control.form,id=form.dataset.module;
      const setting=ui.config.modules.find(item=>item.id===id).settings.find(item=>item.key===control.dataset.setting);
      const input=form.elements[setting.key],options=moduleChoices(id,setting);
      const display=control.querySelector('.cell-value');
      window.PipiModels.singleChoiceSheet(control.querySelector('.cell-title').textContent,options,input.value,value=>{
        input.value=value;
        display.textContent=options.find(option=>option.value===value).label;
        form.querySelectorAll(`[data-setting-mode="${setting.key}"]`).forEach(field=>{field.hidden=field.dataset.settingValue!==value;});
      },{selectImmediately:true});
      return;
    }
    if(action==='module'){P().showView('engine-module',control.dataset.module);return;}
    if(action==='add-source'||action==='edit-source'){editSource(control.dataset.source);return;}
    if(action==='manual-model'||action==='edit-model'){editModel(control.dataset.model);return;}
    if(action==='extract-memory'||action==='lm-extract'){
      const roleId=control.dataset.roleId||arg;if(!roleId)return;
      control.disabled=true;try{const res=await P().api('/api/engine/memory/extract',{roleId});P().setState(res.state);await load();await refreshMemoryCards(roleId);P().toast(res.added?.length?`已提炼 ${res.added.length} 条新记忆`:'暂未发现新的重要记忆');}finally{control.disabled=false;}return;
    }
    if(action==='lm-consolidate'){
      const roleId=control.dataset.roleId||arg;if(!roleId)return;
      const res=await P().api('/api/engine/memory',{roleId,action:'consolidate'});P().setState(res.state);await refreshMemoryCards(roleId);
      const decayOn=state()?.settings?.modules?.memory?.enableDecay!==false;
      P().toast(res.archivedCount?(decayOn?`已合并整理 ${res.archivedCount} 条重复或久未提及的小事`:`已合并去重 ${res.archivedCount} 条重复记忆`):'当前记忆库已经很整洁了');return;
    }
    if(action==='lm-add-memory'){
      const roleId=control.dataset.roleId||arg;if(!roleId)return;
      const requestId=crypto.randomUUID();
      P().openModal('添加记忆',field('记忆内容','content','','textarea','例如：我只喝热拿铁，而且对花生过敏。')+select('分类','memoryType','FACT',[{value:'FACT',label:'个人事实'},{value:'PREFERENCE',label:'喜好忌口'},{value:'EVENT',label:'重要经历'},{value:'RELATIONSHIP',label:'关系点滴'},{value:'PLAN',label:'约定计划'}]),async form=>{
        const content=form.elements.content.value.trim();if(!content)throw new Error('请填写要记住的内容');
        const res=await P().api('/api/engine/memory',{roleId,action:'add',requestId,content,memoryType:form.elements.memoryType.value,importance:0.85,locked:true});
        if(!res.card)throw Error('这条记忆已删除，请刷新后核对');
        P().setState(res.state);P().closeModal();await refreshMemoryCards(roleId);P().toast(res.card.locked?'已保存并锁定记忆':'记忆已保存');
      });return;
    }
    if(action==='lm-pick-import'){control.parentElement.querySelector('#lm-import-file')?.click();return;}
    if(action==='lm-export-json'){
      const roleId=control.dataset.roleId;if(!roleId)return;
      const resp=await window.PipiNetwork.request('/api/engine/memory/export?roleId='+encodeURIComponent(roleId),{credentials:'same-origin',responseType:'blob'});
      if(!resp.ok)throw new Error('导出失败');
      const blob=await resp.blob(),url=URL.createObjectURL(blob),a=document.createElement('a');
      a.href=url;a.download=`memory-export-${roleId.slice(0,8)}.json`;document.body.append(a);a.click();a.remove();
      const count=resp.headers?.get?.('X-Pipi-Memory-Count');
      setTimeout(()=>URL.revokeObjectURL(url),1000);P().toast(count?'已开始下载 '+count+' 条记忆':'记忆备份已开始下载');return;
    }
    if(action==='add-role-sticker')addRoleStickers(arg);
  }
  async function pickTimezone() {
    const timezone=ui.config?.timezone||state()?.settings?.timezone||defaultTimezone;
    const choices=timezones.some(item=>item.value===timezone)?timezones:[...timezones,{value:timezone,label:timezoneLabel(timezone)}];
    P().actionSheet('选择时区',choices.map(item=>({label:item.label,icon:item.value===timezone?P().icons.check:'',run:async()=>{if(item.value===timezone)return;const result=await P().api('/api/engine/timezone',{timezone:item.value});P().setState(result.state);if(ui.config)ui.config.timezone=item.value;P().refresh();}})));
    const sheet=document.querySelector('#overlay > .sheet-actions');sheet.classList.add('engine-timezone-sheet');sheet.setAttribute('aria-label','选择时区');
    const list=document.createElement('div');list.className='engine-timezone-options';
    sheet.querySelectorAll('[data-sheet]').forEach((button,index)=>{button.setAttribute('aria-pressed',String(choices[index].value===timezone));list.append(button);});
    sheet.querySelector('.sheet-caption').after(list);
  }
  function serviceReady(kind) {
    const settings=state()?.settings?.ai;
    if(kind==='chat')return globalThis.window?.PipiChatReadiness?.status?.(settings)?.ready===true;
    if(kind==='voiceUnderstanding'&&window.PipiChatReadiness?.voiceModelId)return Boolean(window.PipiChatReadiness.voiceModelId(settings));
    const model=settings?.models.find(item=>item.id===settings.assign[kind]);
    if(!model?.model||model.enabled===false)return false;
    const source=settings.sources.find(item=>item.id===model.sourceId);
    return Boolean(source?.baseUrl&&source.keySet);
  }
  let feedWanted=false,feedGeneration=0,reconnectTimer=null,reconnectAttempt=0,syncRun=null,pendingWatch=null;
  const roleProgress=new Map();
  function setReconnecting(value){
    if(Boolean(ui.reconnecting)===value)return;
    ui.reconnecting=value;
    P()?.paintConnectionMode?.();
  }
  function sync({fresh=false,suppressFailure=false}={}) {
    if(syncRun&&!fresh)return syncRun.promise;
    if(fresh)window.PipiNetwork?.abortSync();
    const run=syncRun={generation:feedGeneration};ui.syncing=true;
    const current=()=>feedWanted&&syncRun===run&&feedGeneration===run.generation;
    run.promise=(async()=>{
      let lastError=null;
      try{
        do{
          ui.resync=false;const snapshot=P().getState();if(!current()||!snapshot)return;
          const client=window.PipiStateSync?.client;
          const reqOpts={...(suppressFailure?{suppressFailure:true}:{}),...(fresh?{wakeSync:true}:{})};
          const result=await(fresh&&client?client.resume(snapshot.revision,reqOpts):P().api('/api/state?since='+snapshot.revision,undefined,'GET',false,reqOpts));fresh=false;
          if(!current())return;
          if(result.state||!result.unchanged)P().receiveState(result.state||result);
          watchPending();
        }while(ui.resync);
        ui.syncFailed=false;setReconnecting(false);
      }catch(error){
        lastError=error;
        if(current()){ui.syncFailed=true;if(error.status!==401&&error.name!=='AbortError'&&!error.stale)console.debug('实时状态更新失败，将通过定时刷新重试');}
      }
      finally{if(syncRun===run){syncRun=null;ui.syncing=false;window.PipiPageState?.setFeedHealthy(connectionHealthy());}}
      if(suppressFailure&&lastError)throw lastError;
    })();
    return run.promise;
  }
  function connectionHealthy(){return Boolean(ui.connected&&ui.events?.readyState===1&&!ui.syncFailed&&Date.now()-ui.lastEventAt<=25000);}
  function stopPendingWatch(){clearTimeout(pendingWatch?.timer);pendingWatch=null;}
  function watchPending(){
    const view=document.querySelector('#view'),snapshot=P()?.getState();
    const roleId=view?.dataset.route==='chat'?view.dataset.chatRole:null;
    const active=!document.hidden&&!P().isReadOnly?.();
    const message=roleId&&active&&snapshot?.messages.find(item=>item.roleId===roleId&&item.sender==='user'&&item.status==='pending');
    const progress=roleId&&active?roleProgress.get(roleId):null;
    const watchKey=message?'msg:'+message.id:progress?.phase?'phase:'+progress.phase+':'+(progress.startedAt||0):'';
    if(!feedWanted||!watchKey){stopPendingWatch();return;}
    if(pendingWatch?.roleId===roleId&&pendingWatch.watchKey===watchKey)return;
    stopPendingWatch();
    const maxWatchMs=progress?.phase==='media'?150000:90000;
    const watch=pendingWatch={roleId,watchKey,startedAt:Date.now(),timer:null};
    const tick=async()=>{
      if(pendingWatch!==watch)return;
      watch.timer=null;watchPending();
      if(pendingWatch!==watch||Date.now()-watch.startedAt>=maxWatchMs)return;
      const silence=Date.now()-Math.max(watch.startedAt,ui.lastEventAt);
      if(silence>=3000)await sync();
      if(pendingWatch===watch)watch.timer=setTimeout(tick,Math.min(Math.max(2500,3000-(Date.now()-ui.lastEventAt)),Math.max(0,maxWatchMs-(Date.now()-watch.startedAt))));
    };
    watch.timer=setTimeout(tick,3000);
  }
  let probeEnabled=false,watchdog=null,silenceTimer=null,probe=null,probeNumber=0,limitedUntil=0;
  function configureFeed(enabled){probeEnabled=enabled&&!!window.PipiNetwork?.openStream;}
  function stopWatchdog(){
    clearTimeout(watchdog);clearTimeout(silenceTimer);
    watchdog=silenceTimer=null;
    if(probe){clearTimeout(probe.timer);probe.controller.abort();probe=null;}
  }
  function foreground(events){
    return events&&events===ui.events&&feedWanted&&!document.hidden&&!P().isReadOnly?.()&&reconnectTimer===null;
  }
  function armWatchdog(events){
    if(!probeEnabled||!foreground(events))return;
    clearTimeout(watchdog);clearTimeout(silenceTimer);
    silenceTimer=setTimeout(()=>{if(foreground(events))probeFeed();},25000);
    watchdog=setTimeout(()=>{if(foreground(events))replaceDeadFeed(events);},45000);
  }
  function feedVisibility(){
    if(!document.hidden&&following){
      if(peerChannel&&Date.now()-lastPeerAt>12000){
        try{peerChannel.postMessage('ping-peer');}catch{}
        followPeer(3000);
      }else followPeer();
    }
    if(document.hidden)stopWatchdog();
    else if(watchdog===null)armWatchdog(ui.events);
  }
  function disconnected(){
    ui.connected=false;setReconnecting(true);ui.typing.clear();roleProgress.clear();
    window.PipiPageState?.setFeedHealthy(false);window.WaterdropChat?.setConnected(false);
    P().updateTyping(undefined,false,null);
  }
  function replaceDeadFeed(events){
    if(!foreground(events))return;
    stopWatchdog();disconnected();
    if(limitedUntil>Date.now()){reconnect(events);return;}
    events.close();ui.events=null;ui.started=false;ui.lastEventAt=0;
    // A concurrent wake sync belongs to the session, not to this socket.
    connectFeed();
  }
  async function probeFeed(){
    const events=ui.events;
    if(!probeEnabled||!foreground(events)||probe)return;
    if(limitedUntil>Date.now()){
      clearTimeout(silenceTimer);
      silenceTimer=setTimeout(()=>{if(foreground(events))probeFeed();},limitedUntil-Date.now());
      return;
    }
    // No first revision yet. Give a new stream time to supply its ID.
    const check=probe={id:String(++probeNumber),controller:new AbortController(),timer:null};
    const current=()=>probe===check&&foreground(events);
    const expired=()=>{if(current())replaceDeadFeed(events);};
    if(!events.connId){check.timer=setTimeout(expired,4000);return;}
    try{
      const url='/api/sse/ping?conn_id='+encodeURIComponent(events.connId)+'&probe_id='+check.id;
      const result=await P().api(url,undefined,'GET',true,{signal:check.controller.signal,suppressFailure:true});
      // A pong can arrive on the SSE connection before the HTTP reply.
      if(!current())return;
      if(!result.alive){replaceDeadFeed(events);return;}
      check.timer=setTimeout(expired,3000);
    }catch(error){
      if(!current())return;
      probe=null;
      if(error.status===429){
        limitedUntil=Date.now()+(error.retryAfter||1)*1000;
        void probeFeed();
      }else if(error.status!==401&&!error.stale&&error.name!=='AbortError')replaceDeadFeed(events);
    }
  }
  function recoverStaleFeed(){
    if(probeEnabled){
      if(!foreground(ui.events)||Date.now()-ui.lastEventAt<=25000||probe)return false;
      void probeFeed();return true;
    }
    if(!feedWanted||document.hidden||!P()?.getState()||P().isReadOnly?.()||ui.events?.readyState!==1||Date.now()-ui.lastEventAt<=25000)return false;
    const events=ui.events;ui.events=null;feedGeneration++;syncRun=null;ui.syncing=false;ui.resync=false;
    events.close();ui.started=false;ui.connected=false;setReconnecting(true);ui.lastEventAt=0;ui.typing.clear();roleProgress.clear();P().updateTyping(undefined,false,null);
    window.PipiPageState?.setFeedHealthy(false);window.WaterdropChat?.setConnected(false);connectFeed();return true;
  }
  function updateSnapshot(data){
    const progress=roleProgress.get(data.roleId);
    if(!progress||progress.run_id!==data.run_id)return;
    const previous=progress.snapshot;
    if(previous?.version>=data.version)return;
    if(data.status!=='generating'){
      setChatProgress({...progress,snapshot:null});
      return;
    }
    if(data.from!==0&&data.from!==previous?.offset){P().syncChatProgress?.();return;}
    const content=(data.from?previous.content:'')+data.delta;
    if(content.length!==data.offset){P().syncChatProgress?.();return;}
    setChatProgress({...progress,snapshot:{...data,content}});
  }
  function setChatProgress(progress){
    const {roleId,typing,slow}=progress;
    const prev=roleProgress.get(roleId);
    if(prev?.run_id&&prev.run_id===progress.run_id&&prev.snapshot&&progress.snapshot!==null&&
       (!progress.snapshot||prev.snapshot.version>progress.snapshot.version))progress={...progress,snapshot:prev.snapshot};
    if(progress?.phase)roleProgress.set(roleId,progress);else roleProgress.delete(roleId);
    if(typing)ui.typing.add(roleId);else ui.typing.delete(roleId);
    P().updateTyping(roleId,slow,progress);
    if(prev?.phase==='media'&&!progress?.phase){if(syncRun)ui.resync=true;else sync();}
    watchPending();
  }
  function reconnect(events) {
    if(!feedWanted||ui.events!==events||reconnectTimer!==null)return;
    ui.started=false;const generation=feedGeneration;
    stopWatchdog();
    const base=[1000,2000,4000,8000,16000,30000][Math.min(reconnectAttempt++,5)];
    const delay=Math.max(limitedUntil-Date.now(),Math.min(30000,Math.round(base*(.75+.5*Math.random()))));
    reconnectTimer=setTimeout(()=>{
      reconnectTimer=null;
      if(!feedWanted||generation!==feedGeneration||ui.events!==events)return;
      ui.events=null;if(!P()?.getState()||P().isReadOnly?.())return;connectFeed();
    },delay);
    events.close();
  }
  // A second tab can replace the first. The old tab follows revisions until
  // its peer disappears. Only the eight-device limit requires user action.
  let kicked=false,peerChannel=null,peerTimer=null,following=false,peerRead=null,peerProgress=null,lastPeerAt=0;
  function leavePeer(){
    clearTimeout(peerTimer);clearTimeout(peerRead);clearTimeout(peerProgress);
    peerRead=peerProgress=null;following=false;lastPeerAt=0;peerChannel?.close();peerChannel=null;
  }
  function followPeer(timeoutMs=48000){
    following=true;clearTimeout(peerTimer);
    peerTimer=setTimeout(()=>{
      if(!following||!feedWanted||kicked||document.hidden)return;
      following=false;ui.started=false;connectFeed();
    },timeoutMs);
  }
  function handleLimit(){
    kicked=true;pause();P()?.paintConnectionMode?.();
  }
  function rejoin(){
    kicked=false;P()?.paintConnectionMode?.();start();
  }
  function linkTabs(deviceId){
    if(!deviceId||!window.BroadcastChannel||peerChannel)return;
    peerChannel=new window.BroadcastChannel('pipi-feed-'+deviceId);
    peerChannel.onmessage=({data})=>{
      if(data==='ping-peer'){
        if(!following&&ui.events&&ui.events.readyState===1&&feedWanted&&!kicked){try{peerChannel?.postMessage('pong-peer');}catch{}}
        return;
      }
      if(!following||!feedWanted)return;
      lastPeerAt=Date.now();
      if(data==='kicked'){handleLimit();return;}
      if(data==='left'){following=false;ui.started=false;connectFeed();return;}
      followPeer();
      if(data==='pong-peer')return;
      // Send only invalidations across tabs. Coalesce bursts on followers
      // so each streamed token does not cause another authenticated read.
      if(data==='revision'&&!peerRead)peerRead=setTimeout(()=>{
        peerRead=null;
        if(!following||!feedWanted)return;
        if(syncRun)ui.resync=true;else sync();
      },300);
      if((data==='typing'||data==='chat_snapshot')&&!peerProgress&&!document.hidden)peerProgress=setTimeout(()=>{
        peerProgress=null;
        if(following&&feedWanted&&!document.hidden)P().syncChatProgress?.();
      },750);
    };
  }
  function connectFeed() {
    if(kicked||following||!feedWanted||ui.events||!P()?.getState()||P().isReadOnly?.())return;
    ui.started=true;
    if(!probeEnabled&&!window.EventSource)return;
    const deviceId=window.PipiChatNotice?.deviceId?.();
    linkTabs(deviceId);
    const device=deviceId?'&device_id='+encodeURIComponent(deviceId)+'&updates=1':'';
    const events=ui.events=probeEnabled?window.PipiNetwork.openStream('/api/sse?role=ui'+device):new EventSource('/api/events?role=ui'+device);
    if(probeEnabled){
      ui.lastEventAt=Date.now();
      armWatchdog(events);
    }
    const current=()=>ui.events===events&&feedWanted&&events.readyState!==2;
    const packet=()=>{
      if(!current())return;
      ui.lastEventAt=Date.now();armWatchdog(events);
      window.PipiPageState?.setFeedHealthy(connectionHealthy());
    };
    events.addEventListener('kicked',()=>{
      if(!current())return;
      peerChannel?.postMessage('kicked');handleLimit();
    });
    events.addEventListener('replaced',()=>{
      if(!current())return;
      stopWatchdog();events.close();ui.events=null;ui.connected=false;
      setReconnecting(false);lastPeerAt=Date.now();followPeer();
    });
    events.addEventListener('chat_snapshot',event=>{
      if(!current())return;
      packet();updateSnapshot(JSON.parse(event.data));
    });
    for(const type of ['ping','heartbeat','revision','typing','chat_snapshot'])events.addEventListener(type,()=>{
      if(current())peerChannel?.postMessage(type);
    });
    events.addEventListener('packet',packet);
    events.addEventListener('ping',packet);
    events.addEventListener('pong',event=>{
      if(!current()||!probe)return;
      const data=JSON.parse(event.data);
      if(data.conn_id!==events.connId||data.probe_id!==probe.id)return;
      clearTimeout(probe.timer);probe=null;
    });
    events.addEventListener('open',()=>{if(!current())return;reconnectAttempt=0;ui.connected=true;setReconnecting(false);ui.lastEventAt=Date.now();ui.typing.clear();roleProgress.clear();window.PipiPageState?.setFeedHealthy(true);window.WaterdropChat?.setConnected(true);P().updateTyping();P().syncChatProgress?.();if(!probeEnabled)sync();});
    events.addEventListener('error',()=>{
      if(ui.events!==events||!feedWanted)return;
      disconnected();
      if(events.status===401){
        stopWatchdog();events.close();ui.events=null;ui.started=false;
        const generation=feedGeneration;
        const check=sync({fresh:true});
        Promise.resolve(check).finally(()=>{
          if(feedWanted&&generation===feedGeneration&&!kicked&&!ui.events&&P()?.getState()&&!P().isReadOnly?.()&&reconnectTimer===null){
            reconnectAttempt=Math.max(reconnectAttempt,1);
            const delay=Math.min(30000,2000);
            reconnectTimer=setTimeout(()=>{
              reconnectTimer=null;
              if(!feedWanted||generation!==feedGeneration||ui.events||!P()?.getState()||P().isReadOnly?.())return;
              connectFeed();
            },delay);
          }
        });
        return;
      }
      if(events.retryAfter)limitedUntil=Date.now()+events.retryAfter*1000;
      if(events.readyState===2)reconnect(events);
    });
    events.addEventListener('heartbeat',()=>{if(current()){ui.lastEventAt=Date.now();window.PipiPageState?.setFeedHealthy(connectionHealthy());}});
    events.addEventListener('revision',event=>{
      if(!current())return;
      ui.lastEventAt=Date.now();const data=JSON.parse(event.data);
      if(data.conn_id){
        events.connId=data.conn_id;
        if(probe){clearTimeout(probe.timer);probe.controller.abort();probe=null;}
      }
      // A matching cursor proves boot already includes the first revision.
      // Comparing revision alone would miss a restart with a different epoch.
      const initialMismatch=data.conn_id&&probeEnabled&&(!data.cursor||data.cursor!==window.PipiStateSync?.client?.headers()?.['X-Pipi-Sync-Cursor']);
      const client=window.PipiStateSync?.client;
      if(data.sync&&client?.acceptStream){
        const recover=()=>{if(current()){if(syncRun)ui.resync=true;else sync();}};
        client.acceptStream(data.sync).then(next=>{
          if(!current())return;
          if(!next){recover();return;}
          if(next.revision>state().revision)P().receiveState(next);
          watchPending();
        },recover);
        return;
      }
      if(initialMismatch||data.revision>state().revision){if(syncRun)ui.resync=true;else sync();}
    });
    events.addEventListener('typing',event=>{if(!current())return;ui.lastEventAt=Date.now();setChatProgress(JSON.parse(event.data));});
  }
  function start() {
    if(kicked)return;
    if(ui.started){recoverStaleFeed();watchPending();return;}
    if(reconnectTimer!==null||!P()?.getState()||P().isReadOnly?.())return;
    feedWanted=true;const generation=++feedGeneration;
    task(async()=>{const config=await load();if(!feedWanted||generation!==feedGeneration)return;if(ui.config===config&&!config.timezone){const result=await P().api('/api/engine/timezone',{timezone:defaultTimezone});if(feedWanted&&generation===feedGeneration&&ui.config===config){P().setState(result.state);config.timezone=defaultTimezone;}}});
    connectFeed();watchPending();
  }
  function pause(){
    if(ui.events&&!kicked)peerChannel?.postMessage('left');
    leavePeer();stopWatchdog();feedWanted=false;setReconnecting(false);feedGeneration++;stopPendingWatch();clearTimeout(reconnectTimer);reconnectTimer=null;reconnectAttempt=0;syncRun=null;ui.syncing=false;ui.resync=false;ui.events?.close();ui.events=null;ui.connected=false;ui.lastEventAt=0;ui.started=false;ui.typing.clear();roleProgress.clear();P()?.updateTyping(undefined,false,null);window.PipiPageState?.setFeedHealthy(false);window.WaterdropChat?.setConnected(false);}
  function stop() {pause();kicked=false;limitedUntil=0;window.PipiEngine?.clearListCache?.();ui.syncFailed=false;ui.config=null;ui.configRevision=null;ui.readOnEntry=false;ui.loading=null;ui.typing.clear();P()?.updateTyping(undefined,false,null);window.PipiReminders?.reset();ui.memCache.clear();ui.memLoading.clear();ui.memExpanded.clear();ui.memRecallResults.clear();ui.lifeMemoryViews.clear();ui.lifeStickerEditing.clear();ui.memQuery='';ui.importState=null;ui.importWrites.clear();ui.importInputs=new WeakMap();ui.activity.clear();ui.moduleDrafts={};window.PipiUsage?.reset();window.PipiSchedule?.reset();window.PipiModels?.reset();}
  let activityStamp=0;
  function reportActivity(roleId,active){
    if(P().isReadOnly?.())return;
    const now=Date.now(),last=ui.activity.get(roleId);
    if(active&&last!==undefined&&now-last<750)return;
    if(active)ui.activity.set(roleId,now);else resetActivity(roleId);
    activityStamp=Math.max(now,activityStamp+1);
    const waitingId=roleProgress.get(roleId)?.waitingId??null;
    P().api('/api/engine/typing',{roleId,active,stamp:activityStamp,waitingId}).catch(error=>{if(error.status!==401)console.debug('输入状态上报失败');});
  }
  function activity(roleId){reportActivity(roleId,true);}
  function resetActivity(roleId){ui.activity.delete(roleId);}
  function stopActivity(roleId){reportActivity(roleId,false);}
  window.PipiEngine={hasModuleDraft,discardModuleDraft,deviceLimit:()=>kicked,rejoin,voiceList,modelMetadata,clearMetadata,clearListCache,render,bind,openSettings,pickTimezone,timezoneLabel:value=>timezoneLabel(value||defaultTimezone),renderRoleLibrary,bindRoleLibrary,renderRoleReferences,bindReferences,start,stop,pause,configureFeed,probeFeed,feedVisibility,connectionHealthy,recoverStaleFeed,syncState:sync,watchPending,reconnecting:()=>Boolean(ui.reconnecting),sseReadyState:()=>[0,1,2].includes(ui.events?.readyState)?ui.events.readyState:null,synced:()=>{ui.syncFailed=false;},activity,resetActivity,stopActivity,saveModels:saveAI,acceptConfig,newModel,editModel,setChatProgress,isWaiting:(roleId,id)=>{const p=roleProgress.get(roleId);return Boolean(p?.waitingId||p?.queuedMessageIds?.includes(id));},isTyping:roleId=>ui.typing.has(roleId),serviceReady,refreshConfig:load,invalidateJobs:roleId=>window.PipiReminders.invalidate(roleId)};
})();
