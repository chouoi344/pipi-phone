// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
(() => {
  const P=()=>window.Pipi,E=v=>P().esc(v),cache=new Map();
  const historyDates=new WeakMap();
  function weatherCredit(w){
    if(!w||w.aiSimulated||!['metno','open-meteo','cache'].includes(w.source||w.kind))return '';
    const met=(w.source||w.kind)==='metno'||w.provider==='metno';
    return '<small class="weather-source-credit" aria-label="天气数据来源"><a href="'+(met?'https://www.met.no/en/free-meteorological-data/Licensing-and-crediting':'https://open-meteo.com/')+'" target="_blank" rel="noopener noreferrer">'+(met?'MET Norway':'Open-Meteo')+'</a> · <a href="https://creativecommons.org/licenses/by/4.0/" target="_blank" rel="noopener noreferrer">CC BY 4.0</a></small>';
  }
  const tabs=[['today','今天'],['history','历史'],['profile','生活档案'],['wardrobe','衣柜'],['events','事项'],['settings','设置']];
  const sleepProfiles=[{value:'follow_persona',label:'跟随人设',detail:'顺应人设的作息与世界观，不强制固定睡眠时间'},{value:'day_normal',label:'正常',detail:'22:00–01:30入睡，06:30–10:00起床'},{value:'night_owl',label:'夜猫子',detail:'01:30–04:00入睡，09:30–12:30起床'},{value:'free',label:'自由',detail:'按人设安排，可夜班或白天睡觉'}];
  function renderSleepProfile(current='follow_persona'){
    return `<div class="lb-voice-row" data-life-scope="schedule"><span>作息类型</span><input type="hidden" name="sleepProfile" data-life-field="sleepProfile" value="${E(current)}"><button type="button" class="lb-voice" data-sleep-profile aria-label="作息类型" aria-haspopup="dialog"><span class="lb-voice-value"><span data-sleep-profile-label>${E(sleepProfiles.find(option=>option.value===current).label)}</span><i aria-hidden="true"></i></span></button></div>`;
  }
  function bindSleepProfile(root){
    root.querySelectorAll('[data-sleep-profile]').forEach(button=>button.onclick=()=>{
      const row=button.closest('[data-life-scope]'),input=row.querySelector('[name=sleepProfile]');
      window.PipiModels.singleChoiceSheet('作息类型',sleepProfiles,input.value,value=>{
        input.value=value;row.querySelector('[data-sleep-profile-label]').textContent=sleepProfiles.find(option=>option.value===value).label;
        input.dispatchEvent(new Event('input',{bubbles:true}));
      },{selectImmediately:true,name:'sleep-profile'});
    });
  }
  const profileFields=[['identity','身份与生活背景'],['living','居住环境'],['routineWorkday','工作日习惯'],['routineRestday','休息日习惯'],['weeklyFixed','每周固定安排'],['periodic','周期性安排'],['vacations','假期与休假'],['socialCircle','社交圈'],['hobbiesPlaces','爱好与常去场所'],['phoneHabits','使用手机的习惯']];
  const profileGroups=[
    ['生活背景',['identity','living']],
    ['作息与安排',['routineWorkday','routineRestday','phoneHabits','weeklyFixed','periodic','vacations']],
    ['社交与兴趣',['socialCircle','hobbiesPlaces']]
  ];
  function entry(id){if(!cache.has(id))cache.set(id,{tab:'today',day:'',view:null,loading:false,error:'',busy:false,original:false});return cache.get(id);}
  const dateTime=(at,timezone)=>new Date(at).toLocaleString('zh-CN',{timeZone:timezone||'UTC'});
  const note=t=>`<p class="page-note">${E(t)}</p>`;
  const button=(t,a,attrs='',primary=false)=>`<button type="button" class="${primary?'primary-btn weui-btn weui-btn_primary':'secondary-btn'}" data-schedule="${a}" ${attrs}>${E(t)}</button>`;
  const input=(label,name,value='',type='text',attrs='')=>['date','time'].includes(type)?window.PipiPicker.date(type,value,{name,label,required:attrs.includes('required')}):`<label class="form-field"><span class="field-label">${E(label)}</span>${type==='textarea'?`<textarea name="${name}" ${attrs.includes('maxlength=')?'':'maxlength="1000"'} ${attrs}>${E(value)}</textarea>`:`<input type="${type}" name="${name}" value="${E(value)}" ${attrs}>`}</label>`;
  const select=(label,name,value,items)=>window.PipiPicker.select(items,value,{name,label});
  const check=(label,name,value)=>`<label class="check-row"><span>${E(label)}</span><input type="checkbox" class="switch" role="switch" name="${name}" ${value?'checked':''}></label>`;
  const media=url=>/^\/api\/media\/[a-f\d]{32,64}\.(png|jpg|jpeg|webp|gif)$/i.test(url||'')||/^data:image\/(png|jpeg|webp|gif);base64,/i.test(url||'');
  function image(url){return media(url)?`<img class="schedule-outfit-image" src="${E(url)}" alt="穿搭参考图">`:'';}
  async function load(id){
    const u=entry(id),day=u.day;
    if(u.loading&&u.requestDay===day)return;
    const sequence=(u.loadSeq||0)+1,revision=P().getState()?.revision;
    u.loadSeq=sequence;u.requestDay=day;u.loading=true;u.error='';
    const current=()=>cache.get(id)===u&&u.loadSeq===sequence&&u.day===day;
    try{const r=await P().api(`/api/engine/schedule?roleId=${encodeURIComponent(id)}${day?'&day='+encodeURIComponent(day):''}`);if(current()){u.view=r.view;u.revision=revision;}}
    catch(e){if(current())u.error=e.message;}
    finally{if(current()){u.loading=false;P().refresh();}}
  }
  async function action(id,name,data={}){const u=entry(id);if(u.busy)throw Error('正在处理，请稍候');u.busy=true;try{const r=await P().api('/api/engine/schedule',{roleId:id,action:name,...data});
    if((name==='removeWardrobe'||name==='removeUserEvent')&&r.deleted!==true)throw Error('记录未删除，请刷新后核对');
    if(data.requestId&&(!r.result?.id||r.result.deleted))throw Error('记录不存在，请刷新后核对');
    if(['generateProfile','restoreProfileBackup'].includes(name))u.profileReplaced?.();if(r.state)P().receiveState(r.state);if(r.view&&!u.day){u.view=r.view;u.revision=P().getState()?.revision;}else{await load(id);}u.error='';return r;}catch(e){u.error=e.message;throw e;}finally{u.busy=false;P().refresh();}}
  function slots(plan,original,view){const rows=(original?(plan.originalSlots||plan.originalPlan?.slots||plan.slots||[]):(plan.actualSlots||plan.slots||[])).filter(s=>s.startAt&&s.endAt?s.endAt>s.startAt:s.start!==s.end),hm=view.current?.time||view.nowHm||new Intl.DateTimeFormat('en-GB',{hour:'2-digit',minute:'2-digit',timeZone:view.timezone||Intl.DateTimeFormat().resolvedOptions().timeZone}).format(new Date()),today=new Intl.DateTimeFormat('sv-SE',{timeZone:view.timezone||Intl.DateTimeFormat().resolvedOptions().timeZone}).format(new Date()).slice(0,10);
    return rows.length?`<section class="section schedule-slots">${rows.map(s=>{const phase=s.startAt&&s.endAt?(Date.now()>=Number(s.endAt)?'past':Date.now()<Number(s.startAt)?'future':'current'):plan.day<today?'past':plan.day>today?'future':s.end<=hm?'past':s.start>hm?'future':'current';return `<div class="cell plain-cell schedule-slot ${phase}"><span class="schedule-time">${E(s.start)}<br>${E(s.end)}</span><span class="cell-body"><span class="cell-title">${E(s.activity)}</span><span class="cell-desc">${E(s.scene||'')}${s.mood?' · '+E(s.mood):''}</span><span class="cell-desc">${E(s.phone==='free'?'有空看手机':s.phone==='offline'?'休息免打扰':'忙时偶尔看手机')}</span></span><span class="schedule-badge">${phase==='current'?'现在':phase==='past'?'已过':'稍后'}</span></div>`;}).join('')}</section>`:note('这一天没有日程记录。');}
  function planBody(plan,u,historical=false){if(!plan)return note(historical?'这一天没有保存日程。':'今天还没有日程。可生成日程与三套穿搭。');const w=plan.weather,source=w?.source||w?.kind||'';const label=w?.aiSimulated?'AI 模拟天气':source==='real'||source==='live'||source==='metno'||source==='open-meteo'?'真实天气':source==='simulated'||source==='simulation'||source==='seasonal'?'季节模拟':source==='cache'?(w.stale?'更新失败，沿用缓存天气':'缓存天气'):source==='unavailable'?'暂无天气':source==='reference'||source==='fallback'?'参考天气':'来源未记录';
    const weather=w?`<section class="section"><div class="cell plain-cell"><span class="cell-body"><span class="cell-title">${E(w.fallbackFrom?'参考'+w.city+'（'+w.fallbackFrom+'未查到）':w.city||u.view.city||'当地')} · ${E(w.summary||w.description||'天气暂无描述')}</span><span class="cell-desc">${E(label)}${Number.isFinite(w.tempMin)?` · ${E(w.tempMin)}～${E(w.tempMax)}℃`:''}${w.updatedAt?' · 更新 '+E(dateTime(w.updatedAt,u.view.timezone)):''}</span>${weatherCredit(w)}</span></div></section>`:'';
    const yesterdayReview=!historical&&plan.yesterdayReview?`<section class="section"><div class="cell plain-cell"><span class="cell-body"><span class="cell-title">昨日回顾</span><span class="cell-desc">${E(plan.yesterdayReview)}</span></span></div></section>`:'';
    const review=plan.review?`<section class="section"><div class="cell plain-cell"><span class="cell-body"><span class="cell-title">当天回顾</span><span class="cell-desc">${E(typeof plan.review==='string'?plan.review:plan.review.summary||plan.review.content||'')}</span></span></div></section>`:'';
    const outfits=Object.entries(plan.outfits||{}).filter(([,o])=>o?.description).map(([kind,o])=>`<div class="cell plain-cell schedule-outfit">${image(o.image)}<span class="cell-body"><span class="cell-title">${E({outdoor:'外出穿搭',home:'居家穿搭',sleepwear:'睡衣',sports:'运动穿搭'}[kind]||kind)}</span><span class="cell-desc">${E(o.description)}</span></span>${!historical&&o.temporary&&['outdoor','home','sleepwear'].includes(kind)?button('收藏','collect',`data-kind="${E(kind)}"`):''}</div>`).join('');
    const changes=(plan.changes||[]).map(c=>`<div class="cell plain-cell"><span class="cell-body"><span class="cell-title">${E(c.description||c.note||c.reason||c.changeNote||c.content||'日程已调整')}</span><span class="cell-desc">${E(c.at?dateTime(c.at,u.view.timezone):c.time?dateTime(c.time,u.view.timezone):'')}</span></span></div>`).join('');
    return `${weather}${yesterdayReview}${review}<section class="section"><div class="cell plain-cell"><span class="cell-body"><span class="cell-title">${E(plan.day)}${plan.mood?' · '+E(plan.mood):''}</span><span class="cell-desc">${E(plan.daySummary||plan.summary||'')}</span></span></div></section>${outfits?`<p class="section-title">当天穿搭</p><section class="section">${outfits}</section>`:''}<div class="schedule-segment" role="group" aria-label="日程版本">${button('实际安排','actual',`aria-pressed="${!u.original}"`)}${button('原计划','original',`aria-pressed="${u.original}"`)}</div>${slots(plan,u.original,u.view)}<p class="section-title">调整记录与原因</p>${changes?`<section class="section">${changes}</section>`:note('这一天没有记录日程修改。')}`;
  }
  function profileBody(v,inline=false){return `${note(v.profileMeta?.personaChanged?'人设有变动：可重新生成生活档案，或保留当前内容继续编辑。':'生活档案供每天安排作息时参考。')}<div class="form-section">${button(Object.keys(v.profile||{}).length?'重新生成生活档案':'自动生成生活档案','generateProfile')}${(v.profileMeta?.backups||[]).length?`<details class="engine-details" data-schedule-details="profileBackups"><summary>恢复以前的生活档案</summary>${v.profileMeta.backups.map((b,i)=>button('恢复 '+dateTime(b.at,v.timezone),'restoreProfileBackup',`data-index="${i}"`)).join('')}</details>`:''}${v.profileMeta?.generatedAt?note('上次生成：'+dateTime(v.profileMeta.generatedAt,v.timezone)):''}</div><form id="schedule-profile" class="form-section">${profileFields.map(([k,t])=>input(t,k,v.profile?.[k]||'','textarea','rows="2"')).join('')}${inline?'':'<button type="submit" class="primary-btn weui-btn weui-btn_primary">保存生活档案</button>'}</form>`;}
  function wardrobeBody(v){return `<div class="form-section">${button('新增穿搭','addWardrobe','',true)}${note('可手动填写，也可上传图片识别后确认保存。')}</div>${(v.wardrobe||[]).length?`<section class="section">${v.wardrobe.map(i=>`<div class="cell plain-cell schedule-outfit">${image(i.image)}<span class="cell-body"><span class="cell-title">${E(i.description)}</span><span class="cell-desc">${E(i.category)} · ${E((i.seasons||[]).join(' / '))}</span><span class="schedule-inline">${button('编辑','editWardrobe',`data-id="${E(i.id)}"`)}${button('删除','removeWardrobe',`data-id="${E(i.id)}"`)}</span></span></div>`).join('')}</section>`:note('衣柜还是空的。今天的搭配也可以直接收藏。')}`;}
  const statusLabel=s=>({upcoming:'未开始',ongoing:'进行中',ended:'已结束',pending:'待完成',active:'进行中',done:'已完成',completed:'已完成',cancelled:'已取消',canceled:'已取消',removed:'已取消',missed:'未履约',expired:'已过期'}[s]||s||'待完成');
  function eventList(list,kind){return list.length?`<section class="section">${list.map(i=>{const pending=!['done','completed','cancelled','canceled','removed','missed','expired'].includes(i.status);return `<div class="cell plain-cell"><span class="cell-body"><span class="cell-title">${E(i.content||i.title||i.description)}</span><span class="cell-desc">${E(statusLabel(i.phase||i.status))}${i.date?' · '+E(i.date):''}${(i.time||i.dueHm||i.eventHm)?' · '+E(i.time||i.dueHm||i.eventHm):''}${i.startDate?' · '+E(i.startDate)+(i.endDate?'～'+E(i.endDate):''):''}</span>${i.note||i.reason?`<span class="cell-desc">${E(i.note||i.reason)}</span>`:''}${pending?`<span class="schedule-inline">${kind!=='event'?button('编辑',kind==='promise'?'editPromise':'editUserEvent',`data-id="${E(i.id)}"`):''}${kind==='event'?button('编辑','editEvent',`data-id="${E(i.id)}"`)+button('完成','completeEvent',`data-id="${E(i.id)}"`):button('完成',kind==='promise'?'completePromise':'completeUserEvent',`data-id="${E(i.id)}"`)}${button('取消',kind==='promise'?'cancelPromise':kind==='user'?'removeUserEvent':'cancelEvent',`data-id="${E(i.id)}"`)}</span>`:''}</span></div>`;}).join('')}</section>`:note('暂无记录。');}
  function eventsBody(v){return `<p class="section-title">TA 的约定</p><div class="form-section">${button('新增约定','addPromise')}</div>${eventList(v.promises||[],'promise')}<p class="section-title">我的事项</p><div class="form-section">${button('新增我的事项','addUserEvent')}</div>${eventList(v.userEvents||[],'user')}<p class="section-title">长期事件</p><div class="form-section">${button('新增长期事件','addEvent')}${note('持续 1～7 天；AI 自动新增概率默认 0，可在设置中调整。')}</div>${eventList(v.events||[],'event')}`;}
  function settingsBody(v){const s=v.settings||{};return `<form id="schedule-settings" class="form-section">${check('开启此好友日程与穿搭','enabled',s.enabled??true)}${renderSleepProfile(s.sleepProfile)}${check('获取城市天气','weatherEnabled',s.weatherEnabled??true)}${check('每天自动生成日程','autoGenerate',s.autoGenerate??true)}${input('所在城市','city',v.city||s.city||'')}${check('聊天时感知日程与穿搭','injectIntoChat',s.injectIntoChat??true)}${check('生成后同步个性签名','syncBioStatus',s.syncBioStatus??false)}<details class="engine-details" data-schedule-details="tuning"><summary>作息与生活变化</summary>${input('AI 自动新增长期事件概率（0～1）','longEventProbability',s.longEventProbability??0,'number','min="0" max="1" step="0.1" required')}</details><button type="submit" class="primary-btn weui-btn weui-btn_primary">保存此好友设置</button></form>`;}
  function render(id){const r=P().getState()?.roles?.find(r=>r.id===id),u=entry(id);if(u.view&&u.revision!==P().getState()?.revision&&!u.loading&&!u.busy&&!u.error)load(id);if(!u.view&&(!u.loading||u.requestDay!==u.day)&&!u.error)load(id);let body='';if(u.loading&&!u.view)body=note('正在读取日程…');else if(u.view){const v=u.view;if(u.tab==='today')body=`<div class="form-section">${button(v.plan?'重写未来安排':'生成今日日程','generate','',true)}${button('更新天气','refreshWeather')}${note(v.plan?'保留已经过去的安排，只重写今天未来时段。':'根据生活档案、城市天气和衣柜生成今天的安排。')}</div>${v.generation?.status==='failed'?`<div class="schedule-error" role="alert">上次生成失败：${E(v.generation.error||'未记录原因')}${button('重新生成','generate')}</div>`:v.generation?.status==='running'?note('后台正在生成日程。')+button('重新读取进度','retry'):''}${planBody(v.plan,u)}`;if(u.tab==='history')body=`<form id="schedule-history" class="form-section">${input('查看日期','day',u.day||v.today||'','date','required')}<button type="submit" class="secondary-btn">查看日程</button></form>${(v.history||[]).length?`<div class="schedule-dates">${v.history.map(h=>button(typeof h==='string'?h:h.day,'historyDay',`data-day="${E(typeof h==='string'?h:h.day)}"`)).join('')}</div>`:''}${planBody(v.plan,u,true)}`;if(u.tab==='profile')body=profileBody(v);if(u.tab==='wardrobe')body=wardrobeBody(v);if(u.tab==='events')body=eventsBody(v);if(u.tab==='settings')body=settingsBody(v);}
    return `<header class="topbar"><div class="header-leading"><button class="back-btn" data-action="back" aria-label="返回">${P().icons.back}</button></div><h2 class="title-centered">${E(r?.remark||r?.name||'好友')} · 日程与穿搭</h2><div class="header-actions"></div></header><div class="content page-content engine-content schedule-panel"><div class="schedule-tabs" role="tablist" aria-label="日程分类">${tabs.map(([k,t])=>`<button type="button" role="tab" aria-selected="${u.tab===k}" data-schedule-tab="${k}" class="${u.tab===k?'active':''}">${t}</button>`).join('')}</div>${u.error?`<div class="schedule-error" role="alert">${E(u.error)}${button('重新读取','retry')}</div>`:''}${u.busy?'<p class="page-note" role="status">正在处理，请稍候…</p>':''}${body}</div>`;}
  function openWardrobeModal(title,html,onSubmit){
    const dialog=document.createElement('dialog'),returnFocus=document.activeElement;
    dialog.className='schedule-wardrobe-dialog';dialog.setAttribute('aria-label',title);
    dialog.innerHTML=`<form class="schedule-wardrobe-form"><header><button type="button" data-wardrobe-cancel>取消</button><h3>${E(title)}</h3><button type="submit">保存</button></header><div class="schedule-wardrobe-fields">${html}</div><p class="schedule-wardrobe-error" role="alert"></p></form>`;
    document.querySelector('#overlay').append(dialog);
    if(!P().openChildDialog(dialog)){dialog.remove();return null;}
    dialog.addEventListener('close',()=>{dialog.remove();if(returnFocus?.isConnected)returnFocus.focus({preventScroll:true});},{once:true});
    dialog.querySelector('[data-wardrobe-cancel]').onclick=()=>P().closeChildDialog();
    dialog.querySelector('form').onsubmit=async event=>{
      event.preventDefault();const form=event.currentTarget,submit=form.querySelector('[type=submit]'),fields=form.querySelector('.schedule-wardrobe-fields'),error=form.querySelector('[role=alert]');
      submit.disabled=true;fields.inert=true;error.textContent='';
      try{await onSubmit(form);}catch(e){error.textContent=e.message;}finally{submit.disabled=false;fields.inert=false;}
    };
    return dialog;
  }
  function openWardrobeEditor(roleId,item={},options={}){editWardrobe(roleId,item,options);}
  function editWardrobe(id,item={},options){
    const draft={description:item.description||'',category:item.category||'外出',seasons:item.seasons||['春','夏','秋','冬'],image:item.image||''};
    const fields=`<div class="schedule-editor">${input('搭配描述','description',draft.description,'textarea','required rows="3" maxlength="2000"')}${select('类别','category',draft.category,[['外出','外出'],['居家','居家'],['睡衣','睡衣'],['运动','运动']])}<fieldset class="schedule-seasons"><legend>适用季节</legend>${['春','夏','秋','冬'].map(s=>`<label><input type="checkbox" name="seasons" value="${s}" ${draft.seasons.includes(s)?'checked':''}>${s}</label>`).join('')}</fieldset><div id="schedule-image-preview">${image(draft.image)}</div>${button('选择穿搭图片','pickImage')}${button('识别图片中的穿搭','describeImage')}<p class="page-note" id="schedule-image-status" role="status">识别结果可继续编辑，保存后才加入衣柜。</p><input type="file" id="schedule-image-file" accept="image/*" hidden></div>`;
    const dialog=(options?openWardrobeModal:P().openPage)(item.id?'编辑穿搭':'新增穿搭',fields,async form=>{
      const seasons=[...form.querySelectorAll('[name=seasons]:checked')].map(e=>e.value);
      if(!seasons.length)throw Error('至少选择一个季节');
      const payload={...(item.id?{itemId:item.id}:{}),item:{description:form.elements.description.value,category:form.elements.category.value,seasons,image:draft.image}};
      const operation=item.id?'updateWardrobe':'addWardrobe';
      if(options){
        const result=await P().api('/api/engine/schedule',{roleId:id,action:operation,...payload});
        if(result.state)P().receiveState(result.state);
        form.closest('dialog')?.close();options.onSaved?.(result.view);
      }else{
        await action(id,operation,payload);P().closePage();
      }
      P().toast('穿搭已保存');
    },'保存',()=>P().refresh());
    const root=options?dialog:document.querySelector('#overlay');
    if(!root)return;
    const file=root.querySelector('#schedule-image-file'),form=file.form,status=root.querySelector('#schedule-image-status');
    const submit=form.querySelector('[type=submit]'),pick=root.querySelector('[data-schedule=pickImage]'),recognize=root.querySelector('[data-schedule=describeImage]');
    const {description,category}=form.elements,seasons=[...form.querySelectorAll('[name=seasons]')];
    const edits={description:0,category:0,seasons:0};
    // The picker dispatches a non-bubbling input event. Track edits on each
    // control so even a change followed by undo protects the user's choice.
    for(const [name,controls]of Object.entries({description:[description],category:[category],seasons})){
      for(const control of controls)for(const event of ['input','change'])control.addEventListener(event,()=>edits[name]++);
    }
    const lifeId=()=>document.querySelector('[data-life-root]')?.dataset.lifeRoot;
    const owner=lifeId();
    let request=0;
    const current=n=>n===request&&form.isConnected&&(!options||dialog.open)&&(!owner||lifeId()===id);
    pick.onclick=()=>file.click();
    file.onchange=async()=>{
      const selected=file.files[0];
      if(!selected)return;
      const n=++request;
      submit.disabled=pick.disabled=recognize.disabled=true;
      status.textContent='正在处理图片…';
      try{
        const uploaded=window.PipiWardrobeImport?await P().uploadImageData((await window.PipiWardrobeImport.compress(selected)).image):await P().uploadImage(selected);
        if(!current(n))return;
        draft.image=uploaded;root.querySelector('#schedule-image-preview').innerHTML=image(draft.image);
        status.textContent='图片已选择，识别或填写后保存。';
      }catch(error){if(current(n))status.textContent=error.message;}
      finally{if(current(n)){submit.disabled=pick.disabled=recognize.disabled=false;file.value='';}}
    };
    recognize.onclick=async()=>{
      if(!draft.image){status.textContent='请先选择图片';return;}
      const n=++request,sent={...edits};
      recognize.disabled=true;status.textContent='正在识别穿搭…';
      try{
        const res=await P().api('/api/engine/schedule',{roleId:id,action:options?'identifyWardrobe':'describeOutfit',image:draft.image});
        if(!current(n))return;
        const found=res.item;
        if(sent.description===edits.description)description.value=found.description;
        if(sent.category===edits.category)window.PipiPicker.set(category,found.category);
        if(sent.seasons===edits.seasons)for(const box of seasons)box.checked=found.seasons.includes(box.value);
        status.textContent='识别完成，请确认描述后保存。';
      }catch(error){if(current(n))status.textContent=error.message;}
      finally{if(current(n))recognize.disabled=false;}
    };
  }
  function editMatter(id,kind,item={}){
    const isPromise=kind==='Promise',requestId=item.id?undefined:crypto.randomUUID();
    P().openPage((item.id?'编辑':'新增')+(isPromise?'约定':'我的事项'),`<div class="schedule-editor">${input('内容','content',item.content||'','textarea','required maxlength="400"')}${input('日期','date',item.date||item.day||entry(id).view.today||'','date','required')}${input('时间','time',item.time||item.dueHm||item.eventHm||'09:00','time','required')}${isPromise?select('约定类型','type',item.type||'tell',[['tell','到时告诉我'],['do','到时做这件事'],['avoid','避免这件事']]):input('完成后多久回访（小时）','followUpHours',item.followUpHours??(item.followUpAt&&item.dueAt?(item.followUpAt-item.dueAt)/3600000:2),'number','min="1" max="15" step="1" required')}</div>`,async f=>{
      const data={...(item.id?{id:item.id}:{}),content:f.elements.content.value,date:f.elements.date.value,time:f.elements.time.value,...(isPromise?{type:f.elements.type.value}:{followUpHours:Number(f.elements.followUpHours.value)})};
      await action(id,'save'+kind,{requestId,[isPromise?'promise':'event']:data});
      P().closePage();P().toast('已保存');
    },'保存',()=>P().refresh());
  }
  function editEvent(id,event={}){
    const requestId=event.id?undefined:crypto.randomUUID();
    P().openPage(event.id?'编辑长期事件':'新增长期事件',`<div class="schedule-editor">${input('事件内容','content',event.content||event.title||'','textarea','required maxlength="400"')}${input('开始日期','startDay',event.startDate||entry(id).view.today||'','date','required')}${input('持续天数','durationDays',event.startDate&&event.endDate?Math.round((Date.parse(event.endDate)-Date.parse(event.startDate))/86400000)+1:1,'number','min="1" max="7" step="1" required')}</div>`,async f=>{
      await action(id,'saveEvent',{requestId,event:{...(event.id?{id:event.id}:{}),content:f.elements.content.value,startDate:f.elements.startDay.value,endDate:new Date(Date.parse(f.elements.startDay.value+'T00:00:00Z')+(Number(f.elements.durationDays.value)-1)*86400000).toISOString().slice(0,10)}});
      P().closePage();P().toast('长期事件已保存');
    },'保存',()=>P().refresh());
  }
  function generate(id){const u=entry(id),wardrobe=(u.view.wardrobe||[]).filter(item=>item.category==='外出');P().openPage(u.view.plan?'重写未来安排':'生成今日日程',`<div class="schedule-editor">${note(u.view.plan?'只调整今天尚未发生的安排，过去时段保持原样。':'生成当天日程与穿搭。')}${input('额外安排与想法（选填）','extra','','textarea','rows="3" maxlength="2000"')}${select('指定外出穿搭（选填）','outfitId','',[['','由 TA 自己搭配'],...wardrobe.map(w=>[w.id,w.description])])}</div>`,async f=>{await action(id,'generate',{extra:f.elements.extra.value,outfitId:f.elements.outfitId.value});P().closePage();P().toast(u.view.plan?'日程已更新':'日程已生成');},u.view.plan?'重写未来':'生成',()=>P().refresh());}
  function bind(id){const u=entry(id),root=document.querySelector('.schedule-panel');if(!root)return;bindSleepProfile(root);root.querySelectorAll('[data-schedule-tab]').forEach(b=>b.onclick=()=>{u.tab=b.dataset.scheduleTab;u.original=false;if(u.tab==='history'&&!u.day){u.day=u.view?.today||'';u.view=null;u.error='';}if(u.tab!=='history'&&u.day){u.day='';u.view=null;u.error='';}P().refresh({resetScroll:true});});const run=async work=>{try{await work();}catch(e){P().toast(e.message);}};root.querySelectorAll('[data-schedule]').forEach(b=>{b.disabled=u.busy;b.onclick=()=>run(async()=>{const a=b.dataset.schedule;if(a==='retry'){await load(id);return;}if(a==='generate'){generate(id);return;}if(a==='actual'||a==='original'){u.original=a==='original';P().refresh();return;}if(a==='historyDay'){u.day=b.dataset.day;await load(id);return;}if(a==='addWardrobe'||a==='editWardrobe'){editWardrobe(id,a==='editWardrobe'?u.view.wardrobe.find(i=>i.id===b.dataset.id):{});return;}if(['addPromise','editPromise','addUserEvent','editUserEvent'].includes(a)){const kind=a.endsWith('Promise')?'Promise':'UserEvent';editMatter(id,kind,a.startsWith('edit')?(kind==='Promise'?u.view.promises:u.view.userEvents).find(i=>i.id===b.dataset.id):{});return;}if(a==='addEvent'||a==='editEvent'){editEvent(id,a==='editEvent'?u.view.events.find(i=>i.id===b.dataset.id):{});return;}if(a==='restoreProfileBackup'){P().confirmDialog('恢复生活档案？','将使用所选备份覆盖当前生活档案。',async()=>{await action(id,a,{index:Number(b.dataset.index)});P().toast('生活档案已恢复');},'恢复');return;}if(a==='generateProfile'){P().confirmDialog('生成生活档案？','将根据当前人设重新生成全部生活档案，并覆盖现有档案内容。',async()=>{await action(id,'generateProfile');P().toast('生活档案已生成');},'生成',{destructive:false});return;}if(a==='removeWardrobe'){P().confirmDialog('删除这套穿搭？','保存的这套穿搭将从此好友衣柜移除。',async()=>action(id,a,{itemId:b.dataset.id}),'删除');return;}await action(id,a==='collect'?'collectOutfit':a,a==='collect'?{kind:b.dataset.kind}:b.dataset.id?{id:b.dataset.id}:{});P().toast(a==='collect'?'已收藏到衣柜':'已更新');});});
    const history=root.querySelector('#schedule-history');
    if(history){
      // Closing the calendar redraws the form. Keep its draft local to this view until submit.
      const day=history.elements.day,view=u.view;
      if(historyDates.has(view))window.PipiPicker.set(day,historyDates.get(view));
      day.oninput=()=>historyDates.set(view,day.value);
      history.onsubmit=e=>{e.preventDefault();run(()=>{window.PipiPicker.validate(history);u.day=day.value;return load(id);});};
    }
    const profile=root.querySelector('#schedule-profile');if(profile)profile.onsubmit=e=>{e.preventDefault();run(async()=>{await action(id,'saveProfile',{profile:Object.fromEntries(profileFields.map(([k])=>[k,profile.elements[k].value]))});P().toast('生活档案已保存');});};const settings=root.querySelector('#schedule-settings');if(settings)settings.onsubmit=e=>{e.preventDefault();const values=Object.fromEntries(new FormData(settings));for(const k of ['enabled','autoGenerate','weatherEnabled','injectIntoChat','syncBioStatus'])values[k]=settings.elements[k].checked;values.longEventProbability=Number(values.longEventProbability);run(async()=>{await action(id,'saveSettings',{settings:values});P().toast('此好友设置已保存');});};}
  // The isolated role page reuses the existing editors without adding a nested page or tabs.
  function renderInline(id,view,open,profileDraft){
    const u=entry(id);u.view=view;u.day='';u.revision=P().getState()?.revision;
    const fold=(key,title,body)=>`<details data-life-detail="schedule-${key}" ${open.has('schedule-'+key)?'open':''}><summary>${E(title)}</summary>${body}</details>`;
    const today=`<div class="life-actions">${button(view.plan?'重写未来安排':'生成今日日程','generate')}${button('更新天气','refreshWeather')}</div>${view.generation?.status==='failed'?note('上次生成失败：'+view.generation.error):''}${planBody(view.plan,u)}`;
    const history=`<form id="life-schedule-history" class="form-section">${input('查看日期','day',u.inlineDay||view.today,'date','required')}<button type="submit" class="secondary-btn">查看</button></form>${u.inlineHistory?planBody(u.inlineHistory.plan,{...u,view:u.inlineHistory},true):''}`;
    return `<div class="schedule-panel life-schedule-inline">${u.error?`<p class="life-error" role="alert">${E(u.error)}</p>`:''}${fold('today','今天的安排与穿搭',today)}${fold('profile','生活档案',profileBody({...view,profile:{...view.profile,...profileDraft}},true))}${fold('wardrobe','衣柜',wardrobeBody(view))}${fold('events','约定与事项',eventsBody(view))}${fold('history','历史日程',history)}</div>`;
  }
  function bindInline(id,onProfileReplaced){
    entry(id).profileReplaced=onProfileReplaced;
    bind(id);
    const form=document.querySelector('#life-schedule-history');
    form.elements.day.oninput=()=>{entry(id).inlineDay=form.elements.day.value;};
    form.onsubmit=async e=>{e.preventDefault();const u=entry(id),button=form.querySelector('button');button.disabled=true;try{window.PipiPicker.validate(form);u.inlineDay=form.elements.day.value;const result=await P().api(`/api/engine/schedule?roleId=${encodeURIComponent(id)}&day=${encodeURIComponent(u.inlineDay)}`);u.inlineHistory=result.view;u.error='';}catch(error){u.error=error.message;}finally{P().refresh();}};
  }
  function renderProfile(view,open,fieldValue){
    const labels=new Map(profileFields);
    const detail=key=>`data-life-detail="${key}" ${open.has(key)?'open':''}`;
    const row=key=>{
      const label=labels.get(key);
      const value=fieldValue(key);
      return `<details class="life-archive-row" ${detail('profile-'+key)}>
        <summary><span>${E(label)}</span><span class="life-archive-preview">${E(value.trim()||'待补充')}</span></summary>
        <textarea data-life-field="${key}" aria-label="${E(label)}" maxlength="1000" rows="3" placeholder="待补充">${E(value)}</textarea>
      </details>`;
    };
    const groups=profileGroups.map(([title,keys])=>`<section class="life-archive-group"><h5>${title}</h5><div>${keys.map(row).join('')}</div></section>`);
    const meta=view.profileMeta;
    const backups=(meta.backups||[]).map((backup,index)=>
      `<button type="button" class="secondary-btn" data-life-action="restoreProfileBackup" data-index="${index}">恢复 ${E(dateTime(backup.at,view.timezone))}</button>`);
    const generateLabel=Object.values(view.profile).some(Boolean)?'重新生成生活档案':'自动生成生活档案';
    return `<section class="life-archive" data-life-scope="profile">
      <h4>生活档案</h4>
      ${meta.personaChanged?note('人设有变动，可以更新生活档案。'):''}${groups.join('')}
      <details class="life-archive-manage" ${detail('profile-manage')}>
        <summary>档案管理</summary>
        <div><button type="button" class="secondary-btn" data-life-action="generateProfile">${generateLabel}</button>
          ${meta.generatedAt?note('上次生成 '+dateTime(meta.generatedAt,view.timezone)):''}${backups.join('')}</div>
      </details>
    </section>`;
  }
  window.PipiSchedule={weatherCredit,renderSleepProfile,bindSleepProfile,openWardrobeEditor,render,bind,renderInline,bindInline,renderProfile,reset:()=>cache.clear()};
})();
