// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
(()=>{
  // Index only readable text. Quote text never supplies an independent hit.
  function searchable(message){
    const {type,content,meta={}}=message;
    if(meta.kind==='recalled'||meta.unavailable)return '';
    const fields=[type==='image'?'[图片]':meta.transcript||content,meta.caption];
    if(type==='transfer'||type==='redpacket')fields.push(meta.note);
    if(type==='forward')for(const child of meta.entries||[])fields.push(searchable(child));
    return fields.filter(Boolean).join('\n');
  }
  if(typeof module==='object')module.exports=searchable;
  else window.PipiChatText=searchable;
})();
