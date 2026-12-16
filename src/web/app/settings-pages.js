// SPDX-License-Identifier: AGPL-3.0-only
(() => {
  'use strict';
  const modules = window.PipiAppModules || (window.PipiAppModules = {});
  modules.settingsPages = deps => {
  const {
    overlay, icons, sessionWritable, connection, routes,
    navStack, afterOverlayBack, esc, safeImage, roleById,
    roleName, avatar, toast, setState, scheduleRender,
    api, apiRaw, act, closeModal, openModal,
    openPage, confirmDialog, field, formValues, changedFields,
    cell, header, showView, refresh, uploadImageData,
    uploadImage, uploadProfileImage, profileImageAccept, readProfileImage
  } = deps;
  const statusChoices=[['happy','美滋滋','statusHappy'],['daze','发呆','statusDaze'],['busy','忙','statusBusy'],['focus','学习','statusFocus'],['fish','摸鱼','statusFish'],['work','搬砖','statusWork'],['travel','出差','statusTravel'],['exercise','运动','statusExercise'],['coffee','喝咖啡','statusCoffee'],['rest','休息','statusRest'],['music','听歌','statusMusic'],['game','玩游戏','statusGame'],['sleep','睡觉','statusSleep'],['other','其他','statusOther']];
  const statusGroups=[['心情想法',['happy','daze']],['工作学习',['busy','focus','fish','work','travel']],['活动',['exercise','coffee']],['休息',['rest','music','game','sleep']],['其他',['other']]];
  const statusThemes={happy:'#8c9364',daze:'#747f92',busy:'#797b69',focus:'#657f91',fish:'#6d8f8b',work:'#a6a46d',travel:'#687f95',exercise:'#9c8270',coffee:'#9b8275',rest:'#7d7f9a',music:'#7e7e9a',game:'#738989',sleep:'#6c718d',other:'#718c83'};
  function leaveStatusFlow(includeStatusPage=false){
    const flow=new Set(['status-picker','status-editor',...(includeStatusPage?['status']:[])]);
    if(!flow.has(deps.route.name)){refresh();return;}
    let depth=1;
    for(let i=navStack.length-1;i>=0&&flow.has(navStack[i].name);i--)depth++;
    if(depth>navStack.length||deps.overlayBackPending||deps.modalOpen||deps.childDialog){showView('me');return;}
    history.go(-depth);
  }
  let skinWarehouseTab = 'market';
  let skinPreviewId = '';
  if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
    window.addEventListener('pipi:route-change', () => { if (deps.route?.name !== 'skins') skinPreviewId = ''; });
    window.addEventListener('pipi:skin-change', () => { skinPreviewId = document.documentElement.dataset.skin || 'classic'; });
  }
  const skinLockIcon = '<svg class="skin-lock-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="5" y="11" width="14" height="10" rx="2"/><path d="M8 11V7a4 4 0 0 1 8 0v4"/></svg>';

  function isSkinUnlocked(skin, appearance) {
    if (!skin) return false;
    if (typeof window.PipiSkins?.isUnlocked === 'function') return window.PipiSkins.isUnlocked(skin.id);
    return skin.id === 'classic' || Boolean(skin.free) || (skin.id === 'moon' && appearance?.moonActivated === true) || (skin.id === 'waterdrop' && Boolean(appearance?.waterdropActivated));
  }

  function renderSkins() {
    const current = document.documentElement.dataset.skin || 'classic';
    const { installed, appearance } = window.PipiSkins;
    const owned = installed.filter(skin => isSkinUnlocked(skin, appearance));
    const list = skinWarehouseTab === 'mine' ? owned : installed;
    const preview = installed.find(skin => skin.id === skinPreviewId)
      || installed.find(skin => skin.id === current)
      || list[0]
      || installed[0];
    skinPreviewId = preview.id;
    const previewUnlocked = isSkinUnlocked(preview, appearance);
    const previewActive = preview.id === current;
    const previewCaption = preview.note || preview.subtitle || '';

    const swatches = list.map(skin => {
      const unlocked = isSkinUnlocked(skin, appearance);
      const active = skin.id === current;
      const previewing = skin.id === preview.id;
      return `<button type="button" class="skin-swatch${previewing ? ' is-previewing' : ''}${active ? ' is-active' : ''}${unlocked ? '' : ' is-locked'}" data-action="skin-preview" data-skin-id="${esc(skin.id)}" aria-pressed="${previewing}" aria-label="试穿${esc(skin.name)}">
        <span class="skin-swatch-thumb" data-preview-skin="${esc(skin.id)}" aria-hidden="true">
          <span class="skin-swatch-b1"></span>
          <span class="skin-swatch-b2"></span>
          ${unlocked ? '' : `<span class="skin-swatch-lock">${skinLockIcon}</span>`}
          ${active ? '<span class="skin-swatch-active-badge">使用中</span>' : ''}
        </span>
        <span class="skin-swatch-name">${esc(skin.name)}</span>
      </button>`;
    }).join('');

    const radios = owned.map(skin => `<input type="radio" name="appearance-skin" value="${esc(skin.id)}" ${skin.id === current ? 'checked' : ''} tabindex="-1" aria-hidden="true">`).join('');

    const cta = previewActive
      ? `<button type="button" class="skin-cta-btn is-current" disabled>${icons.check}<span>当前正在使用「${esc(preview.name)}」</span></button>`
      : previewUnlocked
        ? `<button type="button" class="skin-cta-btn is-apply" data-action="skin-apply" data-skin-id="${esc(preview.id)}"><span>应用「${esc(preview.name)}」</span></button>`
        : `<button type="button" class="skin-cta-btn is-activate" data-action="activate-${esc(preview.id)}" aria-label="激活${esc(preview.name)}">${skinLockIcon}<span>激活「${esc(preview.name)}」</span></button>`;

    return header('皮肤仓库', {back:true}) + `<div class="content skin-picker skin-warehouse">
      <div class="skin-sr-radios" aria-hidden="true">${radios}</div>
      <div class="skin-stage-wrap">
        <div class="skin-stage" data-preview-skin="${esc(preview.id)}" aria-label="实时试穿预览：${esc(preview.name)}">
          <div class="skin-stage-header" aria-hidden="true">
            <span class="skin-stage-back">${icons.back}</span>
            <span class="skin-stage-title">试穿预览 · ${esc(preview.name)}</span>
            <span class="skin-stage-more">···</span>
          </div>
          <div class="skin-stage-messages skin-sample" data-preview-skin="${esc(preview.id)}" aria-hidden="true">
            <span class="skin-sample-row"><span class="skin-sample-avatar">${icons.me}</span><span class="skin-sample-bubble">早上好！这套皮肤的气泡质感怎么样？</span></span>
            <span class="skin-sample-row outgoing"><span class="skin-sample-avatar">${icons.me}</span><span class="skin-sample-bubble">早呀，点下面就能切换或激活～</span></span>
            <span class="skin-sample-row"><span class="skin-sample-avatar">${icons.me}</span><span class="skin-sample-bubble">随时可以试穿对比效果</span></span>
          </div>
          <div class="skin-stage-composer" aria-hidden="true">
            <span class="skin-stage-input">发消息…</span>
            <span class="skin-stage-plus">+</span>
          </div>
        </div>
      </div>
      <section class="skin-dock" aria-label="皮肤选择">
        <div class="skin-dock-head">
          <div class="skin-dock-tabs" role="tablist" aria-label="皮肤分类">
            <button type="button" role="tab" aria-selected="${skinWarehouseTab === 'mine'}" class="skin-dock-tab${skinWarehouseTab === 'mine' ? ' is-active' : ''}" data-action="skin-tab-mine">我的皮肤 <span>(${owned.length})</span></button>
            <button type="button" role="tab" aria-selected="${skinWarehouseTab === 'market'}" class="skin-dock-tab${skinWarehouseTab === 'market' ? ' is-active' : ''}" data-action="skin-tab-market">皮肤市场 <span>(${installed.length})</span></button>
          </div>
          ${previewCaption ? `<span class="skin-dock-caption">${esc(previewCaption)}</span>` : ''}
        </div>
        <div class="skin-swatch-rail">${swatches}</div>
        <div class="skin-dock-cta">${cta}</div>
      </section>
    </div>`;
  }

  function handleSkinAction(action, trigger) {
    const { installed, appearance } = window.PipiSkins;
    if (action === 'skin-tab-mine') {
      skinWarehouseTab = 'mine';
      const owned = installed.filter(skin => isSkinUnlocked(skin, appearance));
      if (!owned.some(skin => skin.id === skinPreviewId)) skinPreviewId = document.documentElement.dataset.skin || owned[0]?.id || 'classic';
      refresh();
      return;
    }
    if (action === 'skin-tab-market') {
      skinWarehouseTab = 'market';
      refresh();
      return;
    }
    if (action === 'skin-preview') {
      const id = trigger?.dataset?.skinId;
      if (id && id !== skinPreviewId) {
        skinPreviewId = id;
        refresh();
      }
      return;
    }
    if (action === 'skin-apply') {
      const id = trigger?.dataset?.skinId;
      if (!id) return;
      if (!isSkinUnlocked(installed.find(skin=>skin.id===id),appearance)) return;
      const saved = selectSkin(id);
      skinPreviewId = id;
      refresh();
      const target = installed.find(skin => skin.id === id);
      if (saved && target) toast('已切换到「' + target.name + '」');
    }
  }

  function refreshSkinActivation() {
    const current = document.documentElement.dataset.skin || 'classic';
    if (skinPreviewId !== current) {
      skinPreviewId = current;
      if (deps.route?.name === 'skins') refresh();
    }
    const opened = deps.route;
    const previous = window.PipiSkins.appearance;
    if (previous?.waterdropActivated && previous?.moonActivated) return;
    api('/api/appearance').then(appearance => {
      if (deps.route !== opened || window.PipiSkins.appearance !== previous) return;
      if (window.PipiSkins.configure(appearance)) scheduleRender();
    }).catch(error => {
      if (!error.stale && deps.state && deps.route === opened) toast(error.message, true);
    });
  }
  function selectSkin(id) {
    try {
      window.PipiSkins.select(id)?.catch(error => toast(error.message, true));
      return true;
    } catch (error) {
      if (error.name !== 'SecurityError' && error.name !== 'QuotaExceededError') throw error;
      toast('浏览器未能保存皮肤选择', true);
      return false;
    }
  }
  async function activateSkin(trigger, id='waterdrop') {
    const moon = id === 'moon';
    const label = moon ? '月白' : '水滴';
    const opened = deps.route;
    let appearance = window.PipiSkins.appearance;
    if (!appearance?.installationId) {
      appearance = await api('/api/appearance');
      if (deps.route !== opened || deps.modalOpen) return;
      window.PipiSkins.configure(appearance);
      if (moon ? appearance.moonActivated : appearance.waterdropActivated) { refresh(); return; }
    }
    if (moon && !appearance.moonAvailable) throw new Error('此版本尚未开放月白激活，请勿购买');
    const { installationId } = appearance;
    if (!installationId) throw new Error('暂时无法获取本机设备码，请重试');
    trigger.focus({preventScroll:true});
    openModal('激活'+label+'皮肤', `<div class="skin-installation-label field-label">本机设备码</div>
      <div class="skin-installation-row"><span class="skin-installation-id">${esc(installationId)}</span><button type="button" class="skin-copy-btn" data-copy-installation aria-label="复制本机设备码">复制</button></div>
      <p class="skin-activation-note">${moon?'在终逢中转站的「小手机商城」购买月白。在「我的购买」绑定本机设备码，再粘贴激活码。':'发给皮肤提供者获取激活码。一枚码仅能激活一套屁屁机。'}</p>
      ${field('激活码', 'code', '', '粘贴激活码')}`, async form => {
      const code = form.elements.code.value.trim();
      if (!code) throw new Error('请输入激活码');
      const appearance = await api(moon?'/api/appearance/moon':'/api/appearance/waterdrop', {code});
      if (!form.isConnected) return;
      if (!(moon ? appearance.moonActivated : appearance.waterdropActivated)) throw new Error('激活未生效，请核对本机设备码');
      window.PipiSkins.configure(appearance);
      closeModal(false);
      const saved = selectSkin(id);
      skinPreviewId = id;
      refresh();
      if (saved) toast(label+'皮肤已激活');
    }, '激活', undefined, 'cancel', {lockWhileSaving:true});
    const sheet = overlay.querySelector(':scope > .page-editor');
    sheet.classList.add('model-sheet', 'skin-activation-sheet');
    sheet.querySelector('[data-copy-installation]').onclick = () => copyText(installationId);
    const codeInput = sheet.querySelector('[name="code"]');
    codeInput.autocapitalize = 'off';
    codeInput.spellcheck = false;
    codeInput.maxLength = 256;
  }
  function statusChoice(preset){return statusChoices.find(choice=>choice[0]===preset)||statusChoices.at(-1);}
  function activeStatus(){
    const current=deps.state.profile?.status;
    clearTimeout(deps.statusExpiryTimer);
    if(!current||current.expiresAt<=Date.now())return null;
    deps.statusExpiryTimer=setTimeout(()=>{if(deps.state&&['me','status'].includes(deps.route.name))refresh();},Math.max(1,current.expiresAt-Date.now()+30));
    return current;
  }
  function renderStatus(){
    const current=activeStatus(),choice=statusChoice(current?.preset);
    return header('我的状态',{back:true})+`<div class="content page-content status-page"><section class="status-current">${avatar(deps.state.profile,64)}<p class="status-owner">${esc(deps.state.profile?.name||'我')}</p>${current?`<h3>${icons[choice[2]]}<span>${esc(choice[1])}</span></h3>${current.description?`<p class="status-description">${esc(current.description)}</p>`:''}<p class="status-validity">24小时内有效</p>`:'<p class="status-ended">当前没有状态</p>'}</section><section class="section">${plainCell(current?'修改状态':'设个状态','edit-status')}${plainCell('历史状态','status-history')}${current?'<button class="cell centered-cell danger" data-action="end-status">结束状态</button>':''}</section></div>`;
  }
  function renderStatusHistory(){
    const history=(deps.state.statusHistory||[]).slice().sort((a,b)=>b.startedAt-a.startedAt);
    return header('历史状态',{back:true})+`<div class="content page-content"><section class="section">${history.map(item=>{const choice=statusChoice(item.preset);return `<button class="cell status-history-row" data-status-history="${esc(item.id)}"><span class="status-history-icon">${icons[choice[2]]}</span><span class="cell-body"><span class="cell-title">${esc(choice[1])}</span><span class="cell-desc">${esc(item.description||'未填写说明')}</span><time>${esc(new Date(item.startedAt).toLocaleString('zh-CN',{hourCycle:'h23'}))}</time></span>${icons.chevron}</button>`;}).join('')}</section>${!history.length?'<div class="empty">暂无历史状态</div>':''}</div>`;
  }
  function renderStatusEditor(){
    if(!deps.statusDraft){const current=activeStatus();deps.statusDraft={preset:current?.preset||'',description:current?.description||''};}
    const choice=statusChoice(deps.statusDraft.preset),theme=statusThemes[choice[0]];
    return `<div class="status-editor-surface" style="--status-theme:${theme}"><header class="status-editor-header"><button data-action="cancel-status" class="status-dismiss" aria-label="取消设置状态" ${deps.statusSaving?'disabled':''}>${icons.close}</button></header><div class="content status-editor"><form id="status-form"><input type="hidden" name="preset" value="${esc(deps.statusDraft.preset)}"><button type="button" class="status-selected" data-action="choose-status">${icons[choice[2]]}<span>${esc(choice[1])}</span>${icons.chevron}</button><label class="status-description-field"><span class="sr-only">说点什么</span><textarea name="description" rows="3" maxlength="120" placeholder="这一刻的想法…" aria-describedby="status-length status-note">${esc(deps.statusDraft.description)}</textarea></label><p id="status-length" class="status-length">${[...deps.statusDraft.description].length}/60</p><div class="status-error" role="alert"></div><footer class="status-editor-footer"><p id="status-note" class="status-note">24小时内有效<br>仅在这部屁屁机中展示</p><button type="submit" class="status-save" ${deps.statusSaving?'disabled':''}>就这样</button></footer></form></div></div>`;
  }
  function renderStatusPicker(){
    return `<div class="status-picker-surface"><header class="status-picker-header"><button class="status-dismiss" data-action="cancel-status" aria-label="取消设置状态">${icons.close}</button><h2>我的状态</h2><button class="status-history-entry" data-action="status-history">历史</button></header><div class="content status-picker">${statusGroups.map(([name,presets])=>`<section class="status-group" aria-label="${esc(name)}"><h3>${esc(name)}</h3><div class="status-grid">${presets.map(preset=>{const choice=statusChoice(preset);return `<button type="button" class="status-tile" data-status-preset="${preset}" aria-label="${esc(choice[1])}">${icons[choice[2]]}<span>${esc(choice[1])}</span></button>`;}).join('')}</div></section>`).join('')}</div></div>`;
  }
  function bindStatusEditor(){
    const form=deps.view.querySelector('#status-form');if(!form)return;
    form.inert=deps.statusSaving;const description=form.elements.description,error=form.querySelector('.status-error');
    const length=form.querySelector('#status-length');
    const capture=()=>{
      // A late change event can arrive after the view stack deactivates the form.
      if(deps.statusSaving||deps.view.querySelector('#status-form')!==form)return false;
      deps.statusDraft={preset:form.elements.preset.value,description:description.value};
      length.textContent=[...description.value].length+'/60';
      if(error.dataset.kind==='length'&&[...description.value.trim()].length<=60){error.textContent='';delete error.dataset.kind;}
      return true;
    };
    form.oninput=capture;form.onchange=capture;
    form.onsubmit=async event=>{
      event.preventDefault();if(!capture())return;error.textContent='';delete error.dataset.kind;
      if(!deps.statusDraft.preset){error.textContent='请先选择一个状态';return;}
      if([...deps.statusDraft.description.trim()].length>60){error.dataset.kind='length';error.textContent='状态说明最多 60 字';return;}
      deps.statusSaving=true;form.inert=true;const submitted=deps.statusDraft,editing=deps.route,button=deps.view.querySelector('.status-save');button.disabled=true;
      try{
        await act('status.save',submitted);
        // A state update can redraw this editor while the save request is in flight.
        if(deps.route===editing&&deps.statusDraft===submitted){deps.statusDraft=null;leaveStatusFlow();}
        toast('状态已设置');
      }
      catch(err){if(deps.route===editing)deps.view.querySelector('.status-error').textContent=err.message;else toast(err.message);}
      finally{deps.statusSaving=false;button.disabled=false;form.inert=false;const activeForm=deps.view.querySelector('#status-form');if(activeForm){activeForm.inert=false;activeForm.querySelector('.status-save').disabled=false;}deps.view.querySelector('.status-editor-header .status-dismiss')?.removeAttribute('disabled');}
    };
  }
  const keepaliveAvailable=()=>Boolean(window.PipiAndroidPage&&window.__pipiKeepalive===true);
  function keepaliveCommand(command){
    const token=document.querySelector('meta[name="pipi-recording"]')?.content;
    if(!keepaliveAvailable()||!token)throw new Error('请更新App后再打开这项设置。');
    const raw=window.prompt('pipi-keepalive:'+token,JSON.stringify(command)),result=JSON.parse(raw||'null');
    if(!result?.ok)throw new Error(result?.error||'暂时读不到App设置，请重新打开。');
    if(command.action!=='open'&&(typeof result.brand!=='string'||typeof result.previewEnabled!=='boolean'||typeof result.batteryExempt!=='boolean'||!Array.isArray(result.steps)||result.steps.length!==3||result.steps.some(step=>!['battery','autostart','background'].includes(step.id)||typeof step.title!=='string'||typeof step.detail!=='string')))throw new Error('App设置返回不完整，请更新App后再试。');
    if(command.action!=='open'&&['channelReady','notificationChannelSupported'].some(key=>result[key]!==undefined&&typeof result[key]!=='boolean'))throw new Error('App通知设置返回不完整，请更新App后再试。');
    if(command.action==='open'&&(result.opened!==true||typeof result.route!=='string'))throw new Error('系统设置没有打开，请在手机设置中搜索屁屁机。');return result;
  }
  function renderAndroidKeepalive(){
    let settings;try{settings=keepaliveCommand({action:'get'});}catch(error){return header('消息提醒',{back:true})+`<div class="content page-content"><section class="android-keepalive-card"><p role="alert">${esc(error.message)}</p><button type="button" class="keepalive-action-btn" data-keepalive-refresh>重试</button></section></div>`;}
    const checkedAt=value=>Number.isFinite(value)&&value>0?new Date(value).toLocaleString('zh-CN',{month:'numeric',day:'numeric',hour:'2-digit',minute:'2-digit'}):'暂无记录';
    const permission=settings.permissionAllowed?'已允许':'未允许';
    const importance=settings.channelImportance;
    const channelState=importance===0?'已关闭':importance<0?'尚未创建':importance>=4?'高':'普通或静默';
    const enabled=settings.notificationsEnabled;
    const canTest=enabled&&settings.permissionAllowed&&importance!==0;
    const test=settings.supportsNotificationTest===true?`<button type="button" class="keepalive-action-btn" data-keepalive-test ${canTest?'':'disabled'}>发一条测试提醒</button>`:'';
    const hasChannel=typeof settings.channelReady==='boolean'&&typeof settings.notificationChannelSupported==='boolean';
    const channel=hasChannel?`<button type="button" class="keepalive-action-btn" data-keepalive-step="notification_channel">${settings.permissionAllowed===false?'系统通知权限':'横幅与锁屏'}</button>`:'';
    const result=canTest?(settings.lastNotificationTest?'上次提交给系统 '+esc(checkedAt(settings.lastNotificationTest)):'测试仅在本机显示，请下拉通知栏查看。')
      :settings.permissionAllowed===false?'系统通知未允许，请先打开系统通知权限。':importance===0?'新消息通知已关闭，请在系统设置中开启。':'开启提醒后可以发送测试通知。';
    const actions=test||channel?`<div class="keepalive-actions" ${hasChannel?'data-keepalive-channel':''}>${test}${channel}</div>
      ${test?`<p class="small-note" role="status" data-keepalive-test-result>${result}</p>`:''}`:'';
    const runtimeToggle=typeof enabled==='boolean'?`<section class="android-keepalive-card" data-keepalive-runtime>
      <label class="cell plain-cell"><span class="cell-body cell-title">${settings.localMode?'后台运行与消息提醒':'后台新消息提醒'}</span><input type="checkbox" class="switch" role="switch" data-keepalive-notifications ${enabled?'checked':''}></label>
      <p class="small-note">${settings.localMode?'锁屏或离开 App 后，尽量保持本机运行，接收消息和定时提醒。':'离开 App 后也能收到新消息提醒。'}</p>
      ${actions}</section>`:hasChannel?`<section class="android-keepalive-card" data-keepalive-channel><h3>横幅与锁屏</h3>
      <p class="small-note">${!settings.notificationChannelSupported?'当前系统使用应用通知设置。':settings.channelReady?'已允许提醒，可检查横幅与锁屏显示。':'请打开通知，并允许横幅与锁屏显示。'}</p>
      <button type="button" class="keepalive-action-btn" data-keepalive-step="notification_channel">${settings.channelReady?'检查设置':'去设置'}</button></section>`:'';
    const diagnostics=settings.supportsNotificationTest===true?`<p class="small-note" data-keepalive-access>系统通知 ${permission} · 新消息提醒 ${channelState}</p><p class="small-note">上次检查成功 ${esc(checkedAt(settings.lastNotificationCheck))}</p>`:'';
    const guide=`${settings.notificationsStatus?`<p class="small-note" data-keepalive-status>${esc(settings.notificationsStatus)}</p>`:''}${diagnostics}
      <p class="small-note">${esc(settings.brand)} · 省电设置可能会延迟提醒，可按需检查下列选项。</p>
      ${settings.steps.map(step=>`<div class="keepalive-step"><div><strong>${esc(step.title)}</strong><p class="small-note">${esc(step.detail)}</p></div><button type="button" class="keepalive-action-btn" data-keepalive-step="${esc(step.id)}">${step.id==='battery'&&settings.batteryExempt?'查看设置':'去设置'}</button></div>`).join('')}`;
    const help=typeof enabled==='boolean'?`<details class="android-keepalive-card keepalive-help"><summary>收不到提醒？检查后台运行</summary>${guide}</details>`:`<section class="android-keepalive-card"><h3>后台运行</h3>${guide}</section>`;
    const split=typeof settings.nameEnabled==='boolean';
    const nameToggle=split?`<label class="cell plain-cell"><span class="cell-body cell-title">显示好友名字和头像</span><input type="checkbox" class="switch" role="switch" data-keepalive-name ${settings.nameEnabled?'checked':''}></label>`:'';
    const hasDetails=settings.previewEnabled||settings.nameEnabled;
    const lockscreenToggle=typeof settings.lockscreenDetailEnabled==='boolean'?`<label class="cell plain-cell"><span class="cell-body cell-title">锁屏显示详情</span><input type="checkbox" class="switch" role="switch" data-keepalive-lockscreen ${hasDetails&&settings.lockscreenDetailEnabled?'checked':''} ${hasDetails?'':'disabled'}></label><p class="small-note">${!split?'当前 App 版本将名字和内容一起显示。更新后可分开设置。':hasDetails?'手机系统也会影响锁屏显示。想隐藏聊天内容，请关闭上方的消息内容开关。':'只提示「收到新消息」，不展示名字、头像和正文。'}</p>`:'';
    const bubblesToggle=settings.bubblesSupported===true&&typeof settings.bubblesEnabled==='boolean'?`<label class="cell plain-cell"><span class="cell-body cell-title">系统悬浮聊天气泡</span><input type="checkbox" class="switch" role="switch" data-keepalive-bubbles ${settings.bubblesEnabled?'checked':''}></label><p class="small-note">允许后，可在其他应用中点开气泡聊天。</p>`:'';
    return header('消息提醒',{back:true})+`<div class="content page-content keepalive-content">${runtimeToggle}<section class="android-keepalive-card"><h3>通知里显示什么</h3>${settings.systemPush?`<p class="small-note">当前使用 Google 系统推送，只显示通用提醒。此模式下没有消息预览、快捷回复和悬浮气泡。</p>`:`${nameToggle}<label class="cell plain-cell"><span class="cell-body cell-title">${split?'显示消息内容':'通知显示消息内容与头像'}</span><input type="checkbox" class="switch" role="switch" data-keepalive-preview ${settings.previewEnabled?'checked':''}></label>${lockscreenToggle}${bubblesToggle}`}</section>${help}</div>`;
  }
  function bindAndroidKeepalive(){
    const testNotice=deps.view.querySelector('[data-keepalive-test]');
    if(testNotice)testNotice.onclick=()=>{
      const status=deps.view.querySelector('[data-keepalive-test-result]');
      try{
        keepaliveCommand({action:'test'});
        status.textContent='已提交给系统，请下拉通知栏查看。';
      }catch(error){status.textContent=error.message;}
    };
    deps.view.querySelector('[data-keepalive-refresh]')?.addEventListener('click',()=>refresh());
    for(const button of deps.view.querySelectorAll('[data-keepalive-step]'))button.onclick=()=>{try{const result=keepaliveCommand({action:'open',step:button.dataset.keepaliveStep});toast('已打开'+result.route+'，请按这一步的说明设置。');}catch(error){toast(error.message);}};
    const runtimeSwitch=deps.view.querySelector('[data-keepalive-notifications]');if(runtimeSwitch)runtimeSwitch.onchange=()=>{const previous=!runtimeSwitch.checked;try{const result=keepaliveCommand({action:'toggle',enabled:runtimeSwitch.checked});runtimeSwitch.checked=Boolean(result.notificationsEnabled);const statusEl=deps.view.querySelector('[data-keepalive-status]');if(statusEl&&typeof result.notificationsStatus==='string')statusEl.textContent=result.notificationsStatus;if(result.supportsNotificationTest)refresh();}catch(error){runtimeSwitch.checked=previous;toast(error.message);}};
    for(const [key,field] of [['preview','previewEnabled'],['name','nameEnabled']]){
      const control=deps.view.querySelector('[data-keepalive-'+key+']');
      if(control)control.onchange=()=>{
        const previous=!control.checked;
        try{
          const next=keepaliveCommand({action:key,enabled:control.checked});
          if(typeof next[field]!=='boolean')throw Error('设置未保存，请更新 App 后重试');
          control.checked=next[field];refresh();
        }catch(error){control.checked=previous;toast(error.message);}
      };
    }
    const lockscreen=deps.view.querySelector('[data-keepalive-lockscreen]');if(lockscreen)lockscreen.onchange=()=>{const previous=!lockscreen.checked;try{lockscreen.checked=Boolean(keepaliveCommand({action:'lockscreen_detail',enabled:lockscreen.checked}).lockscreenDetailEnabled);}catch(error){lockscreen.checked=previous;toast(error.message);}};
    const bubbles=deps.view.querySelector('[data-keepalive-bubbles]');if(bubbles)bubbles.onchange=()=>{const previous=!bubbles.checked;try{bubbles.checked=Boolean(keepaliveCommand({action:'bubbles',enabled:bubbles.checked}).bubblesEnabled);}catch(error){bubbles.checked=previous;toast(error.message);}};
  }
  let webPushTestPending=false;
  function renderWebNotifications(){
    if(window.PipiAndroidPage)return renderSettings();
    const settings=window.PipiChatNotice.webPreferences();
    const push=window.PipiChatNotice.webPushPreferences?window.PipiChatNotice.webPushPreferences():{showSection:false,enabled:false,supported:false,permission:'unavailable',iosStandalone:false,iosSafari:false};
    if(push.iosSafari){
      const shareStep=push.iosOtherBrowser?'点浏览器菜单或地址栏的「分享」图标':'点 Safari 底部的「分享」图标';
      const shareHint=push.iosOtherBrowser?'如果没看到「添加到主屏幕」，请用系统自带的 Safari 打开本页。':'就是屏幕正下方带向上箭头的方框按钮。';
      const guideStatus=push.https?'需要 iOS 16.4 或更新版本；当前页面已使用 HTTPS，添加到主屏幕后即可开启。'
        :push.secure?'需要 iOS 16.4 或更新版本；当前地址已满足安全上下文要求，添加到主屏幕后即可开启。'
        :'当前地址使用普通 HTTP，请先改用 HTTPS 地址再添加到主屏幕开启锁屏通知。';
      return header('消息提醒',{back:true})+`<div class="content page-content"><section class="android-keepalive-card web-notify-guide-card"><h3>开启 iPhone 锁屏通知只需 3 步</h3><p class="small-note">苹果系统要求将网页添加到手机桌面后，才允许推送锁屏通知、顶部横幅和桌面红点角标。</p><div class="keepalive-step"><div><strong>1. ${shareStep}</strong><p class="small-note">${shareHint}</p></div></div><div class="keepalive-step"><div><strong>2. 往下滑，点「添加到主屏幕」</strong><p class="small-note">确认名称为「屁屁机」后点右上角「添加」。</p></div></div><div class="keepalive-step"><div><strong>3. 从桌面「屁屁机」图标重新打开</strong><p class="small-note">首次打开需重新输入一次密码登录（苹果会将桌面图标与浏览器隔开，聊天记录都在服务器不会丢），然后回到「设置 → 消息提醒」，一键打开锁屏通知即可。</p></div></div></section><p class="page-note" role="status">${guideStatus}</p></div>`;
    }
    const pushNote=!push.secure?'当前地址使用普通 HTTP，无法开启锁屏通知；使用 HTTPS 后可开启。'
      :!push.supported?(push.iosStandalone?'当前系统不支持锁屏通知，需要 iOS 16.4 或更新版本。':'当前浏览器不支持后台锁屏通知。')
      :push.permission==='denied'?(push.iosStandalone?'通知权限已被关闭。请到 iPhone「设置 → 通知 → 屁屁机」里打开。':'通知权限已被关闭，请在浏览器网站设置中允许通知。')
      :push.enabled?'已开启。实际展示方式由设备的通知设置决定。'
      :'离开页面或锁屏后也能收到提醒。开启时请允许系统通知。';
    const pushDisabled=!push.supported||push.permission==='denied';
    const testButton=push.enabled&&typeof window.PipiChatNotice.sendWebPushTest==='function'?`<div class="web-notify-test-row"><button type="button" class="keepalive-action-btn web-notify-test-btn" data-web-push-test ${webPushTestPending?'disabled':''}>${webPushTestPending?'正在发送测试通知…':'发送一条测试通知'}</button></div>`:'';
    const desktopActive=settings.enabled&&settings.secure&&settings.supported&&settings.permission==='granted'&&!push.iosStandalone;
    const disabled=!desktopActive&&!push.enabled;
    const message=push.stopPending?'关闭尚未确认，你可能仍会收到通知。':push.privacyPending?'还没同步成功，通知可能仍按旧设置显示。':
      !settings.showName&&!settings.preview?'只提示「收到新消息」，不显示名字和正文。':
      settings.showName&&settings.preview?'通知中可以看到好友名字和正文。':
      settings.showName?'可以看到谁发来了消息，正文会隐藏。':'隐藏好友名字，但正文可能透露对方身份。';
    const privacy=`<section class="section"><label class="cell plain-cell"><span class="cell-body cell-title">显示好友名字</span><input type="checkbox" class="switch" role="switch" data-web-notify-name ${settings.showName?'checked':''} ${disabled?'disabled':''}></label><label class="cell plain-cell"><span class="cell-body cell-title">显示消息内容</span><input type="checkbox" class="switch" role="switch" data-web-notify-preview ${settings.preview?'checked':''} ${disabled?'disabled':''}></label><p class="page-note" data-web-privacy-status role="status">${esc(message)}</p></section>${push.stopPending||push.privacyPending?`<div class="web-notify-test-row"><button type="button" class="keepalive-action-btn" data-web-privacy-retry>${push.stopPending?'重新关闭通知':'重新同步设置'}</button></div>`:''}`;
    const pushSection=push.showSection||push.iosStandalone?`<section class="section"><label class="cell plain-cell"><span class="cell-body cell-title">${push.iosStandalone?'锁屏与横幅通知':'锁屏通知'}</span><input type="checkbox" class="switch" role="switch" data-web-push-enabled aria-describedby="web-push-note" ${push.enabled?'checked':''} ${pushDisabled?'disabled':''}></label><p class="page-note" id="web-push-note" role="status">${esc(pushNote)}</p></section>`:'';
    const note=!settings.secure?'当前地址使用普通 HTTP，浏览器不支持桌面弹窗。后台来消息时会在网页标题提醒；使用 HTTPS 地址后可允许桌面弹窗。':!settings.supported?'当前浏览器不支持桌面弹窗。后台来消息时会在网页标题提醒。':settings.permission==='denied'?'浏览器已阻止桌面通知。请在地址栏的网站设置中允许通知；当前仍会通过网页标题提醒新消息。':settings.permission==='default'?'开启时，浏览器会询问是否允许通知。允许后，切到其他窗口或后台也能收到消息弹窗。':'切到其他窗口或后台时，允许通知的浏览器会显示新消息弹窗。';
    const desktop=push.iosStandalone?'':`<section class="section"><label class="cell plain-cell"><span class="cell-body cell-title">桌面消息弹窗</span><input type="checkbox" class="switch" role="switch" data-web-notify-enabled aria-describedby="web-notify-note" ${settings.enabled?'checked':''}></label><p class="page-note" id="web-notify-note" role="status">${esc(note)}</p></section>`;
    return header('消息提醒',{back:true})+`<div class="content page-content web-notify-content">${pushSection}${desktop}${privacy}${testButton}</div>`;
  }
  function bindWebNotifications(){
    if(window.PipiAndroidPage)return;
    const pushToggle=window.PipiChatNotice.setWebPushEnabled?deps.view.querySelector('[data-web-push-enabled]'):null;
    if(pushToggle&&window.PipiChatNotice.setWebPushEnabled){
      pushToggle.onchange=async()=>{
        const opened=deps.route;
        pushToggle.disabled=true;
        try{await window.PipiChatNotice.setWebPushEnabled(pushToggle.checked);if(deps.route===opened)refresh();}
        catch(error){pushToggle.checked=window.PipiChatNotice.webPushPreferences().enabled;if(deps.route===opened)refresh();toast(error.message||'锁屏通知开启失败，请稍后再试');}
        finally{if(pushToggle.isConnected){const latest=window.PipiChatNotice.webPushPreferences();pushToggle.disabled=!latest.supported||latest.permission==='denied';}}
      };
    }
    const testBtn=window.PipiChatNotice.sendWebPushTest?deps.view.querySelector('[data-web-push-test]'):null;
    if(testBtn&&window.PipiChatNotice.sendWebPushTest){
      testBtn.onclick=async()=>{
        if(webPushTestPending)return;
        webPushTestPending=true;
        testBtn.disabled=true;
        testBtn.textContent='正在发送测试通知…';
        try{await window.PipiChatNotice.sendWebPushTest();toast('测试通知已发送，可锁屏或稍等片刻查看');}
        catch(error){toast(error.message||'测试通知发送失败，请稍后再试');}
        finally{
          webPushTestPending=false;
          const current=deps.view.querySelector('[data-web-push-test]');
          if(current){current.disabled=false;current.textContent='发送一条测试通知';}
        }
      };
    }
    const enabled=deps.view.querySelector('[data-web-notify-enabled]'),preview=deps.view.querySelector('[data-web-notify-preview]');
    if(enabled){
      enabled.onchange=async()=>{
        const opened=deps.route;
        enabled.disabled=true;
        try{await window.PipiChatNotice.setWebEnabled(enabled.checked);if(deps.route===opened)refresh();}
        catch(error){enabled.checked=window.PipiChatNotice.webPreferences().enabled;toast(error.message);}
        finally{if(enabled.isConnected)enabled.disabled=false;}
      };
    }
    const notice=window.PipiChatNotice;
    const name=deps.view.querySelector('[data-web-notify-name]');
    const retry=deps.view.querySelector('[data-web-privacy-retry]');
    const status=deps.view.querySelector('[data-web-privacy-status]');
    async function changePrivacy(control,field){
      const opened=deps.route;
      const buttons=[name,preview,retry,pushToggle,testBtn,enabled].filter(Boolean);
      const prior=buttons.map(b=>b.disabled);
      buttons.forEach(b=>{b.disabled=true;});
      if(status)status.textContent='正在保存…';
      try{
        if(!field){
          if(notice.webPushPreferences().stopPending)await notice.setWebPushEnabled(false);
          else await notice.syncWebPush({force:true,strict:true});
        }else if(notice.setWebPrivacy)await notice.setWebPrivacy(field,control.checked);
        else notice.setWebPreview(control.checked);
      }catch(error){
        if(field)control.checked=Boolean(notice.webPreferences()[field]);
        if(deps.route===opened)toast(error.message||'暂时无法保存通知设置');
      }finally{
        buttons.forEach((b,i)=>{b.disabled=prior[i];});
        if(deps.route===opened)refresh();
      }
    }
    if(name&&notice.setWebPrivacy)name.onchange=()=>changePrivacy(name,'showName');
    if(preview)preview.onchange=()=>changePrivacy(preview,'preview');
    if(retry)retry.onclick=()=>changePrivacy(retry);
  }
  function renderSettings() {
    const group=(title,rows)=>`<p class="settings-group-label">${title}</p><section class="section ui-group" aria-label="${title}">${rows}</section>`;
    const tz=typeof window!=='undefined'&&window.PipiEngine?.timezoneLabel?window.PipiEngine.timezoneLabel(deps.state.settings?.timezone):'';
    return header('设置',{back:true})+`<div class="content page-content settings-content">${group('账号',plainCell('个人资料','edit-profile')+(deps.accountSecurity?plainCell('账号与安全','account-security'):''))}${group('通用',(window.PipiAndroidPage?(keepaliveAvailable()?plainCell('消息提醒','android-keepalive'):'')+plainCell(window.__pipiLocalMode?'连接服务器':'服务器连接','android-settings'):'<button class="cell plain-cell" data-nav="web-notifications"><span class="cell-body cell-title">消息提醒</span>'+icons.chevron+'</button>')+plainCell('时区','engine-timezone',tz)+plainCell('朋友权限','friend-permissions')+plainCell('备份与恢复','backup')+(deps.storageMaintenance?plainCell('存储空间','storage'):''))}${group('关于',plainCell('关于屁屁机','about'))}<section class="section"><button class="cell centered-cell" data-action="logout">退出登录</button></section></div>`;
  }
  routes.set('web-notifications',renderWebNotifications);
  routes.set('storage',()=>header('存储空间',{back:true})+window.PipiStorage.render());
  routes.set('account-security',()=>header('账号与安全',{back:true})+window.PipiAccount.render());
  routes.set('friend-permissions',()=>header('朋友权限',{back:true})+`<div class="content page-content"><section class="section">${plainCell('通讯录黑名单','blacklist')}</section></div>`);
  routes.set('friend-profile',()=>{const r=roleById(deps.route.arg);if(!r)return header('朋友资料',{back:true})+'<div class="empty">联系人不存在</div>';return header('朋友资料',{back:true})+`<div class="content page-content"><section class="section">${plainCell('备注',"contact-remark",r.remark||'未填写')}${plainCell('标签','contact-remark',(r.tags||[]).join('、')||'未填写')}${plainCell('电话','contact-remark',r.phone||'未填写')}${plainCell('描述','contact-remark',r.description||'未填写')}</section><p class="section-title">朋友权限</p><section class="section">${plainCell('朋友权限','contact-permissions',r.permissions?.onlyChat?'仅聊天':'聊天、朋友圈等')}</section></div>`;});
  function renderContactMore(){const r=roleById(deps.route.arg)||{};return header('更多信息',{back:true})+`<div class="content page-content"><section class="section contact-more-info">${[['地区',r.region],['个性签名',r.bio],['来源','由你添加']].map(([label,value])=>`<div class="info-line"><span>${label}</span><p class="${value?'':'classic-empty-value'}">${esc(value||'未填写')}</p></div>`).join('')}</section></div>`;}
  function editContactRemark(r){
    const html=field('备注名','remark',r.remark||'',r.name||'')+field('标签','tags',(r.tags||[]).join('，'),'多个标签用逗号分隔')+field('电话号码','phone',r.phone||'','添加电话号码','tel')+field('描述','description',r.description||'','添加描述','textarea');
    openModal('设置备注和标签',html,async form=>{
      const changes=changedFields(original,formValues(form));
      if('tags' in changes){
        changes.tags=changes.tags.split(/[,，、\n]/).map(t=>t.trim()).filter(Boolean);
        if(changes.tags.length>10||changes.tags.some(t=>t.length>30))throw new Error('最多设置10个标签，每个不超过30个字');
      }
      if(Object.keys(changes).length)await act('role.save',{id:r.id,...changes});
      if(form.isConnected){closeModal(false);refresh();}
    },'完成',undefined,'cancel',{lockWhileSaving:true});
    const original=formValues(overlay.querySelector('.modal-form'));
    overlay.querySelector('.modal-sheet')?.classList.add('contact-remark-editor');
    overlay.classList.add('has-contact-remark');
  }
  function plainCell(title,action,value='',extra='') {return `<button class="cell plain-cell" data-action="${esc(action)}"><span class="cell-body"><span class="cell-title">${esc(title)}</span></span>${value?`<span class="cell-value${['未填写','未设置','未配置'].includes(value)?' classic-empty-value waterdrop-empty-value':''}">${esc(value)}</span>`:''}${extra||icons.chevron}</button>`;}
  function toggleCell(title,action,checked=false) {return `<button class="cell plain-cell" data-action="${action}" role="switch" aria-checked="${checked}"><span class="cell-body cell-title">${esc(title)}</span><span class="native-switch ${checked?'on':''}" aria-hidden="true"></span></button>`;}
  function friendConfigSection(){
    return `<section class="section">${plainCell('好友配置','open-role-config')}${plainCell('TA 的提醒','role-reminders')}</section>`;
  }
  function renderRoleConfig(){const r=roleById(deps.route.arg);if(!r)return header('好友配置',{back:true});const refCount=(r.faceReferences?.length||0)+(r.bodyReferences?.length||0);const imageSummary=r.imageMode==='off'?'已关闭生图':refCount?'已上传 '+refCount+' 张':'已开启';return header('好友配置',{back:true})+`<div class="content page-content"><section class="section">${plainCell('角色资料','edit-role')}${plainCell('共同记忆','memories',String((deps.state.memories||[]).filter(m=>m.roleId===r.id).length)+' 条')}${plainCell('TA 的表情库','role-stickers',String((r.stickers||[]).length)+' 张')}</section><section class="section">${plainCell('日程与穿搭','edit-role-schedule',deps.state.engine?.data?.schedule?.days?.[r.id]?.outfit?'已有日程':(r.schedulePrompt?'已设偏好':'未设置'))}${plainCell('TA 的声音','edit-role-voice',r.voiceId||'跟随全局')}${plainCell('人物参考图与生图','edit-role-selfie',imageSummary)}${plainCell('日常联系','edit-role-outreach',r.outreachEnabled!==false?'已开启':'未开启')}</section><section class="section"><button class="cell centered-cell danger" data-action="delete-role">删除角色</button></section></div>`;}
  function renderContactSettings(){const r=roleById(deps.route.arg);return header('资料设置',{back:true})+`<div class="content page-content">${friendConfigSection()}<section class="section">${plainCell('设置备注和标签','contact-remark',(r?.tags||[]).join('、')||r?.remark||'未填写')}${plainCell('把 TA 推荐给朋友','coming-contact-card')}${toggleCell('设为星标朋友','toggle-star',!!r?.starred)}${plainCell('朋友权限','contact-permissions')}</section><section class="section">${toggleCell('加入黑名单','toggle-block',!!r?.permissions?.blocked)}</section><section class="section"><button class="cell centered-cell danger" data-action="delete-role">删除联系人</button></section></div>`;}
  function renderContactPermissions(){
    const r=roleById(deps.route.arg);if(!r)return header('朋友权限',{back:true})+'<div class="empty">联系人不存在</div>';
    const permissions=r.permissions||{};
    return header('朋友权限',{back:true})+`<div class="content page-content"><p class="section-title">设置朋友权限</p><section class="section">${toggleCell('仅聊天','permission-onlyChat',!!permissions.onlyChat)}</section><p class="page-note">开启后，与这位朋友保留聊天，双方朋友圈互不可见。</p><p class="section-title">朋友圈</p><section class="section">${toggleCell('不让 TA 看我的朋友圈','permission-hideMyMoments',!!permissions.hideMyMoments)}${toggleCell('不看 TA 的朋友圈','permission-hideTheirMoments',!!permissions.hideTheirMoments)}</section><section class="section">${toggleCell('加入黑名单','toggle-block',!!permissions.blocked)}</section><p class="page-note">加入黑名单后，停止与这位朋友收发消息及主动活动；解除后恢复。</p></div>`;
  }
  function renderBlacklist(){
    const contacts=(deps.state.roles||[]).filter(r=>r.permissions?.blocked);
    return header('通讯录黑名单',{back:true})+`<div class="content page-content"><section class="section">${contacts.map(r=>`<button class="cell" data-nav="contact-permissions" data-arg="${esc(r.id)}">${avatar(r,44)}<span class="cell-body cell-title">${esc(roleName(r))}</span>${icons.chevron}</button>`).join('')}</section>${!contacts.length?'<div class="empty ui-empty">暂无黑名单联系人</div>':'<p class="page-note">点开联系人，关闭「加入黑名单」即可解除。</p>'}</div>`;
  }
  function renderProfile() {
    const p=deps.state.profile||{};return header('个人信息',{back:true})+`<div class="content page-content"><section class="section"><button class="cell plain-cell profile-avatar-row" data-action="profile-avatar"><span class="cell-body cell-title">头像</span>${avatar(p,60)}${icons.chevron}</button>${plainCell('名字','profile-name',p.name)}${plainCell('拍一拍','profile-pat',p.patText||'')}${plainCell('屁屁机号','profile-wechatId',p.wechatId)}${plainCell('更多信息','profile-more')}</section></div>`;
  }
  function renderProfileMore(){const p=deps.state.profile||{};return header('更多信息',{back:true})+`<div class="content page-content"><section class="section">${plainCell('性别','profile-gender',({male:'男',female:'女'})[p.gender]||'未填写')}${plainCell('地区','profile-region',p.region||'未填写')}${plainCell('个性签名','profile-bio',p.bio||'未填写')}</section></div>`;}
  let savingProfileAvatar=false;
  function previewProfileAvatar(){
    openPage('个人头像',`<div class="profile-avatar-preview">${safeImage(deps.state.profile?.avatar)?`<img src="${esc(deps.state.profile.avatar)}" alt="我的头像">`:avatar(deps.state.profile,100)}</div><button type="button" class="secondary-btn block-btn" data-avatar-choose>选择头像</button><button type="button" class="secondary-btn block-btn" data-avatar-remove ${safeImage(deps.state.profile?.avatar)?'':'disabled'}>移除头像</button><input type="file" accept="${profileImageAccept}" data-avatar-file hidden>`,null);
    const form=overlay.querySelector('form'),file=form.querySelector('[data-avatar-file]'),choose=form.querySelector('[data-avatar-choose]');
    let selection=0;
    choose.onclick=()=>{if(savingProfileAvatar){toast('正在保存头像，请稍候');return;}file.click();};
    file.onchange=async()=>{
      const chosen=file.files[0];file.value='';
      if(!chosen||savingProfileAvatar)return;
      const current=++selection;
      const isCurrent=()=>form.isConnected&&!form.closest('[inert]')&&selection===current;
      try{
        const cropped=window.PipiLifeCrop
          ?await window.PipiLifeCrop.pick(chosen,'avatar',{isCurrent,parent:form.closest('.page-editor')||form})
          :await readProfileImage(chosen);
        if(!cropped||!isCurrent())return;
        savingProfileAvatar=true;choose.disabled=true;
        const avatar=await uploadImageData(cropped);
        if(!isCurrent())return;
        await act('profile.save',{avatar});
        await afterOverlayBack();
        if(isCurrent()){closeModal();refresh();}
      }catch(err){if(form.isConnected)toast('头像：'+err.message);}
      finally{savingProfileAvatar=false;if(choose.isConnected)choose.disabled=false;}
    };
    form.querySelector('[data-avatar-remove]').onclick=()=>confirmDialog('移除头像？','移除后显示默认头像。',async isCurrent=>{await act('profile.save',{avatar:''});if(isCurrent()){closeModal(false);await afterOverlayBack();refresh();}},'移除');
  }
  function formatPatSuffix(raw){
    const clean=String(raw||'').trim();
    if(!clean)return '';
    return /^(?:的|并|说|一下|两下|轻轻|用力|[，,。！!？?：:（(「“"'])/.test(clean)?clean:'的'+clean;
  }
  function editProfileField(key){
    const labels={name:'名字',wechatId:'屁屁机号',region:'地区',bio:'个性签名',patText:'拍一拍'},p=deps.state.profile||{};
    const isPat=key==='patText';
    const body=isPat?`<div class="pat-editor">
      <p class="pat-sentence" id="profile-pat-preview"></p>
      <label class="pat-input-row"><span>朋友拍了拍我</span><input type="text" name="patText" aria-label="拍一拍后缀" maxlength="100" value="${esc(p.patText||'')}" placeholder="如：的肩膀（选填）"></label>
      <p class="pat-help">朋友双击你头像拍一拍时显示，留空则仅显示“拍了拍我”。</p>
    </div>`:field(labels[key],key,p[key]||'','',key==='bio'?'textarea':'text');
    openModal(isPat?'设置拍一拍':labels[key],body,async form=>{
      const raw=formValues(form)[key],value=key==='wechatId'&&raw===p[key]?raw:raw.trim();
      if(key==='name'&&!value)throw new Error('名字不能为空');
      if(key==='wechatId')checkWechatId(value,p.wechatId);
      await act('profile.save',{[key]:value});
      if(form.isConnected){closeModal(!isPat);refresh();}
    },isPat?'完成':'保存');
    if(isPat){
      const pat=overlay.querySelector('[name=patText]'),patPreview=overlay.querySelector('#profile-pat-preview');
      if(pat.form?.dataset)pat.form.dataset.confirmDiscard='拍一拍的修改还没有完成。';
      const previewPat=()=>{patPreview.textContent='“朋友”拍了拍我'+formatPatSuffix(pat.value);};
      pat.oninput=previewPat;previewPat();
    }
  }
  function openConnectionDiagnostics(){
    const rows=connection.diagnostics(),text=rows.map(row=>JSON.stringify(row)).join('\n');
    openModal('连接诊断','<p class="page-note">最近 50 条记录仅保存在本机。</p><button type="button" class="secondary-btn" data-copy-checkup>复制完整体检单</button>',()=>copyText(text),'复制诊断');
    overlay.querySelector('[data-copy-checkup]').onclick=()=>window.PipiUsage.copyCheckup(true);
  }
  function checkupEnvironment(){
    const root=document.documentElement,events=connection.diagnostics();
    let disconnected=0,reconnected=0,timedOut=0,waitingForReconnect=false;
    for(const row of events){
      if(row.type==='state'&&row.state==='offline'){disconnected++;waitingForReconnect=true;}
      if(row.type==='state'&&row.state==='online'&&waitingForReconnect){reconnected++;waitingForReconnect=false;}
      if(row.reason==='network-timeout'||row.reason==='probe-timeout')timedOut++;
    }
    return {version:globalThis.__pipiVersion,platform:window.PipiAndroidPage?'Android App':navigator.standalone?'iOS Standalone':'Web',
      skin:root.dataset.skin,glass:root.dataset.glass,online:navigator.onLine,state:connection.getState().state,sseReadyState:window.PipiEngine?.sseReadyState?.(),
      disconnected,reconnected,timedOut};
  }
  function bindAboutCredits(view){
    const details=view.querySelector('.about-disclosure');
    if(!details)return;
    // Only a deliberate download reads the bundled documents, including optional Android notices.
    const license=details.querySelector('.about-legal a');
    license.onclick=async event=>{
      event.preventDefault();
      if(license.hasAttribute('aria-busy'))return;
      license.setAttribute('aria-busy','true');
      try{
        const parts=['\uFEFF'];
        const append=async(path,withIndex=false)=>{
          const response=await fetch(path,{credentials:'omit',redirect:'error'});
          if(!response.ok)throw Error();
          const {components,notices}=await response.json();
          if(!Array.isArray(notices)||!notices.length||!notices.every(item=>item?.name&&typeof item.text==='string'&&item.text))throw Error();
          if(withIndex){
            if(!Array.isArray(components)||!components.length||!components.every(item=>item?.id&&item.license))throw Error();
            parts.push('Firebase Cloud Messaging\n',...components.map(item=>item.id+' · '+item.license+'\n'),'\n');
          }
          for(const item of notices)parts.push(item.name,'\n',item.text,'\n\n');
        };
        await append('/license-notices.json');
        if(window.__pipiFcmNotices===true)await append('/__android/fcm-notices.json',true);
        if(!license.isConnected)return;
        const link=document.createElement('a');
        const url=URL.createObjectURL(new Blob(parts,{type:'text/plain;charset=utf-8'}));
        try{
          link.href=url;
          link.download='pipi-phone-licenses.txt';
          document.body.appendChild(link);
          link.click();
        }finally{
          link.remove();
          setTimeout(()=>URL.revokeObjectURL(url),60000);
        }
      }catch{
        if(license.isConnected)toast('许可文件读取失败，请重试',true);
      }finally{
        license.removeAttribute('aria-busy');
      }
    };
    const reveal=()=>{
      if(details.open)details.scrollIntoView({block:'nearest'});
    };
    details.ontoggle=reveal;
    details.onchange=event=>{
      if(!event.target.matches('input[name="credit-group"]'))return;
      for(const panel of details.querySelectorAll('[data-credit-panel]')){
        panel.hidden=panel.dataset.creditPanel!==event.target.value;
      }
      reveal();
    };
  }
  function renderAbout() {
    const local=window.Pipi.isLocalMode?.();
    // The Android shell also injects this row for older servers. Its marker
    // prevents a duplicate when the active view is replaced during navigation.
    const appUpdate=/\bPipiPhoneUpdater\/3\b/.test(globalThis.navigator?.userAgent||'')
      ? `<section class="section" data-android-app-update><a class="cell plain-cell" href="/__android/update"><span class="cell-body"><span class="cell-title">安卓 App 更新</span></span>${icons.chevron}</a></section>` : '';
    const components=[['Node.js / V8','各自许可'],['木有知 · life_scheduler','MIT'],['muyouzhi6 · 语音标签','MIT']];
    if(local||window.PipiAndroidPage)components.push(['Javet','Apache-2.0']);
    if(!local)components.push(['sharp','Apache-2.0'],['libvips','LGPLv3+'],['Caddy（服务器镜像）','Apache-2.0']);
    if(window.__pipiFcmNotices===true)components.push(['Firebase Cloud Messaging','可选推送']);
    const weatherCredit=[
      '<a href="https://open-meteo.com/" target="_blank" rel="noopener noreferrer">Open-Meteo</a>',
      '<a href="https://creativecommons.org/licenses/by/4.0/" target="_blank" rel="noopener noreferrer">CC BY 4.0</a>'
    ];
    const credits=[
      ['界面',[['Tencent WeUI / weui-icon','MIT'],['LiangNiang/fake-world','GPLv3']]],
      ['图像',[['Lucide Icons','ISC'],['Feather','MIT'],['Pictogrammers · MDI','Apache-2.0'],['Google Noto Emoji','Apache-2.0'],['Microsoft Fluent Emoji','MIT']]],
      ['数据',[weatherCredit,['GeoNames','地名搜索'],['Models.dev','MIT'],['Astronomy Engine','MIT'],['pyecharts 坐标','MIT'],['modood 行政区划','WTFPL 2.0']]],
      ['组件',components]
    ];
    const sourceRow=`<a class="cell plain-cell" href="${esc(deps.sourceUrl||'https://github.com/chouoi344/pipi-phone')}" target="_blank" rel="noopener noreferrer"><span class="cell-body"><span class="cell-title">源代码</span></span><span class="cell-value">${deps.sourceUrl?'查看':'项目仓库'}</span>${icons.chevron}</a>`;
    return header('关于屁屁机',{back:true})+`<div class="content page-content about-page">
      <div class="about-logo">
        <div class="auth-logo">${icons.chat}</div>
        <h3>屁屁机</h3>
        <p>v${esc(globalThis.__pipiVersion||'0.13.13')}</p>
      </div>
      <div class="about-intro">
        <p>一个独立账号，一部专属的屁屁机。</p>
        <p>聊天、日常与共同记忆，都留在你的${window.Pipi.isLocalMode?.()?'本机设备':'服务器'}。</p>
        <p>数据完全独立属于自己。</p>
      </div>
      <section class="section about-updates">${!local&&globalThis.__pipiUpdatesEnabled?(globalThis.PipiUpdates?.markup()||''):''}${appUpdate}
      <button type="button" class="cell plain-cell" data-action="connection-diagnostics"><span class="cell-body cell-title">连接诊断</span>${icons.chevron}</button></section>
      <section class="section">
        <div class="about-copy">
          <h3>使用说明</h3>
          <p>首次安装时，通讯录和聊天记录都是空的。</p>
          <p>配置模型服务后，好友就能回复你。模型调用由你选择的服务商提供，费用按其规则计算。</p>
          <p>钱包和红包仅用于虚拟互动，不涉及真实资金。</p>
        </div>
      </section>
      <section class="section about-links">
        ${sourceRow}
        <details class="about-disclosure">
          <summary class="cell plain-cell"><span class="cell-body cell-title">开源与第三方声明</span>${icons.chevron}</summary>
          <div class="about-credits">
            <div class="credit-groups" role="radiogroup" aria-label="声明类别">
              ${credits.map(([title],i)=>`<label><input type="radio" name="credit-group" value="${i}" ${i===0?'checked':''}><span>${title}</span></label>`).join('')}
            </div>
            ${credits.map(([title,entries],i)=>`<dl data-credit-panel="${i}" aria-label="${title}" ${i?'hidden':''}>${entries.map(([name,terms])=>`<div><dt>${name}</dt> <dd>${terms}</dd></div>`).join('')}</dl>`).join('')}
            <p class="about-legal">© 2026 Pipi Phone contributors<br>AGPL-3.0-only · 不提供担保 · <a href="/license-notices.json" aria-label="下载随包许可">随包许可</a></p>
          </div>
        </details>
      </section>
    </div>`;
  }
  function backupStatus(){
    const date=new Date(deps.lastBackupAt),today=new Date();
    const calendarDay=value=>Date.UTC(value.getFullYear(),value.getMonth(),value.getDate());
    const days=Math.max(0,(calendarDay(today)-calendarDay(date))/86400000);
    const time=date.toLocaleTimeString('zh-CN',{hour:'2-digit',minute:'2-digit',hourCycle:'h23'});
    const status=deps.lastBackupAt?'上次导出备份：'+(days===0?'今天 '+time:days+' 天前'):'尚未导出过备份';
    return `<p class="page-note">${status}</p>${!deps.lastBackupAt||Date.now()-deps.lastBackupAt>30*86400000?`<p class="page-note">建议定期导出备份留底，防止${window.Pipi.isLocalMode?.()?'重置本机设备':'重装服务器'}丢失资料</p>`:''}`;
  }
  function renderBackup() {
    return header('备份与恢复',{back:true})+`<div class="content page-content"><div data-backup-status>${backupStatus()}</div><section class="section">${cell('导出完整备份','backupExport','download-backup','','#5382b3','包括聊天、角色、记忆、图片和日常记录')}${cell('从备份恢复','backupRestore','restore-backup','','#5382b3','恢复前会再次提示确认')}</section><p class="page-note">导出时可包含模型 API Key。恢复会覆盖当前业务资料，并保留当前登录密码。密钥只用于与备份匹配的服务商地址。</p></div>`;
  }
  async function refreshBackupStatus(){
    if(!sessionWritable())return;
    try{
      const status=await api('/api/status',undefined,'GET',true);
      deps.lastBackupAt=status.lastBackupAt??null;
      const note=deps.view.querySelector('[data-backup-status]');
      if(note)note.innerHTML=backupStatus();
    }catch{/* Keep the latest known value when the server is temporarily unreachable. */}
  }
  function recordLocalBackup(){
    deps.lastBackupAt=Date.now();
    const note=deps.view?.querySelector?.('[data-backup-status]');
    if(note)note.innerHTML=backupStatus();
  }
  window.addEventListener('pipi:route-change',event=>{if(event.detail.name==='backup')void refreshBackupStatus();});
  function editChatBackground(r){
    let draft=r.chatBackground||'', selection=0, loading=false;
    openModal('设置聊天背景','<div class="chat-background-preview"></div><button type="button" class="secondary-btn block-btn" id="pick-chat-background">从相册选择</button><button type="button" class="secondary-btn block-btn" id="clear-chat-background">恢复默认背景</button><input id="chat-background-file" type="file" accept="image/*" hidden>',async form=>{
      if(loading)throw new Error('图片正在处理，请稍候');
      await act('role.save',{id:r.id,chatBackground:draft});
      if(form.isConnected){closeModal(false);refresh();}
    },'保存',undefined,'cancel',{lockWhileSaving:true});
    overlay.querySelector('.page-editor').classList.add('chat-background-editor');
    overlay.classList.add('has-chat-background');
    const preview=overlay.querySelector('.chat-background-preview'),file=overlay.querySelector('#chat-background-file');
    function paint() {
      const custom = safeImage(draft);
      preview.toggleAttribute('data-skin-wallpaper', !custom);
      preview.innerHTML = `<div class="wallpaper-phone">${custom?`<img src="${esc(draft)}" alt="聊天背景预览">`:''}<i></i><i></i></div><p data-skin-wallpaper-name>${esc(custom?'自选图片':window.PipiSkins?.wallpaperName || '默认聊天背景')}</p>`;
    }
    paint();
    const pick=overlay.querySelector('#pick-chat-background'),submit=overlay.querySelector('.modal-submit');
    const setLoading=value=>{loading=value;pick.disabled=value;submit.disabled=value;};
    pick.onclick=()=>file.click();
    overlay.querySelector('#clear-chat-background').onclick=()=>{selection++;setLoading(false);draft='';file.value='';paint();};
    file.onchange=async()=>{
      const chosen=file.files[0];if(!chosen)return;
      const current=++selection;file.value='';
      const isCurrent=()=>file.isConnected&&!file.closest('[inert]')&&selection===current;
      try{
        const cropped=window.PipiLifeCrop
          ?await window.PipiLifeCrop.pick(chosen,'chatBackground',{isCurrent,parent:overlay.querySelector('.page-editor')})
          :null;
        if(window.PipiLifeCrop&&!cropped)return;
        if(!isCurrent())return;
        setLoading(true);
        const image=cropped?await uploadImageData(cropped):await uploadImage(chosen);
        if(isCurrent()){draft=image;paint();}
      }
      catch(error){if(file.isConnected&&selection===current)toast(error.message);}
      finally{if(file.isConnected&&selection===current)setLoading(false);}
    };
  }
  async function copyText(value,toastMessage='已复制') {
    try{await navigator.clipboard.writeText(String(value));toast(toastMessage);}
    catch{const input=document.createElement('textarea');input.value=String(value);input.style.position='fixed';input.style.opacity='0';document.body.append(input);input.select();const copied=document.execCommand('copy');input.remove();toast(copied?toastMessage:'浏览器不支持复制，请手动选择文本');}
  }
  function avatarForm(entity) {
    deps.avatarDraft=safeImage(entity?.avatar)?entity.avatar:'';
    return `<div class="avatar-picker"><button type="button" id="pick-avatar" aria-label="上传头像">${avatar({...entity,avatar:deps.avatarDraft},72)}</button><small>点击上传头像</small><input type="file" id="avatar-file" accept="${profileImageAccept}" hidden>${deps.avatarDraft?'<button type="button" id="remove-avatar" class="text-btn">移除头像</button>':''}</div>`;
  }
  function bindProfileImage(pick,file,label,render,cropOptions){
    const form=file.form,submit=form.querySelector('.modal-submit');
    pick.onclick=()=>file.click();
    file.onchange=async()=>{
      if(!file.files.length)return;
      const body=form.querySelector('.modal-body'),top=body?.scrollTop;
      const chosen=file.files[0];
      file.disabled=pick.disabled=submit.disabled=true;
      try{
        const cropper=cropOptions&&typeof window!=='undefined'&&window.PipiLifeCrop;
        let image;
        if(cropper){
          const isCurrent=()=>file.isConnected&&!file.closest?.('[inert]');
          const cropped=await cropper.pick(chosen,cropOptions.key,{isCurrent,parent:form.closest?.('.page-editor,.modal-sheet')||undefined,cardGuide:cropOptions.cardGuide!==false});
          image=cropped&&isCurrent()?await uploadImageData(cropped):null;
        }else{
          image=await uploadProfileImage(chosen);
        }
        if(image&&file.isConnected){render(image);form.querySelector('.modal-error').textContent='';}
      }catch(err){if(file.isConnected)toast(`${label}：${err.message}`);}
      finally{
        file.value='';file.disabled=pick.disabled=false;
        submit.disabled=!!form.querySelector('input[type=file]:disabled');
        if(top&&body.isConnected)body.scrollTop=top;
      }
    };
  }
  function bindAvatar(entity) {
    const pick=overlay.querySelector('#pick-avatar'),file=overlay.querySelector('#avatar-file');if(!pick||!file)return;
    const renderDraft=value=>{
      deps.avatarDraft=value;pick.innerHTML=avatar({...entity,avatar:value},72);
      let remove=file.closest('.avatar-picker').querySelector('#remove-avatar');
      if(!value){remove?.remove();return;}
      if(!remove){remove=document.createElement('button');remove.type='button';remove.id='remove-avatar';remove.className='text-btn';remove.textContent='移除头像';file.after(remove);}
      remove.onclick=()=>{if(!file.disabled)renderDraft('');};
    };
    renderDraft(deps.avatarDraft);bindProfileImage(pick,file,'头像',renderDraft,{key:'avatar'});
  }
  function editProfile() {
    const profile=deps.state.profile||{};
    const html=avatarForm(profile)+field('名字','name',profile.name,'怎么称呼你')+field('屁屁机号','wechatId',profile.wechatId,'设置一个个人标识')+field('个性签名','bio',profile.bio,'写一点此刻的心情','textarea')+field('地区','region',profile.region,'例如 中国 · 杭州');
    openModal('个人资料',html,async form=>{
      const values=formValues(form);
      if(!values.name.trim())throw new Error('请填写名字');
      checkWechatId(values.wechatId,profile.wechatId);
      const changes=changedFields(original,{...values,avatar:deps.avatarDraft});
      if(Object.keys(changes).length)await act('profile.save',changes);
      if(form.isConnected){closeModal();refresh();}
      toast('个人资料已保存',false,'success');
    });
    const original={...formValues(overlay.querySelector('.modal-form')),avatar:deps.avatarDraft};
    bindAvatar(profile);
  }
  function editProfileGender(){
    const gender=deps.state.profile?.gender;
    openPage('性别',`<section class="section gender-picker" role="radiogroup" aria-label="性别">${[['male','男'],['female','女']].map(([value,label])=>`<label class="cell"><span class="cell-body cell-title">${label}</span><input type="radio" name="gender" value="${value}" ${gender===value?'checked':''}><span class="gender-check" aria-hidden="true">${icons.check}</span></label>`).join('')}</section>`,async form=>{
      const selected=formValues(form).gender;if(selected)await act('profile.save',{gender:selected});
      if(form.isConnected){closeModal();refresh();}
    },'完成');
    overlay.querySelector('.page-editor').classList.add('gender-picker-modal');
  }
  function editRole(id) {
    const r=roleById(id)||{};
    const cover=safeImage(r.cover)?r.cover:'';
    const name=field('名字','name',r.name,'给这位朋友起个名字');
    const details=field('备注','remark',r.remark,'备注只显示在你的通讯录里')+field('屁屁机号','wechatId',r.wechatId,'为角色设置一个标识')+field('个性签名','bio',r.bio,'TA 的一句话介绍','textarea')+
      `<label class="form-field friend-pat"><span class="field-label">拍一拍</span><span class="pat-sentence"><span id="role-pat-preview"></span></span>
      <input type="text" name="patText" aria-label="拍一拍后缀" value="${esc(r.patText||'')}" placeholder="如：的肩膀、的小脑袋（选填）"></label>`;
    const background=`<div class="form-field role-cover-picker"><span class="field-label">朋友圈背景图</span><button type="button" id="pick-role-cover" aria-label="上传朋友圈背景图">${cover?`<img src="${esc(cover)}" alt="朋友圈背景图预览">`:'<span>点击上传朋友圈背景图</span>'}</button><input type="hidden" name="cover" value="${esc(cover)}"><input type="file" id="role-cover-file" accept="${profileImageAccept}" hidden></div>`;
    const avatarPicker=avatarForm(r);
    const importEntry='<span class="friend-import-icon">'+(window.Pipi?.icons?.mePersona||'')+'</span>'+
      '<span class="friend-import-copy"><strong>从设定仓库导入人设</strong><small>一键带入头像、形象参考、音色与地区</small></span>'+
      '<span class="friend-import-action">选择</span>'+(window.Pipi?.icons?.chevron||'');
    const html=id?avatarPicker+name+details+background:
      '<div class="friend-import"><input type="hidden" name="rolePersonaId" value="">'+
      '<button type="button" data-pick-persona aria-haspopup="dialog" aria-live="polite">'+importEntry+'</button>'+
      '<button type="button" data-clear-persona aria-label="不使用人设卡" hidden><span aria-hidden="true">×</span></button></div>'+
      avatarPicker+name+details+background+
      '<label class="form-field check-row switch-row"><span class="field-label">自动发朋友圈</span><input type="checkbox" name="momentsAutoEnabled" aria-describedby="friend-usage" checked></label>'+
      '<label class="form-field check-row switch-row"><span class="field-label">主动发消息</span><input type="checkbox" name="outreachEnabled" aria-describedby="friend-usage" checked></label>'+
      '<p id="friend-usage" class="page-note">开启后会按日程主动联系（产生模型用量）</p>';
    openModal(id?'编辑角色资料':'添加新的朋友',html,async form=>{
      const values=formValues(form);if(!values.name.trim())throw new Error('请填写角色名字');
      checkWechatId(values.wechatId,r.wechatId);
      const draft={...values,avatar:deps.avatarDraft};
      if(!id&&values.rolePersonaId)delete draft.avatar;
      const beforeIds=id?null:new Set((deps.state.roles||[]).map(item=>item.id));
      if(id){
        const changes=changedFields(original,draft);
        if(Object.keys(changes).length)await act('role.save',{id,...changes});
      }else await act('role.save',{...draft,momentsAutoEnabled:form.elements.momentsAutoEnabled?.checked??true,outreachEnabled:form.elements.outreachEnabled?.checked??true});
      const roles=deps.state.roles||[];
      const created=id?null:(roles.find(item=>!beforeIds.has(item.id))||roles[roles.length-1]);
      if(!form.isConnected){toast('角色资料已保存',false,'success');return;}closeModal();
      if(!id&&deps.route.name!=='new-friends'){
        if(created?.id)showView('chat',{roleId:created.id,fromCreation:true});
        else showView('new-friends');
      }else refresh();toast('角色资料已保存',false,'success');
    },'保存');
    const original={...formValues(overlay.querySelector('.modal-form')),avatar:deps.avatarDraft};
    bindAvatar(r);
    const pat=overlay.querySelector('[name=patText]'),patPreview=overlay.querySelector('#role-pat-preview');
    const roleNameInput=overlay.querySelector('[name=name]'),remark=overlay.querySelector('[name=remark]');
    pat.maxLength=100;
    const previewPat=()=>{patPreview.textContent='我拍了拍“'+(remark.value.trim()||roleNameInput.value.trim()||'朋友')+'”'+formatPatSuffix(pat.value);};
    pat.oninput=roleNameInput.oninput=remark.oninput=previewPat;
    previewPat();
    const pick=overlay.querySelector('#pick-role-cover'),file=overlay.querySelector('#role-cover-file'),value=overlay.querySelector('[name=cover]');
    bindProfileImage(pick,file,'朋友圈背景图',image=>{value.value=image;pick.innerHTML=`<img src="${esc(image)}" alt="朋友圈背景图预览">`;},{key:'cover',cardGuide:true});
    const choose=!id&&overlay.querySelector('[data-pick-persona]');
    if(choose?.form){
      const form=choose.form,body=form.querySelector('.modal-body'),binding=form.elements.rolePersonaId;
      const clear=form.querySelector('[data-clear-persona]');
      const picker=form.querySelector('.avatar-picker'),avatarButton=picker.querySelector('#pick-avatar');
      let draftName='';
      roleNameInput.oninput=()=>{
        if(binding.value)draftName=roleNameInput.value;
        previewPat();
      };
      function usePersona(item,model,portrait){
        if(!form.isConnected)return;
        const top=body.scrollTop;
        if(!binding.value)draftName=roleNameInput.value;
        binding.value=item?.id||'';
        roleNameInput.value=item?item.name:draftName;
        picker.classList.toggle('uses-persona',!!item);
        avatarButton.disabled=!!item;
        avatarButton.setAttribute('aria-label',item?'人设卡头像':'上传头像');
        avatarButton.innerHTML=item?`<span class="avatar persona-avatar">${portrait}</span>`:avatar({...r,avatar:deps.avatarDraft},72,true);
        picker.querySelector('small').textContent=item?'已使用人设卡头像':'点击上传头像';
        clear.hidden=!item;
        if(item){
          const books=(item.worldbookIds||[]).map(id=>deps.state.worldbooks?.find(b=>b.id===id)?.name).filter(Boolean);
          const refs=item.faceReferences||item.bodyReferences?[...(item.faceReferences||[]),...(item.bodyReferences||[])]:item.triViews||[];
          const count=refs.filter(Boolean).length;
          const fields=[item.city,item.voiceName||item.voiceId,count&&'形象参考 '+count+'/6',
            books.length&&'世界书 '+books.join('、'),model&&'专属模型 '+model].filter(Boolean);
          const summary=fields.slice(0,3).join(' · ')||item.prompt?.trim().replace(/\s+/g,' ').slice(0,48);
          choose.innerHTML=`<span class="rp-mini-avatar" aria-hidden="true">${portrait}</span>
            <span class="friend-import-copy" data-persona-summary><strong>${esc(item.name)}</strong>
              ${summary?`<small title="${esc(fields.join(' · ')||summary)}">${esc(summary)}</small>`:''}</span>
            <span class="friend-import-action">更换</span>`;
        }else choose.innerHTML=importEntry;
        previewPat();
        if(document.activeElement===clear||document.activeElement===document.body)choose.focus({preventScroll:true});
        body.scrollTop=top;
      }
      choose.onclick=()=>{
        if(!form.querySelector('#avatar-file').disabled)window.PipiPersonas?.pickForFriend?.(binding.value,usePersona);
      };
      clear.onclick=()=>usePersona(null);
    }
  }
  function checkWechatId(value,previous){
    if(value!==previous&&/\p{Script=Han}/u.test(value))throw new Error('屁屁机号不能包含中文');
  }
  function editRoleSchedule(r) {
    if(!r)return;
    showView('role-schedule',r.id);
  }
  function editRoleVoice(r) {
    if(!r)return;
    const availability=deps.state.voiceAvailability,available=availability.enabled;
    const enabled=r.voiceMode!=='off'&&(r.voiceMode!=='global'||deps.state.settings.modules?.voice?.defaultMode!=='off');
    const hint=!availability.modelReady?window.PipiModels.voiceSetupHint(deps.state.settings.ai):available?'':'请先在「发现 → 陪伴功能 → 发语音」开启总开关。';
    const html=`<label class="form-field check-row switch-row"><span class="field-label">启用语音</span><input type="checkbox" name="voiceEnabled" ${available&&enabled?'checked':''} ${available?'':'disabled'}></label>${hint?`<p class="page-note">${esc(hint)}</p>`:''}<fieldset id="role-voice-controls" ${available&&enabled?'':'disabled'}><div class="form-field">${window.PipiPicker.select([['','点击刷新读取已配置账号的音色']],'',{id:'role-voice-picker',label:'从音色库选一个声音'})}<button type="button" class="secondary-btn" id="role-voice-refresh">刷新音色</button></div>`+field('专属音色 ID（留空跟随全局）','voiceId',r.voiceId||'','例如 voice_id')+'</fieldset>';
    openModal('TA 的声音',html,async form=>{
      if(!available){closeModal();return;}
      await act('role.save',{id:r.id,voiceId:form.elements.voiceId.value,voiceMode:form.elements.voiceEnabled.checked?'on':'off'});
      if(form.isConnected){closeModal();refresh();}toast('语音设置已保存',false,'success');
    });
    const picker=overlay.querySelector('#role-voice-picker'),idInput=overlay.querySelector('[name=voiceId]'),btn=overlay.querySelector('#role-voice-refresh');
    overlay.querySelector('[name=voiceEnabled]').onchange=({target})=>{overlay.querySelector('#role-voice-controls').disabled=!target.checked;};
    if(picker&&idInput)picker.onchange=()=>{if(picker.value)idInput.value=picker.value;};
    const loadVoices=async(quiet=false)=>{
      if(!btn||!picker)return;
      try{
        const pending=window.PipiEngine.voiceList(!quiet);
        if(!Array.isArray(pending)){
          btn.disabled=true;window.PipiPicker.setOptions(picker,[['','正在读取音色列表…']],'');
        }
        const voices=Array.isArray(pending)?pending:await pending;
        if(!picker.isConnected)return;
        window.PipiPicker.setOptions(picker,[['',voices.length?'请选择音色（也可在下方手动填）':'账号里暂无音色，请在下方手填'],...voices.map(voice=>[voice.voice_id,voice.name+' ('+voice.voice_id+')'])],voices.some(voice=>voice.voice_id===idInput.value)?idInput.value:'');
      }catch(err){
        if(picker.isConnected)window.PipiPicker.setOptions(picker,[['',err.message||'暂未读取到音色列表']],'');
        if(!quiet)toast(err.message);
      }finally{if(btn.isConnected)btn.disabled=false;}
    };
    if(btn)btn.onclick=()=>loadVoices(false);
    if(available&&enabled)loadVoices(true);
  }
  function editRoleSelfie(r) {
    if(!r)return;
    showView('role-references',r.id);
  }
  function editRoleOutreach(r) {
    if(!r)return;
    const html=`<label class="form-field check-row switch-row"><span class="field-label">允许 TA 平时主动联系我</span><input type="checkbox" name="outreachEnabled" ${r.outreachEnabled!==false?'checked':''}></label><label class="form-field check-row switch-row"><span class="field-label">允许 TA 每天按作息发朋友圈</span><input type="checkbox" name="momentsAutoEnabled" ${r.momentsAutoEnabled!==false?'checked':''}></label>`+window.PipiPicker.date('time',r.quietStart||'01:00',{name:'quietStart',label:'免打扰开始时间'})+window.PipiPicker.date('time',r.quietEnd||'07:00',{name:'quietEnd',label:'免打扰结束时间'})+`<details class="engine-details" style="margin-top:8px"><summary>联系节奏微调（一般保持默认即可）</summary>`+field('聊天停下后至少等多久再找你（分钟）','proactiveMinutes',String(r.proactiveMinutes||60),'默认 60 分钟','number')+'</details>';
    openModal('日常联系',html,async form=>{
      const v=formValues(form),mins=Number(v.proactiveMinutes||60);
      if(!Number.isInteger(mins)||mins<5||mins>10080)throw new Error('等待时长须为 5 到 10080 之间的整数');
      await act('role.save',{id:r.id,outreachEnabled:!!form.elements.outreachEnabled.checked,momentsAutoEnabled:!!form.elements.momentsAutoEnabled.checked,proactiveMinutes:mins,quietStart:v.quietStart,quietEnd:v.quietEnd});
      if(form.isConnected){closeModal();refresh();}toast('日常联系设置已保存',false,'success');
    });
  }
  function downloadBackup() {
    openModal('导出备份',`<label class="check-row switch-row"><span class="field-label">包含 API 密钥</span><input type="checkbox" name="includeModelKeys" checked></label><p class="page-note">包含密钥的备份不要发给别人或传到公开的地方</p>${deps.streamingBackup?'<label class="check-row switch-row"><span class="field-label">包含图片和语音</span><input type="checkbox" name="includeMedia" checked></label><p class="page-note">不勾选时只备份文字，原有媒体引用仍会保留。</p>':''}`,async form=>{
      const includeKeys=form.elements.includeModelKeys.checked;
      if(deps.streamingBackup){
        const result=await api('/api/backup/prepare',{includeKeys,includeMedia:form.elements.includeMedia.checked});if(!form.isConnected)return;
        const partial=form.elements.includeMedia.checked&&result.missingMediaCount>0;
        const link=document.createElement('a');link.href='/api/backup/download?token='+encodeURIComponent(result.token);link.download=result.filename;document.body.append(link);link.click();link.remove();closeModal(false);
        toast(partial?'已开始下载可用资料，缺少 '+result.missingMediaCount+' 个媒体原件。请保留旧备份':'备份已开始下载，请在浏览器下载列表查看进度',partial);
        if(typeof refreshBackupStatus==='function'){setTimeout(()=>{void refreshBackupStatus();},1200);setTimeout(()=>{void refreshBackupStatus();},4500);}
        return;
      }
      const result=await api('/api/backup',{includeModelKeys:includeKeys});
      if(!form.isConnected)return;
      const hasKeys=result.modelKeys?.length>0;
      const blob=new Blob([JSON.stringify(result)],{type:'application/json'}),url=URL.createObjectURL(blob),link=document.createElement('a');
      link.href=url;
      const missing=result.unavailableMedia?.length||0;
      link.download=`pipi-phone-backup-${new Date().toISOString().slice(0,10)}${missing?'-partial-'+missing:''}${hasKeys?'-with-model-keys':''}.json`;
      document.body.append(link);link.click();link.remove();setTimeout(()=>URL.revokeObjectURL(url),1000);
      if(typeof recordLocalBackup==='function')recordLocalBackup();
      closeModal(false);toast(missing?'备份中缺少 '+missing+' 个媒体原件，请保留旧备份':'备份已开始下载',Boolean(missing));
    },'下载',undefined,'cancel',{lockWhileSaving:true});
    overlay.querySelector(':scope > .page-editor').classList.add('model-sheet');
  }
  function pickBackup() {
    const input=document.createElement('input');input.type='file';input.accept=deps.streamingBackup?'.tar,.json,application/x-tar,application/json':'.json,application/json';
    input.onchange=async()=>{
      const file=input.files?.[0];if(!file)return;const tar=file.name.toLowerCase().endsWith('.tar');if(tar&&!deps.streamingBackup){toast('请先升级屁屁机服务，再恢复 .tar 备份');return;}if(!tar&&file.size>88*1024*1024){toast('旧格式 JSON 备份不能超过 88 MB');return;}
      try{
        const backup=tar?null:JSON.parse(await file.text());
        let missing=backup?.unavailableMedia?.length||0;
        // Read just the first TAR header and the start of the manifest. The
        // server verifies the complete archive before changing any records.
        if(tar&&file.slice){
          const head=await file.slice(512,1536).text();
          const count=head.match(/"missingMediaCount"\s*:\s*(\d{1,9})(?:,|})/);
          if(count)missing=Number(count[1]);
        }
        const warning=Number.isSafeInteger(missing)&&missing>0?'<br>备份未包含 '+missing+' 个媒体原件。请保留原文件。':'';
        const memoryWarning=!tar&&backup?.livingMemory===undefined?'<br>旧备份只有当时保存的记忆。恢复会覆盖现有记忆。':'';
        const hasKeys=Array.isArray(backup?.modelKeys)&&backup.modelKeys.length>0;
        const keyNote=tar?'备份中的模型密钥会按服务商地址恢复。未包含在备份中的聊天图片和语音会显示已过期，其他缺失媒体会显示不可用。':hasKeys?'这份备份包含模型 API Key，会按服务商地址恢复。':'这份备份未包含模型 API Key。相同服务商地址的现有密钥可继续使用。';
        deps.dismissToast();
        openModal('恢复这份备份？',`<div class="inline-note" style="margin:12px 0">文件：${esc(file.name)}<br>恢复会覆盖当前业务资料，保留登录密码。${keyNote}${warning}${memoryWarning}</div><label class="check-row"><input type="checkbox" name="confirmed" required>我已导出需要保留的数据，确认恢复</label>`,async form=>{
          if(!form.elements.confirmed.checked)throw new Error('请先勾选确认');
          const result=tar?await apiRaw('/api/restore/tar',file):await api('/api/restore',{backup,confirm:true});
          window.PipiEngine?.clearListCache?.();
          window.PipiPersonas?.reset?.();
          window.PipiModels?.reset?.();
          window.PipiLife?.reset?.();
          window.PipiChatNotice?.rebase(result.state);
          setState(result.state);
          if(form.isConnected){closeModal(false);void afterOverlayBack().then(()=>showView('chats'));}
          const restored=result.restoredModelKeys?`，已恢复 ${result.restoredModelKeys} 个模型密钥`:'';
          const skipped=result.skippedModelKeys?`，${result.skippedModelKeys} 个密钥地址不匹配`:'';
          const checkKeys=Boolean(result.skippedModelKeys||result.clearedModelKeys);
          toast('数据已恢复'+restored+skipped+(checkKeys?'，请在「发现 → 模型仓库」检查密钥':''),checkKeys);
        },'恢复备份',undefined,'cancel',{lockWhileSaving:true});
        overlay.querySelector(':scope > .page-editor').classList.add('model-sheet');
      }
      catch(err){toast(err instanceof SyntaxError?'这不是有效的 JSON 备份文件':err.message);}
    };input.click();
  }
  return {
    leaveStatusFlow, renderSkins, handleSkinAction, refreshSkinActivation, selectSkin, activateSkin,
    statusChoice, activeStatus, renderStatus, renderStatusHistory, renderStatusEditor,
    renderStatusPicker, bindStatusEditor, keepaliveAvailable, renderAndroidKeepalive, bindAndroidKeepalive, bindWebNotifications,
    renderSettings, renderContactMore, editContactRemark, plainCell, toggleCell,
    friendConfigSection, renderRoleConfig, renderContactSettings, renderContactPermissions, renderBlacklist,
    renderProfile, renderProfileMore, previewProfileAvatar, editProfileField, openConnectionDiagnostics,
    checkupEnvironment, renderAbout, bindAboutCredits, renderBackup, editChatBackground, copyText,
    editProfileGender, editRole, editRoleSchedule, editRoleVoice, editRoleSelfie,
    editRoleOutreach, downloadBackup, pickBackup
  };
  };
})();
