// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
(() => {
  let enabled=false,warnedDay='',storageWarning=false;
  const key='pipi.message-limit.warning-day';
  // Older servers may still advertise an explicit history limit.
  function configure(limit,low=false){enabled=limit===50000;storageWarning=low===true;}
  function storage(low){storageWarning=low===true;}
  function check(state){
    if(!storageWarning&&!enabled)return;
    const paging=window.PipiStateSync?.client?.paging,count=paging?paging.totalCount():state.messages.length;
    if(!storageWarning&&(count==null||count<45000))return;
    const timeZone=state.settings.timezone||Intl.DateTimeFormat().resolvedOptions().timeZone,day=new Intl.DateTimeFormat('en-CA',{timeZone,year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date());
    const marker=storageWarning?'pipi.storage-low.warning-day':key;
    let seen='';try{seen=localStorage.getItem(marker)||'';}catch{}
    if(warnedDay===day||seen===day)return;warnedDay=day;try{localStorage.setItem(marker,day);}catch{}
    window.Pipi.toast(storageWarning?'存储空间快满了，请在「设置 → 存储空间」查看剩余空间。':`消息快到上限了（${count}/50000），可以清空一些不需要的聊天记录`);
  }
  window.PipiMessageLimit={configure,check,storage};
})();
