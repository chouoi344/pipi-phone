// SPDX-License-Identifier: AGPL-3.0-only
(() => {
  'use strict';
  let loopback=false,features=[], active=null, timer=0;
  function reset() {
    clearTimeout(timer);
    active?.controller?.abort();
    active=null;
  }
  function configure(status) {
    reset();
    loopback=status.localMode===true&&status.authenticated!==false;
    features=status.clientProtocol?.features||[];
  }
  function searchPath({roleId,term,type,date}) {
    const params=new URLSearchParams();
    params.set('limit','50');
    if(!roleId){params.set('query',term);params.set('group','role');return '/api/messages/global-search?'+params;}
    params.set('roleId',roleId);
    if(term)params.set('q',term);
    if(type!=='all')params.set('type',type);
    if(date){
      const from=new Date(date+'T00:00:00'),to=new Date(from);
      to.setDate(to.getDate()+1);
      params.set('from',String(from.getTime()));params.set('to',String(to.getTime()));
    }
    return '/api/messages/search?'+params;
  }
  function bind(options) {
    const {roleId,area,local,render,jump}=options, path=searchPath(options);
    const supported=features.includes(roleId?'messages-v1':'messages-global-search-v1');
    const remote=supported&&(loopback||navigator.onLine!==false), key=path+'|'+remote;
    if(active?.key!==key){
      reset();
      active={key,path,items:[],cursor:null,loaded:false,loading:remote,error:'',controller:null};
    }
    const current=active;
    if(remote&&current.loading&&!current.request)timer=setTimeout(()=>load(current),160);
    current.paint=()=>{
      if(!area.isConnected)return;
      const useLocal=!remote||(!current.loaded&&Boolean(current.error));
      const messages=useLocal?local():current.items;
      const scope=useLocal&&(!supported||navigator.onLine===false||current.error)?'<p class="search-empty">仅搜索已加载的聊天记录</p>':'';
      const retry=current.error?'<button type="button" class="search-result" data-history-retry>重新搜索</button>':'';
      const progress=current.loading?'<p class="search-empty" role="status">正在查找…</p>':'';
      const more=current.cursor&&!current.loading&&!current.error?'<button type="button" class="search-result" data-history-more>'+(options.openGroup&&current.roleCounts?'查看更多好友':'查看更多结果')+'</button>':'';
      area.innerHTML=scope+render(messages,Boolean(current.loading),{total:useLocal?undefined:current.total,roleCounts:useLocal?undefined:current.roleCounts,complete:useLocal||current.loaded&&!current.cursor})+progress+retry+more;
      if(current.error){const notice=document.createElement('p');notice.className='search-empty';notice.textContent=current.error;area.insertBefore(notice,area.querySelector('[data-history-retry]'));}
      options.afterPaint?.();
    };
    current.options=options;
    current.request=options.request;
    current.roleId=roleId;
    area.onclick=event=>{
      const row=event.target.closest('button');
      if(!row||!area.contains(row))return;
      if(row.hasAttribute('data-history-more')||row.hasAttribute('data-history-retry')){
        // Back can restore a previously rendered results page with its own cursor.
        if(active!==current&&area.closest?.('#view')){reset();active=current;}
        void load(current);return;
      }
      if(options.openGroup&&row.hasAttribute('data-search-group')){options.openGroup(row.dataset.searchRole);return;}
      const id=row.dataset.globalMessage||row.dataset.searchMessage;
      if(id)jump(row.dataset.searchRole||roleId,id);
    };
    current.paint();
  }
  async function load(current) {
    if(active!==current||current.controller)return;
    const controller=new AbortController();
    current.controller=controller;current.loading=true;current.error='';current.paint();
    try {
      // Older servers paginate raw messages. Deduplicate and allow at most
      // one extra probe, even for thousands of consecutive duplicate hits.
      const seen=new Set(current.items.map(m=>m.roleId)),initial=seen.size;
      for(let attempt=0;attempt<2;attempt++){
        const cursor=current.cursor;
        const result=await current.request(current.path+
          (cursor?'&beforeId='+encodeURIComponent(cursor):''),controller.signal);
        if(active!==current)return;
        if(!current.loaded)current.total=result.total;
        if(result.roleCounts)current.roleCounts={...current.roleCounts,...result.roleCounts};
        current.cursor=result.hasMore&&result.nextBeforeId!==cursor?result.nextBeforeId:null;
        current.loaded=true;
        if(current.roleId){current.items.unshift(...result.messages);break;}
        if(!current.options.openGroup||!current.roleCounts){current.items.push(...result.messages);break;}
        for(const m of result.messages)if(!seen.has(m.roleId)){seen.add(m.roleId);current.items.push(m);}
        if(result.grouped)break;
        if(Object.keys(current.roleCounts).every(id=>seen.has(id)))current.cursor=null;
        if(!current.cursor||seen.size!==initial)break;
      }
    } catch(error) {
      if(active!==current||error.stale||controller.signal.aborted)return;
      current.error=error.message;
    } finally {
      if(active===current){current.controller=null;current.loading=false;current.paint();}
    }
  }
  function connectionChanged() {
    if(active?.options.area.isConnected)bind(active.options);
  }
  window.addEventListener('online',connectionChanged);
  window.addEventListener('offline',connectionChanged);
  window.PipiHistorySearch={bind,reset,configure};
})();
