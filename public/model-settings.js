// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
(() => {
  const P=()=>window.Pipi, E=()=>window.PipiEngine;
  const esc=value=>P().esc(value);
  let config,category='chat';
  const testing=new Set();
  const ai=()=>config.ai;
  const chatStatus=()=>globalThis.window?.PipiChatReadiness?.status?.(ai())||{ready:false,hint:'暂时无法确认聊天模型，请稍后重试。'};
  function finishChatSelection(id){
    const status=chatStatus();
    if(!status.ready){P().toast(status.hint);return;}
    if(id!==status.model.id){P().toast('主模型已在别处更改，请重新确认。');return;}
    P().toast('已设为聊天主模型，现在可以去聊天啦');
    P().finishChatModelGuide?.();
  }
  const categories=[
    {id:'chat',label:'对话',use:'对话模型'},
    {id:'tts',label:'发语音',use:'发语音模型'},
    {id:'image',label:'生图',use:'生图模型'},
    {id:'stt',label:'语音转文字',use:'语音转文字模型'},
    {id:'embedding',label:'嵌入',use:'嵌入模型'},
    {id:'rerank',label:'重排序',use:'重排序模型'}
  ];
  const paths={site:'<rect x="6" y="2" width="12" height="20" rx="3"/><path d="M10 5h4M11 18h2"/>',connection:'<path d="m10 13 4-4M8 15l-1 1a3.5 3.5 0 0 1-5-5l4-4a3.5 3.5 0 0 1 5 0M13 17a3.5 3.5 0 0 0 5 0l4-4a3.5 3.5 0 0 0-5-5l-1 1"/>'};
  Object.assign(paths,{plug:'<g transform="rotate(45 12 12)" fill="currentColor" stroke="none"><path d="M11 1h2v3h3v3a4 4 0 0 1-8 0V4h3V1ZM8 18a4 4 0 0 1 8 0v2h-3v3h-2v-3H8v-2Z"/><path d="M9 10h2v3H9zm4 0h2v3h-2z"/></g>',settings:'<path d="m10 3-.6 2.3-2 .9-2.1-.7-2 3.4L5 10.5v3l-1.7 1.6 2 3.4 2.1-.7 2 .9L10 21h4l.6-2.3 2-.9 2.1.7 2-3.4-1.7-1.6v-3l1.7-1.6-2-3.4-2.1.7-2-.9L14 3Z"/><circle cx="12" cy="12" r="3"/>'});
  const icon=name=>`<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${paths[name]}</svg>`;
  const MP=()=>globalThis.window?.PipiModelProtocols;
  const protocolLabels={
    'openai-compatible':'OpenAI 兼容',
    'anthropic-native':'Anthropic 原生 (Claude)',
    'gemini-native':'Google Gemini 原生',
    'openai-responses':'OpenAI Responses'
  };
  const templateMeta={
    compatible:{icon:'connection',desc:'自定义服务（支持多协议与中转站）',alias:'custom openai 兼容 中转'},
    pipi:{icon:'site',desc:'官方内置站点',alias:'pipi 屁屁'},
    choupi:{icon:'site',desc:'一站式对话·生图·BreezeBlue 语音',alias:'choupi 屁屁云站'},
    deepseek:{wordmark:'DS',tint:'#e9f0ff',ink:'#2e66f6',desc:'官方对话模型',alias:'deepseek 深度求索'},
    openai:{wordmark:'AI',tint:'#eef1f5',ink:'#242933',desc:'官方服务（支持兼容 / Responses）',alias:'openai gpt chatgpt'},
    gemini:{wordmark:'Ge',tint:'#edf0ff',ink:'#4e63f6',desc:'Google OpenAI 兼容入口',alias:'google gemini 兼容'},
    groq:{wordmark:'Gq',tint:'#fff0ea',ink:'#d9532f',desc:'高速对话与 Whisper 语音转写',alias:'groq whisper'},
    'gemini-native':{wordmark:'Ge',tint:'#e6f0ff',ink:'#1a73e8',desc:'Google Gemini 原生协议（对话·生图）',alias:'google gemini 原生 native'},
    qwen:{wordmark:'千问',tint:'#f1ecff',ink:'#6847eb',desc:'阿里云百炼',alias:'qwen dashscope 阿里云 通义千问'},
    wanx:{wordmark:'万相',tint:'#f3ecff',ink:'#6b46e5',desc:'阿里云通义万相异步生图',alias:'wanx 万相 阿里云 生图'},
    silicon:{wordmark:'硅基',tint:'#eeebff',ink:'#5b44e0',desc:'模型服务平台',alias:'siliconflow 硅基流动'},
    anthropic:{wordmark:'Cl',tint:'#fdf0e6',ink:'#b85a26',desc:'Anthropic 原生协议 (Claude)',alias:'anthropic claude'},
    ark:{wordmark:'火山',tint:'#eaf3ff',ink:'#2468f2',desc:'字节火山方舟（豆包）',alias:'volcengine ark 豆包 火山方舟'},
    glm:{wordmark:'智谱',tint:'#ebf2ff',ink:'#3358e0',desc:'智谱开放平台 GLM',alias:'zhipu glm 智谱'},
    moonshot:{wordmark:'Kimi',tint:'#eef0f6',ink:'#222938',desc:'月之暗面 Kimi',alias:'moonshot kimi 月之暗面'},
    minimax:{wordmark:'MM',tint:'#ffefe9',ink:'#e35634',desc:'对话与原生语音合成',alias:'minimax 海螺'},
    openrouter:{wordmark:'OR',tint:'#eff0ff',ink:'#5046e5',desc:'多厂商聚合（支持聊天出图）',alias:'openrouter'},
    gitee:{wordmark:'模力',tint:'#ffecec',ink:'#c71d23',desc:'Gitee AI 模力方舟',alias:'gitee 模力方舟'},
    ollama:{wordmark:'OL',tint:'#eef1f4',ink:'#263238',desc:'本机免密钥模型服务',alias:'ollama local 本地'},
    mimo:{wordmark:'MiMo',tint:'#fff1e6',ink:'#e56b1f',desc:'小米官方语音识别',alias:'mimo 小米'},
    breezeblue:{wordmark:'BB',tint:'#e8f5ff',ink:'#1b84e0',desc:'原生语音合成（默认 breeze-tts-2）',alias:'breezeblue'},
    'fish-audio':{wordmark:'Fish',tint:'#e7f6fa',ink:'#0e7490',desc:'Fish Audio 语音合成',alias:'fish audio 语音'},
    'volcengine-tts':{wordmark:'豆包',tint:'#eaf3ff',ink:'#1d64e8',desc:'火山引擎 TTS（需在额外参数填 app.appid）',alias:'volcengine 火山 豆包 tts 语音'},
    'gpt-sovits':{wordmark:'GS',tint:'#edf7ee',ink:'#2b7a3d',desc:'本机或自建 GPT-SoVITS 语音（音色填参考音频路径）',alias:'gpt-sovits sovits 本地 语音'},
    elevenlabs:{wordmark:'11',tint:'#f0eff5',ink:'#2c2838',desc:'ElevenLabs 语音合成',alias:'elevenlabs 语音'},
    'azure-tts':{wordmark:'Az',tint:'#e8f3ff',ink:'#0067b8',desc:'Azure 官方语音（自建兼容 Edge 网关请选 OpenAI 兼容或自定义 HTTP）',alias:'azure microsoft edge 微软 语音'},
    'custom-http':{icon:'connection',desc:'自定义 HTTP 语音接口（额外参数配 path 与 fields）',alias:'custom http 自定义 语音'},
    'rerank-api':{icon:'connection',desc:'自定义重排序服务',alias:'rerank 重排序'}
  };
  const fallbackTemplates=[
    {id:'compatible',name:'OpenAI 兼容',base:'',kinds:['chat','image','tts','stt','embedding','rerank'],protocol:'openai-compatible'},
    {id:'deepseek',name:'DeepSeek',base:'https://api.deepseek.com/v1',kinds:['chat'],protocol:'openai-compatible'},
    {id:'openai',name:'OpenAI',base:'https://api.openai.com/v1',kinds:['chat','image','tts','stt','embedding'],protocol:'openai-compatible',protocols:['openai-compatible','openai-responses']},
    {id:'silicon',name:'硅基流动',base:'https://api.siliconflow.cn/v1',kinds:['chat','image','tts','stt','embedding','rerank'],protocol:'openai-compatible'},
    {id:'rerank-api',name:'自定义重排序',base:'',kinds:['rerank'],protocol:'openai-compatible'}
  ];
  function getTemplates(){
    const raw=MP()?.templates||fallbackTemplates;
    return raw.map(item=>{
      const meta=templateMeta[item.id]||{};
      return {...item,...meta,desc:meta.desc||item.description||'模型服务商'};
    });
  }
  const templateById=id=>getTemplates().find(item=>item.id===id);
  function allowedProtocols(source){
    const current=source.protocol||'openai-compatible';
    if(source.builtin)return ['openai-compatible'];
    const tpl=templateById(source.template);
    const all=MP()?.protocols||Object.keys(protocolLabels);
    let list=!tpl||tpl.id==='compatible'?[...all]:Array.isArray(tpl.protocols)&&tpl.protocols.length?[...tpl.protocols]:[tpl.protocol||'openai-compatible'];
    if(!list.includes(current)&&all.includes(current))list=[current,...list];
    return list;
  }
  const effectiveKinds=source=>Array.isArray(source.kinds)&&source.kinds.length?[...source.kinds]:['chat'];
  const sameKinds=(a,b)=>{const left=effectiveKinds({kinds:a}),right=effectiveKinds({kinds:b});return left.length===right.length&&left.every(k=>right.includes(k));};

  paths.down='<path d="m6 9 6 6 6-6"/>';
  paths.up='<path d="m6 15 6-6 6 6"/>';
  paths.remove='<path d="M5 7h14M9 7V4h6v3m-8 0 1 13h8l1-13M10 11v5m4-5v5"/>';
  const groups=[{id:'pipi',label:'对话模型'},{id:'pipi-voice',label:'语音模型'},{id:'pipi-image',label:'GPT画图模型'},{id:'pipi-auxiliary',label:'辅助模型'}];
  const cat=()=>categories.find(item=>item.id===category);
  const sourceFor=id=>ai().sources.find(item=>item.id===id);
  const brand=source=>{const list=getTemplates();return list.find(item=>item.id===source.template)||list.find(item=>item.base&&item.base===source.baseUrl)||list[0];};
  const mark=template=>`<span class="source-mark"${template.tint?` style="background:${template.tint};color:${template.ink||'#333'}"`:''}>${template.wordmark?esc(template.wordmark):icon(template.icon||'connection')}</span>`;
  const input=(label,name,value='',placeholder='',type='text',mode='')=>`<label class="edit-field"><span>${esc(label)}</span><input name="${name}" type="${type}" value="${esc(value)}" placeholder="${esc(placeholder)}" autocomplete="${type==='password'?'new-password':'off'}" spellcheck="false" ${mode}></label>`;
  const modelId=()=>crypto.randomUUID();
  async function run(work){try{await work();}catch(error){P().toast(error.message);}}
  async function updateModels(path,body){
    const result=await P().api('/api/engine/models/'+path,body);
    config=E().acceptConfig(result);
    return result;
  }
  function confirmKeyChange(names,label,onConfirm){
    P().actionSheet(`「${names.join('、')}」的密钥已在其他窗口修改。本次修改尚未保存。`,[{label,run:onConfirm}]);
  }
  function checkKeySavingAvailable(source){
    if(source&&source.keyRevision===undefined)throw new Error('后台仍在运行旧版本。请重启屁屁机后台并刷新页面后再修改密钥。');
  }
  function sheet(title,html,submit,label='完成',onClose){
    P().openModal(title,html,submit,label,onClose,'cancel',{lockWhileSaving:Boolean(submit)});
    const root=document.querySelector('#overlay > .page-editor');
    root.classList.add('model-sheet','model-ui');
    if(['providers','engine-home'].includes(document.querySelector('#view')?.dataset?.route))root.classList.add('repo-sheet');
  }
  function singleChoiceSheet(title,choices,current,onChoose,{name='choice',note='',selectImmediately=false}={}){
    const selector=`[name="${name}"]`;
    const markup=(options,message)=>options.map(({value,label,detail,warning})=>`<label class="choice-row assignment-option${current===value?' is-selected':''}"><span>${esc(label)}${detail?`<small data-choice-detail>${esc(detail)}</small>`:''}${warning?`<small class="choice-warning">${esc(warning)}</small>`:''}</span><input type="radio" name="${name}" value="${esc(value)}" ${current===value?'checked':''}></label>`).join('')+(message?`<p class="small-note" role="status">${esc(message)}</p>`:'');
    const bindImmediate=body=>body.querySelectorAll(selector).forEach(input=>input.onclick=()=>{
      onChoose(input.value);
      P().closePage();
    });
    if(typeof choices==='function'){
      sheet(title,markup([],note));
      const body=document.querySelector('#overlay > .model-sheet .modal-body');
      return choices().then(result=>{
        if(!body.isConnected)return;
        body.innerHTML=markup(result.choices,result.note);
        bindImmediate(body);
      });
    }
    const submit=!selectImmediately&&choices.length?form=>onChoose(form.querySelector(selector+':checked')?.value,form):undefined;
    sheet(title,markup(choices,note),submit);
    if(submit&&['preference-model','strategy'].includes(name)){
      const root=document.querySelector('#overlay > .page-editor');
      root.classList.add('model-instant');
      root.querySelectorAll?.(selector)?.forEach(input=>input.onclick=()=>{
        if(input.form?.getAttribute('aria-busy')!=='true')input.form?.requestSubmit();
      });
    }
    if(selectImmediately)bindImmediate(document.querySelector('#overlay > .model-sheet'));
  }
  let expanded='',pendingAddProvider=false;
  const drafts=new Map();
  const pageSize=20;
  const capLabels={text:'文本',image:'识图',audio:'音频',tool_use:'工具使用'};
  function savedPins(model){
    const d=model.discovery;
    if(d?.capabilityOverrides)return d.capabilityOverrides;
    if(d&&!d.manualCapabilities)return {};
    // Older configurations without discovery have only their saved checkboxes.
    return Object.fromEntries(['image','audio','tool_use'].filter(cap=>cap!=='tool_use'||d?.toolMode!=='auto').map(cap=>[cap,Boolean(model.capabilities?.includes(cap))]));
  }
  function modelSummary(info,pins={}){
    const {capacity={value:128000},discovery}=info;
    const capabilities=Object.keys(capLabels).filter(cap=>cap==='text'||(pins[cap]??info.capabilities?.includes(cap)));
    const labels=capabilities.map(cap=>cap==='tool_use'&&discovery?.toolMode==='auto'&&pins.tool_use===undefined?'工具自动尝试':capLabels[cap]);
    const origin=discovery?.contextSource||info.contextSource||info.source||discovery?.source;
    const source=capacity.source==='manual'?'手动':!capacity.recognized?'未知（暂估，可手改）':
      origin==='provider'||origin==='verified-relay'?'本站声明':'厂商参考';
    const context=(capacity.inputOnly?'输入上限 ':'上下文 ')+capacity.value.toLocaleString()+' · '+source;
    const limits=[];
    if(!capacity.inputOnly&&capacity.maxInputTokens)limits.push('输入上限 '+capacity.maxInputTokens.toLocaleString());
    if(capacity.maxOutputTokens)limits.push('输出上限 '+capacity.maxOutputTokens.toLocaleString());
    return {context,labels,limits,capabilities};
  }
  // /models may report only a limit this time. Carry forward only fields
  // declared by this exact relay for this raw ID, never directory defaults.
  function mergeDeclarations(model,item){
    const old=model?.discovery,next=item.discovery;
    if(old?.source!=='provider'||!old.endpoint||old.endpoint!==next?.endpoint||
       old.model!==item.model||next.model!==item.model)return item;
    const fields=['image','audio','tools','maxContextTokens','maxInputTokens','maxOutputTokens'];
    const missing=fields.filter(k=>old[k]!==undefined&&(!old.providerFields||old.providerFields.includes(k))&&!next.providerFields?.includes(k));
    if(!missing.length)return item;
    const declared=fields.filter(k=>next.providerFields?.includes(k)||missing.includes(k));
    const discovery={...next,source:'provider',providerFields:declared};
    const caps=new Set(item.capabilities);
    for(const key of missing){
      discovery[key]=old[key];
      if(typeof old[key]!=='boolean')continue;
      const cap=key==='tools'?'tool_use':key;
      if(old[key])caps.add(cap);else caps.delete(cap);
      if(key==='tools')delete discovery.toolMode;
    }
    if(declared.includes('maxContextTokens')||declared.includes('maxInputTokens')){
      discovery.contextSource='provider';
      for(const key of ['maxContextTokens','maxInputTokens'])if(!declared.includes(key))delete discovery[key];
    }
    const {maxContextTokens:context,maxInputTokens:input,maxOutputTokens}=discovery;
    const capacity={...item.capacity,value:context||input||128000,recognized:!!(context||input),inputOnly:!context&&!!input,maxInputTokens:input,maxOutputTokens};
    return {...item,discovery,capacity,capabilities:[...caps]};
  }
  function configuredInfo(model,listed){
    let discovery=listed?.discovery||model.discovery;
    const sameModel=!model.discovery||model.discovery.model===model.model&&model.discovery.endpoint===discovery?.endpoint;
    const pins=sameModel?savedPins(model):{};
    if(discovery&&Object.keys(pins).length){
      discovery={...discovery,manualCapabilities:true,capabilityOverrides:pins};
      if(pins.tool_use!==undefined)delete discovery.toolMode;
    }
    const manual=model.maxContextTokens;
    const context=discovery?.maxContextTokens||(!discovery?.maxInputTokens&&config.catalog?.[model.model]?.maxContextTokens);
    const input=discovery?.maxInputTokens;
    const capacity=manual?{value:manual,source:'manual'}:listed?.capacity||{
      value:context||input||128000,recognized:Boolean(context||input),inputOnly:!context&&!!input
    };
    const info={discovery,capacity,capabilities:listed?.capabilities||model.capabilities};
    return {...info,capabilities:modelSummary(info,pins).capabilities};
  }
  function detailsHtml(info){
    const {labels,context}=modelSummary(info);
    return esc(labels.join(' · '))+'<br>'+esc(context);
  }
  function candidateDetails(item){
    if(item.kind!=='chat')return '';
    return `<small data-candidate-info="${esc(item.model)}">${detailsHtml(item)}</small>`;
  }
  const draftKey=(id,kind=category)=>`${kind}/${id}`;
  function draftFor(source){
    const key=draftKey(source.id);
    if(!drafts.has(key))drafts.set(key,{source,kind:category,isNew:!sourceFor(source.id),fields:{},catalog:null,query:'',status:'',advanced:false,pages:{configured:0,available:0}});
    return drafts.get(key);
  }
  const cardSource=draft=>({...draft.source,...sourceFor(draft.source.id),...draft.fields});
  const sourceTitle=(source,value)=>value.name.trim()||source.name;
  const cardModels=draft=>ai().models.filter(model=>model.sourceId===draft.source.id&&model.kind===draft.kind);
  const endpoint=value=>value.trim().replace(/\/+$/,'');
  const addressWarning='接口地址已修改，请填入新地址的 API Key，或勾选清除原密钥';
  function validAddress(value){
    try{
      const url=new URL(value);
      return ['http:','https:'].includes(url.protocol)&&!url.username&&!url.password&&!url.search&&!url.hash;
    }catch{return false;}
  }
  function connectionIssue(draft,fields=draft.fields){
    const saved=sourceFor(draft.source.id),source={...draft.source,...saved,...fields};
    if(draft.needsKey)return '请重新填写 API Key，刷新前输入的密钥不会保留。';
    if(!source.name.trim()||!validAddress(source.baseUrl))return '请填写服务商名称和完整的接口地址';
    if(saved&&fields.key?.trim()&&fields.baseUrl===undefined&&endpoint(saved.baseUrl)!==endpoint(draft.source.baseUrl))
      return '接口地址已在别处更新，请核对地址后重新填写 API Key';
    if(saved?.keySet&&endpoint(source.baseUrl)!==endpoint(saved.baseUrl)&&!fields.key?.trim()&&!fields.clearKey)return addressWarning;
    return '';
  }
  // Each job reads the last acknowledged state. A rejected job cannot poison the queue.
  const queues=new Map();
  function enqueue(draft,work){
    const id=draft.source.id;
    const job=(queues.get(id)||Promise.resolve()).then(()=>{
      if(drafts.get(draftKey(id,draft.kind))!==draft)throw new Error('渠道已变更，请重新打开');
      return work();
    });
    const finish=()=>{if(queues.get(id)===tail)queues.delete(id);};
    const tail=job.then(finish,finish);
    queues.set(id,tail);
    return job;
  }
  async function ready(draft){
    await draft.flush?.();
    await queues.get(draft.source.id);
    const issue=connectionIssue(draft);
    if(issue||draftChanged(draft))throw new Error(issue||draft.error||'配置已变化，请重试');
  }
  function pageOf(draft,key,title,list){
    const count=Math.max(1,Math.ceil(list.length/pageSize));
    const page=draft.pages[key]=Math.min(draft.pages[key],count-1);
    const button=(step,label,disabled)=>`<button type="button" data-model-page="${key}" data-page-step="${step}" ${disabled?'disabled':''}>${label}</button>`;
    return {items:list.slice(page*pageSize,(page+1)*pageSize),nav:count>1?`<nav class="model-pagination" aria-label="${title}分页">${button(-1,'上页',page===0)}<span>${page+1} / ${count} 页</span>${button(1,'下页',page===count-1)}</nav>`:''};
  }
  const tool=(attribute,model,label,symbol,disabled=false)=>`<button type="button" class="model-action" ${attribute}="${esc(model.id)}" aria-label="${label}：${esc(model.model)}" title="${label}" ${disabled?'disabled':''}>${symbol}</button>`;
  function rows(draft){
    const models=cardModels(draft),assign=ai().assign;
    const query=draft.query.trim().toLowerCase();
    const match=model=>model.toLowerCase().includes(query);
    const count=(hits,total)=>query?hits+' / '+total:total;
    const names=new Set(models.map(model=>model.model));
    const available=(draft.catalog||[]).filter(item=>!names.has(item.model));
    const configuredHits=models.filter(model=>match(model.model)),availableHits=available.filter(item=>match(item.model));
    const configuredPage=pageOf(draft,'configured','已配置的模型',configuredHits);
    const availablePage=pageOf(draft,'available','可用模型',availableHits);
    return `<div class="demo-heading"><span>已配置的模型 · <span class="model-count">${count(configuredHits.length,models.length)}</span></span></div><div class="model-list">${configuredPage.items.map(model=>{
      const paused=model.enabled===false;
      const usage=draft.kind==='stt'?[assign.stt===model.id?'录完后转文字':'',assign.voiceUnderstanding===model.id?'语音条理解':''].filter(Boolean).join(' · '):assign[draft.kind]===model.id?(paused?'已选为默认':'当前使用'):'';
      const details=[usage,paused?'已停用':''].filter(Boolean).join(' · ');
      const meta=draft.kind==='chat'?`<small data-configured-info="${esc(model.id)}">${detailsHtml(configuredInfo(model))}</small>`:'';
      return `<div class="model-item inline-model-item configured-model-item"><span class="model-copy"><strong title="${esc(model.model)}">${esc(model.model)}</strong>${details?`<small>${esc(details)}</small>`:''}${meta}</span>
        <span class="model-actions"><button type="button" role="switch" class="inline-model-switch" data-card-model-enabled="${esc(model.id)}" aria-label="启用 ${esc(model.model)}" aria-checked="${model.enabled!==false}"></button>
        ${tool(draft.kind==='image'?'data-image-list-test':'data-card-model-test',model,draft.kind==='image'?'检查模型列表':'测试连接',icon('plug'),testing.has(model.id))}
        ${tool('data-card-model-edit',model,'模型参数',icon('settings'))}${tool('data-card-model-remove',model,'移除模型',icon('remove'))}</span></div>`;
    }).join('')||`<div class="empty-state">${query?'没有匹配的已配置模型':'还没有配置模型'}</div>`}${configuredPage.nav}</div>
    <div class="demo-heading"><span>可用模型 · <span class="model-count">${count(availableHits.length,available.length)}</span></span></div><div class="model-list">${availablePage.items.map(item=>`<div class="model-item inline-model-item"><span class="model-copy"><strong title="${esc(item.model)}">${esc(item.model)}</strong>${candidateDetails(item)}</span><button type="button" class="model-action add-candidate" aria-label="添加 ${esc(item.model)}" data-provider-candidate="${esc(item.model)}">${window.Pipi.uiIcon('plus')}</button></div>`).join('')||`<div class="empty-state">${draft.catalog===null?'获取模型列表后在这里选择':query?'没有匹配的可用模型':'未找到可添加的模型'}</div>`}${availablePage.nav}</div>`;
  }
  function previewMarkup(draft,value){
    const raw=String(value.baseUrl||'').trim();
    if(!raw||!MP()?.preview)return '';
    const protocol=value.protocol||'openai-compatible';
    const models=cardModels(draft),enabled=models.filter(model=>model.enabled!==false);
    const first=enabled.find(model=>model.id===draft.previewModelId)||
      enabled.find(model=>model.id===ai().assign[draft.kind])||enabled[0]||models[0];
    const model=first?.model||(draft.kind==='image'?'gemini-2.5-flash-image':'gemini-2.5-flash');
    const voice=first?.voice||'voice_id';
    try{
      const info=MP().preview({baseUrl:raw,protocol,kind:draft.kind,template:value.template,model,
        imageProtocol:first?.imageProtocol||templateById(value.template)?.imageProtocol,
        voiceProtocol:first?.protocol||'auto',voice,extraBody:first?.extraBody||{}});
      const urlLine=`<p class="provider-url-preview"><span>实际请求：</span><code>${esc(info.url)}</code></p>`;
      if(info.suggestedBaseUrl){
        return urlLine+`<div class="provider-url-fix" role="status"><span class="provider-url-fix-text">检测到地址含完整接口路径，建议改为基址 <code>${esc(info.suggestedBaseUrl)}</code></span><button type="button" class="provider-fix-btn" data-provider-fix-url="${esc(info.suggestedBaseUrl)}">一键修正</button></div>`;
      }
      const parsed=new URL(info.baseUrl);
      const pathlessTip=protocol==='openai-compatible'&&parsed.pathname==='/'&&!['azure-tts','gpt-sovits','custom-http'].includes(value.template)
        ?'<p class="provider-url-tip">多数中转站地址以 /v1 结尾，如测试报错可尝试补上</p>':'';
      return urlLine+pathlessTip;
    }catch{
      return '';
    }
  }
  function protocolField(value){
    if(value.builtin)return '';
    const list=allowedProtocols(value),current=value.protocol||'openai-compatible';
    if(list.length<=1){
      return `<div class="edit-field edit-field-readonly"><span>接口协议</span><span class="provider-protocol-static">${esc(protocolLabels[current]||current)}</span></div>`;
    }
    if(globalThis.window?.PipiPicker?.select){
      return `<div class="edit-field edit-field-picker">${window.PipiPicker.select(list.map(id=>[id,protocolLabels[id]||id]),current,{name:'protocol',label:'接口协议'})}</div>`;
    }
    return `<label class="edit-field edit-field-select"><span>接口协议</span><select name="protocol">${list.map(id=>`<option value="${esc(id)}" ${current===id?'selected':''}>${esc(protocolLabels[id]||id)}</option>`).join('')}</select></label>`;
  }
  function kindsField(value){
    if(value.builtin)return '';
    const active=effectiveKinds(value);
    return `<div class="edit-field edit-field-kinds" data-provider-kinds><span>用于哪些功能</span><div class="provider-kind-tags" role="group" aria-label="用于哪些功能">${categories.map(item=>`<button type="button" class="provider-kind-tag" data-provider-kind="${item.id}" aria-pressed="${active.includes(item.id)}">${esc(item.label)}</button>`).join('')}</div></div>`;
  }
  function localAccessMarkup(value){
    if(!value.allowNoKey||value.keySet)return '';
    if(value.localAccessPending){
      return `<div class="provider-local-confirm" data-provider-local-box><p>此渠道为导入的本机免密钥服务，确认后才允许访问本机地址。</p><button type="button" class="provider-local-btn" data-provider-confirm-local>确认允许本机访问</button></div>`;
    }
    return `<p class="provider-nokey-note" data-provider-local-box>${value.noKeyReady?'本地免密钥（留空即可） · 已就绪':'本地免密钥（留空即可）；服务器部署需管理员配置允许地址'}</p>`;
  }
  function sourceCard(source){
    const open=source.id===expanded,draft=open?draftFor(source):drafts.get(draftKey(source.id)),value=draft?cardSource(draft):source;
    const name=sourceTitle(source,value),address=value.baseUrl.trim();
    const id=esc(source.id),mode=source.builtin?'readonly':'required';
    const preview=open?previewMarkup(draft,value):'';
    const keyPlaceholder=value.keySet?'已保存，留空保留':value.allowNoKey?'本地免密钥（留空即可）':'填写 API Key';
    return `<section class="source-card" data-provider-card="${id}">
      <div class="source-top"><button type="button" class="source-toggle" data-provider-toggle="${id}" aria-expanded="${open}" aria-controls="provider-body-${id}">${mark(source.builtin?{icon:'site'}:brand(source))}<span class="source-copy"><strong>${esc(name)}</strong><small ${address?'':'hidden'}>${esc(address)}</small></span>${icon('down')}</button><button type="button" class="more-btn" aria-label="${esc(name)}更多操作" data-provider-menu="${id}">${P().icons.more}</button></div>
      ${open?`<form id="provider-body-${id}" class="inline-provider-form" data-provider-form="${id}" autocomplete="off"><fieldset class="inline-provider-fields">
        <div class="form-block"><div class="demo-heading"><span>配置</span></div>${input('名称','name',value.name,'','text',mode)}${protocolField(value)}${kindsField(value)}${input('接口地址','baseUrl',value.baseUrl,'填写服务商地址','url',mode)}<div class="provider-preview-box" data-provider-preview ${preview?'':'hidden'}>${preview}</div>${input('API Key','key','',keyPlaceholder,'password')}${localAccessMarkup(value)}
        <p class="provider-key-note" data-provider-key-note ${draft.needsKey?'':'hidden'}>要继续保存刷新前输入的密钥，请重新填写 API Key。</p>
        <details class="inline-provider-options" ${value.keySet?'':'hidden'} ${draft.advanced?'open':''}><summary>高级配置</summary><label class="check-row"><input type="checkbox" name="clearKey" ${value.clearKey?'checked':''}>清除已保存的密钥</label></details></div>
        <div class="inline-provider-models"><div class="demo-heading"><span>模型</span></div>
        <div class="model-tools"><button type="button" data-provider-fetch ${draft.pending?'disabled':''}>${draft.pending?'正在获取…':'获取模型列表'}</button><button type="button" data-provider-manual>自定义模型</button></div>
        <div class="search-wrap"><input type="search" aria-label="搜索模型" placeholder="搜索模型" data-provider-query value="${esc(draft.query)}"></div>
        <p class="small-note" data-provider-status role="status" ${draft.status?'':'hidden'}>${esc(draft.status)}</p><div data-provider-models-body>${rows(draft)}</div></div>
        <p class="inline-provider-error" data-provider-error role="alert" ${draft.error?'':'hidden'}>${esc(draft.error||'')}</p><div class="button-area inline-provider-save" ${draft.conflict?'':'hidden'}><button type="button" class="provider-reset" data-provider-reset>放弃草稿并读取最新配置</button></div></fieldset></form>`:''}</section>`;
  }
  // Use the same readiness rules as chat, including unverified and unlisted station models.
  function availableModels(settings,kind){
    const sources=new Map((settings?.sources||[]).map(source=>[source.id,source]));
    return (settings?.models||[]).filter(model=>{
      if(kind&&model.kind!==kind)return false;
      const source=sources.get(model.sourceId);
      if(!source?.baseUrl||!source.keySet&&!source.noKeyReady||source.enabled===false||model.enabled===false||!model.model)return false;
      if(model.kind==='chat')return globalThis.window?.PipiChatReadiness?.status?.({sources:[source],models:[model],assign:{chat:model.id}})?.ready===true;
      return categories.some(item=>item.id===model.kind);
    });
  }
  function groupSources(){
    const kinds=new Set(ai().models.filter(model=>model.kind===category).map(model=>model.sourceId));
    const list=ai().sources.filter(source=>kinds.has(source.id)||
      (!source.builtin||source.keySet)&&(source.kinds?.includes(category)||!source.kinds?.length&&category==='chat'));
    const added=[...drafts.values()].filter(draft=>draft.kind===category&&draft.isNew&&!sourceFor(draft.source.id));
    return [...added.reverse().map(draft=>draft.source),...list];
  }
  function inventory(){
    const byKind=new Map(categories.map(item=>[item.id,[]]));
    for(const model of availableModels(ai()))byKind.get(model.kind)?.push(model);
    return byKind;
  }
  // The same saved model may appear in both lists. Resolve it once, including
  // rows whose provider card is collapsed, and update only the current descriptions.
  const detailRequests=new WeakMap();
  // Every provider uses the same public directory. Keep one long request in
  // flight so a cold catalog cannot exhaust the browser's HTTP connections.
  let directoryWait;
  async function rowMetadata(query,current){
    if(!query.waitForCatalog)return E().modelMetadata(query,true);
    if(directoryWait){
      await directoryWait;
      if(current())return E().modelMetadata({...query,waitForCatalog:false},true);
      return;
    }
    directoryWait=E().modelMetadata(query,true);
    try{return await directoryWait;}finally{directoryWait=null;}
  }
  function refreshSaved(root){
    if(!root?.querySelectorAll)return;
    const request={},targets=new Map(),groups=new Map();
    detailRequests.set(root,request);
    for(const el of root.querySelectorAll('[data-configured-info],[data-model-detail],[name="preference-model"],[data-fallback-choice]')){
      const id=el.dataset.configuredInfo||el.dataset.modelDetail||el.dataset.fallbackChoice||el.value;
      if(!id)continue;
      if(!targets.has(id))targets.set(id,[]);
      targets.get(id).push(el);
    }
    for(const model of ai().models){
      if(model.kind!=='chat'||!targets.has(model.id))continue;
      if(!groups.has(model.sourceId))groups.set(model.sourceId,[]);
      groups.get(model.sourceId).push(model);
    }
    async function resolve(source,batch,waitForCatalog=false){
      const models=batch.map(({model,maxContextTokens,discovery})=>({model,maxContextTokens:maxContextTokens||0,discovery:discovery||null}));
      const current=()=>root.isConnected&&detailRequests.get(root)===request;
      const response=await rowMetadata({sourceId:source.id,baseUrl:source.baseUrl,models,waitForCatalog},current);
      if(!current()||!Array.isArray(response?.models))return;
      const waiting=[];
      const paint=()=>batch.forEach((model,i)=>{
        const result=response.models[i];
        if(!result?.capacity)return;
        const info=configuredInfo(model,result),detail=modelDetail(model,info);
        for(const el of targets.get(model.id)){
          if(!el.isConnected)continue;
          if(el.dataset.configuredInfo)el.innerHTML=detailsHtml(info);
          else if(el.dataset.modelDetail)el.textContent=detail;
          else el.closest('label').querySelector('[data-choice-detail],small').textContent=source.name+' · '+detail;
        }
        if(result.catalogPending&&!waitForCatalog)waiting.push(model);
      });
      if(root.id==='view'&&root.querySelector('[data-provider-form]'))keepPosition(paint);else paint();
      if(waiting.length)await resolve(source,waiting,true);
    }
    for(const [id,models] of groups){
      const source=sourceFor(id);
      if(!source)continue;
      for(let i=0;i<models.length;i+=40){
        resolve(source,models.slice(i,i+40)).catch(()=>{}); // Keep the saved summary offline.
      }
    }
  }
  function modelDetail(model,info){
    const group=categories.find(item=>item.id===model.kind);
    if(model.kind!=='chat')return group?.label||'';
    const {labels,context}=modelSummary(info||configuredInfo(model));
    return [...labels,context].join(' · ');
  }
  function overview(models){
    return `<div class="repo-label">已入库${cat().use} · ${models.length}</div>
      <section class="repo-pool" aria-label="已入库${cat().use}">${models.map(model=>{
        const source=sourceFor(model.sourceId);
        return `<div class="model-item"><span class="model-copy"><strong>${esc(model.model)}</strong><small>${esc(source?.name||'')}</small><small data-model-detail="${esc(model.id)}">${esc(modelDetail(model))}</small></span>
          ${tool('data-pool-test',model,model.kind==='image'?'检查模型列表':'测试连接',icon('plug'),testing.has(model.id))}</div>`;
      }).join('')||'<div class="empty-state">在渠道中添加并启用模型后，会显示在这里。</div>'}</section>`;
  }
  function groupBody(){
    const list=groupSources(),item=cat();
    return `<button class="repo-entry" type="button" data-provider-add>
      <span class="repo-symbol">${P().uiIcon('plus')}</span>
      <span class="repo-copy"><strong>添加渠道</strong><span class="repo-tag">${item.label}</span><small>向「${item.label}」分组添加服务商</small></span>${P().icons.chevron}</button>
      <div class="repo-label">${item.use}渠道 · ${list.length}</div>
      <section class="model-source-group" aria-label="${item.use}渠道">${list.map(sourceCard).join('')||'<div class="empty-state">当前分组还没有渠道</div>'}</section>`;
  }
  function render(current){
    config=current;
    const pool=inventory();
    const tabs=categories.map(item=>`<button type="button" class="repo-tab" aria-pressed="${category===item.id}" data-model-category="${item.id}">${item.label}<span class="repo-badge">${pool.get(item.id).length}</span></button>`).join('');
    return `<header class="topbar"><div class="header-leading"><button class="back-btn" data-action="back" aria-label="返回">${P().icons.back}</button></div><h2 class="title-centered">模型仓库</h2><div class="header-actions"></div></header>
      <div class="content page-content model-ui home-content model-repo">
        <button class="repo-entry repo-station" id="model-relay" type="button"><span class="repo-symbol">${icon('site')}</span>
          <span class="repo-copy"><strong>屁屁自己的站</strong><span class="repo-tag">全分组一键</span><small>一次配置对话、语音、生图与辅助密钥</small></span>${P().icons.chevron}</button>
        <nav class="repo-tabs" aria-label="模型分类">${tabs}</nav>
        <div data-repo-group>${groupBody()}</div>
        <div data-repo-overview>${overview(pool.get(category))}</div>
        <div data-repo-tail aria-hidden="true"></div>
      </div>`;
  }
  function keepPosition(change,anchorId){
    const content=document.querySelector('#view .model-repo');
    if(!content){change();return;}
    const top=content.scrollTop;
    change();
    const tail=content.querySelector('[data-repo-tail]');
    if(anchorId){
      // An editor's old scroll range is no longer meaningful after it closes.
      // Let the browser clamp to real content, then reveal only the hidden part of its header.
      content.onscroll=null;
      tail.style.height='0px';
      content.scrollTop=top;
      const header=content.querySelector(`[data-provider-toggle="${CSS.escape(anchorId)}"]`);
      if(header){
        const frame=content.getBoundingClientRect(),rect=header.getBoundingClientRect();
        if(rect.top<frame.top)content.scrollTop+=rect.top-frame.top;
        else if(rect.bottom>frame.bottom)content.scrollTop+=rect.bottom-frame.bottom;
      }
      return;
    }
    // Shorter pages can clamp scrollTop before it is restored. Retain only
    // the missing space, then release it as the user scrolls back up.
    // scrollHeight is floored at clientHeight. Measure with one viewport of
    // padding so a filtered list shorter than the viewport is covered too.
    const viewport=content.clientHeight;
    tail.style.height=viewport+'px';
    const limit=content.scrollHeight-viewport*2;
    const extra=Math.max(0,Math.ceil(top-limit));
    tail.style.height=extra+'px';
    content.scrollTop=top;
    content.onscroll=extra?()=>{
      const remaining=Math.max(0,Math.ceil(content.scrollTop-limit));
      if(remaining<tail.offsetHeight)tail.style.height=remaining+'px';
      if(!remaining)content.onscroll=null;
    }:null;
  }
  function syncInventory(view,refresh=true){
    const root=view.querySelector('[data-repo-overview]');
    if(!root)return;
    const pool=inventory();
    for(const tab of view.querySelectorAll('[data-model-category]')){
      const kind=tab.dataset.modelCategory;
      tab.setAttribute('aria-pressed',String(category===kind));
      tab.querySelector('.repo-badge').textContent=pool.get(kind).length;
    }
    root.innerHTML=overview(pool.get(category));
    if(refresh)refreshSaved(view);
  }
  function updateGroup(){
    const view=document.querySelector('#view');
    if(view?.dataset?.route!=='providers')return;
    const group=view.querySelector('[data-repo-group]');
    if(!group){P().refresh();return;}
    const previous=group.querySelector('[data-provider-form]')?.dataset.providerForm;
    const anchorId=previous&&previous!==expanded?(expanded||previous):'';
    keepPosition(()=>{
      group.innerHTML=groupBody();
      syncInventory(view,false);
      bind();
    },anchorId);
  }
  function showSource(id){
    expanded=id;
    updateGroup();
  }
  function bind(){
    const view=document.querySelector('#view');
    view.querySelectorAll('[data-model-category]').forEach(button=>button.onclick=()=>{
      if(category!==button.dataset.modelCategory)leaveSource(()=>{category=button.dataset.modelCategory;showSource('');});
    });
    const pool=view.querySelector('[data-repo-overview]');
    if(pool)pool.onclick=event=>{
      const button=event.target.closest('[data-pool-test]');
      if(!button)return;
      const model=inventory().get(category).find(item=>item.id===button.dataset.poolTest);
      const source=model&&groupSources().find(item=>item.id===model.sourceId);
      if(source)run(()=>testCardModel(draftFor(source),model,button));
    };
    const addBtn=view.querySelector('[data-provider-add]');
    if(addBtn)addBtn.onclick=()=>leaveSource(chooseProvider);
    view.querySelectorAll('[data-provider-toggle]').forEach(button=>button.onclick=()=>{
      const target=expanded===button.dataset.providerToggle?'':button.dataset.providerToggle;
      return leaveSource(()=>showSource(target));
    });
    view.querySelectorAll('[data-provider-menu]').forEach(button=>button.onclick=()=>{
      const id=button.dataset.providerMenu,draft=drafts.get(draftKey(id)),source=sourceFor(id)||draft.source;
      const name=sourceTitle(source,draft?cardSource(draft):source);
      P().actionSheet(name,[{label:'删除服务商',danger:true,run:()=>removeSource({...source,name})}]);
    });
    const form=view.querySelector('[data-provider-form]');
    if(form)bindCard(form,drafts.get(draftKey(form.dataset.providerForm)));
    refreshSaved(view);
    view.querySelector('#model-relay').onclick=()=>leaveSource(editRelay);
    if(pendingAddProvider){pendingAddProvider=false;chooseProvider();}
  }
  function chooseProvider(){
    const all=getTemplates();
    const list=all.filter(item=>!item.builtin&&item.id!=='choupi'&&item.kinds.includes(category));
    sheet('添加渠道',`<div class="search-wrap"><input type="search" id="model-provider-search" placeholder="搜索服务商" aria-label="搜索服务商"></div><div class="provider-grid">${list.map(item=>{
      const terms=[item.name,item.id,item.desc,item.alias||''].join(' ').toLowerCase();
      return `<button type="button" class="provider-choice" data-template="${esc(item.id)}" data-name="${esc(terms)}">${mark(item)}<span><strong>${esc(item.name)}</strong><small>${esc(item.desc)}</small></span></button>`;
    }).join('')}</div><p class="provider-empty small-note" role="status" hidden>未找到匹配的服务商</p>`);
    const root=document.querySelector('#overlay > .page-editor');
    const empty=root.querySelector('.provider-empty');
    root.querySelector('#model-provider-search').oninput=event=>{
      const query=event.target.value.trim().toLowerCase();
      root.querySelectorAll('[data-template]').forEach(button=>button.hidden=!button.dataset.name.includes(query));
      empty.hidden=Boolean(root.querySelector('[data-template]:not([hidden])'));
    };
    root.querySelectorAll('[data-template]').forEach(button=>button.onclick=()=>{
      const template=all.find(item=>item.id===button.dataset.template);
      const baseUrl=template.bases?.[category]||template.base||'';
      const suggestedKinds=template.id==='compatible'
        ?[category]
        :(template.kinds||[category]).filter(k=>(template.bases?.[k]||template.base||'')===baseUrl);
      const kinds=suggestedKinds.includes(category)?suggestedKinds:[category];
      const source={
        id:modelId(),name:template.name,baseUrl,builtin:false,template:template.id,
        protocol:template.protocol||'openai-compatible',kinds,
        ...(template.allowNoKey?{allowNoKey:true}:{}),keySet:false
      };
      draftFor(source);P().closePage();showSource(source.id);
    });
  }
  function removeSource(source){
    const saved=sourceFor(source.id);
    const kinds=categories.filter(({id})=>source.kinds?.includes(id)||ai().models.some(model=>model.sourceId===source.id&&model.kind===id));
    const scope=kinds.length>1?`涉及${kinds.map(kind=>kind.label).join('、')}。`:'';
    const detail=saved?`将删除「${source.name}」的密钥、模型及相关用途选择。${scope}${source.builtin?'可从顶部的「一键配置」重新添加。':''}`:`将丢弃「${source.name}」尚未保存的配置。`;
    let expectedKeyRevision=saved?.keyRevision;
    P().confirmDialog('删除服务商？',detail,async()=>{
      if(saved){
        checkKeySavingAvailable(saved);
        try{await updateModels('source/delete',{sourceId:source.id,expectedKeyRevision});}
        catch(error){
          if(error.code!=='PROVIDER_KEY_CHANGED')throw error;
          expectedKeyRevision=error.keyRevisions[source.id];
          throw new Error('密钥已在其他窗口修改。若仍要删除该服务商及其新密钥，请再次点删除。');
        }
      }
      for(const [key,draft] of drafts)if(draft.source.id===source.id)drafts.delete(key);
      if(expanded===source.id)expanded='';
      updateGroup();
      P().toast('服务商已删除');
    },'删除',{refreshAfter:false});
  }
  function editCardModel(draft,saveModel,model){
    const source=cardSource(draft),tpl=templateById(source.template);
    const defaults={kind:draft.kind,...(draft.kind==='image'&&tpl?.imageProtocol?{imageProtocol:tpl.imageProtocol}:{})};
    const next=model||E().newModel(source.id,'',defaults);
    E().editModel(model?.id,{draftModel:next,source,initialKnown:Boolean(model),
      onConfirm:updated=>saveModel(updated.id,()=>updated,()=>model||null)});
  }
  const testModesByKind={
    chat:[{id:'basic',label:'基础对话'},{id:'vision',label:'识图测试'},{id:'tools',label:'工具调用测试'}],
    image:[{id:'list',label:'免费检查列表'},{id:'generate',label:'真画 1 张测试',paid:true}],
    stt:[{id:'transcribe',label:'语音转文字'},{id:'voice-understanding',label:'语音条情绪理解'}],
    tts:[{id:'synthesize',label:'语音合成试听'}],
    embedding:[{id:'basic',label:'向量维度测试'}],
    rerank:[{id:'basic',label:'重排序测试'}]
  };
  async function testCardModel(draft,model,control){
    const {id}=model;
    if(testing.has(id))return;
    try{await ready(draft);}catch(error){if(!error.stale)P().toast(error.message,true);return;}
    const modes=testModesByKind[model.kind]||[{id:'basic',label:'基础测试'}];
    const source=sourceFor(draft.source.id)||cardSource(draft);
    let selectedMode=modes[0].id,controller=null,inFlight=false;
    const cancelRunning=()=>{
      if(controller){const active=controller;controller=null;active.abort();}
    };
    const modeButtons=modes.length>1?`<div class="model-test-modes" role="group" aria-label="测试项目">${modes.map(m=>`<button type="button" class="model-test-mode" data-test-mode="${m.id}" aria-pressed="${m.id===selectedMode}">${esc(m.label)}${m.paid?'<small>可能收费</small>':''}</button>`).join('')}</div>`:'';
    sheet('连接测试',`<div class="model-test-panel">
      <div class="model-test-head"><strong>${esc(model.model)}</strong><small>${esc(source?.name||'')} · ${esc(categories.find(c=>c.id===model.kind)?.label||model.kind)}</small></div>
      ${modeButtons}
      <div class="model-test-actions">
        <button type="button" class="primary model-test-run" data-test-run>${esc(modes.length>1?'开始测试':modes[0].label)}</button>
        <button type="button" class="model-test-cancel" data-test-cancel hidden>取消</button>
      </div>
      <div class="model-test-result" data-test-result role="status" hidden></div>
    </div>`,undefined,'完成',cancelRunning);
    const root=document.querySelector('#overlay > .model-sheet');
    if(!root)return;
    root.classList.add('model-test-sheet');
    const runBtn=root.querySelector('[data-test-run]');
    const cancelBtn=root.querySelector('[data-test-cancel]');
    const resultBox=root.querySelector('[data-test-result]');
    const syncButtons=()=>{
      const modeObj=modes.find(m=>m.id===selectedMode)||modes[0];
      root.querySelectorAll?.('[data-test-mode]')?.forEach(btn=>{
        btn.setAttribute('aria-pressed',String(btn.dataset.testMode===selectedMode));
        btn.disabled=inFlight;
      });
      if(runBtn){
        runBtn.disabled=inFlight;
        runBtn.textContent=inFlight?(selectedMode==='generate'?'正在生图…':'正在测试…'):(modes.length>1?'开始'+modeObj.label:modeObj.label);
      }
      if(cancelBtn)cancelBtn.hidden=!inFlight;
    };
    const showPlainResult=(tone,title,detail='',extraBuilder=null)=>{
      if(!resultBox)return;
      resultBox.hidden=false;
      resultBox.dataset.tone=tone;
      resultBox.textContent='';
      const heading=document.createElement('p');
      heading.className='model-test-result-title';
      heading.textContent=title;
      resultBox.appendChild(heading);
      if(detail){
        const body=document.createElement('p');
        body.className='model-test-result-detail';
        body.textContent=detail;
        resultBox.appendChild(body);
      }
      if(extraBuilder)extraBuilder(resultBox);
    };
    const execute=async(mode,confirmPaidTest=false)=>{
      if(inFlight||testing.has(id))return;
      inFlight=true;testing.add(id);if(control)control.disabled=true;
      const active=new AbortController();controller=active;
      syncButtons();
      showPlainResult('pending',mode==='generate'?'正在向服务商发起真实生图测试，请稍候…':'正在测试连接…');
      const started=performance.now();
      try{
        const payload={modelId:id,testMode:mode,...(confirmPaidTest?{confirmPaidTest:true}:{})};
        const result=await P().api('/api/engine/models/test',payload,undefined,false,{timeoutSeconds:model.timeoutSeconds,signal:active.signal});
        if(controller!==active)return;
        const elapsed=Math.round(performance.now()-started);
        if(model.kind==='tts'&&(result.usedTemporaryVoice||result.ready===false)){
          const warning='仅用临时音色试听成功；正式发语音前请先填写默认音色 ID';
          showPlainResult('warning',warning,'',box=>{
            if(result.audio){
              const audio=document.createElement('audio');
              audio.className='model-test-audio';audio.controls=true;audio.src=result.audio;
              box.appendChild(audio);
            }
          });
        }else if(model.kind==='tts'){
          showPlainResult('ok',`语音合成测试通过（${elapsed} ms）`,result.detail||'语音合成成功，可试听下方音频。',box=>{
            if(result.audio){
              const audio=document.createElement('audio');
              audio.className='model-test-audio';audio.controls=true;audio.src=result.audio;
              box.appendChild(audio);
            }
          });
        }else if(model.kind==='image'&&mode==='list'&&result.listed===false){
          showPlainResult('warning','目录可访问，但列表中未找到该型号','部分服务商可能不公开完整列表，如需确认可用性可点「真画 1 张测试」。');
        }else if(model.kind==='image'&&mode==='generate'){
          showPlainResult('ok',`生图测试通过（${elapsed} ms）`,result.width&&result.height?`实测尺寸：${result.width} × ${result.height} 像素`:(result.detail||''),box=>{
            if(result.image){
              const img=document.createElement('img');
              img.className='model-test-thumb';img.alt='测试生成图片';img.src=result.image;
              box.appendChild(img);
            }
          });
        }else if(model.kind==='embedding'){
          const expected=Number(model.dimensions??model.extraBody?.dimensions);
          const hasExpected=Number.isFinite(expected)&&expected>0;
          const dimText=result.dimensions
            ?`实测维度：${result.dimensions} 维${hasExpected?(result.dimensions===expected?`（与设定 ${expected} 维一致）`:`（与设定 ${expected} 维不一致）`):''}`
            :(result.detail||'');
          showPlainResult('ok',`向量测试通过（${elapsed} ms）`,dimText);
        }else if(model.kind==='stt'&&mode==='voice-understanding'&&result.understanding){
          const u=result.understanding;
          showPlainResult('ok',`语音条理解测试通过（${elapsed} ms）`,'',box=>{
            for(const [k,v] of [['转写原文',u.text],['内容情绪',u.contentEmotion],['语气情绪',u.voiceEmotion]]){
              const row=document.createElement('p');
              row.className='model-test-kv';
              const strong=document.createElement('strong');strong.textContent=k+'：';
              row.appendChild(strong);row.appendChild(document.createTextNode(String(v||'')));
              box.appendChild(row);
            }
          });
        }else{
          showPlainResult('ok',`测试通过（${elapsed} ms）`,result.detail||'连接正常');
        }
      }catch(error){
        if(error?.name==='AbortError'||active.signal.aborted){
          showPlainResult('cancelled','已取消测试','请求已中断。');
        }else if(!error?.stale){
          showPlainResult('error','测试失败',error?.message||'请检查配置后重试');
        }
      }finally{
        if(controller===active)controller=null;
        inFlight=false;testing.delete(id);
        document.querySelectorAll?.('[data-card-model-test],[data-image-list-test],[data-pool-test]')?.forEach(button=>{
          if([button.dataset.cardModelTest,button.dataset.imageListTest,button.dataset.poolTest].includes(id))button.disabled=false;
        });
        syncButtons();
      }
    };
    root.querySelectorAll?.('[data-test-mode]')?.forEach(btn=>btn.onclick=()=>{
      if(inFlight)return;
      selectedMode=btn.dataset.testMode;
      syncButtons();
    });
    if(cancelBtn)cancelBtn.onclick=()=>{cancelRunning();};
    if(runBtn)runBtn.onclick=()=>{
      if(inFlight)return;
      if(model.kind==='image'&&selectedMode==='generate'){
        let triggered=false;
        const launch=()=>{if(!triggered){triggered=true;if(root.isConnected||!document.querySelector('#overlay'))void execute('generate',true);}};
        P().confirmDialog('确认真实生图测试？','将向服务商发起真实生图并可能产生费用，确认继续吗？',()=>{
          if(!document.querySelector('#overlay > .alert-dialog #alert-confirm'))queueMicrotask(launch);
        },'确认生图',{keepParent:true,destructive:false,refreshAfter:false});
        const confirmBtn=document.querySelector('#overlay > .alert-dialog #alert-confirm');
        if(confirmBtn){
          const orig=confirmBtn.onclick;
          confirmBtn.onclick=async()=>{
            await orig();
            launch();
          };
        }
        return;
      }
      void execute(selectedMode,false);
    };
    syncButtons();
  }
  function bindCard(form,draft){
    if(draft.fields.key&&form.elements?.key)form.elements.key.value=draft.fields.key;
    const body=form.querySelector('[data-provider-models-body]'),search=form.querySelector('[data-provider-query]'),status=form.querySelector('[data-provider-status]'),fetchButton=form.querySelector('[data-provider-fetch]'),errorBox=form.querySelector('[data-provider-error]');
    const discard=form.querySelector('[data-provider-reset]'),keyNote=form.querySelector('[data-provider-key-note]');
    const header=form.previousElementSibling,heading=header.querySelector('.source-copy strong'),subtitle=header.querySelector('.source-copy small');
    // Keep late directory results separate from editable models, pagination and the
    // provider form. Only the currently visible descriptions may be updated.
    let results=new WeakMap();
    function refreshRows(){
      if(draft.kind!=='chat')return;
      const {id,baseUrl}=cardSource(draft);
      if(!baseUrl.trim())return;
      const cache=results,pending=[];
      for(const el of body.querySelectorAll?.('[data-candidate-info]')||[]){
        const item=draft.catalog?.find(m=>m.model===el.dataset.candidateInfo);
        if(!item?.catalogPending)continue;
        const cached=cache.get(item);
        if(cached){
          cached.el=el;
          if(cached.info)el.innerHTML=detailsHtml(cached.info);
          continue;
        }
        const entry={item,el,query:{model:item.model,maxContextTokens:0,discovery:item.discovery||null}};
        cache.set(item,entry);pending.push(entry);
      }
      const current=()=>form.isConnected&&cache===results;
      async function request(){
        const query={sourceId:id,baseUrl,models:pending.map(entry=>entry.query),waitForCatalog:true};
        const response=await rowMetadata(query,current);
        if(!current()||!Array.isArray(response?.models))return;
        keepPosition(()=>pending.forEach((entry,i)=>{
          const info=response.models[i];
          if(!info?.capacity)return;
          entry.info=info;
          if(entry.el.isConnected)entry.el.innerHTML=detailsHtml(info);
        }));
      }
      if(pending.length)request().catch(()=>{
        for(const {item} of pending)cache.delete(item);
      });
    }
    const paint=(resolve=true,changed=false)=>keepPosition(()=>{
      body.innerHTML=rows(draft);
      if(changed)syncInventory(document.querySelector('#view'));
      else if(draft.kind==='chat')refreshSaved(document.querySelector('#view'));
      if(resolve)refreshRows();
    });
    refreshRows();
    const refresh=()=>{if(document.querySelector('#view').dataset.route==='providers'&&category===draft.kind&&expanded===draft.source.id)updateGroup();};
    const showStatus=()=>{status.textContent=draft.status;status.hidden=!draft.status;};
    discard.onclick=()=>P().confirmDialog('放弃本次修改？','将丢弃此卡片尚未保存的更改，并读取最新配置。',async()=>{
      config=await E().refreshConfig();
      E().clearMetadata(draft.source.id);
      drafts.delete(draftKey(draft.source.id,draft.kind));
      refresh();
    },'放弃修改',{refreshAfter:false});
    const options=form.querySelector('.inline-provider-options');
    const previewBox=form.querySelector?.('[data-provider-preview]');
    const kindsBox=form.querySelector?.('[data-provider-kinds]');
    options?.addEventListener('toggle',event=>{draft.advanced=event.target.open;});
    function syncKindButtons(){
      if(!kindsBox)return;
      const active=effectiveKinds(cardSource(draft));
      kindsBox.querySelectorAll?.('[data-provider-kind]')?.forEach(btn=>{
        btn.setAttribute('aria-pressed',String(active.includes(btn.dataset.providerKind)));
      });
    }
    function refreshPreview(){
      if(!previewBox)return;
      const html=previewMarkup(draft,cardSource(draft));
      previewBox.innerHTML=html;
      previewBox.hidden=!html;
    }
    function applyBaseUrl(nextUrl){
      versions.baseUrl=++revision;
      draft.fields.baseUrl=nextUrl;
      if(form.elements?.baseUrl)form.elements.baseUrl.value=nextUrl;
      if(draft.fields.key&&draft.keyAddress&&endpoint(nextUrl)!==draft.keyAddress){
        delete draft.fields.key;if(form.elements?.key)form.elements.key.value='';
      }
      showNote();
      const value=cardSource(draft),name=sourceTitle(draft.source,value),address=value.baseUrl.trim();
      heading.textContent=name;subtitle.textContent=address;subtitle.hidden=!address;
      header.querySelector('[data-provider-menu]').setAttribute('aria-label',name+'更多操作');
      draft.catalog=null;results=new WeakMap();draft.pages.available=0;draft.status='';draft.pending=null;
      fetchButton.disabled=false;fetchButton.textContent='获取模型列表';paint(false);showStatus();
      if(!draft.conflict){draft.error='';errorBox.hidden=true;}
      refreshPreview();
    }
    if(previewBox)previewBox.onclick=event=>{
      const fix=event.target.closest?.('[data-provider-fix-url]');
      if(!fix)return;
      applyBaseUrl(fix.dataset.providerFixUrl);
      if(!connectionIssue(draft))void autoSave();
    };
    if(kindsBox)kindsBox.onclick=event=>{
      const btn=event.target.closest?.('[data-provider-kind]');
      if(!btn)return;
      const targetKind=btn.dataset.providerKind;
      const current=effectiveKinds(cardSource(draft));
      const has=current.includes(targetKind);
      if(has&&current.length<=1){P().toast('至少保留一个功能分组');return;}
      const next=has?current.filter(k=>k!==targetKind):[...current,targetKind];
      versions.kinds=++revision;
      versions.replaceKinds=versions.kinds;
      draft.fields.kinds=next;
      draft.fields.replaceKinds=true;
      syncKindButtons();
      if(!draft.conflict){draft.error='';errorBox.hidden=true;}
      void autoSave();
    };
    const bindLocalConfirm=()=>{
      const btn=form.querySelector?.('[data-provider-confirm-local]');
      if(!btn)return;
      btn.onclick=()=>run(async()=>{
        btn.disabled=true;
        try{
          await flush();
          await enqueue(draft,async()=>{
            await persist({id:draft.source.id,confirmLocalAccess:true});
            const current=sourceFor(draft.source.id);
            if(current){
              for(const other of drafts.values())if(other.source.id===current.id)other.source={...other.source,localAccessPending:current.localAccessPending,noKeyReady:current.noKeyReady};
            }
            updateGroup();
          });
        }finally{if(btn.isConnected)btn.disabled=false;}
      });
    };
    bindLocalConfirm();
    form.oninput=event=>{
      const control=event.target;
      if(control===search){draft.query=control.value;draft.pages={configured:0,available:0};paint();return;}
      if(!control.name)return;
      versions[control.name]=++revision;
      draft.fields[control.name]=control.type==='checkbox'?control.checked:control.value;
      if(control.name==='baseUrl'&&draft.fields.key&&draft.keyAddress&&endpoint(control.value)!==draft.keyAddress){
        // A pending password belongs to the address where it was entered.
        delete draft.fields.key;form.elements.key.value='';
      }
      if(control.name==='key'||control.name==='clearKey'){
        draft.needsKey=false;
        if(control.name==='key'){
          draft.keyAddress=endpoint(cardSource(draft).baseUrl);
          delete draft.fields.clearKey;form.elements.clearKey.checked=false;
        }
        else if(control.checked){delete draft.fields.key;form.elements.key.value='';}
      }
      showNote();
      if(control.name==='name'||control.name==='baseUrl'){
        const value=cardSource(draft),name=sourceTitle(draft.source,value),address=value.baseUrl.trim();
        heading.textContent=name;subtitle.textContent=address;subtitle.hidden=!address;
        header.querySelector('[data-provider-menu]').setAttribute('aria-label',name+'更多操作');
      }
      if(control.name==='baseUrl'||control.name==='protocol')refreshPreview();
      if(control.name==='baseUrl'||control.name==='clearKey'||control.name==='protocol'){draft.catalog=null;results=new WeakMap();draft.pages.available=0;draft.status='';draft.pending=null;fetchButton.disabled=false;fetchButton.textContent='获取模型列表';paint(false);showStatus();}
      if(control.name==='key'&&draft.pending){draft.pending=null;draft.status='';fetchButton.disabled=false;fetchButton.textContent='获取模型列表';showStatus();}
      if(!draft.conflict){draft.error='';errorBox.hidden=true;}
    };
    fetchButton.onclick=async()=>{
      if(draft.pending)return;
      const request={};draft.pending=request;draft.status='正在获取模型…';showStatus();fetchButton.disabled=true;fetchButton.textContent='正在获取…';
      try{
        await ready(draft);
        if(draft.pending!==request)return;
        const {id,baseUrl,template,protocol}=sourceFor(draft.source.id);
        E().clearMetadata(id);
        const timeoutSeconds=MP().listTimeout(ai().models,id);
        const result=await P().api('/api/engine/models/list',{sourceId:id,kind:draft.kind,baseUrl,template,timeoutSeconds,...(protocol?{protocol}:{})},undefined,false,{timeoutSeconds});
        if(draft.pending!==request)return;
        draft.catalog=result.models;draft.pages.available=0;draft.status=`获取到 ${result.models.length} 个模型`;
        if(draft.kind==='chat'){
          const saved=new Map(cardModels(draft).map(model=>[model.model,model]));
          draft.catalog=result.models.map(item=>mergeDeclarations(saved.get(item.model),item));
          await syncDeclarations(request);
        }
      }catch(error){if(draft.pending===request){draft.catalog=null;draft.status=error.message;}}
      finally{if(draft.pending===request){
        draft.pending=null;results=new WeakMap();
        if(form.isConnected){fetchButton.disabled=false;fetchButton.textContent='获取模型列表';keepPosition(()=>{showStatus();paint();});}
        else refresh();
      }}
    };
    // Only a successful write to this row may advance a queued action's baseline.
    // A different row's response can include another window's edits.
    const confirmedModels=new Map();
    const edit=read=>run(async()=>{await ready(draft);editCardModel(draft,saveModel,read?.());});
    form.querySelector('[data-provider-manual]').onclick=()=>edit();
    body.onclick=event=>{
      const button=event.target.closest('button');if(!button)return;
      const data=button.dataset;
      if(data.modelPage){
        draft.pages[data.modelPage]+=Number(data.pageStep);paint();
        const pagination=body.querySelector(`[data-model-page="${data.modelPage}"]`)?.parentElement;
        (pagination?.querySelector(`[data-page-step="${data.pageStep}"]:enabled`)||pagination?.querySelector('button:enabled'))?.focus({preventScroll:true});
        return;
      }
      if(data.providerCandidate){
        const item=draft.catalog?.find(item=>item.model===data.providerCandidate);
        if(!item||cardModels(draft).some(model=>model.model===item.model))return;
        const tpl=templateById(cardSource(draft).template);
        const candidate={...item,...results.get(item)?.info,kind:draft.kind,...(draft.kind==='image'&&tpl?.imageProtocol?{imageProtocol:tpl.imageProtocol}:{})};
        const next=E().newModel(draft.source.id,item.model,candidate);
        button.disabled=true;
        return run(()=>saveModel(next.id,()=>next)).finally(()=>{button.disabled=false;});
      }
      const model=cardModels(draft).find(item=>[data.cardModelEdit,data.cardModelEnabled,data.cardModelRemove,data.cardModelTest,data.imageListTest].includes(item.id));
      if(!model)return;
      const version=confirmedModels.get(model.id);
      const read=()=>confirmedModels.get(model.id)===version?model:confirmedModels.get(model.id);
      if(data.cardModelEdit)return edit(read);
      if(data.cardModelEnabled){
        return run(()=>saveModel(model.id,current=>({...current,enabled:current.enabled===false}),read));
      }
      if(data.cardModelTest||data.imageListTest){run(()=>testCardModel(draft,model,button));return;}
      P().confirmDialog('移除模型？',`将立即移除 ${model.model} 及对它的用途选择。`,()=>saveModel(model.id,()=>null,read),'移除',{refreshAfter:false});
    };
    function showNote(){
      const issue=connectionIssue(draft);
      keyNote.hidden=!draft.needsKey&&issue!==addressWarning;
      keyNote.textContent=keyNote.hidden?'':issue;
      const value=cardSource(draft);
      form.elements.key.placeholder=issue===addressWarning?'请填入新地址的 API Key':
        value.keySet?'已保存，留空保留':value.allowNoKey?'本地免密钥（留空即可）':'填写 API Key';
    }
    showNote();
    function report(error){
      const kindInUse=error.code==='PROVIDER_KIND_IN_USE';
      draft.error=kindInUse?'请先移除该分组下的模型后再取消勾选':error.probeResults?.find(item=>item.id==='pipi')?.message||
        (error.code==='STATION_PROBE_WARNING'?'暂时无法读取模型列表，请稍后重试，或在「一键配置」里核对密钥。':error.message);
      draft.conflict=error.status===409&&!['STATION_PROBE_WARNING','PROVIDER_KIND_IN_USE'].includes(error.code);
      errorBox.textContent=draft.error;errorBox.hidden=false;
      discard.parentElement.hidden=!draft.conflict;
      if(error.code==='PROVIDER_KEY_CHANGED'&&form.isConnected){
        const source=cardSource(draft);
        confirmKeyChange([source.name],draft.fields.key?.trim()?'确认使用本次密钥':'确认清除密钥',()=>{
          if(form.isConnected)autoSave(error.keyRevisions[source.id]);
        });
      }
      error.message=draft.error;
      throw error;
    }
    async function persist(source,updates=[],expectedModels=[],expectedKeyRevision=draft.source.keyRevision){
      const previousCaption=ai().assign.caption;
      const result=await updateModels('card',{source,kind:draft.kind,expectedExisting:!draft.isNew,
        expectedBaseUrl:draft.source.baseUrl,expectedKeyRevision,updates,expectedModels}).catch(report);
      if(updates.length){
        const saved=new Map(result.state.settings.ai.models.map(model=>[model.id,model]));
        for(const [id] of updates)confirmedModels.set(id,saved.get(id)||null);
      }
      draft.error='';draft.conflict=false;errorBox.hidden=true;discard.parentElement.hidden=true;
      if(previousCaption&&!ai().assign.caption){
        P().toast('已取消图片转述绑定');
        if(draft.pending)draft.status+='。已取消图片转述绑定';
      }else if(!result.autoChatId)P().toast(source.key?'密钥已保存':'已保存');
      return result;
    }
    // Keep upper inputs and focus intact. Only consume field versions included in this write.
    let revision=0,inFlight;
    const versions={},acknowledged={};
    function flush(expectedKeyRevision){
      const id=draft.source.id;
      if(inFlight?.revision===revision&&expectedKeyRevision===undefined)return inFlight.job;
      if((!draftChanged(draft)&&!queues.has(id))||connectionIssue(draft))return queues.get(id);
      if(!Object.keys(draft.fields).length&&!draft.isNew)return queues.get(id);
      const fields={...draft.fields},snapshot={...versions};
      const job=enqueue(draft,async()=>{
        for(const name of Object.keys(fields))if(snapshot[name]<=acknowledged[name])delete fields[name];
        const issue=connectionIssue(draft,fields);
        if(issue)throw new Error(issue);
        const saved=sourceFor(id);
        if(!draft.isNew&&!Object.keys(fields).length)return;
        const source=draft.isNew?{...draft.source,...fields}:{id,...fields};
        if(source.name!==undefined)source.name=source.name.trim();
        if(source.baseUrl!==undefined)source.baseUrl=source.baseUrl.trim();
        if(source.key?.trim()||source.clearKey||source.baseUrl!==undefined)checkKeySavingAvailable(saved);
        let result;
        try{result=await persist(source,[],[],expectedKeyRevision);}
        catch(error){
          if(saved){
            heading.textContent=saved.name;subtitle.textContent=saved.baseUrl;subtitle.hidden=false;
            header.querySelector('[data-provider-menu]').setAttribute('aria-label',saved.name+'更多操作');
          }
          if(source.clearKey&&!draft.conflict&&snapshot.clearKey===versions.clearKey){
            delete draft.fields.clearKey;form.elements.clearKey.checked=false;showNote();
          }
          if(source.kinds&&snapshot.kinds===versions.kinds){
            delete draft.fields.kinds;delete draft.fields.replaceKinds;syncKindButtons();
          }
          if(source.protocol&&snapshot.protocol===versions.protocol&&saved){
            delete draft.fields.protocol;
            if(form.elements?.protocol){
              if(globalThis.window?.PipiPicker?.set&&form.elements.protocol.classList?.contains('pipi-picker-input'))window.PipiPicker.set(form.elements.protocol,saved.protocol||'openai-compatible');
              else form.elements.protocol.value=saved.protocol||'openai-compatible';
            }
            refreshPreview();
          }
          throw error;
        }
        const current=sourceFor(id);
        draft.isNew=false;
        for(const other of drafts.values())if(other.source.id===id){
          // A name-only save must not acknowledge another window's key rotation.
          if(source.key?.trim()||source.clearKey||!saved||source.baseUrl!==undefined&&endpoint(source.baseUrl)!==endpoint(saved.baseUrl))other.source=current;
          else other.source={...other.source,name:current.name,protocol:current.protocol,kinds:current.kinds,allowNoKey:current.allowNoKey,noKeyReady:current.noKeyReady,localAccessPending:current.localAccessPending};
        }
        for(const name of Object.keys(fields)){
          acknowledged[name]=snapshot[name];
          if(versions[name]===snapshot[name])delete draft.fields[name];
        }
        keepPosition(()=>{
          if(draft.fields.name===undefined){
            heading.textContent=current.name;form.elements.name.value=current.name;
            header.querySelector('[data-provider-menu]').setAttribute('aria-label',current.name+'更多操作');
          }
          if(draft.fields.baseUrl===undefined){
            subtitle.textContent=current.baseUrl;subtitle.hidden=false;form.elements.baseUrl.value=current.baseUrl;
          }
          if(draft.fields.key===undefined)form.elements.key.value='';
          if(draft.fields.clearKey===undefined)form.elements.clearKey.checked=false;
          options.hidden=!current.keySet;
          syncKindButtons();
          refreshPreview();
          showNote();
          if(source.id==='pipi')paint();
          syncInventory(document.querySelector('#view'));
        });
        if(result.autoChatId)finishChatSelection(result.autoChatId);
        else if(draft.kind==='chat')P().continueChatModelGuide?.();
      });
      inFlight={revision,job};
      const done=()=>{if(inFlight?.job===job)inFlight=null;};
      job.then(done,done);
      return job;
    }
    draft.flush=flush;
    function autoSave(expected){
      return run(()=>flush(expected));
    }
    const commitField=event=>{
      const name=event.target?.name;
      if(name==='protocol'){
        versions.protocol=++revision;
        draft.fields.protocol=event.target.value;
        draft.catalog=null;results=new WeakMap();draft.pages.available=0;draft.status='';draft.pending=null;
        fetchButton.disabled=false;fetchButton.textContent='获取模型列表';paint(false);showStatus();
        refreshPreview();
        return autoSave();
      }
      if(['name','baseUrl','key','clearKey'].includes(name))return autoSave();
    };
    form.onchange=commitField;
    form.addEventListener?.('blur',commitField,true);
    form.onsubmit=event=>{event.preventDefault();return autoSave();};
    function saveModel(id,change,read=()=>null){
      const connection=flush();
      return enqueue(draft,async()=>{
        await connection;
        const issue=connectionIssue(draft);
        if(issue)throw new Error(issue);
        const current=read();
        const updated=change(current);
        if(updated){
          if(cardModels(draft).some(item=>item.id!==id&&item.model===updated.model))throw new Error('这个型号已经添加');
          if(updated.kind==='chat'&&!updated.capabilities.includes('text'))throw new Error('聊天模型需要文本能力');
        }
        const hadReadyChat=availableModels(ai(),'chat').length>0;
        const result=await persist({id:draft.source.id},[[id,updated]],[[id,current]]);
        draft.previewModelId=updated?.id;
        refreshPreview();
        paint(true,true);
        if(result.autoChatId)finishChatSelection(result.autoChatId);
        else if(updated?.kind==='chat'){
          P().continueChatModelGuide?.();
          if(!hadReadyChat&&!ai().assign.chat&&availableModels(ai(),'chat').length>0&&document.querySelector('#view')?.dataset?.route==='providers'){
            P().toast('已入库首个对话模型，可前往「发现 → 模型配置」设为聊天主模型');
          }
        }
      });
    }
    // Refresh provider declarations independently of edits, preserving manual overrides.
    function syncDeclarations(request){
      return enqueue(draft,async()=>{
        if(draft.pending!==request||connectionIssue(draft))return;
        const listed=new Map(draft.catalog.map(item=>[item.model,item])),updates=[],expected=[];
        for(const model of cardModels(draft)){
          const item=listed.get(model.model);
          if(!item?.discovery?.providerFields?.length||item.discovery.model!==model.model)continue;
          const {discovery,capabilities}=configuredInfo(model,item);
          if(JSON.stringify(discovery)===JSON.stringify(model.discovery))continue;
          expected.push([model.id,model]);updates.push([model.id,{...model,discovery,capabilities}]);
        }
        if(updates.length){
          await persist({id:draft.source.id},updates,expected);
          syncInventory(document.querySelector('#view'));
        }
      });
    }
  }
  let preferencesExpanded=false,advExpanded=false,captionSaving=false;
  const captionDraftKey='pipi.caption-prompt-draft';
  const emptyCaptionPrompt='点击填写转述要求';
  const modelPreferences={
    chat:{label:'聊天主模型',kind:'chat'},
    caption:{label:'图片转述模型',kind:'chat'},
    tts:{label:'发语音模型',kind:'tts'},
    image:{label:'拍照与生图',kind:'image'},
    stt:{label:'语音转文字',kind:'stt'},
    voiceUnderstanding:{label:'语音条理解',kind:'stt',follow:'跟随语音转文字'},
    compress:{label:'整理与记忆模型',kind:'chat',follow:'跟随聊天主模型'},
    embedding:{label:'嵌入模型',kind:'embedding'},
    rerank:{label:'重排序模型',kind:'rerank'}
  };
  const CONTEXT_PRESETS=[
    {id:'light',title:'省流模式',sub:'更省额度',strategy:'summary',triggerRatio:0.55,keepRecentRatio:0.25},
    {id:'balanced',title:'均衡推荐',sub:'默认推荐',strategy:'summary',triggerRatio:0.70,keepRecentRatio:0.30},
    {id:'long',title:'长记忆',sub:'留更多原话',strategy:'summary',triggerRatio:0.85,keepRecentRatio:0.40}
  ];
  const contextPresetId=settings=>{
    if((settings.strategy||'summary')==='truncate')return '';
    const tr=Math.round((settings.triggerRatio??0.7)*100),kr=Math.round((settings.keepRecentRatio??0.3)*100);
    const hit=CONTEXT_PRESETS.find(p=>Math.round(p.triggerRatio*100)===tr&&Math.round(p.keepRecentRatio*100)===kr);
    return hit?hit.id:'';
  };
  function openProviders(kind='chat',sourceId='',options={}){
    restoreCategory(kind,sourceId);
    pendingAddProvider=Boolean(options.add);
    E().openSettings('providers');
  }
  function preferenceRow(label,key,value,hint=''){
    return `<button type="button" class="model-preference-row" data-model-pref="${key}"><span class="preference-copy"><strong>${esc(label)}</strong>${hint?`<small>${esc(hint)}</small>`:''}</span><span class="preference-value" title="${esc(value)}">${esc(value)}</span>${P().icons.chevron}</button>`;
  }
  function ttsModels(current){return availableModels(current.ai,'tts');}
  function voiceSetupHint(settings){
    return availableModels(settings,'tts').length
      ?'请在「发现 → 模型配置 → 发语音模型」中选择语音模型。'
      :'请先在「发现 → 模型仓库」添加或启用语音模型，再到「发现 → 模型配置 → 发语音模型」中选择。';
  }
  function compressionSettings(){return {...Object.fromEntries(config.modules.find(module=>module.id==='compression')?.settings.map(setting=>[setting.key,setting.default])||[]),...config.settings?.compression};}
  function renderCaptionPrompt(){
    const setting=config.modules.find(module=>module.id==='caption').settings.find(setting=>setting.key==='prompt');
    const saved=config.settings.caption.prompt;
    let draftPrompt=null;try{draftPrompt=sessionStorage.getItem(captionDraftKey);}catch{}
    const value=draftPrompt??saved;
    return `<form id="caption-preferences-form" class="form-block caption-preferences-form">
      <details class="caption-prompt-details">
        <summary><span id="caption-prompt-label">${esc(setting.label)}</span><span class="caption-prompt-preview"><span>${esc(value||emptyCaptionPrompt)}</span></span></summary>
        <textarea id="caption-prompt" aria-labelledby="caption-prompt-label" name="prompt" rows="2" maxlength="${setting.maxLength}" ${captionSaving?'readonly':''}>\n${esc(value)}</textarea>
        <button type="submit" class="link-action" ${captionSaving||value===saved?'disabled':''}>保存</button>
      </details>
    </form>`;
  }
  function preferenceId(purpose){
    const settings=ai(),id=settings.assign?.[purpose];
    if(purpose!=='compress')return id;
    const legacy=settings.explicitPurposes?.compress?'':config.settings?.memory?.summaryModelId;
    const ready=new Set(availableModels(settings,'chat').map(model=>model.id));
    return [id,legacy].find(candidate=>ready.has(candidate))||'';
  }
  function renderPreferences(current,{timezoneLabel=''}={}){
    config=current;
    const settings=compressionSettings(),summarize=settings.strategy!=='truncate';
    const activeCtx=contextPresetId(settings);
    const activeCtxTitle=CONTEXT_PRESETS.find(p=>p.id===activeCtx)?.title||(summarize?'自定义':'按轮次裁剪');
    const models=ai().models||[],assign=ai().assign||{};
    const status=chatStatus(),available=availableModels(ai()),empty=!available.length;
    const availableSet=new Set(available.map(model=>model.id));
    const label=id=>models.find(model=>model.id===id)?.model||'';
    // 停用或缺密钥时保留原分配，所有默认槽位统一展示清晰状态。
    const slotValue=purpose=>{
      const rawId=purpose==='compress'
        ?(assign.compress||(!ai().explicitPurposes?.compress?config.settings?.memory?.summaryModelId:''))
        :assign[purpose];
      const follow=modelPreferences[purpose].follow||'';
      if(!rawId)return {text:follow||'未选择',cls:follow?'':' is-empty'};
      const model=models.find(item=>item.id===rawId);
      if(!model)return {text:follow||'未选择',cls:follow?'':' is-empty'};
      const ready=availableSet.has(model.id)&&(purpose!=='caption'||model.capabilities?.includes('image'));
      if(ready)return {text:model.model,cls:''};
      const source=sourceFor(model.sourceId);
      if(model.enabled===false||source?.enabled===false)return {text:`${model.model} · 已停用`,cls:' is-paused'};
      if(!source||(!source.keySet&&!source.noKeyReady))return {text:`${model.model} · 未就绪（缺密钥）`,cls:' is-unready'};
      return {text:`${model.model} · 未就绪`,cls:' is-unready'};
    };
    const coreRow=(purpose,title=modelPreferences[purpose].label,custom)=>{
      const info=custom??slotValue(purpose);
      return `<button type="button" class="mh-row" data-model-pref="${purpose}">
      <span class="mh-row-copy"><strong>${esc(title)}</strong></span>
      <span class="mh-row-val${info.cls}" title="${esc(info.text)}">${esc(info.text)}</span>${P().icons.chevron}
    </button>`;
    };
    const fallbackIds=assign.chatFallbacks||[];
    const fallbackNames=fallbackIds.map(label).filter(Boolean);
    const fallbackUnready=fallbackIds.length>0&&fallbackIds.every(id=>!availableSet.has(id));
    const fallbackInfo=fallbackNames.length
      ?{text:fallbackNames.join('、')+(fallbackUnready?' · 未就绪':''),cls:fallbackUnready?' is-unready':''}
      :{text:'未选择',cls:' is-empty'};
    return `<div class="model-ui model-preferences mh-hub">
      ${empty?'<p class="mh-footer-note">还没有可用模型，可以回到「发现 → 模型仓库」添加。</p>':''}
      <p class="mh-group-label" id="model-chat-heading">默认模型</p>
      <section class="mh-group model-preference-group" aria-labelledby="model-chat-heading">
        ${coreRow('chat')}
        ${coreRow('fallbacks','备用回退模型',fallbackInfo)}
        ${coreRow('caption')}
        ${renderCaptionPrompt()}
        ${coreRow('tts')}
        ${coreRow('image')}
        ${coreRow('stt')}
        ${coreRow('voiceUnderstanding')}
      </section>
      ${!status.ready&&(!empty||assign.chat||assign.chatFallbacks?.length)?`<p class="mh-footer-note">${esc(status.hint)}</p>`:''}
      <p class="mh-group-label" id="model-retrieval-heading">记忆与检索</p>
      <section class="mh-group" aria-labelledby="model-retrieval-heading">
        ${coreRow('compress')}
        ${coreRow('embedding')}
        ${coreRow('rerank')}
      </section>
      <p class="mh-group-label" id="model-context-heading">对话策略</p>
      <section class="mh-group" aria-labelledby="model-context-heading">
        <details class="mh-fold" data-model-adv-fold ${advExpanded?'open':''}>
          <summary class="mh-row mh-fold-summary">
            <span class="mh-row-copy"><strong>长对话整理策略</strong></span>
            <span class="mh-row-val">${esc(activeCtxTitle)}</span>
            ${P().icons.chevron}
          </summary>
          <div class="mh-fold-body" aria-labelledby="model-context-heading">
            <p class="mh-sub-label">长对话整理方式</p>
            <div class="mh-preset-grid" role="group" aria-label="长对话整理档位">
              ${CONTEXT_PRESETS.map(p=>`<button type="button" class="mh-preset-opt${activeCtx===p.id?' is-active':''}" data-ctx-preset="${p.id}" aria-pressed="${activeCtx===p.id}"><strong>${esc(p.title)}</strong><small>${esc(p.sub)}</small></button>`).join('')}
            </div>
            <details class="model-context-details mh-nested-fold" ${preferencesExpanded?'open':''}><summary>微调上下文细节参数</summary>
              ${preferenceRow('处理方式','strategy',summarize?'总结较早聊天':'按轮次裁剪')}
              ${preferenceRow('触发比例','triggerRatio',Math.round(settings.triggerRatio*100)+'%','达到上下文容量的这个比例时处理')}
              ${summarize?preferenceRow('保留最近原话','keepRecentRatio',Math.round(settings.keepRecentRatio*100)+'%','整理旧聊天时，尽量保留最近 16 轮'):''}
              ${preferenceRow('最多历史轮数','maxTurns',settings.maxTurns===-1?'不限':settings.maxTurns+' 轮')}
              ${summarize?'':preferenceRow('每次裁剪轮数','dropTurns',settings.dropTurns+' 轮')}
              ${summarize?preferenceRow('整理要求','prompt',settings.prompt?'已自定义':'默认'):''}
            </details>
          </div>
        </details>
      </section>
    </div>`;
  }
  async function saveCompression(values){
    const result=await P().api('/api/engine/modules',{id:'compression',values});P().setState(result.state);config=await E().refreshConfig();P().closePage(false);P().refresh();P().toast('设置已保存');
  }
  function choosePreferenceModel(purpose){
    const {label,kind,follow}=modelPreferences[purpose];
    const models=availableModels(ai(),kind).filter(model=>purpose!=='caption'||model.capabilities?.includes('image'));
    const options=[{value:'',label:follow||'未选择'},...models.map(model=>({
      value:model.id,
      label:model.model,
      detail:(sourceFor(model.sourceId)?.name||'')+' · '+modelDetail(model),
      warning:kind==='chat'?(globalThis.window?.PipiChatReadiness?.chatModelNameWarning?.(model)||''):''
    }))];
    const needed=purpose==='caption'?'支持识图的对话模型':kind==='chat'?'对话模型':label;
    singleChoiceSheet(label,options,preferenceId(purpose)||'',async (value,form)=>{
      if(value===undefined)throw new Error('请选择模型');
      await updateModels('assign',{assign:{[purpose]:value}});
      if(form.isConnected)P().closePage(false);
      if(document.querySelector('#view .model-repo'))updateGroup();else P().refresh();
      if(purpose==='chat'&&value)finishChatSelection(value);
    },{name:'preference-model',note:models.length?'':purpose==='tts'?voiceSetupHint(ai()):`可以在「发现 → 模型仓库」添加并启用${needed}。`});
    if(kind==='chat')refreshSaved(document.querySelector('#overlay > .model-sheet'));
  }
  function chooseFallbacks(){
    const initial=[...(ai().assign.chatFallbacks||[])];let selected=[...initial];
    const available=new Set(availableModels(ai()).map(item=>item.id));
    const models=ai().models.filter(model=>model.kind==='chat'&&(available.has(model.id)||selected.includes(model.id)));
    sheet('回退模型','<p class="small-note">网络波动、超时或限流时按已选顺序自动切换；密钥错、余额不足、内容被拒或半路断流后不会自动重发。</p><div id="model-fallback-choices"></div>',async form=>{await updateModels('assign',{assign:{chatFallbacks:selected}});if(form.isConnected)P().closePage(false);P().refresh();});
    const root=document.querySelector('#model-fallback-choices');
    root.closest('form').hasUnsavedDraft=()=>selected.length!==initial.length||selected.some((id,index)=>id!==initial[index]);
    const paint=()=>{
      const ordered=[...selected.map(id=>models.find(model=>model.id===id)).filter(Boolean),...models.filter(model=>model.enabled!==false&&!selected.includes(model.id))];
      root.innerHTML=ordered.map(model=>{
        const index=selected.indexOf(model.id);
        const warning=globalThis.window?.PipiChatReadiness?.chatModelNameWarning?.(model)||'';
        return `<div class="fallback-choice"><label class="choice-row assignment-option"><span>${index>=0?`${index+1}. `:''}${esc(model.model)}<small data-choice-detail>${esc((sourceFor(model.sourceId)?.name||'')+' · '+modelDetail(model))}</small>${warning?`<small class="choice-warning">${esc(warning)}</small>`:''}</span><input type="checkbox" data-fallback-choice="${esc(model.id)}" ${index>=0?'checked':''}></label>${index>=0?`<span class="fallback-order"><button type="button" data-fallback-move="${index}" data-direction="-1" aria-label="上移 ${esc(model.model)}" ${index===0?'disabled':''}>${icon('up')}</button><button type="button" data-fallback-move="${index}" data-direction="1" aria-label="下移 ${esc(model.model)}" ${index===selected.length-1?'disabled':''}>${icon('down')}</button></span>`:''}</div>`;
      }).join('')||'<p class="small-note">请先添加对话模型。</p>';
      refreshSaved(root);
      root.querySelectorAll('[data-fallback-choice]').forEach(input=>input.onchange=()=>{if(input.checked){if(selected.length===20){input.checked=false;P().toast('最多选择 20 个回退模型');return;}selected.push(input.dataset.fallbackChoice);}else selected=selected.filter(id=>id!==input.dataset.fallbackChoice);paint();});
      root.querySelectorAll('[data-fallback-move]').forEach(control=>control.onclick=()=>{const from=Number(control.dataset.fallbackMove),to=from+Number(control.dataset.direction);[selected[from],selected[to]]=[selected[to],selected[from]];paint();});
    };paint();
  }
  function editCompression(key){
    const settings=compressionSettings();
    if(key==='strategy'){
      singleChoiceSheet('上下文处理方式',[
        {value:'summary',label:'总结较早聊天',detail:'将较早内容整理成摘要，保留最近原话'},
        {value:'truncate',label:'按轮次裁剪',detail:'不生成摘要，减少发送给模型的早期轮次'}
      ],settings.strategy||'summary',strategy=>saveCompression({strategy}),{name:'strategy'});
      return;
    }
    const setting=config.modules.find(module=>module.id==='compression').settings.find(item=>item.key===key),percent=['triggerRatio','keepRecentRatio'].includes(key),value=percent?Math.round(settings[key]*100):settings[key];
    const controls=key==='prompt'?`<label class="edit-field"><span>整理要求</span><textarea name="value" maxlength="16000" placeholder="留空使用默认整理要求">${esc(value)}</textarea></label>`:`<label class="edit-field"><span>${esc(setting.label)}${percent?'（%）':''}</span><input name="value" type="number" value="${esc(value)}" min="${percent?setting.min*100:setting.min}" max="${percent?setting.max*100:setting.max}" step="1" required></label>`;
    sheet(setting.label,`<div class="form-block">${controls}</div>${setting.hint?`<p class="small-note">${esc(setting.hint)}</p>`:''}`,form=>saveCompression({[key]:key==='prompt'?form.elements.value.value:Number(form.elements.value.value)/(percent?100:1)}));
  }
  function bindPreferences({chooseChat=false}={}){
    if(chooseChat)choosePreferenceModel('chat');
    const advFold=document.querySelector('[data-model-adv-fold]');if(advFold)advFold.ontoggle=()=>{advExpanded=advFold.open;};
    const details=document.querySelector('.model-context-details');if(details)details.ontoggle=()=>{preferencesExpanded=details.open;};
    document.querySelectorAll('[data-model-pref]').forEach(control=>control.onclick=()=>{const key=control.dataset.modelPref;if(Object.hasOwn(modelPreferences,key))choosePreferenceModel(key);else if(key==='fallbacks')chooseFallbacks();else editCompression(key);});
    document.querySelectorAll('[data-ctx-preset]').forEach(btn=>btn.onclick=()=>{
      const preset=CONTEXT_PRESETS.find(p=>p.id===btn.dataset.ctxPreset);if(!preset)return;
      run(async()=>{
        const result=await P().api('/api/engine/modules',{id:'compression',values:{strategy:preset.strategy,triggerRatio:preset.triggerRatio,keepRecentRatio:preset.keepRecentRatio}});
        P().setState(result.state);config=await E().refreshConfig();P().refresh();P().toast('已切换为'+preset.title);
      });
    });
    const form=document.querySelector('#caption-preferences-form');
    if(!form)return;
    const input=form.elements.prompt,button=form.querySelector('[type="submit"]');
    const captionDetails=form.querySelector('details'),preview=form.querySelector('.caption-prompt-preview');
    const previewText=preview.firstElementChild||preview;
    form.querySelector('summary').onclick=event=>{
      if(captionDetails.open)return;
      event.preventDefault();
      captionDetails.open=true;
      input.focus({preventScroll:true});
    };
    input.oninput=()=>{
      const changed=input.value!==config.settings.caption.prompt;
      try{if(changed)sessionStorage.setItem(captionDraftKey,input.value);else sessionStorage.removeItem(captionDraftKey);}catch{}
      previewText.textContent=input.value||emptyCaptionPrompt;
      preview.classList.toggle('is-empty',!input.value);
      button.disabled=!changed;
    };
    form.onsubmit=event=>{
      event.preventDefault();
      if(captionSaving||button.disabled)return;
      return run(async()=>{
        const prompt=input.value;
        captionSaving=true;
        button.disabled=true;
        input.readOnly=true;
        try{
          const result=await P().api('/api/engine/modules',{id:'caption',values:{prompt}});
          P().setState(result.state);
          config=await E().refreshConfig();
          try{sessionStorage.removeItem(captionDraftKey);}catch{}
          const openCaption=document.querySelector('#caption-preferences-form details[open]');
          if(openCaption)openCaption.open=false;
          P().toast('转述要求已保存');
        }finally{
          captionSaving=false;
          if(document.querySelector('#caption-preferences-form'))P().refresh();
        }
      });
    };
  }
  function editRelay(){
    let expectedKeyRevisions=Object.fromEntries(groups.map(({id})=>[id,sourceFor(id)?.keyRevision])),allowUnverified=false,completed=false;
    const purposeNames={chat:'对话主模型',tts:'发语音模型',image:'拍照与生图',stt:'语音转文字',voiceUnderstanding:'语音条理解',embedding:'嵌入模型',rerank:'重排序模型'};
    const paintProbe=results=>{
      for(const {id} of groups){
        const result=results.find(item=>item.id===id),status=root.querySelector(`[data-relay-probe="${id}"]`);
        if(!status)continue;
        status.hidden=!result;
        status.dataset.status=result?.status||'';
        status.textContent=result?result.message:'';
        if(result?.status==='ok')status.insertAdjacentHTML('afterbegin',window.Pipi.uiIcon('check')+' ');
      }
    };
    const paintPurposes=(rows=[])=>{
      for(const {id} of groups){
        const box=root.querySelector?.(`[data-relay-purposes="${id}"]`);
        if(!box)continue;
        const list=rows.filter(item=>item.sourceId===id);
        box.hidden=!list.length;
        box.innerHTML=list.map(row=>{
          const label=purposeNames[row.purpose]||row.purpose;
          if(row.status==='verified'){
            return `<div class="relay-purpose-row" data-purpose-status="verified"><span class="relay-purpose-name">${esc(label)}</span><span class="relay-purpose-state is-verified">已绑定 · ${esc(row.model||'')}</span></div>`;
          }
          if(row.status==='missing'){
            return `<div class="relay-purpose-row" data-purpose-status="missing"><span class="relay-purpose-name">${esc(label)}</span><span class="relay-purpose-state is-missing">未在列表检测到，未盲绑</span></div>`;
          }
          const kept=row.model?`保留原选择（${row.model}）`:'保留原选择（未改动）';
          return `<div class="relay-purpose-row" data-purpose-status="preserved"><span class="relay-purpose-name">${esc(label)}</span><span class="relay-purpose-state is-preserved">${esc(kept)}</span></div>`;
        }).join('');
      }
    };
    const fields=groups.map(group=>{
      const source=sourceFor(group.id)||{};
      const stateBadge=`<span class="relay-group-state${source.keySet?' is-set':''}" data-relay-state="${group.id}">${source.keySet?'已配置':'未配置'}</span>`;
      return `<div class="relay-key-group"><div class="relay-group-head"><span class="relay-group-badge">${esc(group.label)}</span>${stateBadge}</div>${group.id==='pipi-auxiliary'?'<small class="repo-aux">语音转文字 · 嵌入 · 重排序</small>':''}${input('API Key',group.id,'',source.keySet?'已保存，留空保留':'填写该分组 API Key','password')}<p class="relay-probe-status" data-relay-probe="${group.id}" role="status" hidden></p><div class="relay-purpose-list" data-relay-purposes="${group.id}" hidden></div></div>`;
    }).join('');
    sheet('屁屁自己的站',`<p class="relay-intro">请填写 choupi.tech 对应分组的密钥。仅免费读取模型列表验证，不会产生模型调用费用。仅自动绑定列表中检测到的型号，未检测到的用途不会盲绑，已有选择会原样保留。</p><p class="relay-result-banner" data-relay-summary role="status" hidden></p><div class="form-block relay-form-block">${fields}</div><button type="button" class="primary-btn modal-submit" data-relay-save-unverified hidden>仍要保存</button>`,async form=>{
      if(completed){P().closePage(false);return;}
      const keys=Object.fromEntries(groups.map(({id})=>[id,form.elements[id].value.trim()]));
      for(const {id} of groups)if(keys[id])checkKeySavingAvailable(sourceFor(id));
      let result;
      try{result=await updateModels('station',{keys,expectedKeyRevisions,probe:true,allowUnverified});}
      catch(error){
        allowUnverified=false;
        if(['STATION_PROBE_FAILED','STATION_PROBE_WARNING'].includes(error.code)&&form.isConnected){
          paintProbe(error.probeResults);
          paintPurposes([]);
          showWarning(error.code==='STATION_PROBE_WARNING');
          const first=root.querySelector('[data-relay-probe][data-status="error"],[data-relay-probe][data-status="warning"]');
          const body=root.querySelector('.modal-body');
          if(first&&body)body.scrollTop+=first.getBoundingClientRect().top-body.getBoundingClientRect().top-12;
          return;
        }
        if(error.code!=='PROVIDER_KEY_CHANGED'||!form.isConnected)throw error;
        const names=groups.filter(({id})=>Object.hasOwn(error.keyRevisions,id)).map(group=>group.label);
        confirmKeyChange(names,'确认使用本次密钥',()=>{
          if(!form.isConnected)return;
          expectedKeyRevisions={...expectedKeyRevisions,...error.keyRevisions};
          form.requestSubmit();
        });
        return;
      }
      const {unconfiguredGroups,purposeResults=[]}=result;
      const missing=groups.filter(group=>unconfiguredGroups?.includes(group.id)).map(group=>group.label);
      const warnings=result.probeResults?.filter(item=>item.status==='warning').map(item=>item.message||item.label+'尚未验证，请稍后重试。')||[];
      const extra=(missing.length?' '+missing.join('、')+'有模型需要手动配置。':'')+
        (warnings.length?' '+warnings.join('。'):'');
      if(!form.isConnected)return;
      if(result.probeResults?.some(item=>item.id==='pipi'&&item.status==='warning')){
        P().closePage(false);updateGroup();
        P().actionSheet('密钥已保存，对话尚未验证。请稍后重新填写对话密钥再试。'+extra,[{label:'重新验证密钥',run:editRelay}]);return;
      }
      if(Array.isArray(purposeResults)&&purposeResults.length&&root.querySelector?.('[data-relay-purposes="pipi"]')){
        completed=true;
        expectedKeyRevisions=Object.fromEntries(groups.map(({id})=>[id,sourceFor(id)?.keyRevision]));
        for(const {id} of groups){
          if(form.elements[id])form.elements[id].value='';
          const src=sourceFor(id);
          const badge=root.querySelector?.(`[data-relay-state="${id}"]`);
          if(badge){badge.textContent=src?.keySet?'已配置':'未配置';badge.classList.toggle('is-set',Boolean(src?.keySet));}
          if(form.elements[id])form.elements[id].placeholder=src?.keySet?'已保存，留空保留':'填写该分组 API Key';
        }
        paintProbe(result.probeResults||[]);
        paintPurposes(purposeResults);
        const summary=root.querySelector?.('[data-relay-summary]');
        const verifiedCount=purposeResults.filter(r=>r.status==='verified').length;
        const missingCount=purposeResults.filter(r=>r.status==='missing').length;
        const preservedCount=purposeResults.filter(r=>r.status==='preserved').length;
        if(summary){
          summary.hidden=false;
          summary.textContent=`核验完成：已绑定 ${verifiedCount} 项`+(missingCount?`，未检测到 ${missingCount} 项（未盲绑）`:'')+(preservedCount?`，保留原选择 ${preservedCount} 项`:'');
        }
        button.textContent='完成';
        setTimeout(()=>{if(completed&&button.isConnected)button.textContent='完成';},0);
        updateGroup();
        if(result.autoChatId&&chatStatus().ready&&result.autoChatId===ai().assign.chat){
          P().toast('已帮你选好 '+chatStatus().model.model+extra);
          P().finishChatModelGuide?.();
        }else if(keys.pipi&&!ai().assign.chat){
          P().continueChatModelGuide?.();
          P().toast('密钥已保存。请到「发现 → 模型配置」选择聊天主模型。'+extra);
        }else{
          P().toast(extra?'密钥已保存。'+extra:'密钥已保存并完成用途核验');
        }
        const body=root.querySelector('.modal-body');
        if(body)body.scrollTop=0;
        return;
      }
      P().closePage(false);updateGroup();
      if(result.autoChatId&&chatStatus().ready&&result.autoChatId===ai().assign.chat){
        P().toast('已帮你选好 '+chatStatus().model.model+extra);
        P().finishChatModelGuide?.();return;
      }
      if(keys.pipi&&!ai().assign.chat){
        P().continueChatModelGuide?.();
        P().toast('密钥已保存。请到「发现 → 模型配置」选择聊天主模型。'+extra);return;
      }
      P().toast(extra?'密钥已保存。'+extra:'密钥已保存');
    },'一键配置');
    const root=document.querySelector('#overlay > .page-editor'),button=root.querySelector('.modal-submit');
    const warningButton=root.querySelector('[data-relay-save-unverified]');
    button.after?.(warningButton);
    function showWarning(show){warningButton.hidden=!show;button.hidden=show;}
    warningButton.onclick=()=>{
      if(button.disabled)return;
      showWarning(false);allowUnverified=true;root.querySelector('form').requestSubmit();
    };
    root.oninput=()=>{
      allowUnverified=false;completed=false;button.textContent='一键配置';showWarning(false);paintProbe([]);paintPurposes([]);
      const summary=root.querySelector?.('[data-relay-summary]');if(summary)summary.hidden=true;
    };
    button.id='relay-auto';
  }
  function captureDrafts(){
    return [...drafts.values()].map(draft=>{
      const {id,name,baseUrl,builtin,template,kinds,keySet,keyRevision,protocol,allowNoKey,noKeyReady,localAccessPending}=draft.source;
      const {name:editedName,baseUrl:editedUrl,clearKey,key,protocol:editedProtocol,kinds:editedKinds,replaceKinds}=draft.fields;
      const needsKey=Boolean(key||draft.needsKey);
      const visible=draft.kind===category&&id===expanded;
      return {source:{id,name,baseUrl,builtin,template,kinds,keySet,keyRevision,protocol,allowNoKey,noKeyReady,localAccessPending},kind:draft.kind,isNew:draft.isNew,
        fields:{name:editedName,baseUrl:editedUrl,clearKey:needsKey?undefined:clearKey,...(editedProtocol!==undefined&&{protocol:editedProtocol}),...(editedKinds!==undefined&&{kinds:editedKinds,replaceKinds})},
        needsKey,
        catalog:visible?draft.catalog?.map(({model,kind,known,capabilities,capacity,discovery,catalogPending})=>({model,kind,known,capabilities,capacity,discovery,catalogPending}))??null:null,
        query:draft.query,status:visible&&draft.catalog?draft.status:'',advanced:draft.advanced,pages:draft.pages};
    });
  }
  function restoreDrafts(saved){
    const sources=P().getState().settings.ai.sources;
    for(const draft of saved){
      const pendingKeyEdit=draft.needsKey||draft.fields.clearKey||draft.fields.baseUrl!==undefined;
      const current=!draft.isNew&&!pendingKeyEdit&&sources.find(source=>source.id===draft.source.id);
      drafts.set(draftKey(draft.source.id,draft.kind),{...draft,source:current||draft.source});
    }
  }
  function restoreCategory(value,id){if(categories.some(item=>item.id===value))category=value;expanded=id||'';}
  function backFromSource(){return leaveSource(()=>showSource(''));}
  async function leaveSource(next){
    const id=expanded,key=draftKey(id),draft=drafts.get(key);
    if(!draft)return next();
    const pending=draft.error?queues.get(id):draft.flush?.();
    if(pending){
      try{await pending;await queues.get(id);}catch(error){P().toast(error.message);return;}
      if(draftKey(expanded)!==key||drafts.get(key)!==draft)return;
    }
    if(!draftChanged(draft))return next();
    P().confirmDialog('有未保存的修改','将放弃当前分类中这张卡片的修改。',async()=>{
      P().closePage(false);await P().afterOverlayBack();
      if(draftKey(expanded)!==key||drafts.get(key)!==draft)return;
      drafts.delete(key);
      showSource('');
      next();
    },'放弃并离开',{destructive:false,cancelLabel:'继续编辑',refreshAfter:false});
  }
  function draftChanged(draft){
    const source=sourceFor(draft.source.id)||draft.source;
    if(draft.isNew&&(source.name.trim()||source.baseUrl.trim()))return true;
    if(draft.needsKey)return true;
    return Object.entries(draft.fields).some(([key,value])=>{
      if(key==='replaceKinds')return false;
      if(key==='key')return Boolean(value.trim());
      if(key==='clearKey')return value===true;
      if(key==='kinds')return !sameKinds(value,source.kinds);
      if(key==='protocol')return value!==(source.protocol||'openai-compatible');
      return value!==(source[key]??'');
    });
  }
  function hasUnsavedDraft(){return [...drafts.values()].some(draftChanged);}
  function reset(){drafts.clear();testing.clear();expanded='';category='chat';advExpanded=false;preferencesExpanded=false;pendingAddProvider=false;try{sessionStorage.removeItem(captionDraftKey);}catch{}}
  window.PipiModels={availableModels,modelSummary,savedPins,ttsModels,voiceSetupHint,openProviders,render,bind,renderPreferences,bindPreferences,singleChoiceSheet,getCategory:()=>category,getExpanded:()=>expanded,captureDrafts,restoreDrafts,restoreCategory,leaveSource,backFromSource,hasUnsavedDraft,reset};
})();
