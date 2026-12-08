// SPDX-License-Identifier: AGPL-3.0-only
(() => {
  const P = () => window.Pipi;
  const esc = value => P().esc(value ?? '');
  const value = (ui, role, key) => ui.draft['basic.' + key] ?? role[key] ?? '';
  const fields = [['name','名字','给这位朋友起个名字'],['wechatId','微信号','填写微信号'],['voiceId','音色'],['imageMode','允许生图'],['region'],['outreach'],['bio','个性签名','TA 的一句话介绍'],['patText','拍一拍','填写后缀（如：的肩膀 / 并说“好翘”）']];
  function formatPatSuffix(raw) {
    const clean = String(raw || '').trim();
    if (!clean) return '';
    return /^(?:的|并|说|一下|两下|轻轻|用力|[，,。！!？?：:（(「“"'])/.test(clean) ? clean : '的' + clean;
  }

  function image(ui, role, key, label) {
    const src = value(ui, role, key);
    const safe = /^\/api\/media\/[a-f\d]{32,64}\.(png|jpg|jpeg|webp|gif)$/i.test(src) || /^data:image\/(png|jpeg|webp|gif);base64,/i.test(src);
    const fallback = key === 'avatar' ? '<svg viewBox="0 0 48 48" aria-hidden="true"><circle cx="24" cy="17" r="9"/><path d="M8 43c0-11 7-17 16-17s16 6 16 17"/></svg>' : '';
    return `<div class="lb-image lb-image-${key}${safe?'':' is-empty'}"><span class="lb-image-picture">${safe ? `<img src="${esc(src)}" alt="${label}预览">` : fallback}${key==='avatar'?'<span class="lb-avatar-camera" aria-hidden="true"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6"><path d="M3 7h4l2-3h6l2 3h4v13H3z"/><circle cx="12" cy="13" r="3"/></svg></span>':''}</span><button type="button" class="lb-image-action" data-pick-image="${key}">${key==='avatar'?'选择头像':(safe?'更换':'选择')+'背景图'}</button><input type="file" data-basic-image="${key}" accept="image/*" hidden></div>`;
  }

  function field(ui, role, [key, label, placeholder], outreachState) {
    if(key==='region')return region(ui,ui.data.schedule);
    if(key==='outreach')return outreach(outreachState);
    if(key==='voiceId'){
      const selected=voiceName(ui,value(ui,role,key));
      const availability=P().getState().voiceAvailability,available=availability.enabled;
      const enabled=ui.draft['basic.voiceMode']===undefined?ui.data.voiceAvailability.friendEnabled:ui.draft['basic.voiceMode']!=='off';
      const hint=!availability.modelReady?'请先在模型设置中添加并选择语音合成模型。':available?'':'请先在「发现 → 功能 → 发语音」开启总开关。';
      return `<label class="life-field life-check lb-voice-toggle"><span>启用语音</span><input type="checkbox" role="switch" data-basic-voice-toggle ${available&&enabled?'checked':''} ${available?'':'disabled'}></label>
        <div class="lb-voice-row"><span id="lb-voice-title">音色</span><button type="button" class="lb-voice" data-basic-voice ${available&&enabled?'':'disabled'} aria-labelledby="lb-voice-title lb-voice-name" aria-haspopup="listbox" aria-expanded="false" aria-controls="lb-voice-menu" popovertarget="lb-voice-menu"><span class="lb-voice-value"><span id="lb-voice-name" data-voice-name>${esc(selected)}</span><i aria-hidden="true"></i></span></button><div id="lb-voice-menu" class="lb-voice-menu" popover="auto" role="listbox" aria-label="选择音色"></div></div>${hint?`<p class="lb-voice-hint">${esc(hint)}</p>`:''}`;
    }
    if(key==='imageMode'){
      const avail=ui.data.imageAvailability||P().getState().imageAvailability||{allowImages:true,modelReady:true};
      const enabled=avail.allowImages&&(ui.draft['basic.imageMode']===undefined?(ui.data.imageAvailability?ui.data.imageAvailability.friendEnabled:role.imageMode!=='off'):ui.draft['basic.imageMode']!=='off');
      const hint=!avail.allowImages?'请先在「发现 → 功能 → 角色动作」开启生成和发送图片。':!avail.modelReady?'未配置生图模型时，开启也不会消耗生图调用。':'关闭后，该联系人聊天、主动联系与朋友圈均不生成图片。';
      return `<label class="life-field life-check lb-voice-toggle"><span>允许生图</span><input type="checkbox" role="switch" data-role-image-toggle ${enabled?'checked':''} ${avail.allowImages?'':'disabled'}></label><p class="lb-voice-hint">${esc(hint)}</p>`;
    }
    const attrs = `data-life-field="${key}" aria-label="${label}" placeholder="${placeholder}"`;
    const content = esc(value(ui,role,key));
    let editor = `<input type="text" ${attrs} value="${content}"${key === 'wechatId' ? ' autocapitalize="none" spellcheck="false"' : ''}>`;
    if(key==='bio'){
      editor=`<span class="lb-signature" data-text="${content}"><textarea ${attrs} rows="1">${content}</textarea></span>`;
    }else if(key==='patText'){
      const name=role.remark||value(ui,role,'name')||'朋友';
      const preview='我拍了拍“'+name+'”'+formatPatSuffix(value(ui,role,key));
      editor=`<input type="text" ${attrs} value="${content}" maxlength="100"><span class="lb-pat-preview" data-pat-preview>${esc(preview)}</span>`;
    }
    const hint=key==='wechatId'?'<small>（不支持中文）</small>':'';
    return `<label class="lb-field"><span class="lb-label">${label}${hint}</span>${editor}</label>`;
  }
  function region(ui, schedule) {
    const weatherEnabled=ui.draft['schedule.weatherEnabled']??schedule.settings.weatherEnabled;
    const city=ui.draft['schedule.city']??schedule.city;
    return `<div class="lb-region" data-life-scope="schedule">
      <label class="life-field life-check lb-voice-toggle"><span>获取天气</span><input type="checkbox" role="switch" data-life-field="weatherEnabled" ${weatherEnabled?'checked':''}></label>
      <div class="lb-voice-row lb-region-city">
        <label for="lb-city"><span id="lb-city-label">所在城市</span><small id="lb-city-hint">（支持虚拟城市）</small></label>
        <span class="lb-city-editor">
          <input id="lb-city" type="text" data-life-field="city" aria-labelledby="lb-city-label" aria-describedby="lb-city-hint" placeholder="填写城市名称" maxlength="100" value="${esc(city)}">
        </span>
      </div>
    </div>`;
  }
  function outreach({enabled,mode,note}) {
    return `<div class="lb-outreach" data-life-scope="interaction">
      <label class="life-field life-check lb-voice-toggle"><span>主动信息</span><input type="checkbox" role="switch" data-life-field="enabled" ${enabled?'checked':''}></label>
      <div class="lb-voice-row"><span id="lb-outreach-label">联系方式</span>
        <fieldset class="lb-outreach-modes" data-outreach-modes aria-labelledby="lb-outreach-label" ${enabled?'':'disabled'}>
          <label><input type="radio" name="lb-outreach-mode" data-life-field="mode" value="schedule" ${mode==='schedule'?'checked':''}><span><strong>跟随日程</strong><small>按照 TA 的日程联系</small></span></label>
          <label><input type="radio" name="lb-outreach-mode" data-life-field="mode" value="custom" ${mode==='custom'?'checked':''}><span><strong>自己配置</strong><small>使用设定的联系频率</small></span></label>
        </fieldset>
      </div>
      <p class="life-outreach-note" data-outreach-note ${note?'':'hidden'}>${esc(note)}</p>
    </div>`;
  }
  function voiceName(ui, voiceId) {
    if(!voiceId)return '选择音色';
    if(ui.voiceModel!==P().getState().settings.ai.assign.tts)return '已设置音色';
    return ui.voices?.find(voice=>voice.voice_id===voiceId)?.name || (ui.voicesComplete?'当前音色不可用':'已设置音色');
  }
  function render(ui, role, outreachState) {
    const samples=ui.draft['basic.sampleDialogs']??role.sampleDialogs??[];
    const examples=`<details class="sample-dialogs-box" data-life-detail="sample-dialogs" ${ui.open.has('sample-dialogs')?'open':''}><summary>说话示例（选填）</summary><p class="small-note">写 1～3 组你希望的聊天语气，每段最多 300 字。</p>${[0,1,2].map(index=>`<div class="sample-dialog-pair"><strong>第 ${index+1} 组</strong>${[['user','你说'],['assistant','TA 说']].map(([side,label])=>`<label class="life-field"><span>${label}</span><textarea rows="2" maxlength="300" data-sample-dialog="${index}" data-sample-side="${side}" aria-label="第 ${index+1} 组${label}">${esc(samples[index]?.[side]??'')}</textarea></label>`).join('')}</div>`).join('')}</details>`;
    const rendered=Object.fromEntries(fields.map(f=>[f[0],field(ui,role,f,outreachState)])),name=value(ui,role,'name'),wechatId=value(ui,role,'wechatId');
    return `<section data-life-scope="basic" class="lb-profile-card pt-profile"><div class="lb-card-fields">
      <section class="pt-settings-group pt-basics"><h3 class="pt-group-title">基础资料</h3><div class="lb-card-head">${image(ui,role,'cover','朋友圈背景图')}${image(ui,role,'avatar','头像')}<div class="pt-identity"><strong class="${name?'':'is-empty'}">${esc(name||'未填写名字')}</strong><span class="${wechatId?'':'is-empty'}">${esc(wechatId?'微信号：'+wechatId:'微信号未填写')}</span></div></div><div class="pt-field-grid">${rendered.name}${rendered.wechatId}</div>${rendered.imageMode}</section>
      <section class="pt-settings-group pt-friend-voice"><h3 class="pt-group-title">发语音</h3>${rendered.voiceId}</section>
      <section class="pt-settings-group"><h3 class="pt-group-title">生活地点</h3>${rendered.region}</section>
      <section class="pt-settings-group"><h3 class="pt-group-title">联系与互动</h3>${rendered.outreach}<div class="pt-habits">${rendered.bio}${rendered.patText}</div></section>
      </div>${examples}</section>`;
  }

  function loadVoices(ui) {
    const modelId=P().getState().settings.ai.assign.tts;
    if(ui.voiceRequest?.modelId===modelId)return ui.voiceRequest.task;
    const request={modelId};
    request.task=P().api('/api/engine/voices',{voiceType:'all'}).then(result=>{
      if(ui.voiceRequest!==request)return;
      ui.voices=result.voices;
      ui.voiceModel=result.modelId;
      ui.voicesComplete=result.complete;
      ui.voiceError='';
    },error=>{
      if(ui.voiceRequest!==request)return;
      ui.voices=null;
      ui.voicesComplete=false;
      ui.voiceError=error.message;
    }).finally(()=>{if(ui.voiceRequest===request)ui.voiceRequest=null;});
    ui.voiceRequest=request;
    return request.task;
  }

  function bind(root,ui,role) {
    const sampleFields=[...root.querySelectorAll('[data-sample-dialog]')];
    for(const input of sampleFields)input.oninput=()=>{
      const samples=[{user:'',assistant:''},{user:'',assistant:''},{user:'',assistant:''}];
      for(const field of sampleFields)samples[Number(field.dataset.sampleDialog)][field.dataset.sampleSide]=field.value;
      ui.draft['basic.sampleDialogs']=samples;
    };
    const updatePatPreview=()=>{
      const preview=root.querySelector('[data-pat-preview]');
      if(!preview)return;
      const name=role.remark||value(ui,role,'name')||'朋友';
      preview.textContent='我拍了拍“'+name+'”'+formatPatSuffix(value(ui,role,'patText'));
    };
    const suffix=root.querySelector('[data-life-field="patText"]');
    if(suffix)suffix.oncompositionend=()=>{ui.draft['basic.patText']=suffix.value;updatePatPreview();};
    root.addEventListener?.('click',event=>{
      if(!P().isLocalMode?.()||!event.target.closest('[data-life-scope="interaction"]'))return;
      P().blockServerOnly(event);
    },true);
    root.oninput=({target,isComposing})=>{
      switch(target.dataset.lifeField){
        case 'bio': target.parentElement.dataset.text=target.value; break;
        case 'name': updatePatPreview();
        case 'wechatId': {
          const name=root.querySelector('[data-life-field="name"]').value,id=root.querySelector('[data-life-field="wechatId"]').value;
          const heading=root.querySelector('.pt-identity strong'),subline=root.querySelector('.pt-identity span');
          heading.textContent=name||'未填写名字';heading.classList.toggle('is-empty',!name);
          subline.textContent=id?'微信号：'+id:'微信号未填写';subline.classList.toggle('is-empty',!id);break;
        }
        case 'patText': if(!isComposing){ui.draft['basic.patText']=target.value;updatePatPreview();} break;
      }
    };
    const updateName=()=>{const label=root.querySelector('[data-voice-name]'),name=voiceName(ui,value(ui,role,'voiceId'));label.textContent=name;label.classList.toggle('is-empty',name==='选择音色');};
    const trigger=root.querySelector('[data-basic-voice]');
    // Fetch the voice list as soon as the page opens, so tapping 音色 shows
    // the finished list at once instead of a loading line that then jumps.
    const voicesReady=()=>ui.voices&&ui.voiceModel===P().getState().settings.ai.assign.tts;
    if(!trigger.disabled&&!voicesReady())loadVoices(ui).then(()=>{if(root.isConnected)updateName();});
    root.querySelector('[data-basic-voice-toggle]').onchange=({target})=>{
      ui.draft['basic.voiceMode']=target.checked ? 'on' : 'off';
      trigger.disabled=!target.checked;
      if(target.checked&&!voicesReady())loadVoices(ui);
    };
    const menu=root.querySelector('.lb-voice-menu');
    if(!supportsPopoverMenu(menu)){
      if(menu){
        menu.hidden=true;
        menu.removeAttribute('popover');
      }
      trigger.removeAttribute('popovertarget');
      trigger.removeAttribute('aria-controls');
      trigger.removeAttribute('aria-expanded');
      trigger.setAttribute('aria-haspopup','dialog');
      trigger.onclick=()=>{
        const selected=value(ui,role,'voiceId');
        const build=()=>{
          const choices=(ui.voices||[]).map(v=>({value:v.voice_id,label:v.name}));
          const missing=selected&&ui.voicesComplete&&!choices.some(v=>v.value===selected);
          return {choices,note:missing?'已选音色不在当前模型列表，请重新选择':choices.length?'':ui.voiceError||'音色库暂无音色'};
        };
        const pick=voiceId=>{ui.draft['basic.voiceId']=voiceId;updateName();};
        if(voicesReady()){const ready=build();return window.PipiModels.singleChoiceSheet('选择音色',ready.choices,selected,pick,{name:'friend-voice',note:ready.note,selectImmediately:true});}
        return window.PipiModels.singleChoiceSheet('选择音色',async()=>{
          await loadVoices(ui);
          return build();
        },selected,pick,{name:'friend-voice',note:'正在读取音色…',selectImmediately:true});
      };
      return;
    }
    const scroller=root.closest('[data-life-root]');
    const safeHide=()=>{try{menu.hidePopover();}catch(_error){}};
    function positionMenu(){
      const frame=document.querySelector('.phone-shell'),box=frame.getBoundingClientRect(),left=box.left+frame.clientLeft,top=box.top+frame.clientTop;
      for(const [key,value]of Object.entries({left,top,right:innerWidth-left-frame.clientWidth,bottom:innerHeight-top-frame.clientHeight,width:frame.clientWidth,height:frame.clientHeight*.7}))menu.style.setProperty('--pt-sheet-'+key,value+'px');
      const anchor=trigger.getBoundingClientRect(), viewport=scroller.getBoundingClientRect();
      if(anchor.bottom<=viewport.top || anchor.top>=viewport.bottom){safeHide();return;}
      menu.style.minWidth=Math.max(104,anchor.width)+'px';
      menu.style.maxWidth=Math.min(240,scroller.clientWidth-32)+'px';
      const below=viewport.bottom-anchor.bottom-6, above=anchor.top-viewport.top-6;
      const desired=Math.min(244,menu.scrollHeight+2);
      const up=below<desired && above>below;
      menu.style.left=(anchor.right-menu.offsetWidth)+'px';
      menu.style.maxHeight=Math.max(1,Math.min(244,up?above:below))+'px';
      menu.style.top=(up ? anchor.top-4-menu.offsetHeight : anchor.bottom+4)+'px';
    }
    async function present(){
      if(trigger.disabled){safeHide();return;}
      if(!voicesReady()){
        menu.innerHTML='<p role="status" class="lb-voice-loading">正在读取音色…</p>';
        positionMenu();
        await loadVoices(ui);
        if(!isPopoverOpen(menu))return;
      }
      const selected=value(ui,role,'voiceId');
      const voiceExists=ui.voices?.some(v=>v.voice_id===selected);
      const warning=selected&&ui.voicesComplete&&!voiceExists?'<p role="status">已选音色不在当前模型列表，请重新选择</p>':'';
      menu.innerHTML=warning+((ui.voices||[]).map(v=>`<button type="button" role="option" aria-selected="${v.voice_id===selected}" data-voice-id="${esc(v.voice_id)}">${esc(v.name)}</button>`).join('') || `<p role="status">${esc(ui.voiceError||'音色库暂无音色')}</p>`);
      updateName();
      positionMenu();
      const active=menu.querySelector('[aria-selected="true"]');
      if(active)menu.scrollTop=active.offsetTop-(menu.clientHeight-active.offsetHeight)/2;
    }
    const sizeObserver=new ResizeObserver(positionMenu);
    menu.ontoggle=event=>{
      const open=event&&typeof event.newState==='string'?event.newState==='open':isPopoverOpen(menu);
      trigger.setAttribute('aria-expanded',String(open));
      if(open){sizeObserver.observe(scroller);present();}
      else sizeObserver.disconnect();
    };
    menu.onclick=e=>{
      const option=e.target.closest('[data-voice-id]');
      if(!option)return;
      ui.draft['basic.voiceId']=option.dataset.voiceId;
      updateName();
      safeHide();
      trigger.focus({preventScroll:true});
    };
    trigger.onkeydown=menu.onkeydown=e=>{
      if(trigger.disabled)return;
      if(!['ArrowDown','ArrowUp','Home','End'].includes(e.key))return;
      e.preventDefault();
      if(!isPopoverOpen(menu)){try{menu.showPopover();}catch(_error){}return;}
      const options=Array.from(menu.querySelectorAll('[role="option"]'));
      const current=options.indexOf(document.activeElement);
      const index=e.key==='Home'?0:e.key==='End'?options.length-1:Math.max(0,Math.min(options.length-1,current+(e.key==='ArrowDown'?1:-1)));
      options[index]?.focus({preventScroll:true});
      options[index]?.scrollIntoView({block:'nearest'});
    };
    scroller.addEventListener('scroll',()=>{if(isPopoverOpen(menu))positionMenu();});
  }
  function supportsPopoverMenu(menu){
    if(!menu||typeof menu.showPopover!=='function'||typeof menu.hidePopover!=='function'||!window.ResizeObserver)return false;
    try{menu.matches(':popover-open');return true;}
    catch(_error){return false;}
  }
  function isPopoverOpen(menu){
    if(!menu)return false;
    try{return menu.matches(':popover-open');}
    catch(_error){return false;}
  }
  function activeVoiceMenu(){
    const menu=document.querySelector('#view .lb-voice-menu');
    return supportsPopoverMenu(menu)&&isPopoverOpen(menu)?menu:null;
  }
  function closeVoiceMenu(){
    const menu=activeVoiceMenu();if(!menu)return false;
    try{menu.hidePopover();return true;}
    catch(_error){return false;}
  }
  window.PipiLifeBasic={render,bind,activeVoiceMenu,closeVoiceMenu};
})();
