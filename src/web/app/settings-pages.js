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
  overlay?.addEventListener?.('click',event=>{
    if(!window.Pipi.isLocalMode?.())return;
    const input=event.target.closest('input[type=checkbox][name]')||event.target.closest('label')?.querySelector('input[type=checkbox][name]');
    if(!input||!['momentsAutoEnabled','outreachEnabled','momentsPhotoEnabled'].includes(input.name)||!input.closest('.modal-form'))return;
    window.Pipi.blockServerOnly(event);
  },true);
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
  function renderSkins() {
    const current = document.documentElement.dataset.skin;
    const { installed, appearance } = window.PipiSkins;
    function card({id, name, wallpaper}, locked = false) {
      return `${locked ? '<article class="skin-option skin-option-locked">' : `<label class="skin-option">
        <input type="radio" name="appearance-skin" value="${esc(id)}" aria-label="${esc(name)}" ${wallpaper ? `aria-describedby="skin-wallpaper-${esc(id)}"` : ''} ${id === current ? 'checked' : ''}>`}
        <span class="skin-sample" data-preview-skin="${esc(id)}" aria-hidden="true">
          <span class="skin-sample-row"><span class="skin-sample-avatar">${icons.me}</span><span class="skin-sample-bubble">早上好！</span></span>
          <span class="skin-sample-row outgoing"><span class="skin-sample-avatar">${icons.me}</span><span class="skin-sample-bubble">早呀</span></span>
        </span>
        <span class="skin-option-caption"><span class="skin-option-title"><span class="skin-option-name">${esc(name)}</span>${wallpaper ? `<span id="skin-wallpaper-${esc(id)}" class="skin-option-wallpaper">内测股东专属美化，不售卖</span>` : ''}</span>
          ${locked ? '<button type="button" class="skin-option-activate" data-action="activate-waterdrop" aria-label="激活水滴皮肤"><span>激活</span></button>' : `<span class="skin-option-state" aria-hidden="true">${icons.check}使用中</span>${id === 'waterdrop' ? '<span class="skin-option-unlocked">已激活</span>' : ''}`}
        </span>${locked ? '</article>' : '</label>'}`;
    }
    const options = installed.filter(skin => skin.id !== 'waterdrop' || appearance?.waterdropActivated);
    const locked = appearance?.waterdropActivated ? '' : card(installed.find(skin => skin.id === 'waterdrop'), true);
    return header('皮肤', {back:true}) + `<div class="content skin-picker"><div class="skin-picker-options" role="radiogroup" aria-label="选择皮肤">${options.map(skin => card(skin)).join('')}</div>${locked}</div>`;
  }
  function refreshSkinActivation() {
    const opened = deps.route;
    const previous = window.PipiSkins.appearance;
    if (previous?.waterdropActivated) return;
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
  async function activateWaterdrop(trigger) {
    const opened = deps.route;
    let appearance = window.PipiSkins.appearance;
    if (!appearance?.installationId) {
      appearance = await api('/api/appearance');
      if (deps.route !== opened || deps.modalOpen) return;
      window.PipiSkins.configure(appearance);
      if (appearance.waterdropActivated) { refresh(); return; }
    }
    const { installationId } = appearance;
    if (!installationId) throw new Error('暂时无法获取安装编号，请重试');
    trigger.focus({preventScroll:true});
    openModal('激活水滴皮肤', `<div class="skin-installation-label field-label">安装编号</div>
      <div class="skin-installation-row"><span class="skin-installation-id">${esc(installationId)}</span><button type="button" class="skin-copy-btn" data-copy-installation aria-label="复制安装编号">复制</button></div>
      <p class="skin-activation-note">发给皮肤提供者获取激活码。一枚码仅能激活一套小手机。</p>
      ${field('激活码', 'code', '', '粘贴激活码')}`, async form => {
      const code = form.elements.code.value.trim();
      if (!code) throw new Error('请输入激活码');
      const appearance = await api('/api/appearance/waterdrop', {code});
      if (!form.isConnected) return;
      window.PipiSkins.configure(appearance);
      closeModal(false);
      const saved = selectSkin('waterdrop');
      refresh();
      if (saved) toast('水滴皮肤已激活');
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
    return header('历史状态',{back:true})+`<div class="content page-content"><section class="section">${history.map(item=>{const choice=statusChoice(item.preset);return `<button class="cell status-history-row" data-status-history="${esc(item.id)}"><span class="status-history-icon">${icons[choice[2]]}</span><span class="cell-body"><span class="cell-title">${esc(choice[1])}</span><span class="cell-desc">${esc(item.description||'未填写说明')}</span><time>${esc(new Date(item.startedAt).toLocaleString('zh-CN',{hour12:false}))}</time></span>${icons.chevron}</button>`;}).join('')}</section>${!history.length?'<div class="empty">暂无历史状态</div>':''}</div>`;
  }
  function renderStatusEditor(){
    if(!deps.statusDraft){const current=activeStatus();deps.statusDraft={preset:current?.preset||'',description:current?.description||''};}
    const choice=statusChoice(deps.statusDraft.preset),theme=statusThemes[choice[0]];
    return `<div class="status-editor-surface" style="--status-theme:${theme}"><header class="status-editor-header"><button data-action="cancel-status" class="status-dismiss" aria-label="取消设置状态" ${deps.statusSaving?'disabled':''}>${icons.close}</button></header><div class="content status-editor"><form id="status-form"><input type="hidden" name="preset" value="${esc(deps.statusDraft.preset)}"><button type="button" class="status-selected" data-action="choose-status">${icons[choice[2]]}<span>${esc(choice[1])}</span>${icons.chevron}</button><label class="status-description-field"><span class="sr-only">说点什么</span><textarea name="description" rows="3" maxlength="120" placeholder="这一刻的想法…" aria-describedby="status-length status-note">${esc(deps.statusDraft.description)}</textarea></label><p id="status-length" class="status-length">${[...deps.statusDraft.description].length}/60</p><div class="status-error" role="alert"></div><footer class="status-editor-footer"><p id="status-note" class="status-note">24小时内有效<br>仅在这部小手机中展示</p><button type="submit" class="status-save" ${deps.statusSaving?'disabled':''}>就这样</button></footer></form></div></div>`;
  }
  function renderStatusPicker(){
    return `<div class="status-picker-surface"><header class="status-picker-header"><button class="status-dismiss" data-action="cancel-status" aria-label="取消设置状态">${icons.close}</button><h2>我的状态</h2><button class="status-history-entry" data-action="status-history">历史</button></header><div class="content status-picker">${statusGroups.map(([name,presets])=>`<section class="status-group" aria-label="${esc(name)}"><h3>${esc(name)}</h3><div class="status-grid">${presets.map(preset=>{const choice=statusChoice(preset);return `<button type="button" class="status-tile" data-status-preset="${preset}" aria-label="${esc(choice[1])}">${icons[choice[2]]}<span>${esc(choice[1])}</span></button>`;}).join('')}</div></section>`).join('')}</div></div>`;
  }
  function bindStatusEditor(){
    const form=deps.view.querySelector('#status-form');if(!form)return;
    form.inert=deps.statusSaving;const description=form.elements.description,error=form.querySelector('.status-error');
    const capture=()=>{deps.statusDraft={preset:form.elements.preset.value,description:description.value};form.querySelector('#status-length').textContent=[...description.value].length+'/60';if(error.dataset.kind==='length'&&[...description.value.trim()].length<=60){error.textContent='';delete error.dataset.kind;}};
    form.oninput=capture;form.onchange=capture;
    form.onsubmit=async event=>{
      event.preventDefault();if(deps.statusSaving)return;capture();error.textContent='';delete error.dataset.kind;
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
    let settings;try{settings=keepaliveCommand({action:'get'});}catch(error){return header('后台通知与保活',{back:true})+`<div class="content page-content"><section class="android-keepalive-card"><p role="alert">${esc(error.message)}</p><button type="button" class="keepalive-action-btn" data-keepalive-refresh>重试</button></section></div>`;}
    const channel=typeof settings.channelReady==='boolean'&&typeof settings.notificationChannelSupported==='boolean'?`<section class="android-keepalive-card" data-keepalive-channel><h3>4. 开启顶部横幅与锁屏弹窗</h3><p class="small-note">${settings.notificationChannelSupported?(settings.channelReady?'已允许提醒，仍可检查顶部横幅和锁屏显示。':'请打开通知，并允许顶部横幅和锁屏显示。'):'当前系统使用应用通知设置，请允许顶部横幅和锁屏显示。'}小米、OPPO 等系统可能需要单独开启这些选项。</p><button type="button" class="keepalive-action-btn" data-keepalive-step="notification_channel">${settings.channelReady?'检查设置':'去设置'}</button></section>`:'';
    return header('后台通知与保活',{back:true})+`<div class="content page-content"><section class="android-keepalive-card"><h3>${esc(settings.brand)} · 后台提醒</h3><p class="small-note">按下面三步设置，能减少系统清理造成的提醒中断。不同系统的选项名称可能略有不同。</p>${settings.steps.map(step=>`<div class="keepalive-step"><div><strong>${esc(step.title)}</strong><p class="small-note">${esc(step.detail)}</p></div><button type="button" class="keepalive-action-btn" data-keepalive-step="${esc(step.id)}">${step.id==='battery'&&settings.batteryExempt?'查看设置':'去设置'}</button></div>`).join('')}</section>${channel}<section class="android-keepalive-card"><h3>通知隐私</h3><label class="cell plain-cell"><span class="cell-body cell-title">锁屏显示消息内容与头像</span><input type="checkbox" class="switch" role="switch" data-keepalive-preview ${settings.previewEnabled?'checked':''}></label><p class="small-note">默认关闭。开启后，本机通知可显示消息内容和头像；未解锁时仍使用系统的隐私占位。</p></section></div>`;
  }
  function bindAndroidKeepalive(){
    deps.view.querySelector('[data-keepalive-refresh]')?.addEventListener('click',()=>refresh());
    for(const button of deps.view.querySelectorAll('[data-keepalive-step]'))button.onclick=()=>{try{const result=keepaliveCommand({action:'open',step:button.dataset.keepaliveStep});toast('已打开'+result.route+'，请按这一步的说明设置。');}catch(error){toast(error.message);}};
    const preview=deps.view.querySelector('[data-keepalive-preview]');if(preview)preview.onchange=()=>{const previous=!preview.checked;try{preview.checked=keepaliveCommand({action:'preview',enabled:preview.checked}).previewEnabled;}catch(error){preview.checked=previous;toast(error.message);}};
  }
  function renderWebNotifications(){
    if(window.PipiAndroidPage)return renderSettings();
    const settings=window.PipiChatNotice.webPreferences();
    const push=window.PipiChatNotice.webPushPreferences?window.PipiChatNotice.webPushPreferences():{showSection:false,enabled:false,supported:false,permission:'unavailable',iosStandalone:false};
    const pushNote=!push.secure?'当前地址使用普通 HTTP，无法开启锁屏通知；使用 HTTPS 后可开启。'
      :!push.supported?(push.iosStandalone?'当前系统不支持锁屏通知，需要 iOS 16.4 或更新版本。':'当前浏览器不支持后台锁屏通知。')
      :push.permission==='denied'?(push.iosStandalone?'通知权限已被关闭。请到 iPhone「设置 → 通知 → 屁屁机」里打开。':'通知权限已被关闭，请在浏览器网站设置中允许通知。')
      :push.enabled?'已开启。小手机不在前台或锁屏时，新消息会显示在锁屏和通知中心。'
      :'开启后，小手机不在前台或锁屏时，新消息会显示在锁屏和通知中心。开启时系统会询问是否允许通知。';
    const pushDisabled=!push.supported||push.permission==='denied';
    const pushSection=push.showSection?`<section class="section"><label class="cell plain-cell"><span class="cell-body cell-title">锁屏通知</span><input type="checkbox" class="switch" role="switch" data-web-push-enabled aria-describedby="web-push-note" ${push.enabled?'checked':''} ${pushDisabled?'disabled':''}></label></section><p class="page-note" id="web-push-note" role="status">${esc(pushNote)}</p>`:'';
    const note=!settings.secure?'当前地址使用普通 HTTP，浏览器不支持桌面弹窗。后台来消息时会在网页标题提醒；使用 HTTPS 地址后可允许桌面弹窗。':!settings.supported?'当前浏览器不支持桌面弹窗。后台来消息时会在网页标题提醒。':settings.permission==='denied'?'浏览器已阻止桌面通知。请在地址栏的网站设置中允许通知；当前仍会通过网页标题提醒新消息。':settings.permission==='default'?'开启时，浏览器会询问是否允许通知。允许后，切到其他窗口或后台也能收到消息弹窗。':'切到其他窗口或后台时，允许通知的浏览器会显示新消息弹窗。';
    const desktopActive=settings.enabled&&settings.secure&&settings.supported&&settings.permission==='granted';
    const previewDisabled=!desktopActive&&!push.enabled;
    const previewNote=push.showSection?'默认关闭，通知只提示收到新消息。开启后会在通知中显示消息内容。':'默认关闭，桌面弹窗只提示收到新消息。开启后会在弹窗中显示消息内容。';
    return header('消息提醒',{back:true})+`<div class="content page-content">${pushSection}<section class="section"><label class="cell plain-cell"><span class="cell-body cell-title">桌面消息弹窗</span><input type="checkbox" class="switch" role="switch" data-web-notify-enabled aria-describedby="web-notify-note" ${settings.enabled?'checked':''}></label></section><p class="page-note" id="web-notify-note" role="status">${esc(note)}</p><section class="section"><label class="cell plain-cell"><span class="cell-body cell-title">弹窗显示消息内容</span><input type="checkbox" class="switch" role="switch" data-web-notify-preview ${settings.preview?'checked':''} ${previewDisabled?'disabled':''}></label></section><p class="page-note">${esc(previewNote)}</p></div>`;
  }
  function bindWebNotifications(){
    if(window.PipiAndroidPage)return;
    const pushToggle=deps.view.querySelector('[data-web-push-enabled]');
    if(pushToggle&&window.PipiChatNotice.setWebPushEnabled){
      pushToggle.onchange=async()=>{
        const opened=deps.route;
        pushToggle.disabled=true;
        try{await window.PipiChatNotice.setWebPushEnabled(pushToggle.checked);if(deps.route===opened)refresh();}
        catch(error){pushToggle.checked=window.PipiChatNotice.webPushPreferences().enabled;toast(error.message||'锁屏通知开启失败，请稍后再试');}
        finally{if(pushToggle.isConnected){const latest=window.PipiChatNotice.webPushPreferences();pushToggle.disabled=!latest.supported||latest.permission==='denied';}}
      };
    }
    const enabled=deps.view.querySelector('[data-web-notify-enabled]'),preview=deps.view.querySelector('[data-web-notify-preview]');
    enabled.onchange=async()=>{
      const opened=deps.route;
      enabled.disabled=true;
      try{await window.PipiChatNotice.setWebEnabled(enabled.checked);if(deps.route===opened)refresh();}
      catch(error){enabled.checked=window.PipiChatNotice.webPreferences().enabled;toast(error.message);}
      finally{if(enabled.isConnected)enabled.disabled=false;}
    };
    preview.onchange=()=>{try{preview.checked=window.PipiChatNotice.setWebPreview(preview.checked).preview;}catch(error){preview.checked=window.PipiChatNotice.webPreferences().preview;toast(error.message);}};
  }
  function renderSettings() {
    const group=(title,rows)=>`<section class="section ui-group" aria-label="${title}">${rows}</section>`;
    return header('设置',{back:true})+`<div class="content page-content settings-content">${group('账号',plainCell('个人资料','edit-profile')+(deps.accountSecurity?plainCell('账号与安全','account-security'):''))}${group('小手机',plainCell('小手机','engine-home',deps.state.settings?.ai?.assign?.chat?'已选择模型':'未选择模型')+plainCell('用量与日志','engine-usage'))}${group('通用',(window.PipiAndroidPage?plainCell('App 连接设置','android-settings')+(keepaliveAvailable()||window.__pipiLocalMode===true?plainCell('后台通知与保活','android-keepalive'):''):'<button class="cell plain-cell" data-nav="web-notifications"><span class="cell-body cell-title">消息提醒</span>'+icons.chevron+'</button>')+plainCell('朋友权限','friend-permissions')+plainCell('备份与恢复','backup')+(deps.storageMaintenance?plainCell('存储空间','storage'):''))}${group('关于',plainCell('关于屁屁机','about'))}<section class="section"><button class="cell centered-cell" data-action="logout">退出登录</button></section></div>`;
  }
  routes.set('web-notifications',renderWebNotifications);
  routes.set('storage',()=>header('存储空间',{back:true})+window.PipiStorage.render());
  routes.set('account-security',()=>header('账号与安全',{back:true})+window.PipiAccount.render());
  routes.set('friend-permissions',()=>header('朋友权限',{back:true})+`<div class="content page-content"><section class="section">${plainCell('通讯录黑名单','blacklist')}</section></div>`);
  routes.set('friend-profile',()=>{const r=roleById(deps.route.arg);if(!r)return header('朋友资料',{back:true})+'<div class="empty">联系人不存在</div>';return header('朋友资料',{back:true})+`<div class="content page-content"><section class="section">${plainCell('备注',"contact-remark",r.remark||'未填写')}${plainCell('标签','contact-remark',(r.tags||[]).join('、')||'未填写')}${plainCell('电话','contact-remark',r.phone||'未填写')}${plainCell('描述','contact-remark',r.description||'未填写')}</section><p class="section-title">朋友权限</p><section class="section">${plainCell('朋友权限','contact-permissions',r.permissions?.onlyChat?'仅聊天':'聊天、朋友圈、微信运动等')}</section></div>`;});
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
  function renderRoleConfig(){const r=roleById(deps.route.arg);if(!r)return header('好友配置',{back:true});const refCount=(r.faceReferences?.length||0)+(r.bodyReferences?.length||0);const imageSummary=r.imageMode==='off'?'已关闭生图':refCount?'已上传 '+refCount+' 张':'已开启';return header('好友配置',{back:true})+`<div class="content page-content"><section class="section">${plainCell('角色资料','edit-role')}${plainCell('共同记忆','memories',String((deps.state.memories||[]).filter(m=>m.roleId===r.id).length)+' 条')}${plainCell('TA 的表情库','role-stickers',String((r.stickers||[]).length)+' 张')}</section><section class="section">${plainCell('日程与穿搭','edit-role-schedule',deps.state.engine?.data?.schedule?.days?.[r.id]?.outfit?'已有日程':(r.schedulePrompt?'已设偏好':'未设置'))}${plainCell('TA 的声音','edit-role-voice',r.voiceId||'跟随全局')}${plainCell('人物参考图与生图','edit-role-selfie',imageSummary)}${plainCell('日常联系','edit-role-outreach',r.outreachEnabled?'已开启':'未开启')}</section><section class="section"><button class="cell centered-cell danger" data-action="delete-role">删除角色</button></section></div>`;}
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
    const p=deps.state.profile||{};return header('个人信息',{back:true})+`<div class="content page-content"><section class="section"><button class="cell plain-cell profile-avatar-row" data-action="profile-avatar"><span class="cell-body cell-title">头像</span>${avatar(p,60)}${icons.chevron}</button>${plainCell('名字','profile-name',p.name)}${plainCell('拍一拍','profile-pat',p.patText||'')}${plainCell('微信号','profile-wechatId',p.wechatId)}<button class="cell plain-cell" data-action="coming-profile-qr"><span class="cell-body cell-title">二维码名片</span><span class="profile-qr">${icons.qrcode}</span>${icons.chevron}</button>${plainCell('更多信息','profile-more')}</section><section class="section">${plainCell('微信豆','coming-beans')}${plainCell('我的地址','coming-address')}</section></div>`;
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
    const labels={name:'名字',wechatId:'微信号',region:'地区',bio:'个性签名',patText:'拍一拍'},p=deps.state.profile||{};
    const body=field(labels[key],key,p[key]||'','',key==='bio'?'textarea':'text',key==='patText'?'填写“拍了拍我”后面的内容，留空可恢复默认。':'')+(key==='patText'?'<span class="rp-pat-preview" id="profile-pat-preview"></span>':'');
    openModal(labels[key],body,async form=>{
      const raw=formValues(form)[key],value=key==='wechatId'&&raw===p[key]?raw:raw.trim();
      if(key==='name'&&!value)throw new Error('名字不能为空');
      if(key==='wechatId')checkWechatId(value,p.wechatId);
      await act('profile.save',{[key]:value});
      if(form.isConnected){closeModal();refresh();}
    });
    if(key==='patText'){
      const pat=overlay.querySelector('[name=patText]'),patPreview=overlay.querySelector('#profile-pat-preview');
      pat.maxLength=100;
      const previewPat=()=>{patPreview.textContent='“朋友”拍了拍我'+formatPatSuffix(pat.value);};
      pat.oninput=previewPat;previewPat();
    }
  }
  function openConnectionDiagnostics(){
    const rows=connection.diagnostics(),text=rows.map(row=>JSON.stringify(row)).join('\n');
    openModal('连接诊断','<p class="page-note">最近 50 条记录仅保存在本机。</p><button type="button" class="secondary-btn" data-copy-checkup>复制完整体检单</button><pre class="page-note">'+esc(text||'暂无记录')+'</pre>',()=>copyText(text),'复制');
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
  function renderAbout() {
    const sourceRow=deps.sourceUrl?`<a class="cell plain-cell" href="${esc(deps.sourceUrl)}" target="_blank" rel="noopener noreferrer"><span class="cell-body"><span class="cell-title">源代码</span></span><span class="cell-value">查看</span>${icons.chevron}</a>`:`<div class="cell plain-cell"><span class="cell-body"><span class="cell-title">源代码</span></span><span class="cell-value">随安装包提供</span></div>`;
    return header('关于屁屁机',{back:true})+`<div class="content page-content about-page">
      <div class="about-logo">
        <div class="auth-logo">${icons.chat}</div>
        <h3>屁屁机</h3>
        <p>v${esc(globalThis.__pipiVersion||'0.13.13')}</p>
      </div>
      <div class="about-intro">
        <p>一个独立账号，一部专属的小手机。</p>
        <p>聊天、日常与共同记忆，都留在你的服务器。</p>
        <p>数据完全独立属于自己。</p>
      </div>
      <section class="section about-updates">${globalThis.__pipiUpdatesEnabled||window.Pipi.isLocalMode?.()?(globalThis.PipiUpdates?.markup()||''):''}
      <button type="button" class="cell plain-cell" data-action="connection-diagnostics"><span class="cell-body">连接诊断</span>${icons.chevron}</button></section>
      <section class="section">
        <div class="about-copy">
          <h3>使用说明</h3>
          <p>首次安装时，通讯录和聊天记录都是空的。</p>
          <p>配置模型服务后，好友就能回复你。模型调用由你选择的服务商提供，费用按其规则计算。</p>
          <p>钱包和红包仅用于虚拟互动，不涉及真实资金。</p>
          <p>群聊、扫码和音视频通话目前仅作展示。</p>
        </div>
      </section>
      <section class="section">
        <div class="about-copy">
          <h3>开源与许可</h3>
          <p>屁屁机是开源、非售卖项目，整体采用 <span class="about-license">AGPL-3.0-only</span> 许可证发布。</p>
          <dl class="about-credits">
            <div><dt>WeUI <span class="about-license">MIT</span></dt><dd>提供列表、弹窗等界面控件。</dd></div>
            <div><dt>LiangNiang/fake-world <span class="about-license">GPL-3.0-only</span></dt><dd>部分界面布局与图标来自这个项目。</dd></div>
            <div><dt>alexiscn/WeChatSwift <span class="about-license">MIT（代码）</span></dt><dd>菜单尺寸、聊天信息分组和面板分页参考了这个项目。其截图、头像和字体未用于屁屁机。</dd></div>
          </dl>
        </div>
        ${sourceRow}
      </section>
    </div>`;
  }
  function backupStatus(){
    const date=new Date(deps.lastBackupAt),today=new Date();
    const calendarDay=value=>Date.UTC(value.getFullYear(),value.getMonth(),value.getDate());
    const days=Math.max(0,(calendarDay(today)-calendarDay(date))/86400000);
    const time=date.toLocaleTimeString('zh-CN',{hour:'2-digit',minute:'2-digit',hourCycle:'h23'});
    const status=deps.lastBackupAt?'上次导出备份：'+(days===0?'今天 '+time:days+' 天前'):'尚未导出过备份';
    return `<p class="page-note">${status}</p>${!deps.lastBackupAt||Date.now()-deps.lastBackupAt>30*86400000?'<p class="page-note">建议定期导出备份留底，防止重装服务器丢失资料</p>':''}`;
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
    const html=avatarForm(profile)+field('名字','name',profile.name,'怎么称呼你')+field('微信号','wechatId',profile.wechatId,'设置一个个人标识')+field('个性签名','bio',profile.bio,'写一点此刻的心情','textarea')+field('地区','region',profile.region,'例如 中国 · 杭州');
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
    const html=avatarForm(r)+field('名字','name',r.name,'给这位朋友起个名字')+field('备注','remark',r.remark,'备注只显示在你的通讯录里')+field('微信号','wechatId',r.wechatId,'为角色设置一个标识')+field('个性签名','bio',r.bio,'TA 的一句话介绍','textarea')+field('拍一拍','patText',r.patText||'','填写拍了拍后面的内容')+'<span class="rp-pat-preview" id="role-pat-preview"></span>'+`<div class="form-field role-cover-picker"><span class="field-label">朋友圈背景图</span><button type="button" id="pick-role-cover" aria-label="上传朋友圈背景图">${cover?`<img src="${esc(cover)}" alt="朋友圈背景图预览">`:'<span>点击上传朋友圈背景图</span>'}</button><input type="hidden" name="cover" value="${esc(cover)}"><input type="file" id="role-cover-file" accept="${profileImageAccept}" hidden></div>`+(id?'':'<label class="form-field check-row switch-row"><span class="field-label">自动发朋友圈</span><input type="checkbox" name="momentsAutoEnabled"></label>');
    openModal(id?'编辑角色资料':'添加新的朋友',html,async form=>{
      const values=formValues(form);if(!values.name.trim())throw new Error('请填写角色名字');
      checkWechatId(values.wechatId,r.wechatId);
      const draft={...values,avatar:deps.avatarDraft};
      if(id){
        const changes=changedFields(original,draft);
        if(Object.keys(changes).length)await act('role.save',{id,...changes});
      }else await act('role.save',{...draft,momentsAutoEnabled:form.elements.momentsAutoEnabled.checked});
      if(!form.isConnected){toast('角色资料已保存',false,'success');return;}closeModal();
      if(!id&&deps.route.name!=='new-friends')showView('new-friends');else refresh();toast('角色资料已保存',false,'success');
    },'保存');
    const original={...formValues(overlay.querySelector('.modal-form')),avatar:deps.avatarDraft};
    bindAvatar(r);
    const pat=overlay.querySelector('[name=patText]'),patPreview=overlay.querySelector('#role-pat-preview'),roleNameInput=overlay.querySelector('[name=name]');pat.maxLength=100;const previewPat=()=>{patPreview.textContent='预览：我拍了拍“'+(overlay.querySelector('[name=remark]').value||roleNameInput.value||'朋友')+'”'+formatPatSuffix(pat.value);};pat.oninput=previewPat;roleNameInput.oninput=previewPat;overlay.querySelector('[name=remark]').oninput=previewPat;previewPat();
    const pick=overlay.querySelector('#pick-role-cover'),file=overlay.querySelector('#role-cover-file'),value=overlay.querySelector('[name=cover]');
    bindProfileImage(pick,file,'朋友圈背景图',image=>{value.value=image;pick.innerHTML=`<img src="${esc(image)}" alt="朋友圈背景图预览">`;},{key:'cover',cardGuide:true});
  }
  function checkWechatId(value,previous){
    if(value!==previous&&/\p{Script=Han}/u.test(value))throw new Error('微信号不能包含中文');
  }
  function editRoleSchedule(r) {
    if(!r)return;
    showView('role-schedule',r.id);
  }
  function editRoleVoice(r) {
    if(!r)return;
    const availability=deps.state.voiceAvailability,available=availability.enabled;
    const enabled=r.voiceMode!=='off'&&(r.voiceMode!=='global'||deps.state.settings.modules?.voice?.defaultMode!=='off');
    const hint=!availability.modelReady?'请先在模型设置中添加并选择语音合成模型。':available?'':'请先在「发现 → 功能 → 发语音」开启总开关。';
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
      btn.disabled=true;window.PipiPicker.setOptions(picker,[['','正在读取音色列表…']],'');
      try{
        const res=await api('/api/engine/voices',{voiceType:'all'});
        const voices=res.voices||[];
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
    const avail=deps.state.imageAvailability||{},imgOn=avail.allowImages!==false&&r.imageMode!=='off';
    const momentsAllowed=avail.autoMomentsPhoto!==false&&avail.selfieEnabled!==false,mpPreferred=r.momentsPhotoMode!=='off';
    let imageMode=r.imageMode,momentsPhotoMode=r.momentsPhotoMode;
    const html=`<label class="form-field check-row switch-row"><span class="field-label">允许 TA 平时主动联系我</span><input type="checkbox" name="outreachEnabled" ${r.outreachEnabled?'checked':''}></label><label class="form-field check-row switch-row"><span class="field-label">允许 TA 每天按作息发朋友圈</span><input type="checkbox" name="momentsAutoEnabled" ${r.momentsAutoEnabled!==false?'checked':''}></label><label class="form-field check-row switch-row"><span class="field-label">允许 TA 生成图片</span><input type="checkbox" name="imageEnabled" ${imgOn?'checked':''} ${avail.allowImages===false?'disabled':''}></label><label class="form-field check-row switch-row"><span class="field-label">发朋友圈时自动配图</span><input type="checkbox" name="momentsPhotoEnabled" ${imgOn&&momentsAllowed&&mpPreferred?'checked':''} ${imgOn&&momentsAllowed?'':'disabled'}></label>`+field('免打扰开始时间','quietStart',r.quietStart||'01:00','HH:mm')+field('免打扰结束时间','quietEnd',r.quietEnd||'07:00','HH:mm')+`<details class="engine-details" style="margin-top:8px"><summary>联系节奏微调（一般保持默认即可）</summary>`+field('聊天停下后至少等多久再找你（分钟）','proactiveMinutes',String(r.proactiveMinutes||60),'默认 60 分钟','number')+'</details>';
    openModal('日常联系',html,async form=>{
      const v=formValues(form),mins=Number(v.proactiveMinutes||60);
      if(!Number.isInteger(mins)||mins<5||mins>10080)throw new Error('等待时长须为 5 到 10080 之间的整数');
      await act('role.save',{id:r.id,outreachEnabled:!!form.elements.outreachEnabled.checked,momentsAutoEnabled:!!form.elements.momentsAutoEnabled.checked,...(imageMode!==r.imageMode?{imageMode}:{}),...(momentsPhotoMode!==r.momentsPhotoMode?{momentsPhotoMode}:{}),proactiveMinutes:mins,quietStart:v.quietStart,quietEnd:v.quietEnd});
      if(form.isConnected){closeModal();refresh();}toast('日常联系设置已保存',false,'success');
    });
    const imgBox=overlay.querySelector('[name=imageEnabled]'),mpBox=overlay.querySelector('[name=momentsPhotoEnabled]');
    imgBox.onchange=()=>{
      imageMode=imgBox.checked?'on':'off';
      mpBox.disabled=!imgBox.checked||!momentsAllowed;
      mpBox.checked=!mpBox.disabled&&momentsPhotoMode!=='off';
    };
    mpBox.onchange=()=>{momentsPhotoMode=mpBox.checked?'on':'off';};
  }
  function downloadBackup() {
    openModal('导出备份',`<label class="check-row switch-row"><span class="field-label">包含 API 密钥</span><input type="checkbox" name="includeModelKeys" checked></label><p class="page-note">包含密钥的备份不要发给别人或传到公开的地方</p>${deps.streamingBackup?'<label class="check-row switch-row"><span class="field-label">包含图片和语音</span><input type="checkbox" name="includeMedia" checked></label><p class="page-note">不勾选时只备份文字，原有媒体引用仍会保留。</p>':''}`,async form=>{
      const includeKeys=form.elements.includeModelKeys.checked;
      if(deps.streamingBackup){
        const result=await api('/api/backup/prepare',{includeKeys,includeMedia:form.elements.includeMedia.checked});if(!form.isConnected)return;
        const link=document.createElement('a');link.href='/api/backup/download?token='+encodeURIComponent(result.token);link.download=result.filename;document.body.append(link);link.click();link.remove();closeModal(false);toast('备份已开始下载，请在浏览器下载列表查看进度');
        if(typeof refreshBackupStatus==='function'){setTimeout(()=>{void refreshBackupStatus();},1200);setTimeout(()=>{void refreshBackupStatus();},4500);}
        return;
      }
      const result=await api('/api/backup',{includeModelKeys:includeKeys});
      if(!form.isConnected)return;
      const hasKeys=result.modelKeys?.length>0;
      const blob=new Blob([JSON.stringify(result)],{type:'application/json'}),url=URL.createObjectURL(blob),link=document.createElement('a');
      link.href=url;
      link.download=`pipi-phone-backup-${new Date().toISOString().slice(0,10)}${hasKeys?'-with-model-keys':''}.json`;
      document.body.append(link);link.click();link.remove();setTimeout(()=>URL.revokeObjectURL(url),1000);
      if(typeof recordLocalBackup==='function')recordLocalBackup();
      closeModal(false);toast('备份已开始下载');
    },'下载',undefined,'cancel',{lockWhileSaving:true});
    overlay.querySelector(':scope > .page-editor').classList.add('model-sheet');
  }
  function pickBackup() {
    const input=document.createElement('input');input.type='file';input.accept=deps.streamingBackup?'.tar,.json,application/x-tar,application/json':'.json,application/json';
    input.onchange=async()=>{
      const file=input.files?.[0];if(!file)return;const tar=file.name.toLowerCase().endsWith('.tar');if(tar&&!deps.streamingBackup){toast('请先升级小手机服务，再恢复 .tar 备份');return;}if(!tar&&file.size>88*1024*1024){toast('旧格式 JSON 备份不能超过 88 MB');return;}
      try{
        const backup=tar?null:JSON.parse(await file.text());
        const hasKeys=Array.isArray(backup?.modelKeys)&&backup.modelKeys.length>0;
        const keyNote=tar?'备份中的模型密钥会按服务商地址恢复。未包含在备份中的聊天图片和语音会显示已过期，其他缺失媒体会显示不可用。':hasKeys?'这份备份包含模型 API Key，会按服务商地址恢复。':'这份备份未包含模型 API Key。相同服务商地址的现有密钥可继续使用。';
        openModal('恢复这份备份？',`<div class="inline-note" style="margin:12px 0">文件：${esc(file.name)}<br>恢复会覆盖当前业务资料，保留登录密码。${keyNote}</div><label class="check-row"><input type="checkbox" name="confirmed" required>我已导出需要保留的数据，确认恢复</label>`,async form=>{
          if(!form.elements.confirmed.checked)throw new Error('请先勾选确认');
          const result=tar?await apiRaw('/api/restore/tar',file):await api('/api/restore',{backup,confirm:true});
          window.PipiChatNotice?.rebase(result.state);
          setState(result.state);
          if(form.isConnected){closeModal(false);void afterOverlayBack().then(()=>showView('chats'));}
          const restored=result.restoredModelKeys?`，已恢复 ${result.restoredModelKeys} 个模型密钥`:'';
          const skipped=result.skippedModelKeys?`，${result.skippedModelKeys} 个密钥地址不匹配`:'';
          const checkKeys=Boolean(result.skippedModelKeys||result.clearedModelKeys);
          toast('数据已恢复'+restored+skipped+(checkKeys?'，请在模型页检查密钥':''),checkKeys);
        },'恢复备份',undefined,'cancel',{lockWhileSaving:true});
        overlay.querySelector(':scope > .page-editor').classList.add('model-sheet');
      }
      catch(err){toast(err instanceof SyntaxError?'这不是有效的 JSON 备份文件':err.message);}
    };input.click();
  }
  return {
    leaveStatusFlow, renderSkins, refreshSkinActivation, selectSkin, activateWaterdrop,
    statusChoice, activeStatus, renderStatus, renderStatusHistory, renderStatusEditor,
    renderStatusPicker, bindStatusEditor, keepaliveAvailable, renderAndroidKeepalive, bindAndroidKeepalive, bindWebNotifications,
    renderSettings, renderContactMore, editContactRemark, plainCell, toggleCell,
    friendConfigSection, renderRoleConfig, renderContactSettings, renderContactPermissions, renderBlacklist,
    renderProfile, renderProfileMore, previewProfileAvatar, editProfileField, openConnectionDiagnostics,
    checkupEnvironment, renderAbout, renderBackup, editChatBackground, copyText,
    editProfileGender, editRole, editRoleSchedule, editRoleVoice, editRoleSelfie,
    editRoleOutreach, downloadBackup, pickBackup
  };
  };
})();
