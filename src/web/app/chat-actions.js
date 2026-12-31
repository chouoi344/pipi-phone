// SPDX-License-Identifier: AGPL-3.0-only
(() => {
  'use strict';
  const modules = window.PipiAppModules || (window.PipiAppModules = {});
  modules.chatActions = deps => {
  const {
    overlay, icons, sessionWritable, chatScrolls, chatHistoryPageSize,
    chatHistoryWindows, androidReadings, deferredReadings, newChatMessageIds, forwardDetails,
    patRequests, avatarTaps, transcriptViews, chatRowHTML, afterOverlayBack,
    esc, safeImage, readComposerSelection, readComposerText, rememberComposerEdit,
    roleById, messagesForRole, messageById, roleName, avatar,
    toast, setState, receiveState, cancelChatReply, api,
    act, beginOverlayBack, trackModalHistory, closeModal, openModal,
    openPage, openNestedPage, actionSheet, confirmDialog, formValues,
    header, showView, holdMenuUntilRelease, refresh, rememberChatReading,
    observeChatReading, restoreAndroidAnchor, pressTimer, shortTime, preview,
    conversationStates, conversationSignature, syncComposerDraft, updateComposer, changeComposerMode,
    scrollChat, handleAction, chatNearBottom, syncChatViewportHeight, resetChatViewportBaseline, paintNewChatNotice, bindComposer,
    retryMessage, bindChatThumbnails, lightbox, transcribeMessage, paintSpeech,
    stopSpeech, startSpeechAudio, speakMessage, playAudio, copyText
  } = deps;
  let reeditExpiryTimer=0;
  function emojiSprite(item,inline=false){const x=Number(item.x),y=Number(item.y);if(!Number.isFinite(x)||!Number.isFinite(y))return esc(item.token);return `<span class="wechat-emoji ${inline?'inline-emoji':''}" style="background-position:${x}px ${y}px;${item.row===3&&item.col===4?`transform:scale(${inline?.95:1.05})`:''}" aria-label="${esc(item.label||item.token)}" role="img"></span>`;}
  let emojiSource,emojiLookup;
  function compiledEmoji(){
    const entries=window.PipiEmoji;
    if(!emojiLookup||entries!==emojiSource){
      emojiSource=entries;
      const map=new Map((entries||[]).map(item=>[item.token,item]));
      const tokens=[...map.keys()].filter(Boolean).sort((a,b)=>b.length-a.length);
      emojiLookup={map,expression:tokens.length?new RegExp('('+tokens.map(token=>token.replace(/[.*+?^${}()|[\]\\]/g,'\\$&')).join('|')+')','g'):null};
    }
    return emojiLookup;
  }
  function richText(value,editable=false){const {map,expression}=compiledEmoji(),text=String(value??'');if(!expression)return esc(text);return text.split(expression).map(part=>{if(!map.has(part))return esc(part);const html=emojiSprite(map.get(part),true);return editable?html.replace('<span ','<span contenteditable="false" data-compose-token="'+esc(part)+'" ')+'\u200b':html;}).join('');}
  function linkedMessageText(value){
    const text=String(value??'');
    if(deps.chatSelection)return richText(text);
    let html='',start=0;
    for(const match of text.matchAll(/\b(?:https?:\/\/|www\.)[^\s<>"'，。！？；：、（）【】《》]+/gi)){
      const label=match[0].replace(/[.,!?;:]+$/,'').replace(/[)\]}]+$/,'');
      const spelling=/^www\./i.test(label)?'https://'+label:label;
      let url;
      try{url=new URL(spelling);}catch{continue;}
      if(!['https:','http:'].includes(url.protocol)||url.username||url.password)continue;
      html+=richText(text.slice(start,match.index))+`<a class="message-link" href="${esc(url.href)}" target="_blank" rel="noopener noreferrer">${esc(label)}</a>`;
      start=match.index+label.length;
    }
    return html+richText(text.slice(start));
  }
  function loadedSearchMessages(roleId,term,type,dateFilter) {
    return (deps.state.messages||[]).filter(m=>{
      if((roleId&&m.roleId!==roleId)||!window.PipiChatText(m).toLowerCase().includes(term))return false;
      if(type==='image'&&m.type!=='image'&&!safeImage(m.meta?.image))return false;
      if(type==='payment'&&!['transfer','redpacket'].includes(m.type))return false;
      if(type==='voice'&&m.type!=='voice')return false;
      if(type==='forward'&&m.type!=='forward')return false;
      if(type==='link'&&(m.type!=='text'||!/(?:https?:\/\/|www\.)[^\s]+/i.test(m.content)))return false;
      const date=new Date(m.createdAt),day=[date.getFullYear(),String(date.getMonth()+1).padStart(2,'0'),String(date.getDate()).padStart(2,'0')].join('-');
      return !dateFilter||day===dateFilter;
    });
  }
  function hitPreview(m,term){
    const text=window.PipiChatText(m),index=term?text.toLowerCase().indexOf(term):-1;
    if(index<0)return preview(m);
    return (index>32?'…':'')+text.slice(Math.max(0,index-32),index+term.length+56);
  }
  function highlightSearchText(value,term){
    const text=String(value??''),needle=String(term||'').trim().toLowerCase();
    if(!needle)return esc(text);
    const lower=text.toLowerCase();let result='',start=0,index;
    while((index=lower.indexOf(needle,start))!==-1){result+=esc(text.slice(start,index))+'<mark class="search-hl">'+esc(text.slice(index,index+needle.length))+'</mark>';start=index+needle.length;}
    return result+esc(text.slice(start));
  }
  function bindHistorySearch() {
    const area=deps.view.querySelector('[data-history-results]');
    if(!area){bindExtraSearch.cancel?.();window.PipiHistorySearch.reset();return;}
    const global=deps.route.name==='global-search',roleId=global?'':deps.route.arg,r=roleById(roleId);
    const term=(global?deps.globalSearchTerm:deps.chatSearch).trim().toLowerCase();
    const type=global?'all':deps.chatSearchFilter,date=global?'':deps.chatSearchDate;
    if(!global||!term)bindExtraSearch.cancel?.();
    if(!term&&type==='all'&&!date){
      window.PipiHistorySearch.reset();
      if(!global)area.innerHTML='<div class="empty">搜索与这位朋友的聊天记录</div>';
      return;
    }
    if(global&&term)bindExtraSearch(term);
    window.PipiHistorySearch.bind({roleId,term,type,date,area,
      openGroup:global?id=>deps.openChatSearch(id,deps.globalSearchTerm.trim()):undefined,
      afterPaint:global?()=>syncSearchGroups(area):undefined,
      local:()=>{
        const matches=loadedSearchMessages(roleId,term,type,date);
        return global?matches.reverse():matches;
      },
      request:(url,signal)=>api(url,undefined,'GET',false,{signal}),
      jump:(id,message)=>window.Pipi.jumpToMessage(id,message),
      render:(messages,loading,{total,roleCounts,complete}={})=>{
        const visible=messages.filter(m=>roleById(m.roleId)),counts=new Map();
        for(const message of visible)counts.set(message.roleId,(counts.get(message.roleId)||0)+1);
        const badge=id=>{const known=global?roleCounts?.[id]:total,count=Number.isSafeInteger(known)?known:(global?counts.get(id):messages.length);return '<span class="search-count">'+(Number.isSafeInteger(known)||complete?'':'已找到 ')+count+' 条相关</span>';};
        if(global){
          const shown=new Set();
          return visible.filter(m=>!shown.has(m.roleId)&&shown.add(m.roleId)).map(m=>{
            const r=roleById(m.roleId),count=roleCounts?.[r.id]||counts.get(r.id);
            const grouped=count>1||(!complete&&!Number.isSafeInteger(roleCounts?.[r.id]));
            return `<button class="search-result" data-global-message="${esc(m.id)}" data-search-role="${esc(r.id)}"${grouped?' data-search-group':''}>${avatar(r,40)}<span><b class="search-result-heading"><span>${highlightSearchText(roleName(r),term)}</span><time>${esc(shortTime(m.createdAt))}</time></b><p>${count>1?count+' 条相关聊天记录':highlightSearchText(hitPreview(m,term),term)}</p></span></button>`;
          }).join('');
        }
        return messages.map(m=>`<button class="search-result" data-search-message="${esc(m.id)}" aria-label="查看这条消息">${avatar(m.sender==='system'?{}:m.sender==='user'?deps.state.profile:r,40)}<span><b class="search-result-heading"><span>${highlightSearchText(m.sender==='system'?'系统消息':m.sender==='user'?deps.state.profile?.name:roleName(r),term)}</span>${badge(roleId)}</b><p>${highlightSearchText(hitPreview(m,term),term)}</p><time>${esc(shortTime(m.createdAt))}</time></span></button>`).join('')||(loading?'':'<div class="empty">没有找到相关聊天记录</div>');
      }
    });
  }
  function syncSearchGroups(area){
    const results=area.closest?.('.global-search-results');
    if(!results)return;
    let empty=true;
    for(const section of results.querySelectorAll('section')){
      section.hidden=!section.firstElementChild;
      section.previousElementSibling.hidden=section.hidden;
      if(!section.hidden)empty=false;
    }
    results.querySelector('[data-no-results]').hidden=!empty || results.querySelector('[data-extra-search]').dataset.loading==='true';
  }
  function bindExtraSearch(term){
    const panel=deps.view.querySelector('[data-extra-search]');
    if(!panel||panel.dataset.bound===term)return;
    bindExtraSearch.cancel?.();
    const controller=new AbortController();
    panel.dataset.bound=term; panel.dataset.loading='true';
    panel.querySelectorAll('section').forEach(section=>section.replaceChildren());
    const active=()=>!controller.signal.aborted&&deps.view.contains(panel)&&deps.route.name==='global-search'&&deps.globalSearchTerm.trim().toLowerCase()===term;
    const resultRow=(kind,item,text)=>'<p class="cell search-source-row"><button type="button" class="search-result search-result--source" data-source-kind="'+kind+'" data-source-id="'+esc(item.id)+'" data-source-role="'+esc(item.roleId||'')+'"><span class="search-result-copy">'+highlightSearchText(text,term)+'</span>'+icons.chevron+'</button></p>';
    panel.onclick=async event=>{
      const button=event.target.closest('[data-source-id]');
      if(!button||!active())return;
      const {sourceKind:kind,sourceId:id,sourceRole:roleId}=button.dataset;
      try{
        const {item}=await api('/api/messages/source?'+new URLSearchParams({kind,id,roleId}),undefined,'GET',false,{signal:controller.signal});
        if(!active()||item.id!==id)return;
        if(kind==='moment')window.PipiFeatures.momentDetail(id,null,item);
        else if(kind==='favorite')window.PipiFeatures.favoriteDetail(id,item);
        else window.Pipi.openPage('共同记忆',`<article class="page-content memory-source-detail" data-memory-id="${esc(id)}"><section class="memory-detail-card"><h3 class="memory-detail-title">${esc(item.name)}</h3><p class="memory-detail-body">${esc(item.content)}</p></section></article>`);
      }catch(error){
        if(active()){button.closest('p')?.remove();syncSearchGroups(panel);window.Pipi.toast(error.message);}
      }
    };
    const show=(section,rows,label)=>{
      let start=0;
      function more(){
        section.insertAdjacentHTML('beforeend',rows.slice(start,start+40).join(''));
        start+=40;
        if(start<rows.length){
          const button=document.createElement('button');
          button.type='button';button.className='search-result';button.textContent='查看更多'+label;
          button.onclick=()=>{button.remove();more();};
          section.append(button);
        }
        syncSearchGroups(panel);
      }
      more();
    };
    const matches=text=>text&&text.toLowerCase().includes(term);
    const timer=setTimeout(async()=>{
      if(!active())return;
      const [moments,favorites,memory]=panel.querySelectorAll('section');
      if(!await window.Pipi.ensureMetadata()||!active()){if(active()){panel.dataset.loading='false';syncSearchGroups(panel);}return;}
      const state=deps.state;
      show(moments,(state.moments||[]).filter(item=>window.PipiFeatures.visibleMoment(item)&&matches(item.content))
        .map(item=>resultRow('moment',item,item.content)),'朋友圈');
      show(favorites,(state.favorites||[]).flatMap(item=>{
        const text=[window.PipiChatText(item),...(item.meta?.todos||[]).map(todo=>todo.text)].find(matches);
        return text?[resultRow('favorite',item,text)]:[];
      }),'收藏');
      const seen=new Set();
      const action=(title,offset)=>{
        const button=document.createElement('button');
        button.type='button';button.className='search-result';button.textContent=title;
        button.onclick=()=>{if(active()){button.remove();void load(offset);}};
        memory.append(button);
      };
      const load=async offset=>{
        panel.dataset.loading='true';
        try{
          const result=await api('/api/engine/memory/state?scope=visible&q='+encodeURIComponent(term)+'&offset='+offset,undefined,'GET',false,{signal:controller.signal,suppressFailure:true});
          if(!active())return;
          const friends=new Map(deps.state.roles.filter(role=>!role.hidden).map(role=>[role.id,role]));
          const rows=[];
          for(const card of result.cards){
            const role=friends.get(card.roleId);
            if(!role||seen.has(card.id))continue;
            seen.add(card.id);
            rows.push(resultRow('memory',card,roleName(role)+' · '+card.content));
          }
          memory.insertAdjacentHTML('beforeend',rows.join(''));
          if(result.partial)memory.insertAdjacentHTML('beforeend','<p class="page-note">部分记忆无法读取，已显示其他结果</p>');
          if(result.nextOffset>offset)action('查看更多记忆',result.nextOffset);
        }catch(error){
          if(active())action('记忆加载失败，点击重试',offset);
        }finally{if(active()){panel.dataset.loading='false';syncSearchGroups(panel);}}
      };
      await load(0);
    },250);
    bindExtraSearch.cancel=()=>{
      clearTimeout(timer);controller.abort();delete panel.dataset.bound;
      bindExtraSearch.cancel=null;
    };
  }
  function renderGlobalSearch() {
    const term=deps.globalSearchTerm.trim().toLowerCase();
    const contacts=term?(deps.state.roles||[]).filter(r=>`${roleName(r)} ${r.name} ${r.wechatId||''}`.toLowerCase().includes(term)):[];
    return `<div class="search-bar global-search-bar"><label class="search-input-wrap">${icons.search}<input id="list-search" type="search" placeholder="搜索" value="${esc(deps.globalSearchTerm)}" aria-label="搜索联系人、聊天记录、朋友圈、收藏和记忆">${deps.globalSearchTerm?'<button type="button" class="search-clear" data-action="clear-list-search" aria-label="清除搜索">'+icons.close+'</button>':''}</label><button class="nav-text" data-action="cancel-global-search">取消</button></div><div class="content global-search-results">${term?`<h3>联系人</h3><section class="section">${contacts.map(r=>`<button class="cell" data-nav="role" data-arg="${esc(r.id)}">${avatar(r,40)}<span class="cell-body cell-title">${highlightSearchText(roleName(r),term)}</span></button>`).join('')}</section><h3>聊天记录</h3><section class="section" data-history-results></section><div data-extra-search>${['朋友圈','收藏','记忆'].map(title=>'<h3>'+title+'</h3><section class="section" aria-label="'+title+'"></section>').join('')}</div><p data-no-results hidden class="search-empty">没有找到</p>`:'<p class="search-empty">搜索联系人、聊天记录、朋友圈、收藏和记忆</p>'}</div>`;
  }
  function renderChatSearch(){
    const r=roleById(deps.route.arg),term=deps.chatSearch.trim().toLowerCase(),searching=!!(term||deps.chatSearchDate||deps.chatSearchFilter!=='all');
    return header('查找聊天内容',{back:true})+`<div class="search-bar"><label class="search-input-wrap">${icons.search}<input id="chat-search" type="search" value="${esc(deps.chatSearch)}" placeholder="搜索" aria-label="搜索聊天内容">${deps.chatSearch?'<button type="button" class="search-clear" data-action="clear-chat-search" aria-label="清除搜索">'+icons.close+'</button>':''}</label></div><div class="content"><section class="chat-search-filters" aria-label="筛选聊天记录"><p class="chat-search-caption">搜索指定内容</p><div class="chat-search-grid">${window.PipiPicker.date('date',deps.chatSearchDate,{id:'chat-search-date',label:'按日期筛选聊天记录',variant:'plain',placeholder:'日期'})}${[['image','图片'],['link','链接'],['voice','语音'],['payment','交易'],['forward','合并转发']].map(([key,label])=>`<button type="button" data-chat-search-filter="${key}"  aria-pressed="${deps.chatSearchFilter===key}">${label}</button>`).join('')}</div>${searching&&(deps.chatSearchDate||deps.chatSearchFilter!=='all')?`<button type="button" class="chat-search-reset" data-chat-search-reset>${esc([deps.chatSearchDate,deps.chatSearchFilter!=='all'?'已筛选':''].filter(Boolean).join(' · '))}　清除</button>`:''}</section><div data-history-results></div></div>`;
  }
  function canReeditMessage(message){return message?.meta?.kind==='recalled'&&Boolean(message.meta.recalledText)&&Date.now()-message.meta.recalledAt<120000;}
  function syncReeditButtons(){
    clearTimeout(reeditExpiryTimer);reeditExpiryTimer=0;
    if(deps.route.name!=='chat')return;
    let next=Infinity;
    for(const button of deps.view.querySelectorAll('[data-reedit]')){
      const message=deps.state.messages.find(message=>message.id===button.dataset.reedit);
      if(!canReeditMessage(message)){button.remove();chatRowHTML.delete(button.dataset.reedit);}
      else next=Math.min(next,message.meta.recalledAt+120000);
    }
    if(next!==Infinity)reeditExpiryTimer=setTimeout(syncReeditButtons,Math.max(1,next-Date.now()+10));
  }
  window.addEventListener('pipi:route-change',syncReeditButtons);
  function shiftPagedWindow(paging,roleId,firstId){
    const rows=paging.rows(roleId),anchor=rows.findIndex(row=>row.id===firstId);
    if(anchor<0)return;
    const end=Math.min(rows.length,Math.max(chatHistoryPageSize,anchor+chatHistoryPageSize/2));
    chatHistoryWindows.set(roleId,{limit:chatHistoryPageSize,endId:end<rows.length?rows[end-1].id:paging.info(roleId).endId||'',
      context:chatHistoryWindows.get(roleId)?.context});
  }
  function focusChatMessage(roleId,messageId){
    if(deps.route.name!=='chat'||deps.route.arg!==roleId)return;
    chatHistoryWindows.set(roleId,{limit:chatHistoryPageSize,endId:'',...chatHistoryWindows.get(roleId),context:true});
    if(deps.view.querySelector('[data-message="'+CSS.escape(messageId)+'"]'))scrollChat(messageId);
    else{deps.forceBottomRole='';deps.focusMessageId=messageId;refresh();}
  }
  async function loadChatReading(paging,roleId,reading){
    let next=await paging.enter(roleId);
    if(paging.rows(roleId).some(row=>row.id===reading.anchor))return next;
    if(paging.contextPages)return paging.around(roleId,reading.anchor);
    // A before-page ends at the requested ID. Fetch through the far edge of the saved viewport.
    const previous=reading.messages||[],savedIndex=previous.findIndex(row=>row.id===reading.anchor);
    const endId=reading.afterAnchor||(savedIndex>=0?previous[Math.min(previous.length-1,savedIndex+12)].id:reading.anchor);
    try{next=await paging.around(roleId,endId);}
    catch(error){if(error.code!=='MESSAGE_NOT_FOUND'||endId===reading.anchor)throw error;return paging.around(roleId,reading.anchor);}
    if(!paging.rows(roleId).some(row=>row.id===reading.anchor)&&paging.info(roleId).hasMore)next=await paging.older(roleId);
    return next;
  }
  function requestChatPage(kind,roleId,messageId='',reading=null){
    const client=window.PipiStateSync.client,paging=client.paging;
    if(!sessionWritable()&&kind!=='enter'&&kind!=='around'&&kind!=='followLatest'){
      toast('这段聊天记录请联网后查看。');return Promise.resolve(deps.state);
    }
    if(deps.chatPageTask?.client===client&&deps.chatPageTask.roleId===roleId&&deps.chatPageTask.kind===kind&&deps.chatPageTask.messageId===messageId&&!deps.chatPageTask.error)return deps.chatPageTask.promise;
    const task={kind,roleId,messageId,reading,error:false,epoch:deps.authEpoch,client};
    const current=()=>task.epoch===deps.authEpoch&&client===window.PipiStateSync.client&&deps.chatPageTask===task&&deps.route.name==='chat'&&deps.route.arg===roleId;
    const interrupted=error=>error.stale||error.name==='AbortError';
    const samePage=()=>current()&&sessionWritable()&&(kind==='enter'||kind==='around'||
      kind==='newer'&&paging.info(roleId).endId===messageId&&chatHistoryWindows.get(roleId)?.endId===messageId||
      kind==='older'&&paging.info(roleId).firstId===messageId&&deps.view.querySelector('#chat-messages [data-message]')?.dataset.message===messageId);
    deps.chatPageTask=task;
    if(kind!=='followLatest'&&deps.route.name==='chat'&&deps.view.dataset.chatRole===roleId)refresh();
    task.promise=(async()=>{
      try{
        let next;
        try{
          next=kind==='restore'?await loadChatReading(paging,roleId,reading):kind==='around'?await paging.around(roleId,messageId,current):
            await paging[kind](roleId,kind==='newer'||kind==='older'&&chatHistoryWindows.get(roleId)?.context?samePage:undefined);
        }catch(error){
          // A notification can start an IndexedDB read just before a wake sync
          // invalidates it. The sync can finish first and join this very task.
          // Resume that read once, keeping the original chat and scroll anchor.
          if(!interrupted(error)||!samePage())throw error;
          next=kind==='around'?await paging.around(roleId,messageId,samePage):await paging[kind](roleId,samePage);
        }
        if(!current())return;
        if((kind==='around'||kind==='restore')&&!paging.rows(roleId).some(row=>row.id===messageId))throw new Error('原消息已删除或不可用');
        deps.chatPageTask=null;setState(next);
        if(kind==='restore')deferredReadings.delete(roleId);
        if(kind==='older'||kind==='newer')shiftPagedWindow(paging,roleId,messageId);
        if(kind==='around'||kind==='restore'){
          const endId=paging.info(roleId).endId||'';
          chatHistoryWindows.set(roleId,{limit:chatHistoryPageSize,endId,context:kind==='around'||!!endId||!!reading?.endId});
          deps.forceBottomRole='';
        }
        if(kind==='restore')shiftPagedWindow(paging,roleId,messageId);
        if(kind==='latest'||kind==='followLatest'){
          deferredReadings.delete(roleId);chatScrolls.delete(roleId);chatHistoryWindows.delete(roleId);
          newChatMessageIds.clear();deps.forceBottomRole=roleId;
        }
        refresh();if(kind==='around')focusChatMessage(roleId,messageId);if(kind==='restore')restoreAndroidAnchor(reading);
      }catch(error){
        if(!current())return;
        if(interrupted(error)){
          if(kind==='enter'&&sessionWritable()&&!paging.info(roleId).loaded)task.error=true;
          else deps.chatPageTask=null;
          refresh();
          return;
        }
        if(kind==='restore'&&error.code==='MESSAGE_NOT_FOUND'){deferredReadings.delete(roleId);androidReadings.delete(roleId);}
        task.error=true;refresh();toast(error.message);
      }finally{
        if(deps.chatPageTask===task&&!task.error)deps.chatPageTask=null;
      }
    })();
    return task.promise;
  }
  function jumpToMessage(roleId,messageId){
    if(!roleById(roleId)||!messageId)return;
    if(deps.route.name!=='chat'||deps.route.arg!==roleId){deps.chatJump={roleId,messageId};showView('chat',roleId);return deps.chatPageTask?.promise;}
    const paging=window.PipiStateSync?.client?.paging;
    if(paging&&(sessionWritable()&&paging.needsContext?paging.needsContext(roleId,messageId):
      !paging.info(roleId).loaded||!paging.rows(roleId).some(row=>row.id===messageId)))return requestChatPage('around',roleId,messageId);
    focusChatMessage(roleId,messageId);
  }
  function chatPageNeedsLoad(paging,roleId){return !paging.info(roleId).loaded||sessionWritable()&&paging.needsInitialPage?.(roleId);}
  function activateChatPages(){
    const client=globalThis.window?.PipiStateSync?.client,paging=client?.paging,roleId=deps.route.name==='chat'?deps.route.arg:null;
    if(deps.chatPageTask&&deps.chatPageTask.roleId!==roleId)deps.chatPageTask=null;
    paging?.setActive(roleId);
    if(!roleId)return;
    // An explicit search or quote selection supersedes a saved scroll position
    // for this chat. Leave the other friends' saved positions intact.
    if(deps.chatJump?.roleId===roleId){
      const target=deps.chatJump.messageId;deps.chatJump=null;
      deferredReadings.delete(roleId);
      return jumpToMessage(roleId,target);
    }
    if(sessionWritable()&&deferredReadings.has(roleId)){const reading=deferredReadings.get(roleId);return requestChatPage('restore',roleId,reading.anchor,reading);}
    if(!paging)return;
    if(chatPageNeedsLoad(paging,roleId))return requestChatPage('enter',roleId);
    if(!sessionWritable()){refresh();return;}
    return client.refresh(deps.state.revision).then(result=>{receiveState(result.state);}).catch(error=>{if(deps.route.name==='chat'&&deps.route.arg===roleId&&!error.stale)toast(error.message);});
  }
  function showOlderChatMessages(){
    const roleId=deps.route.arg,list=deps.view.querySelector('#chat-messages'),previous=list.querySelector('[data-message]');
    const paging=globalThis.window?.PipiStateSync?.client?.paging;
    if(paging){
      if(!previous||deps.chatPageTask&&!deps.chatPageTask.error)return;
      const firstId=previous.dataset.message,rows=paging.rows(roleId),index=rows.findIndex(row=>row.id===firstId);
      if(index<1&&paging.info(roleId).hasMore){requestChatPage('older',roleId,firstId);return;}
      shiftPagedWindow(paging,roleId,firstId);refresh();return;
    }
    const id=previous.dataset.message,top=previous.getBoundingClientRect().top-list.getBoundingClientRect().top;
    const historyWindow=chatHistoryWindows.get(roleId);
    chatHistoryWindows.set(roleId,{limit:(historyWindow?.limit||chatHistoryPageSize)+chatHistoryPageSize,endId:historyWindow?.endId});
    refresh();
    const nextList=deps.view.querySelector('#chat-messages'),anchor=nextList.querySelector(`[data-message="${CSS.escape(id)}"]`);
    requestAnimationFrame(()=>{
      if(!nextList.isConnected||!anchor)return;
      nextList.scrollTop+=anchor.getBoundingClientRect().top-nextList.getBoundingClientRect().top-top;
      chatScrolls.set(roleId,nextList.scrollTop);
      resetChatViewportBaseline(nextList);
    });
  }
  function showNewerChatMessages(){
    const roleId=deps.route.arg,paging=window.PipiStateSync?.client?.paging;
    const last=chatHistoryWindows.get(roleId)?.endId;
    if(!paging||!last||deps.chatPageTask&&!deps.chatPageTask.error)return;
    if(paging.info(roleId).endId===last){
      if(paging.contextPages)requestChatPage('newer',roleId,last);
      return;
    }
    shiftPagedWindow(paging,roleId,last);refresh();
  }
  function showLatestChatMessages(){
    const roleId=deps.route.arg;
    deferredReadings.delete(roleId);
    const paging=globalThis.window?.PipiStateSync?.client?.paging;
    if(paging?.info(roleId).endId){requestChatPage('latest',roleId);return;}
    chatHistoryWindows.delete(roleId);
    chatScrolls.delete(roleId);
    newChatMessageIds.clear();
    deps.forceBottomRole=roleId;
    refresh();
  }
  function renderExpiredImage(thumb,quote=false,reason){
    if(reason&&!quote)return `<span class="expired-media-image is-placeholder"><span class="expired-media-label">${reason==='tooLarge'?'原文件超过 8 MB，仅保存在原设备':'原文件不可用'}</span></span>`;
    const image=safeImage(thumb);return `<span class="expired-media-image${quote?' quote-expired-preview':''}${image?'':' is-placeholder'}">${image?`<img class="message-image expired-media-thumb" src="${esc(thumb)}" alt="已过期图片的模糊缩略图">`:''}${quote?'':'<span class="expired-media-label">图片已过期</span>'}</span>`;
  }
  function renderMessageQuote(quote,r,composing=false){
    const original=composing?quote:quote.messageId&&messageById(quote.messageId),available=quote.messageId&&!quote.unavailable&&(original?original.meta?.kind!=='recalled':globalThis.window?.PipiStateSync?.client?.paging),expired=quote.expired||original?.meta?.expired;
    const unavailable=quote.unavailable==='recalled'||original?.meta?.kind==='recalled'?'原消息已撤回':quote.unavailable==='deleted'?'原消息已删除':'';
    if(unavailable)return `<button type="button" class="message-quote quote-unavailable" data-quote-message="" disabled aria-label="${unavailable}"><small class="quote-unavailable-note">${unavailable}</small></button>`;
    const thumbnail=safeImage(quote.thumb)?quote.thumb:original?.meta?.thumb;
    const sticker=quote.stickerId||original?.meta?.stickerId;
    const source=quote.type==='image'?original?.content:original?.meta?.image;
    const full=[quote.image,quote.type==='image'&&quote.content,source].find(safeImage);
    const image=expired?'':sticker&&full?full:safeImage(thumbnail)?thumbnail:full;
    const name=quote.senderName||(quote.sender==='user'?deps.state.profile?.name:roleName(r));
    const label=expired?.reason?(expired.reason==='tooLarge'?'原文件超过 8 MB，仅保存在原设备':'原文件不可用'):expired?.kind==='voice'?'[语音已过期]':'[图片已过期]';
    const text=expired?(quote.type==='text'&&quote.content?label+' '+quote.content:label):({image:image?'':sticker?'[表情]':'[图片]',voice:'[语音]',forward:'[聊天记录]',transfer:'[转账]',redpacket:'[红包]'})[quote.type]??quote.content;
    const picture=expired?.kind==='image'?renderExpiredImage(thumbnail,true):image?`<img src="${esc(image)}" alt="${sticker?'引用的表情':'引用的图片'}" class="quote-image">`:'';
    const copy=`<span class="${composing?'composer-quote-copy':'quote-copy'}"><b class="quote-author">${esc(name)}</b>：${!composing&&quote.type==='text'?richText(text):esc(text)}</span>`;
    if(composing)return `<div class="composer-quote">${copy}${picture}<button type="button" data-action="clear-quote" aria-label="取消引用">${icons.close}</button></div>`;
    return `<button type="button" class="message-quote ${expired?'quote-expired':''} ${picture?'quote-with-image':''}" data-quote-message="${available?esc(quote.messageId):''}" ${available?'':'disabled'} aria-label="${available?'定位被引用的消息':(!quote.messageId?'引用快照':'原消息不可用')}">${copy}${picture}</button>`;
  }
  function conversationMenu(r) {
    if(!r)return;
    // The list shows the last row in server order, even while the chat itself
    // is showing older search results. Do not include arrivals after the press.
    const epoch=deps.authEpoch,markRead=Boolean(r.unread);
    const rows=markRead?messagesForRole(r.id):[];
    const throughMessageId=rows.length?rows.at(-1)?.id||undefined:null;
    const pinIcon = `<svg class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M8 3h8l-1 7 3 3v2H6v-2l3-3-1-7ZM12 15v6"/>${r.pinned ? '<path d="M3 3l18 18"/>' : ''}</svg>`;
    const hideIcon = '<svg class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 3l18 18M6.4 6.4A17 17 0 0 0 2 12s4 7 10 7c1.8 0 3.5-.6 5-1.5M10 5.2c.7-.1 1.3-.2 2-.2 6 0 10 7 10 7a19 19 0 0 1-2.7 3.5M9.9 9.9a3 3 0 0 0 4.2 4.2"/></svg>';
    actionSheet(roleName(r),[
      {label:r.pinned?'取消置顶':'置顶聊天',icon:pinIcon,run:async()=>{await act('conversation.pin',{roleId:r.id,pinned:!r.pinned});refresh();}},
      {label:markRead?'标为已读':'标为未读',icon:icons.chat,run:async()=>{
        if(epoch!==deps.authEpoch)return;
        const payload={roleId:r.id};
        if(markRead){
          // null means "only if still empty". Never send an unbounded read.
          if(throughMessageId===undefined||throughMessageId===null&&messagesForRole(r.id).length)return;
          payload.throughMessageId=throughMessageId;
        }
        await act(markRead?'conversation.read':'conversation.unread',payload);
        if(epoch!==deps.authEpoch)return;
        // Consult confirmed state, not the optimistic unread badge.
        if(markRead&&deps.state?.roles.find(role=>role.id===r.id)?.unread===0)window.PipiChatNotice?.navigated?.(r.id);
        refresh();
      }},
      {label:'不显示此聊天',icon:hideIcon,run:async()=>{await act('conversation.hide',{roleId:r.id,hidden:true});refresh();toast('已从会话列表隐藏，通讯录中仍可找到');}},
      {label:'查看详细资料',icon:icons.contacts,run:()=>showView('role',r.id)}
    ]);if(deps.pressActive)holdMenuUntilRelease();
  }
  function topMenu(){
    overlay.lastElementChild?.sheetExit?.finish();
    deps.modalCloseCallback=null;deps.modalReturnFocus=document.activeElement;deps.modalOpen=true;trackModalHistory();
    const items=[['addFriend','创建新朋友','add-role'],['search','添加朋友','add-friend']];
    overlay.innerHTML=`<div class="menu-dismiss" data-close></div><div class="top-menu" role="menu" aria-label="添加菜单">${items.map(([icon,label,action])=>`<button role="menuitem" data-menu-action="${action}">${icons[icon]}<span>${label}</span></button>`).join('')}</div>`;if(deps.pressActive)holdMenuUntilRelease();
    const shell=document.querySelector('.phone-shell')?.getBoundingClientRect(),bar=deps.view.querySelector('.topbar')?.getBoundingClientRect();
    if(shell&&bar)overlay.querySelector('.top-menu').style.top=Math.max(0,bar.bottom-shell.top+8)+'px';
    overlay.querySelector('[data-close]').onclick=closeModal;
    overlay.querySelectorAll('[data-menu-action]').forEach(el=>el.onclick=()=>{closeModal();Promise.resolve(handleAction(el.dataset.menuAction)).catch(err=>toast(err.message));});
    overlay.querySelector('[role=menuitem]')?.focus({preventScroll:true});
  }
  function bindConversations(root=deps.view) {
    function setConversationSwiped(el, swiped) {
      const wrap=el?.parentElement;
      if(!el||!wrap)return;
      el.classList.toggle('swiped',swiped);
      wrap.classList.toggle('conversation-swiped',swiped);
      const actions=wrap.querySelector('.conversation-actions');
      if(actions){
        const width=actions.offsetWidth;el.style.setProperty('--conversation-action-width',width+'px');
        el.style.transform='translate3d('+(swiped?-width:0)+'px,0,0)';
        if(!swiped && actions.contains(document.activeElement))el.focus({preventScroll:true});
        actions.setAttribute('aria-hidden',String(!swiped));
        actions.querySelectorAll('button').forEach(btn=>{btn.tabIndex=swiped?0:-1;});
      }
    }
    root.querySelectorAll('[data-open-chat]').forEach(el=>{
      const role=()=>roleById(el.dataset.openChat);let timer,gesture=null,suppress=false;
      conversationStates.set(el.parentElement,conversationSignature(role(),messagesForRole(el.dataset.openChat).at(-1)));
      el.addEventListener('click',event=>{if(suppress){event.preventDefault();suppress=false;return;} if(el.classList.contains('swiped')){setConversationSwiped(el,false);return;} showView('chat',el.dataset.openChat);});
      el.addEventListener('contextmenu',event=>{event.preventDefault();conversationMenu(role());});
      el.addEventListener('keydown',event=>{
        if(event.key==='ContextMenu'||(event.shiftKey&&event.key==='F10')){event.preventDefault();conversationMenu(role());return;}
        if(event.key==='ArrowLeft'){event.preventDefault();deps.view.querySelectorAll('.swiped').forEach(node=>setConversationSwiped(node,false));setConversationSwiped(el,true);el.parentElement.querySelector('.conversation-actions button')?.focus({preventScroll:true});return;}
        if((event.key==='ArrowRight'||event.key==='Escape')&&el.classList.contains('swiped')){event.preventDefault();setConversationSwiped(el,false);}
      });
      el.addEventListener('pointerdown',event=>{
        if(event.button!==0||event.isPrimary===false)return;
        clearTimeout(timer);
        const width=el.parentElement.querySelector('.conversation-actions').offsetWidth,scale=el.getBoundingClientRect().width/el.offsetWidth;
        gesture={id:event.pointerId,x:event.clientX,y:event.clientY,lastX:event.clientX,at:Date.now(),velocity:0,width,scale,opened:el.classList.contains('swiped'),dragging:false,offset:0};
        suppress=false;timer=pressTimer(()=>{if(gesture&&gesture.id===event.pointerId){gesture.held=true;suppress=true;if(!window.PipiNativeHost?.haptic('long-press'))globalThis.navigator?.vibrate?.(12);conversationMenu(role());}},550);
      });
      el.addEventListener('pointermove',event=>{
        const current=gesture;if(!current||current.id!==event.pointerId||current.held)return;
        const dx=event.clientX-current.x,dy=event.clientY-current.y;
        if(Math.abs(dx)>8||Math.abs(dy)>8)clearTimeout(timer);
        if(!current.dragging){
          if(Math.abs(dy)>Math.abs(dx)&&Math.abs(dy)>8){gesture=null;return;}
          if(Math.abs(dx)<8||dx>0&&!current.opened)return;
          current.dragging=true;el.parentElement.classList.add('conversation-dragging');
          deps.view.querySelectorAll('.swiped').forEach(node=>{if(node!==el)setConversationSwiped(node,false);});
          try{el.setPointerCapture(event.pointerId);}catch{}
        }
        event.preventDefault();
        const now=Date.now();current.velocity=(event.clientX-current.lastX)/Math.max(1,now-current.at);current.at=now;current.lastX=event.clientX;
        let offset=(current.opened?-current.width:0)+dx/current.scale;
        if(offset<-current.width)offset=-current.width+(offset+current.width)*.25;
        else if(offset>0)offset*=.25;
        current.offset=offset;el.style.transform='translate3d('+offset+'px,0,0)';
      });
      const settle=(event,cancelled=false)=>{
        const current=gesture;if(!current||current.id!==event.pointerId)return;clearTimeout(timer);gesture=null;
        if(current.dragging){
          suppress=true;el.parentElement.classList.remove('conversation-dragging');
          const moving=Date.now()-current.at<100&&Math.abs(current.velocity)>.45;
          const opened=cancelled?current.opened:moving?current.velocity<0:-current.offset>current.width/2;
          setConversationSwiped(el,opened);
          try{if(el.hasPointerCapture(event.pointerId))el.releasePointerCapture(event.pointerId);}catch{}
        }
      };
      el.addEventListener('pointerup',event=>settle(event));
      el.addEventListener('pointercancel',event=>settle(event,true));
      el.addEventListener('lostpointercapture',event=>{if(event.target===el)settle(event,true);});
      el.addEventListener('pointerleave',()=>clearTimeout(timer));
    });
    root.querySelectorAll('.conversation-actions').forEach(actions=>{
      actions.addEventListener('keydown',event=>{
        if(event.key!=='Escape'&&event.key!=='ArrowRight')return;
        const rowBtn=actions.parentElement?.querySelector('[data-open-chat]');
        if(!rowBtn)return;
        event.preventDefault();
        setConversationSwiped(rowBtn,false);
      });
    });
    root.querySelectorAll('[data-conv]').forEach(el=>el.onclick=async()=>{
      if(el.disabled)return;
      const r=roleById(el.dataset.role);if(!r)return;
      el.disabled=true;
      try{
        if(el.dataset.conv==='delete'){
          if(!await deps.ensureInteractionMetadata())return;
          const draft=deps.conversationDraft(r.id);
          confirmDialog('删除该聊天？','聊天记录将被删除，联系人仍保留在通讯录中。未领取的红包和转账会自动退回，款项记录保留在零钱明细里。',()=>act('conversation.delete',draft),'删除');
          return;
        }
        await act(`conversation.${el.dataset.conv}`,{roleId:r.id,...(el.dataset.conv==='pin'?{pinned:!r.pinned}:{}),...(el.dataset.conv==='hide'?{hidden:true}:{})});
        refresh();
      }catch(err){toast(err.message);}finally{el.disabled=false;}
    });
  }
  function renderMessageSelection(){
    const selected=(deps.state.messages||[]).filter(m=>deps.chatSelection.ids.has(m.id)),canForward=selected.length>0&&selected.every(m=>m.sender!=='system'&&m.status==='sent'&&['text','image','voice','forward'].includes(m.type));
    return `<footer class="message-selection-toolbar"><button data-action="forward-selected" ${canForward?'':'disabled'}>转发</button><span>已选择 ${selected.length} 条</span><button class="danger" data-action="delete-selected" ${selected.length?'':'disabled'}>删除</button></footer>`;
  }
  async function startMessageSelection(messageId){
    await afterOverlayBack();if(deps.route.name!=='chat')return;
    const input=deps.view.querySelector('#compose-text');if(input){deps.composeText=readComposerText(input);deps.composerSelection=readComposerSelection(input);deps.composerScroll.input=input.scrollTop;}
    const emoji=deps.view.querySelector('.emoji-scroll');if(emoji)deps.composerScroll.emoji=emoji.scrollTop;document.activeElement?.blur();
    deps.chatSelection={roleId:deps.route.arg,anchorId:messageId,ids:new Set([messageId])};history.pushState({...history.state,chatSelection:true},'');refresh();
  }
  function finishMessageSelection(fromHistory=false){
    deps.chatSelection=null;if(!fromHistory&&history.state?.chatSelection){beginOverlayBack();}refresh();
  }
  function toggleSelectedMessage(messageId){
    if(deps.state.messages.find(m=>m.id===messageId)?.sender==='system')return;
    const ids=deps.chatSelection.ids;if(ids.has(messageId))ids.delete(messageId);else{if(ids.size===100){toast('每次最多选择 100 条消息');return;}ids.add(messageId);}refresh();
  }
  function selectMessageRange(messageId){
    const messages=(deps.state.messages||[]).filter(m=>m.roleId===deps.chatSelection.roleId&&m.sender!=='system'),start=messages.findIndex(m=>m.id===deps.chatSelection.anchorId),end=messages.findIndex(m=>m.id===messageId);
    if(start<0||end<0)return;
    const ids=new Set([...deps.chatSelection.ids,...messages.slice(Math.min(start,end),Math.max(start,end)+1).map(m=>m.id)]);
    if(ids.size>100){toast('每次最多选择 100 条消息');return;}deps.chatSelection.ids=ids;refresh();
  }
  async function forwardMessages(ids,nested=false){
    if(ids.some(id=>deps.state.messages.find(m=>m.id===id)?.meta?.expired)){toast('图片或语音已过期，无法转发；保留的文字可以复制。');return;}
    await afterOverlayBack();
    const recipients=(deps.state.roles||[]).filter(r=>!r.permissions?.blocked).map(r=>`<label class="cell forward-recipient">${avatar(r,40)}<span class="cell-body cell-title">${esc(roleName(r))}</span><input type="radio" name="targetRoleId" value="${esc(r.id)}" required></label>`).join('');
    const open=nested?openNestedPage:openModal,requestId=crypto.randomUUID(),roleId=deps.state.messages.find(m=>m.id===ids[0])?.roleId;
    open('转发给朋友',`<p class="page-note">已选择 ${ids.length} 条消息，请选择接收的朋友并确认发送。</p><section class="section forward-mode"><label class="cell"><span class="cell-body">逐条转发</span><input type="radio" name="mode" value="individual" checked></label><label class="cell"><span class="cell-body">合并转发</span><input type="radio" name="mode" value="merged"></label></section><section class="section forward-recipients">${recipients||'<p class="page-note">暂无可接收转发的朋友</p>'}</section>`,async form=>{
      const {targetRoleId,mode}=formValues(form);await act('message.forward',{ids,roleId,targetRoleId,mode,requestId});if(!form.isConnected)return;
      closeModal();await afterOverlayBack();if(deps.chatSelection){finishMessageSelection();await afterOverlayBack();}refresh();toast('已转发');
    },'发送');
  }
  async function patChat(roleId,target,messageId) {
    const key=roleId+':'+target;if(patRequests.has(key))return;patRequests.add(key);
    try{
      if(deps.route.name==='chat'&&deps.route.arg===roleId){
        const row=[...deps.view.querySelectorAll('[data-message]')].find(el=>el.dataset.message===messageId);
        window.PipiViewStack?.patAvatar(row?.querySelector('[data-chat-avatar]'));
        if(!window.PipiNativeHost?.haptic('selection'))window.navigator?.vibrate?.(20);
      }
      await act('message.pat',{roleId,target,requestId:crypto.randomUUID()});
      if(deps.route.name==='chat'&&deps.route.arg===roleId)refresh();
    }finally{patRequests.delete(key);}
  }
  function readTextMessage(content) {
    openPage('文字消息',`<article class="message-reader" aria-label="放大阅读消息"><div>${richText(content)}</div></article>`);
    overlay.querySelector('.page-editor').classList.add('text-reader-page');
    overlay.querySelector('.message-reader').onclick=()=>closeModal();
  }
  function cancelAvatarTaps(){for(const tap of avatarTaps.values())clearTimeout(tap.timer);avatarTaps.clear();}
  function bindChat(root=deps.view) {
    bindChatThumbnails(root);
    window.PipiStickers?.bind(root);
    if(root===deps.view)syncReeditButtons();
    if(root===deps.view)bindComposer();
    for(const button of root.querySelectorAll('[data-failed-send]'))button.onclick=()=>deps.openFailedSend(button.dataset.failedSend);
    const older=root.querySelector('[data-chat-older]');if(older)older.onclick=showOlderChatMessages;
    const retry=root.querySelector('[data-chat-page-retry]');if(retry)retry.onclick=()=>{const task=deps.chatPageTask;if(task)requestChatPage(task.kind,task.roleId,task.messageId,task.reading);};
    const newer=root.querySelector('[data-chat-newer]');if(newer)newer.onclick=showNewerChatMessages;
    const latest=root.querySelector('[data-chat-latest]');if(latest)latest.onclick=showLatestChatMessages;
    const cancelReply=root.querySelector('[data-chat-cancel]');if(cancelReply)cancelReply.onclick=()=>cancelChatReply(cancelReply);
    for(const button of root.querySelectorAll('[data-message-speech]')){
      button.onclick=()=>{
        if(deps.speechSession?.id!==button.dataset.messageSpeech)return;
        if(deps.speechSession.phase==='ready')startSpeechAudio(deps.speechSession);
        else stopSpeech();
      };
    }
    if(root===deps.view&&deps.speechSession)paintSpeech(deps.speechSession.id);
    const chatList=root.querySelector('#chat-messages'),newMessageNotice=root.querySelector('.chat-new-messages');
    if(chatList&&newMessageNotice){
      observeChatReading(chatList);
      const pin=()=>{if(syncChatViewportHeight(chatList)===undefined)return;if(chatList.dataset.pinned==='true'&&!chatHistoryWindows.get(deps.route.arg)?.endId){chatList.scrollTop=chatList.scrollHeight;chatList._vp.top=chatList.scrollTop;}};
      if(typeof ResizeObserver==='function'){
        chatList.rowObserver=new ResizeObserver(pin);
        for(const row of chatList.children)chatList.rowObserver.observe(row);
        chatList.rowObserver.observe(chatList);
        const footer=deps.view.querySelector('.chat-composer');if(footer)chatList.rowObserver.observe(footer);
      }else{
        chatList.addEventListener('load',pin,true);
        if(typeof MutationObserver==='function'){chatList.rowMutations=new MutationObserver(pin);chatList.rowMutations.observe(chatList,{childList:true,subtree:true});}
      }
      paintNewChatNotice();
      chatList.addEventListener('scroll',()=>{
        if(chatList.isConnected&&chatList.clientHeight>=40&&chatList.dataset.scrollReady==='true'&&!chatList.closest('.view-stack-underlay, [aria-hidden="true"]')){
          if(!chatList._vp)resetChatViewportBaseline(chatList);
          if(Math.abs(chatList.clientHeight-chatList._vp.height)>1)syncChatViewportHeight(chatList);
          else{
            const vp=chatList._vp,reading=chatHistoryWindows.get(deps.route.arg),endId=reading?.endId;
            const movement=chatList.scrollTop-vp.top;
            if(endId||chatList.scrollTop<vp.top-2&&!chatNearBottom(chatList)){chatList.dataset.pinned='false';vp.kbShift=0;vp.quoteTargetId='';}
            else if(chatNearBottom(chatList))chatList.dataset.pinned='true';
            vp.top=chatList.scrollTop;
            // Continue in the direction the reader moved. Initial positioning
            // and keyboard changes reset the baseline without requesting pages.
            if(reading?.context&&movement&&!deps.chatPageTask&&sessionWritable()&&window.PipiStateSync?.client?.paging?.contextPages){
              const margin=Math.min(180,chatList.clientHeight/3);
              if(movement<0&&chatList.scrollTop<=margin&&chatList.querySelector('[data-chat-older]'))showOlderChatMessages();
              else if(movement>0&&chatList.scrollHeight-chatList.clientHeight-chatList.scrollTop<=margin&&chatList.querySelector('[data-chat-newer]'))showNewerChatMessages();
            }
          }
        }
        if(chatList.isConnected&&chatList.dataset.scrollReady==='true'&&newChatMessageIds.size&&!chatHistoryWindows.get(deps.route.arg)?.endId&&chatNearBottom(chatList)){
          newChatMessageIds.clear();
        }
        paintNewChatNotice();
        if(!chatList._readingFrame)chatList._readingFrame=requestAnimationFrame(()=>{chatList._readingFrame=0;if(chatList.isConnected)rememberChatReading(chatList);});
      },{passive:true});
      newMessageNotice.onclick=()=>{if(chatHistoryWindows.get(deps.route.arg)?.endId){showLatestChatMessages();return;}chatList.dataset.pinned='true';chatList.scrollTop=chatList.scrollHeight;resetChatViewportBaseline(chatList);chatScrolls.delete(deps.route.arg);newChatMessageIds.clear();paintNewChatNotice();};
    }
    root.querySelectorAll('[data-select-range]').forEach(el=>el.onclick=()=>selectMessageRange(el.dataset.selectRange));
    root.querySelectorAll('[data-reedit]').forEach(el=>el.onclick=()=>reeditMessage(el.dataset.reedit));
    root.querySelectorAll('[data-transcribe]').forEach(el=>el.onclick=()=>transcribeMessage(el.dataset.transcribe));
    root.querySelectorAll('[data-chat-avatar]').forEach(el=>{
      // A cached chat keeps its buttons on Back, but each visit has a new route.
      const roleId=deps.route.arg,target=el.dataset.chatAvatar,key=roleId+':'+target;
      let pendingTap=false,suppress=false,startX=0,startY=0,pressedAt=0;
      const pending=avatarTaps.get(key);if(pending?.route===deps.route)pending.element=el;
      const cancelTap=()=>{const tap=avatarTaps.get(key);if(tap)clearTimeout(tap.timer);avatarTaps.delete(key);};
      el.onpointerdown=event=>{if(event.button!==0||event.isPrimary===false)return;const tap=avatarTaps.get(key);pendingTap=!!tap&&tap.route===deps.route&&Date.now()<tap.until;cancelAvatarTaps();suppress=false;startX=event.clientX;startY=event.clientY;pressedAt=Date.now();};
      el.onpointermove=event=>{if(Math.abs(event.clientX-startX)>12||Math.abs(event.clientY-startY)>12){suppress=true;cancelTap();}};
      el.onpointerup=()=>{if(Date.now()-pressedAt>=500){suppress=true;pendingTap=false;cancelTap();}};
      el.onpointercancel=()=>{suppress=true;pendingTap=false;cancelTap();};
      el.oncontextmenu=event=>{event.preventDefault();suppress=true;pendingTap=false;cancelTap();};
      el.onclick=event=>{
        const origin=deps.route;
        event.preventDefault();if(suppress||origin.name!=='chat'||origin.arg!==roleId||deps.modalOpen||deps.chatSelection){pendingTap=false;return;}
        if(event.detail>2||patRequests.has(key)){cancelTap();return;}
        if(pendingTap){pendingTap=false;cancelTap();patChat(roleId,target,el.closest('[data-message]').dataset.message).catch(err=>toast(err.message));return;}
        cancelTap();const clickedPanel=deps.panel,tap={route:origin,element:el,until:Date.now()+280,timer:0};
        const navigate=()=>{if(avatarTaps.get(key)===tap)avatarTaps.delete(key);if(tap.element.isConnected&&deps.route===origin&&!deps.modalOpen&&!deps.chatSelection&&deps.panel===clickedPanel)showView(target==='self'?'profile':'role',target==='self'?undefined:roleId);};
        if(event.detail===0)navigate();else{tap.timer=setTimeout(navigate,280);avatarTaps.set(key,tap);}
      };
      el.ondblclick=event=>event.preventDefault();
    });
    root.querySelectorAll('[data-select-message]').forEach(el=>el.onclick=()=>toggleSelectedMessage(el.dataset.selectMessage));
    root.querySelectorAll('[data-quote-message]').forEach(el=>el.onclick=()=>{
      if(deps.chatSelection||!el.dataset.quoteMessage)return;
      jumpToMessage(deps.route.arg,el.dataset.quoteMessage);
    });
    root.querySelectorAll('[data-receipt-payment]').forEach(el=>el.onclick=()=>window.PipiFeatures.walletTransaction(el.dataset.receiptPayment,undefined,{fromChat:true}));
    // Message-area taps dismiss input, as in the native chat references above.
    // Cards, avatars and long-press targets keep their own click behaviour.
    const list=root.querySelector('#chat-messages');
    if(list){let startX=0,startY=0,moved=false;
      list.onpointerdown=event=>{startX=event.clientX;startY=event.clientY;moved=false;};
      list.onpointermove=event=>{if(Math.abs(event.clientX-startX)>12||Math.abs(event.clientY-startY)>12){moved=true;if(list._vp&&(event.pointerType==='touch'||event.buttons)){list._vp.kbShift=0;list._vp.quoteTargetId='';}}};
      list.onpointercancel=()=>{moved=true;};
      list.onclick=event=>{
        if(moved){moved=false;return;}
        if(event.target.closest('button,a,input,textarea,select,[contenteditable],[data-bubble],[data-message-menu],[data-retry],[data-speak],[data-play],[data-nav]'))return;
        if(deps.panel==='more'||deps.panel==='emoji')changeComposerMode('');else if(document.activeElement?.closest('.chat-composer'))document.activeElement.blur();
      };
    }
    root.querySelectorAll('[data-bubble]').forEach(el=>{
      let timer, pointerId=null, suppress=false, startX=0,startY=0;
      const openPressMenu=()=>{
        if(deps.chatSelection||deps.modalOpen&&!overlay.lastElementChild?.sheetExit)return;
        suppress=true;if(!window.PipiNativeHost?.haptic('long-press'))globalThis.navigator?.vibrate?.(12);messageMenu(el.dataset.bubble,el);
      };
      el.oncontextmenu=event=>{event.preventDefault();clearTimeout(timer);openPressMenu();};
      el.onpointerdown=event=>{if(event.button!==0||event.isPrimary===false)return;clearTimeout(timer);pointerId=event.pointerId;startX=event.clientX;startY=event.clientY;suppress=false;if(!deps.chatSelection&&!event.target.closest('.message-link'))timer=pressTimer(()=>{if(pointerId===event.pointerId)openPressMenu();},500);};
      el.onpointermove=event=>{if(event.pointerId!==pointerId)return;if(Math.abs(event.clientX-startX)>12||Math.abs(event.clientY-startY)>12){suppress=true;clearTimeout(timer);}};
      el.onpointerup=event=>{if(event.pointerId!==pointerId)return;clearTimeout(timer);pointerId=null;};el.onpointercancel=event=>{if(event.pointerId!==pointerId)return;suppress=true;clearTimeout(timer);pointerId=null;};el.onpointerleave=event=>{if(event.pointerId===pointerId)clearTimeout(timer);};
      el.onclick=()=>{if(suppress){suppress=false;return;}if(deps.chatSelection){if(deps.state.messages.find(x=>x.id===el.dataset.bubble)?.sender!=='system')toggleSelectedMessage(el.dataset.bubble);return;}const m=deps.state.messages.find(x=>x.id===el.dataset.bubble);if(!m)return;const expiredLabel=kind=>m.meta?.expired?.reason==='tooLarge'?'原文件超过 8 MB，仅保存在原设备':m.meta?.expired?.reason?'原文件不可用':kind;if(m.type==='voice'){if(m.meta?.expired){toast(expiredLabel('语音已过期'));return;}playAudio(m.meta?.audio,m.id);return;}if(['transfer','redpacket'].includes(m.type)){if(m.meta?.transactionId)window.PipiFeatures?.walletTransaction?.(m.meta.transactionId, undefined, { fromChat: true });else toast('未找到这笔交易的详情');return;}if(m.type==='forward'){openForwardDetails(m);return;}if(el.classList.contains('sticker-bubble'))return;if(el.classList.contains('image-bubble')){if(m.meta?.expired){toast(expiredLabel('图片已过期'));return;}const src=m.type==='image'?m.content:m.meta?.image;if(safeImage(src)){const images=deps.state.messages.filter(message=>message.roleId===m.roleId&&!(message.type==='image'&&message.meta?.stickerId)).map(message=>({id:message.id,src:message.type==='image'?message.content:message.meta?.image})).filter(item=>safeImage(item.src));lightbox(src,'聊天图片',{images:images.map(item=>item.src),messageIds:images.map(item=>item.id),index:images.findIndex(item=>item.id===m.id)});}}};
      el.ondblclick=event=>{const m=deps.state.messages.find(x=>x.id===el.dataset.bubble);if(!m)return;if(suppress||deps.modalOpen||deps.chatSelection||event.target.closest('.message-link')||m.sender==='system'||m.type!=='text'||el.classList.contains('image-bubble'))return;event.preventDefault();readTextMessage(m.content);};
      el.onkeydown=event=>{if(event.target.closest('.message-link'))return;if(deps.chatSelection){if(['Enter',' '].includes(event.key)){event.preventDefault();toggleSelectedMessage(el.dataset.bubble);}else if(event.key==='ContextMenu'||(event.shiftKey&&event.key==='F10'))event.preventDefault();return;}if((event.key==='Enter'||event.key===' ')&&(el.classList.contains('payment-card')||deps.state.messages.find(m=>m.id===el.dataset.bubble)?.type==='voice')){event.preventDefault();el.click();return;}if(event.key==='Enter'||event.key===' '||event.key==='ContextMenu'||(event.shiftKey&&event.key==='F10')){event.preventDefault();messageMenu(el.dataset.bubble,el);}};
    });
    root.querySelectorAll('[data-message-menu]').forEach(el=>el.onclick=()=>messageMenu(el.dataset.messageMenu));
    root.querySelectorAll('[data-retry]').forEach(el=>el.onclick=()=>{
      if(typeof confirmRetry!=='function'){
        console.error('重试确认功能未加载，已取消重试。');
        return;
      }
      return confirmRetry(el.dataset.retry);
    });
    root.querySelectorAll('[data-expired-send]').forEach(el=>el.onclick=()=>{
      const message=deps.state.messages?.find(m=>m.id===el.dataset.expiredSend);
      if(message?.meta?.expired)confirmRetry(message.id);
    });
    root.querySelectorAll('[data-speak]').forEach(el=>el.onclick=()=>speakMessage(el.dataset.speak));
    root.querySelectorAll('[data-play]').forEach(el=>el.onclick=()=>playAudio(deps.state.messages.find(m=>m.id===el.dataset.play)?.meta?.audio,el.dataset.play));
  }
  function explainExpiredSend(message){
    toast(message.meta.expired.kind==='image'?'图片已过期，请重新选图发送。'+(message.type==='text'?'原文可长按复制。':''):'语音已过期，请重新录制。');
  }
  function retryableReply(m){
    return m.sender==='user'&&(m.status==='error'||m.status==='sent'&&m.replyStopped===true);
  }
  function confirmRetry(id){
    const opened=deps.route,epoch=deps.authEpoch,version=deps.chatEpoch;
    const current=()=>deps.authEpoch===epoch&&deps.chatEpoch===version&&deps.route===opened&&
      deps.state?.messages?.find(m=>m.id===id&&m.roleId===opened.arg&&retryableReply(m));
    const original=current();if(!original||typeof actionSheet!=='function')return;
    const failureId=original.failureId||id;
    const unchanged=()=>{const m=current();return !!m&&(m.failureId||id)===failureId;};
    const retry=()=>{
      if(!unchanged())return;
      if(original.meta?.expired)return explainExpiredSend(original);
      return deps.withChatModel(unchanged,()=>retryMessage(id));
    };
    function edit(){
      if(!unchanged())return;
      const voice=original.type==='voice',image=original.type==='image'||original.meta?.image||original.meta?.expired?.kind==='image';
      const value=voice?original.meta?.transcript||original.content:original.type==='text'?original.content:'';
      const option=(field,label,checked)=>`<label class="form-field check-row"><span class="field-label">${label}</span><input type="checkbox" name="${field}" ${checked?'checked':''}></label>`;
      openModal('编辑消息',`<div class="failed-send-editor"><label class="form-field"><span class="field-label">${voice?'编辑后将发送文字':'消息内容'}</span>
        <textarea name="content" maxlength="16000" rows="5">${esc(value)}</textarea></label>
        ${image&&!original.meta?.expired?option('keepMedia','保留原图',true):''}
        ${original.meta?.quote?.messageId?option('keepQuote','保留引用',true):''}</div>`,async form=>{
        if(!unchanged())throw Error('消息状态已变化，请返回聊天查看。');
        const fields=new FormData(form),text=String(fields.get('content')||'').trim(),keepMedia=fields.has('keepMedia'),keepQuote=fields.has('keepQuote');
        if(!text&&!keepMedia)throw Error('请填写消息或保留图片');
        if(!sessionWritable()||!version)throw Error('请联网并核对聊天后再发送。');
        if(!voice&&value===text&&!!image===keepMedia&&!!original.meta?.quote===keepQuote){closeModal(false);return retry();}
        return deps.withChatModel(()=>unchanged()&&form.isConnected,async()=>{
          const accepted=await deps.submitOutgoing({roleId:original.roleId,editId:id,failureId,keepMedia,keepQuote,text,requestId:crypto.randomUUID()});
          if(accepted&&form.isConnected)closeModal(false);
        },true);
      },'发送');
    }
    actionSheet(original.replyStopped?'已停止回复，消息已保留':'消息已送达，回复失败'+(original.error?' · '+original.error:''),[
      {label:'重试回复',run:retry},
      ...(['text','image','voice'].includes(original.type)?[{label:'编辑',run:edit}]:[]),
      {label:'删除',danger:true,run:()=>confirmDialog('删除这条消息？','删除后将从聊天记录中移除。',async active=>{
        if(active()&&unchanged())await act('message.delete',{id,roleId:original.roleId,expectedFailureId:failureId});
      },'删除')}
    ]);
  }
  function measureSafeInsets(shell){const probe=document.createElement('span');probe.style.cssText='position:absolute;visibility:hidden;pointer-events:none;box-sizing:content-box;width:0;height:0;padding:var(--safe-top,0px) var(--safe-right,0px) var(--safe-bottom,0px) var(--safe-left,0px)';shell.append(probe);const style=getComputedStyle(probe),insets={top:parseFloat(style.paddingTop)||0,right:parseFloat(style.paddingRight)||0,bottom:parseFloat(style.paddingBottom)||0,left:parseFloat(style.paddingLeft)||0};probe.remove();return insets;}
  // Original line drawings for the message menu .
  const bubbleMenuIcons={'添加到表情':'<circle cx="12" cy="12" r="8"/><path d="M8 14a4 4 0 0 0 8 0M9 9h.01M15 9h.01"/>','复制': '<path d="M8.500 8.500h10v11h-10z"/><path d="M15.500 8.500v-4h-10v11h3"/>', '转发': '<path d="M13.500 5.500 20 11l-6.500 5.500v-3.300c-4.500-.200-7.500 1.300-9.500 4.300.600-5.200 3.800-8.300 9.500-8.700Z"/>', '收藏': '<path d="m12 3.500 7.500 4.300v8.400L12 20.500l-7.500-4.300V7.800Z"/><path d="M4.500 7.800 12 12l7.500-4.200M12 12v8.500"/>', '删除': '<path d="M5 7.500h14M9.500 7.500V5h5v2.500M6.500 7.500l.800 12h9.400l.800-12M10 10.500v6M14 10.500v6"/>', '多选': '<path d="M9.500 7h10M9.500 12h10M9.500 17h10"/><path d="m4 6.800 1.200 1.200 2-2.300M4 11.800 5.200 13l2-2.300M4 16.800 5.200 18l2-2.300"/>', '引用': '<path d="M5 12.500c0-3.300 1.500-5.500 4.500-6.500M5 12.500h4.500V17H5ZM13.500 12.500c0-3.300 1.500-5.500 4.500-6.500M13.500 12.500H18V17h-4.500Z"/>', '撤回': '<path d="M9 5.500 4.500 10 9 14.500"/><path d="M4.500 10h9a5.500 5.500 0 0 1 0 11h-5"/>', '朗读': '<path d="M4.500 9.500h3.500l4.500-4v13l-4.500-4H4.500Z"/><path d="M15.500 9a4.500 4.500 0 0 1 0 6M17.800 6.500a8 8 0 0 1 0 11"/>', '播放语音': '<path d="M4.500 9.500h3.500l4.500-4v13l-4.500-4H4.500Z"/><path d="M15.500 9a4.500 4.500 0 0 1 0 6M17.800 6.500a8 8 0 0 1 0 11"/>', '停止播放':'<rect x="6" y="6" width="12" height="12" rx="2"/>', '转文字':'<path d="M3 5.5h12v10H9l-3.5 3v-3H3zM15 9h6v11h-8v-3m.5-4.5h6m-3-1v1m-1.8.5c.3 2 1.7 3.6 4 4.5m-1-4.5c0 1.8-1.6 3.6-3.6 4.5"/>', '重试回复': '<path d="M19 12a7 7 0 1 1-2.200-5.100"/><path d="M19.500 4.500v4h-4"/>'};
  function messageMenu(id,anchor) {
    const m=deps.state.messages?.find(x=>x.id===id);if(!m)return;
    const ordinary=m.sender!=='system',actions=[];
    if(ordinary&&['text','image','voice','forward'].includes(m.type))actions.push({label:'引用',icon:icons.quote,run:()=>{const list=deps.view.querySelector('#chat-messages');if(list){if(!list._vp)resetChatViewportBaseline(list);if(list._vp)list._vp.quoteTargetId=id;}deps.quoteId=id;deps.panel='';updateComposer();deps.view.querySelector('#compose-text')?.focus();}});
    if(ordinary&&m.type==='text')actions.push({label:'复制',icon:icons.copy,needsGesture:true,run:()=>copyText(m.content)});
    if(ordinary&&m.status==='sent'&&['text','image','voice','forward'].includes(m.type))actions.push({label:'转发',run:()=>forwardMessages([id])});
    if(ordinary&&['text','image','voice'].includes(m.type))actions.push({label:'收藏',icon:icons.messageFavorites,run:async()=>{if(deps.state.messages.find(item=>item.id===id)?.meta?.expired){toast('图片或语音已过期，无法收藏；保留的文字可以复制。');return;}await act('message.favorite',{id,roleId:m.roleId});toast('已加入收藏');}});
    if(m.type==='image'&&m.meta?.stickerId&&safeImage(m.content))actions.push({label:'添加到表情',run:async()=>{await act('sticker.add',{image:m.content});toast('已添加到表情');}});
    if(ordinary)actions.push({label:'多选',run:()=>startMessageSelection(id)});
    if(m.type==='voice'){
      if(m.meta?.audio){
        if(deps.speechSession?.voice&&deps.speechSession.id===id){
          actions.push({label:'停止播放',run:()=>{if(deps.speechSession?.id===id)stopSpeech();}});
        }else actions.push({label:'播放语音',needsGesture:true,run:()=>playAudio(m.meta.audio,id)});
      }
      const expanded=Boolean(transcriptViews.get(id)?.expanded);
      actions.push({label:expanded?'收起文字':'转文字',iconName:'转文字',run:()=>transcribeMessage(id,!expanded)});
    }
    if(m.type==='text'&&m.sender==='assistant'&&m.status!=='demo')actions.push({label:'朗读',icon:icons.voice,run:()=>speakMessage(id)});
    if(retryableReply(m)&&!m.meta?.expired)actions.push({label:'重试回复',icon:icons.send,run:()=>confirmRetry(id)});
    if(Date.now()-Number(m.createdAt)<=120000&&((m.sender==='user'&&(m.status==='sent'||m.status==='pending'&&window.PipiEngine?.isWaiting?.(m.roleId,id))&&['text','image','voice','forward'].includes(m.type))||(m.meta?.kind==='pat'&&m.meta.author==='me')))actions.push({label:'撤回',run:()=>confirmDialog('撤回这条消息？',['voice','image'].includes(m.type)?'语音与图片撤回后无法重新编辑。':'',()=>act('message.recall',{id,roleId:m.roleId}),'撤回',{destructive:false})});
    actions.push({label:'删除',icon:icons.trash,danger:true,run:()=>confirmDialog('删除这条消息？',['redpacket','transfer'].includes(m.type)?'记录删除后无法恢复。未领取的红包和转账仍可在零钱明细中处理。':'删除后无法恢复。',()=>act('message.delete',retryableReply(m)?{id,roleId:m.roleId,expectedFailureId:m.failureId||id}:{id,roleId:m.roleId}),'删除')});
    const menuOrder=['播放语音','停止播放','转文字','收起文字','复制','转发','收藏','添加到表情','多选','引用','撤回','朗读','重试回复','删除'];actions.sort((x,y)=>menuOrder.indexOf(x.label)-menuOrder.indexOf(y.label));
    const target=anchor||[...deps.view.querySelectorAll('[data-bubble]')].find(el=>el.dataset.bubble===id);if(!target||!actions.length)return;
    overlay.lastElementChild?.sheetExit?.finish();
    deps.modalReturnFocus=target;deps.modalOpen=true;trackModalHistory();const shellElement=document.querySelector('.phone-shell'),list=target.closest('#chat-messages');
    overlay.innerHTML=`<div class="menu-dismiss" data-close></div><div class="bubble-menu" role="menu" aria-label="消息操作">${actions.map((a,i)=>`<button role="menuitem" class="${a.danger?'danger':''}" data-bubble-action="${i}"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${bubbleMenuIcons[a.iconName||a.label]||''}</svg><span>${esc(a.label)}</span></button>`).join('')}</div>`;
    const menu=overlay.querySelector('.bubble-menu'),columns=actions.length===7?4:Math.min(actions.length,5);
    menu.dataset.count=String(actions.length);
    menu.style.setProperty('--menu-columns',columns);if(deps.pressActive)holdMenuUntilRelease();
    let positionFrame=0,resizeObserver,lifecycleObserver;
    const cleanup=()=>{
      window.removeEventListener('resize',schedulePosition);window.visualViewport?.removeEventListener('resize',schedulePosition);window.visualViewport?.removeEventListener('scroll',schedulePosition);list?.removeEventListener('scroll',schedulePosition);
      resizeObserver?.disconnect();lifecycleObserver?.disconnect();if(positionFrame)cancelAnimationFrame(positionFrame);positionFrame=0;
    };
    const position=()=>{
      if(!menu.isConnected){cleanup();return false;}
      const rect=target.getBoundingClientRect(),shell=shellElement.getBoundingClientRect(),visible=list?.getBoundingClientRect()||shell;
      if(!target.isConnected||rect.bottom<=visible.top||rect.top>=(visible.bottom??visible.top+visible.height)){cleanup();closeModal();return false;}
      const insets=measureSafeInsets(shellElement),width=Math.min(columns*60+16,shell.width-insets.left-insets.right-24);
      menu.style.width=Math.max(1,width)+'px';menu.style.left=Math.max(insets.left+12,Math.min(shell.width-insets.right-width-12,rect.left-shell.left+rect.width/2-width/2))+'px';
      menu.style.setProperty('--bubble-tip',Math.max(12,Math.min(width-12,rect.left-shell.left+rect.width/2-parseFloat(menu.style.left)))+'px');
      const minTop=Math.max(insets.top,visible.top-shell.top)+8,maxBottom=Math.min(shell.height-insets.bottom,visible.bottom-shell.top)-8;
      menu.style.maxHeight=Math.max(44,maxBottom-minTop)+'px';menu.style.overflowY='visible';
      if(menu.scrollHeight>menu.clientHeight)menu.style.overflowY='auto';const h=menu.getBoundingClientRect().height,maxTop=maxBottom-h,above=rect.top-shell.top-h-12,below=above<minTop,requested=below?rect.bottom-shell.top+12:above,top=Math.max(minTop,Math.min(maxTop,requested));menu.dataset.placement=below?'below':'above';menu.dataset.tip=Math.abs(top-requested)>1?'hidden':'visible';menu.style.top=top+'px';
      return true;
    };
    const schedulePosition=()=>{if(!positionFrame)positionFrame=requestAnimationFrame(()=>{positionFrame=0;position();});};
    if(!position())return;
    window.addEventListener('resize',schedulePosition);window.visualViewport?.addEventListener('resize',schedulePosition);window.visualViewport?.addEventListener('scroll',schedulePosition);list?.addEventListener('scroll',schedulePosition,{passive:true});
    if(typeof ResizeObserver==='function'){resizeObserver=new ResizeObserver(position);resizeObserver.observe(shellElement);resizeObserver.observe(target);}
    if(typeof MutationObserver==='function'){lifecycleObserver=new MutationObserver(()=>{if(!menu.isConnected)cleanup();});lifecycleObserver.observe(overlay,{childList:true});}
    overlay.querySelector('[data-close]').onclick=closeModal;
    overlay.querySelectorAll('[data-bubble-action]').forEach(el=>el.onclick=async()=>{
      const action=actions[Number(el.dataset.bubbleAction)];
      closeModal();
      if(!action.needsGesture)await afterOverlayBack();
      try{await action.run();}catch(err){toast(err.message);}
    });
    menu.querySelector('button')?.focus({preventScroll:true});
  }
  function reeditMessage(id){
    const message=deps.state.messages.find(m=>m.id===id);if(!canReeditMessage(message)){syncReeditButtons();return;}
    const restore=()=>{rememberComposerEdit();deps.composeText=message.meta.recalledText;deps.composerSelection={start:deps.composeText.length,end:deps.composeText.length};deps.panel='';syncComposerDraft();deps.view.querySelector('#compose-text')?.focus();};
    if(deps.composeText.trim())confirmDialog('替换当前草稿？','把撤回的文字放回输入框，之后可修改再发送。',restore,'替换',{destructive:false});else restore();
  }
  function forwardEntries(originId,path,fallback){
    let message=deps.state.messages.find(item=>item.id===originId);for(const index of path)message=message?.meta?.entries?.[index];return message?.meta?.entries||fallback;
  }
  function renderForwardEntries(entries){
    return entries.map((entry,index)=>{
      const expired=entry.meta?.expired,src=entry.type==='image'?entry.content:entry.meta?.image;
      const image=expired?.kind==='image'?`<button type="button" class="forward-entry-image" data-forward-image="${index}">${renderExpiredImage(entry.meta.thumb)}</button>`:safeImage(src)?`<button type="button" class="forward-entry-image" data-forward-image="${index}"><img src="${esc(src)}" alt="转发的图片"></button>`:'';
      const body=entry.type==='voice'?`<button type="button" class="forward-entry-voice" data-forward-voice="${index}">${expired?'语音已过期':icons.voiceWave} ${Math.max(1,Math.round((entry.meta?.durationMs||1000)/1000))}″</button>${entry.meta?.transcript?`<p>${esc(entry.meta.transcript)}</p>${entry.meta.transcriptSource==='demo'?'<small class="transcript-demo">演示预设文字，非真实识别结果</small>':''}`:''}`:entry.type==='forward'?`<button type="button" class="forward-entry-nested" data-forward-nested="${index}">聊天记录 · ${entry.meta?.entries?.length||0} 条 ${icons.chevron}</button>`:entry.type==='image'?image:`<p>${richText(entry.content)}</p>${image}${expired?.kind==='voice'?'<p class="expired-voice-note">语音已过期</p>':''}`;
      return `<article class="forward-entry"><div class="forward-entry-author">${esc(entry.senderName)}</div>${body}${entry.meta?.quote?renderMessageQuote({...entry.meta.quote,messageId:''},{}):''}</article>`;
    }).join('');
  }
  function bindForwardDetails(root,getEntries,originId,path){
    root.querySelectorAll('[data-forward-image]').forEach(el=>el.onclick=()=>{const entries=getEntries(),selectedIndex=Number(el.dataset.forwardImage),entry=entries[selectedIndex];if(entry.meta?.expired){toast('图片已过期');return;}const images=entries.map((item,entryIndex)=>({entryIndex,src:item.type==='image'?item.content:item.meta?.image})).filter(item=>safeImage(item.src)),src=entry.type==='image'?entry.content:entry.meta.image;lightbox(src,'转发的图片',{images:images.map(item=>item.src),index:images.findIndex(item=>item.entryIndex===selectedIndex),getMedia:index=>getEntries()[images[index].entryIndex]});});
    root.querySelectorAll('[data-forward-voice]').forEach(el=>el.onclick=()=>{const entry=getEntries()[Number(el.dataset.forwardVoice)];if(entry.meta?.expired){toast('语音已过期');return;}playAudio(entry.meta?.audio,undefined,()=>getEntries()[Number(el.dataset.forwardVoice)]);});
    root.querySelectorAll('[data-forward-nested]').forEach(el=>el.onclick=()=>{const index=Number(el.dataset.forwardNested);openForwardDetails(getEntries()[index],originId,[...path,index]);});
  }
  function openForwardDetails(message,originId=message.id,path=[]){
    const getEntries=()=>forwardEntries(originId,path,message.meta?.entries||[]),entries=getEntries();
    openNestedPage('聊天记录',`<div class="forward-detail">${renderForwardEntries(entries)}</div>`,null);
    const root=overlay.querySelector(':scope > .page-editor .forward-detail');bindForwardDetails(root,getEntries,originId,path);
    let previous=JSON.stringify(entries);forwardDetails.set(root,()=>{const next=getEntries(),encoded=JSON.stringify(next);if(encoded===previous)return;previous=encoded;const body=root.closest('.modal-body'),top=body.scrollTop;root.innerHTML=renderForwardEntries(next);bindForwardDetails(root,getEntries,originId,path);body.scrollTop=top;});
  }
  return {
    emojiSprite, compiledEmoji, richText, linkedMessageText, bindHistorySearch,
    renderGlobalSearch, renderChatSearch, canReeditMessage, syncReeditButtons, shiftPagedWindow,
    requestChatPage, jumpToMessage, chatPageNeedsLoad, activateChatPages, renderExpiredImage,
    renderMessageQuote, topMenu, bindConversations, renderMessageSelection, finishMessageSelection,
    forwardMessages, patChat, cancelAvatarTaps, bindChat
  };
  };
})();
