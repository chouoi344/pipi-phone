// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
(() => {
  const P=()=>window.Pipi, state=()=>P().getState(), esc=value=>P().esc(value);
  let retainedDraft=null;
  let search='';
  let activeTab='mine';
  let marketCategory='全部';
  let marketLoadToken=0;
  let market={loaded:false,loading:false,configured:false,installationId:'',items:[],categories:[],activatedIds:[],error:''};
  const personas=()=>state().rolePersonas||[], folders=()=>state().personaFolders||[];
  const friends=id=>state().roles.filter(role=>role.rolePersonaId===id);
  const roleName=role=>role.remark||role.name;
  const heading=(title,right='')=>`<header class="topbar"><div class="header-leading"><button class="back-btn" data-action="back" aria-label="返回">${P().icons.back}</button></div><h2 class="title-centered">${esc(title)}</h2><div class="header-actions">${right}</div></header>`;
  const button=(label,action,attrs='')=>`<button type="button" data-rp-action="${action}" ${attrs}>${label}</button>`;
  const note=text=>`<p class="page-note">${esc(text)}</p>`;
  const refreshSvg='<svg class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M21 12a9 9 0 1 1-2.64-6.36"/><path d="M21 3v6h-6"/></svg>';
  const checkSvg='<svg class="rp-check-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 13l4 4L19 7"/></svg>';
  const marketEmptySvg='<svg class="rp-market-empty-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 9l1.4-4.2A1.5 1.5 0 0 1 6.82 3.8h10.36a1.5 1.5 0 0 1 1.42 1L20 9"/><path d="M3.5 9h17v1.5a2.5 2.5 0 0 1-5 0 2.5 2.5 0 0 1-5 0 2.5 2.5 0 0 1-5 0V9Z"/><path d="M5.5 13v6.5a1 1 0 0 0 1 1h11a1 1 0 0 0 1-1V13"/></svg>';

  function renderTabs(){
    const count=personas().length;
    return `<div class="rp-tabs-wrap"><div class="rp-tabs" role="tablist" aria-label="设定仓库视图">${button(`我的设定${count?` <span class="rp-tab-count">${count}</span>`:''}`,'tab-mine',`role="tab" aria-selected="${activeTab==='mine'}" class="rp-tab${activeTab==='mine'?' is-active':''}"`)}${button('设定市场','tab-market',`role="tab" aria-selected="${activeTab==='market'}" class="rp-tab${activeTab==='market'?' is-active':''}"`)}</div></div>`;
  }

  function renderMarketBody(){
    if(market.loading&&!market.loaded){
      return '<div class="rp-market-empty"><p class="rp-market-status" role="status">正在加载设定市场…</p></div>';
    }
    if(market.error){
      return `<div class="rp-market-empty">${marketEmptySvg}<h3>加载失败</h3><p>${esc(market.error)}</p><div class="rp-market-empty-actions">${button('重新加载','market-refresh','class="primary-btn"')}</div></div>`;
    }
    const allItems=market.items||[];
    if(!allItems.length){
      return `<div class="rp-market-empty">${marketEmptySvg}<h3>${market.configured?'设定市场暂未上架内容':'还没有连接设定市场'}</h3><p>${market.configured?'当前清单暂无可激活设定，稍后可点右上角刷新查看。':'服务器还没有设置市场地址。已导入的设定仍可在设定仓库中使用。'}</p><div class="rp-market-empty-actions">${button('刷新','market-refresh','class="secondary-btn"')}</div></div>`;
    }
    const categories=['全部',...(market.categories||[])];
    const currentCat=categories.includes(marketCategory)?marketCategory:'全部';
    const visible=currentCat==='全部'?allItems:allItems.filter(item=>item.category===currentCat);
    const catsHtml=categories.length>1?`<div class="rp-market-cats" role="tablist" aria-label="设定分类">${categories.map(cat=>button(esc(cat),'market-cat',`data-cat="${esc(cat)}" role="tab" aria-selected="${currentCat===cat}" class="rp-market-cat${currentCat===cat?' is-active':''}"`)).join('')}</div>`:'';
    const cardsHtml=visible.map(item=>{
      const initial=esc((item.name||'设').slice(0,1));
      const accentStyle=item.accent?` style="--rp-accent:${esc(item.accent)}"`:'';
      const tagsHtml=(item.tags||[]).length?`<div class="rp-market-tags">${item.tags.map(tag=>`<span class="rp-market-tag">#${esc(tag)}</span>`).join('')}</div>`:'';
      const actionHtml=item.activated
        ?`<span class="rp-market-unlocked">${checkSvg}<span>已激活</span></span>`
        :button('激活','market-activate',`data-id="${esc(item.id)}" class="rp-market-activate-btn" aria-label="激活${esc(item.name)}"`);
      return `<article class="rp-market-card"${accentStyle}><div class="rp-market-badge-avatar" aria-hidden="true">${initial}</div><div class="rp-market-card-body"><div class="rp-market-card-head"><div class="rp-market-card-title"><h3>${esc(item.name)}</h3>${item.badge?`<span class="rp-market-pill">${esc(item.badge)}</span>`:''}</div>${actionHtml}</div>${item.tagline?`<p class="rp-market-tagline">${esc(item.tagline)}</p>`:''}${tagsHtml}</div></article>`;
    }).join('');
    return `${catsHtml}<div class="rp-market-list">${cardsHtml||'<div class="rp-market-empty"><p class="rp-market-status">该分类下暂无设定</p></div>'}</div>`;
  }

  function render(name,arg) {
    if(name==='role-persona-detail') {
      const item=personas().find(item=>item.id===arg);
      if(!item)return heading('设定详情')+note('这份设定已删除。');
      return heading('设定详情',button(P().icons.more,'menu',`data-id="${esc(item.id)}" aria-label="设定操作" class="nav-text"`))+`<div class="content page-content rp-detail"><h3>${esc(item.name)}</h3>${note('创建时间：'+new Date(item.createdAt).toLocaleString())}<div class="rp-prompt">${esc(item.prompt)}</div>${note('已绑定朋友：'+(friends(item.id).map(roleName).join('、')||'暂无'))}${button('应用给好友','bind',`data-id="${esc(item.id)}" class="primary-btn"`)}</div>`;
    }
    if(name!=='role-personas')return null;
    const folder=folders().find(item=>item.id===arg),folderId=folder?.id||'';
    const isMarket=!folderId&&activeTab==='market';
    const rightAction=isMarket
      ?button(refreshSvg,'market-refresh','aria-label="刷新设定市场" class="nav-text rp-market-refresh"')
      :button(P().icons.add,'create-menu','aria-label="新建设定或文件夹" class="nav-text"');
    const tabsHtml=folderId?'':renderTabs();
    if(isMarket){
      return heading('设定仓库',rightAction)+`${tabsHtml}<div class="content page-content rp-library rp-market-view" data-folder="" data-rp-tab="market">${renderMarketBody()}</div>`;
    }
    const term=search.trim().toLocaleLowerCase();
    const items=personas().filter(item=>term?(item.name+'\n'+item.prompt).toLocaleLowerCase().includes(term):(item.folderId||'')===folderId);
    const cards=items.map(item=>{
      const bound=friends(item.id), attrs=`data-id="${esc(item.id)}"`;
      const label=bound.length?'已绑定：'+bound.map(roleName).join('、'):'应用给好友';
      return `<article class="rp-card">
        ${button(`<h3>${esc(item.name)}</h3>${term?`<p class="rp-snippet rp-source">文件夹：${esc(folders().find(folder=>folder.id===item.folderId)?.name||'未分类')}</p>`:''}<p class="rp-snippet">${esc(item.prompt)}</p>`,'detail',`${attrs} class="rp-card-open"`)}
        ${button(esc(label),'bind',`${attrs} class="rp-bound" aria-haspopup="dialog"`)}
        ${button(P().icons.more,'menu',`${attrs} class="rp-card-menu" aria-label="${esc(item.name)}的操作"`)}
      </article>`;
    }).join('');
    return heading(folder?.name||'设定仓库',rightAction)+`${tabsHtml}<div class="content page-content rp-library" data-folder="${esc(folderId)}" data-rp-tab="mine"><label class="rp-search"><input type="text" inputmode="search" id="rp-search" placeholder="搜索设定" aria-label="搜索设定" value="${esc(search)}"></label>${!term&&!folderId&&folders().length?`<div class="rp-folders">${folders().map(item=>`<div class="rp-folder">${button(`<span><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 5h7l2 3h9v12H3Z" fill="none" stroke="currentColor" stroke-width="1.5"/></svg>${esc(item.name)}</span><small>${personas().filter(p=>p.folderId===item.id).length}</small>`,'folder',`data-id="${esc(item.id)}" class="rp-folder-open"`)}${button(P().icons.more,'folder-menu',`data-id="${esc(item.id)}" class="rp-folder-menu" aria-label="${esc(item.name)}的文件夹操作"`)}</div>`).join('')}</div>`:''}<p class="rp-count">${term?'全部文件夹搜索结果':folder?esc(folder.name):folders().length?'未分类设定':'全部设定'} <span>${items.length} 份</span></p><div class="rp-cards">${cards}</div>${!items.length?`<div class="empty ui-empty"><h3>${term?'没有找到设定':personas().length||folder?'当前目录没有设定':'还没有设定'}</h3><p>${term?'试试其他关键词':'创建 AI 好友的性格、经历和说话方式。'}</p>${button('新建设定','create','class="primary-btn"')}</div>`:''}</div>`;
  }

  async function loadMarket(forceRefresh=false){
    if(typeof P().api!=='function'||market.loading)return;
    const token=++marketLoadToken;
    market.loading=true;
    market.error='';
    if(!market.loaded&&document.querySelector('#view')?.dataset?.route==='role-personas')P().refresh();
    try{
      const url=forceRefresh?'/api/preset-market?refresh=1':'/api/preset-market';
      const data=await P().api(url,undefined,'GET');
      if(token!==marketLoadToken)return;
      market={
        loaded:true,
        loading:false,
        configured:Boolean(data?.configured),
        installationId:data?.installationId||market.installationId||'',
        items:Array.isArray(data?.items)?data.items:[],
        categories:Array.isArray(data?.categories)?data.categories:[],
        activatedIds:Array.isArray(data?.activatedIds)?data.activatedIds:[],
        error:data?.error||'',
      };
    }catch(error){
      if(token!==marketLoadToken)return;
      market.loading=false;
      market.loaded=true;
      market.error=error?.message||'设定市场暂时无法连接，请稍后重试';
    }
    if(document.querySelector('#view')?.dataset?.route==='role-personas')P().refresh();
  }

  async function ensureInstallationId(){
    if(market.installationId)return market.installationId;
    if(typeof P().api==='function'){
      try{
        const data=await P().api('/api/preset-market',undefined,'GET');
        if(data?.installationId){
          market.installationId=data.installationId;
          return market.installationId;
        }
      }catch{}
      try{
        const appearance=await P().api('/api/appearance',undefined,'GET');
        if(appearance?.installationId){
          market.installationId=appearance.installationId;
          return market.installationId;
        }
      }catch{}
    }
    return '';
  }

  async function openMarketActivation(presetId,trigger){
    const item=(market.items||[]).find(entry=>entry.id===presetId);
    if(!item)return;
    const installationId=await ensureInstallationId();
    if(!installationId){P().toast('暂时无法获取本机设备码，请重试',true);return;}
    if(trigger?.focus)trigger.focus({preventScroll:true});
    P().openModal(`激活「${item.name}」`,`<div class="skin-installation-label field-label">本机设备码</div>
      <div class="skin-installation-row"><span class="skin-installation-id">${esc(installationId)}</span><button type="button" class="skin-copy-btn" data-copy-installation aria-label="复制本机设备码">复制</button></div>
      <p class="skin-activation-note">发给设定提供者获取激活码。一枚码仅能激活当前屁屁机的该设定，激活后可自由查看与编辑。</p>
      <label class="form-field"><span class="field-label">激活码</span><input name="code" value="" placeholder="粘贴 PIPI-P1- 开头的激活码"></label>`,async form=>{
      const code=(form.querySelector('[name=code]')?.value||'').trim();
      if(!code)throw new Error('请输入激活码');
      const result=await P().api('/api/preset-market/activate',{presetId:item.id,code});
      if(!form.isConnected)return;
      if(result?.sync){
        const accepted=await window.PipiStateSync?.client?.accept(result);
        if(accepted?.state)P().receiveState(accepted.state);
      }else if(result?.state)P().receiveState(result.state);
      const nextIds=Array.isArray(result?.activatedIds)?result.activatedIds:[...new Set([...(market.activatedIds||[]),item.id])];
      market.activatedIds=nextIds;
      market.items=(market.items||[]).map(entry=>entry.id===item.id?{...entry,activated:true}:entry);
      P().closeModal(false);
      P().refresh();
      P().toast(`「${item.name}」已激活并加入设定仓库`);
    },'激活',undefined,'cancel',{lockWhileSaving:true});
    const sheet=document.querySelector('#overlay > .page-editor');
    if(sheet){
      sheet.classList.add('model-sheet','skin-activation-sheet');
      const copyBtn=sheet.querySelector('[data-copy-installation]');
      if(copyBtn)copyBtn.onclick=()=>P().copyText?P().copyText(installationId):P().toast('已复制');
      const codeInput=sheet.querySelector('[name=code]');
      if(codeInput){codeInput.autocapitalize='off';codeInput.spellcheck=false;codeInput.maxLength=256;}
    }
  }

  function bind(name,arg) {
    if(!['role-personas','role-persona-detail'].includes(name))return;
    const view=document.querySelector('#view'),folderId=view.querySelector('.rp-library')?.dataset.folder||'';
    if(name==='role-personas'&&!folderId&&activeTab==='market'&&!market.loaded&&!market.loading){
      loadMarket(false);
    }
    view.querySelectorAll('[data-rp-action]').forEach(el=>el.onclick=()=>{
      const id=el.dataset.id;
      switch(el.dataset.rpAction){
        case 'tab-mine':if(activeTab!=='mine'){activeTab='mine';P().refresh();}break;
        case 'tab-market':if(activeTab!=='market'){activeTab='market';P().refresh();if(!market.loaded&&!market.loading)loadMarket(false);}break;
        case 'market-cat':marketCategory=el.dataset.cat||'全部';P().refresh();break;
        case 'market-refresh':loadMarket(true);break;
        case 'market-activate':openMarketActivation(id,el);break;
        case 'folder':search='';P().showView('role-personas',id);break;
        case 'folder-menu':folderMenu(id);break;
        case 'detail':P().showView('role-persona-detail',id);break;
        case 'bind':bindFriends(id);break;
        case 'menu':menu(id);break;
        case 'create':edit('',folderId);break;
        case 'create-menu':P().actionSheet('新建',[{label:'新建设定',run:()=>edit('',folderId)},...(!folderId?[{label:'新建文件夹',run:createFolder}]:[])]);break;
      }
    });
    const input=view.querySelector('#rp-search');
    if(input){const update=()=>{search=input.value;const start=input.selectionStart,end=input.selectionEnd;P().refresh();const next=document.querySelector('#rp-search');next.focus({preventScroll:true});next.setSelectionRange(start,end);};input.oninput=event=>{if(!event.isComposing)update();};input.oncompositionend=update;}
  }
  function menu(id) {
    const item=personas().find(item=>item.id===id);
    P().actionSheet(item.name,[{label:'编辑设定',run:()=>edit(id)},{label:'移动到文件夹',run:()=>move(id)},{label:'删除设定',danger:true,run:()=>P().confirmDialog('删除这份设定？','已绑定朋友将解除绑定，沿用保留的原设定；原设定不会被删除。',async()=>{await P().act('rolePersona.delete',{id});if(document.querySelector('#view').dataset.route==='role-persona-detail'){P().closeModal(false);P().goBack();}},'删除')}]);
  }
  function edit(id='',folderId='') {
    const key=id||'new:'+folderId,item=personas().find(item=>item.id===id),initial={name:item?.name||'',prompt:item?.prompt||'',folderId:item?.folderId||folderId},draft=retainedDraft?.key===key?retainedDraft.value:{...initial};retainedDraft=null;
    let reading=false;
    P().openModal(id?'编辑设定':'新建设定',`<div class="rp-editor"><label class="form-field"><span class="field-label">设定名称</span><input name="name" maxlength="80" value="${esc(draft.name)}" placeholder="给这份设定起个名字" required></label><div class="rp-editor-tools"><span class="field-label">设定正文</span><button type="button" id="rp-upload" class="secondary-btn">${P().icons.upload} 上传 TXT</button><input type="file" id="rp-file" accept=".txt,text/plain" hidden></div><textarea name="prompt" class="rp-textarea" maxlength="100000" placeholder="粘贴或输入角色的性格、经历、说话方式…" required>${esc(draft.prompt)}</textarea><p class="rp-editor-foot"><span id="rp-file-status" role="status">正文将保留原有空白和换行</span><span id="rp-length">${draft.prompt.length} / 100000</span></p><p class="rp-file-error" id="rp-file-error" role="alert"></p></div>`,async form=>{
      if(reading)throw new Error('正在读取 TXT，请稍候');
      if(!draft.name.trim()||!draft.prompt.trim())throw new Error('请填写设定名称和正文');
      await P().act('rolePersona.save',{...(id?{id}:{}),...draft});if(form.isConnected){P().closeModal(false);P().refresh();}P().toast('设定已保存');
    },'保存',()=>{if(JSON.stringify(draft)===JSON.stringify(initial))return;retainedDraft={key,value:draft};edit(id,folderId);P().confirmDialog('放弃本次修改？','尚未保存的内容会丢失。',()=>{retainedDraft=null;P().closeModal(false);},'放弃');});
    const form=document.querySelector('#overlay .modal-form'),name=form.querySelector('[name=name]'),prompt=form.querySelector('[name=prompt]'),file=form.querySelector('#rp-file'),upload=form.querySelector('#rp-upload'),error=form.querySelector('#rp-file-error'),status=form.querySelector('#rp-file-status');
    prompt.value=draft.prompt;
    let generation=0,readSequence=0;
    name.oninput=()=>{draft.name=name.value;};
    prompt.oninput=()=>{generation++;draft.prompt=prompt.value;form.querySelector('#rp-length').textContent=draft.prompt.length+' / 100000';};
    upload.onclick=()=>file.click();
    file.onchange=async()=>{
      const selected=file.files[0];if(!selected)return;
      const token=++generation,readId=++readSequence;error.textContent='';reading=true;const submit=form.querySelector('[type=submit]');submit.disabled=true;status.textContent='正在读取 TXT…';
      try {
        if(!/\.txt$/i.test(selected.name))throw new Error('请选择 TXT 文件');
        if(selected.size>1024*1024)throw new Error('TXT 文件不能超过 1 MB');
        const text=decodeTXT(await selected.arrayBuffer());
        if(!form.isConnected||token!==generation)return;
        if(text.includes('\0'))throw new Error('TXT 包含无效的 NUL 字符');
        if(text.length>100000)throw new Error('正文不能超过 100000 字符');
        if(!text.trim())throw new Error('TXT 正文不能为空');
        const apply=()=>{if(!form.isConnected||token!==generation)return;draft.prompt=text;prompt.value=text;if(!draft.name.trim()){draft.name=selected.name.replace(/\.txt$/i,'').slice(0,80);name.value=draft.name;}form.querySelector('#rp-length').textContent=text.length+' / 100000';status.textContent=selected.name+' · 预览后点击保存';};
        if(prompt.value) {
          status.textContent=selected.name+' · 已读取，请确认是否替换正文';
          let replaced=false;
          const dialog=document.createElement('dialog');dialog.className='rp-replace-dialog';dialog.innerHTML='<h3>替换设定正文？</h3><p>上传的 TXT 将替换当前正文；保存后才会写入设定。</p><div><button type="button" data-cancel>取消</button><button type="button" data-replace>替换</button></div>';form.append(dialog);
          dialog.querySelector('[data-cancel]').onclick=()=>P().closeChildDialog();
          dialog.querySelector('[data-replace]').onclick=()=>{if(token===generation){apply();replaced=true;}P().closeChildDialog();};
          dialog.addEventListener('close',()=>{if(!replaced&&form.isConnected&&readId===readSequence)status.textContent=token===generation?'已取消导入，正文未修改':'正文已修改，未导入 TXT';dialog.remove();},{once:true});
          if(!P().openChildDialog(dialog))dialog.remove();
        } else apply();
      } catch(err) {if(form.isConnected&&token===generation){error.textContent=err.message;status.textContent='未导入，请检查文件';}}
      finally {file.value='';if(form.isConnected&&readId===readSequence){reading=false;submit.disabled=false;if(token!==generation)status.textContent='正文已修改，未导入 TXT';}}
    };
  }
  function decodeTXT(buffer) {
    const bytes=new Uint8Array(buffer);
    if(bytes[0]===0xff&&bytes[1]===0xfe)return new TextDecoder('utf-16le',{fatal:true}).decode(bytes.subarray(2));
    if(bytes[0]===0xfe&&bytes[1]===0xff)return new TextDecoder('utf-16be',{fatal:true}).decode(bytes.subarray(2));
    try{return new TextDecoder('utf-8',{fatal:true}).decode(bytes);}catch{return new TextDecoder('gb18030',{fatal:true}).decode(bytes);}
  }
  function createFolder() {
    P().openModal('新建文件夹','<label class="form-field"><span class="field-label">文件夹名称</span><input name="name" maxlength="40" required></label>',async form=>{await P().act('personaFolder.save',{name:form.querySelector('[name=name]').value});if(form.isConnected){P().closeModal();P().refresh();}});
  }
  function folderMenu(id) {
    const folder=folders().find(item=>item.id===id);
    P().actionSheet(folder.name,[{label:'删除文件夹',danger:true,run:()=>P().confirmDialog('删除这个文件夹？','文件夹内的设定会移回首页，好友绑定保持不变。',async()=>{await P().act('personaFolder.delete',{id});P().refresh();},'删除')}]);
  }
  function move(id) {
    const item=personas().find(item=>item.id===id);
    P().openModal('移动设定',`<div class="rp-choice-list">${[{id:'',name:'全部设定'},...folders()].map(folder=>`<label class="rp-choice"><span>${esc(folder.name)}</span><input type="radio" name="folderId" value="${esc(folder.id)}" ${(item.folderId||'')===folder.id?'checked':''}></label>`).join('')}</div>`,async form=>{await P().act('rolePersona.move',{id,folderId:form.querySelector('[name=folderId]:checked').value});if(form.isConnected){P().closeModal();P().refresh();}});
  }

  function bindFriends(id) {
    const openedState=state(),roles=openedState.roles,bindings=new Map(roles.map(role=>[role.id,role.rolePersonaId||'']));
    const content=roles.length
      ?note('勾选已使用其他设定的好友会换绑，取消勾选已绑定的好友可恢复原设定。换绑会保留原来的聊天、共同记忆和生活档案。')
        +`<div class="rp-friend-list">${roles.map(role=>`<label class="rp-friend"><input type="checkbox" name="roleIds" value="${esc(role.id)}" ${bindings.get(role.id)===id?'checked':''}>${P().avatar(role,40)}<span>${esc(roleName(role))}<small>${esc(personas().find(p=>p.id===role.rolePersonaId)?.name||'未绑定（沿用原设定）')}</small></span></label>`).join('')}</div>`
      :note('还没有好友，请先在通讯录添加。');
    const save=async form=>{
      const checked=new Set(Array.from(form.querySelectorAll('[name=roleIds]:checked'),input=>input.value));
      const changes=[];
      for(const [roleId,expectedPersonaId] of bindings){
        const selected=checked.has(roleId);
        if(selected!==(expectedPersonaId===id))changes.push({roleId,expectedPersonaId,selected});
      }
      if(changes.length){
        try{await P().act('rolePersona.bind',{id,changes});}
        catch(error){if(error.status===409)P().receiveState(await P().api('/api/state'));throw error;}
      }
      if(form.isConnected){P().closeModal(false);P().refresh();}
    };
    P().openModal('绑定好友',content,roles.length?save:undefined,'保存',()=>{if(state()!==openedState)P().refresh();},'cancel',{lockWhileSaving:true});
    document.querySelector('#overlay > .page-editor').classList.add('model-sheet');
  }
  function editRolePrompt(roleId) {
    const role=state().roles.find(role=>role.id===roleId);
    if(!role)return;
    const picker=window.PipiPicker.select([['','使用手写人设'],...personas().map(item=>[item.id,item.name])],role.rolePersonaId||'',{name:'rolePersonaId',label:'设定仓库'});
    P().openModal('角色人设',picker+note('在这里写下 TA 的性格和背景。选用仓库设定后，手写内容会保留。')+`<label class="form-field" data-manual-persona${role.rolePersonaId?' hidden':''}><span class="field-label">手写人设</span><textarea name="prompt" rows="8" maxlength="16000" placeholder="例如：你是街角书店的店员，性格温柔，喜欢聊书和旅行。">${esc(role.prompt||'')}</textarea></label>`,async form=>{
      await P().act('role.save',{id:roleId,rolePersonaId:form.elements.rolePersonaId.value,prompt:form.elements.prompt.value});
      if(form.isConnected){P().closeModal(false);P().refresh();}
      P().toast('角色人设已保存');
    },'保存',undefined,'cancel',{lockWhileSaving:true});
    const form=document.querySelector('#overlay .modal-form');
    form.classList.add('role-prompt-editor');
    form.dataset.confirmDiscard='角色人设还没有保存。';
    form.elements.rolePersonaId.onchange=()=>{form.querySelector('[data-manual-persona]').hidden=Boolean(form.elements.rolePersonaId.value);};
  }
  window.PipiPersonas={
    render,
    bind,
    editRolePrompt,
    reset(){
      retainedDraft=null;
      search='';
      activeTab='mine';
      marketCategory='全部';
      marketLoadToken++;
      market={loaded:false,loading:false,configured:false,installationId:'',items:[],categories:[],activatedIds:[],error:''};
    },
  };
})();
