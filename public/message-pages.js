// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
(()=>{
  function create({pageSize=80,budget=8000}={}){
    const recentLimit=300;
    const roles=new Map();
    let active=null,clock=0;
    function role(id){
      if(!roles.has(id))roles.set(id,{rows:[],head:null,loaded:false,hasMore:false,detached:false,visited:0,recent:[],recentMore:false,recentLoaded:false});
      return roles.get(id);
    }
    function clear(){roles.clear();}
    function heads(messages){
      clear();
      for(const message of messages)role(message.roleId).head=message;
    }
    function valid(page,id){
      if(page.schema!==1||page.roleId!==id||!Array.isArray(page.messages)||page.messages.some(m=>m.roleId!==id||typeof m.id!=='string'))throw Error('服务器返回的聊天记录无效');
      return page;
    }
    function read(fetch,id,anchor='',limit=pageSize,edge='beforeId'){
      limit=Math.min(100,limit);
      const url='/api/messages?roleId='+encodeURIComponent(id)+'&limit='+limit+(anchor?'&'+edge+'='+encodeURIComponent(anchor):'');
      return fetch(url).then(page=>{
        valid(page,id);
        if(typeof page.hasMore!=='boolean'||page.hasMore&&!page.messages.length&&edge==='beforeId')throw Error('服务器返回的聊天分页无效');
        if(edge!=='beforeId'&&(typeof page.hasNewer!=='boolean'||page.hasNewer&&!page.messages.length||
          page.messages.some(m=>m.id===anchor)!==(edge==='aroundId')))throw Error('服务器返回的聊天定位无效');
        return page;
      });
    }
    function retainRecent(r,rows,hasMore){
      const incoming=new Set(rows.map(row=>row.id)),overlap=r.recent.some(row=>incoming.has(row.id));
      const joined=overlap?r.recent.filter(row=>!incoming.has(row.id)).concat(rows):rows;
      const coversStart=overlap&&incoming.has(r.recent[0].id);
      r.recent=joined.slice(-recentLimit);r.recentMore=joined.length>recentLimit||(overlap&&!coversStart?r.recentMore:hasMore);
    }
    function latest(id,page,retain=false){
      const r=role(id),incoming=new Set(page.messages.map(row=>row.id)),overlap=retain&&r.rows.some(row=>incoming.has(row.id));
      r.rows=overlap?r.rows.filter(row=>!incoming.has(row.id)).concat(page.messages):page.messages;
      r.head=page.messages[page.messages.length-1]||null;
      r.loaded=true;r.hasMore=overlap?r.hasMore:page.hasMore;r.detached=false;r.visited=++clock;
      r.recentLoaded=true;
      retainRecent(r,r.rows,r.hasMore);
    }
    function prepend(id,page){
      const r=role(id),ids=new Set(r.rows.map(m=>m.id));
      r.rows=page.messages.filter(m=>!ids.has(m.id)).concat(r.rows);r.hasMore=page.hasMore;r.visited=++clock;
      if(!r.detached)retainRecent(r,r.rows,r.hasMore);
    }
    function around(id,page,target){
      if(page.hasNewer===false)return latest(id,page);
      const r=role(id);r.rows=target?page.messages.concat(target):page.messages;r.loaded=true;r.hasMore=page.hasMore;
      r.detached=r.head?.id!==r.rows[r.rows.length-1]?.id;r.visited=++clock;
    }
    function newer(id,page){
      const r=role(id),rows=r.rows.concat(page.messages);
      if(!page.hasNewer)return latest(id,{messages:rows,hasMore:r.hasMore});
      r.rows=rows;r.visited=++clock;
    }
    function followLatest(id){
      const r=roles.get(id);
      if(!r||r.loaded&&!r.detached)return false;
      // Never join a search result to the tail across a gap. An unopened
      // conversation may have only the last message from the chat list.
      const cached=r.recentLoaded&&r.head&&r.recent[r.recent.length-1]?.id===r.head.id;
      r.rows=cached?r.recent:r.head?[r.head]:[];
      r.hasMore=cached?r.recentMore:Boolean(r.head);
      r.loaded=true;r.detached=false;r.visited=++clock;
      return true;
    }
    function count(r){
      const ids=new Set(r.rows.map(row=>row.id));for(const row of r.recent)ids.add(row.id);if(r.head)ids.add(r.head.id);return ids.size;
    }
    function flatten(focus,direction){
      const keep=active||focus;
      let total=0;for(const row of roles.values())total+=count(row);
      if(total>budget){
        // Reserve the active reading window; unopened conversations keep their latest message.
        for(const [id,r] of [...roles].sort((a,b)=>a[1].visited-b[1].visited)){
          if(total<=budget)break;
          if(id===keep||!r.loaded)continue;
          total-=count(r)-(r.head?1:0);r.rows=[];r.recent=[];r.recentMore=true;r.loaded=false;r.hasMore=false;r.detached=false;
        }
        const r=roles.get(keep);
        if(total>budget&&r?.loaded){
          const size=Math.max(1,r.rows.length-(total-budget));
          if(focus===keep&&direction==='older'||r.detached&&direction!=='newer'){
            // Keep the cursor and old reading anchor together. The head stays available for chat previews.
            const room=budget-(total-count(r))-r.recent.length-(r.head?1:0);
            r.rows=r.rows.slice(0,Math.max(1,Math.min(size,room)));
            r.detached=r.head?.id!==r.rows[r.rows.length-1]?.id;
          }else{r.rows=r.rows.slice(-size);r.hasMore=true;}
        }
      }
      const messages=[];
      for(const r of roles.values()){
        messages.push(...r.rows);
        if(r.head&&(!r.loaded||r.detached)&&!r.rows.some(message=>message.id===r.head.id))messages.push(r.head);
      }
      return messages; // Retain each conversation's server order, including equal or imported timestamps.
    }
    function info(id){
      const r=roles.get(id);
      return {loaded:!!r?.loaded,hasMore:!!r?.hasMore,firstId:r?.rows[0]?.id||'',endId:r?.detached?r.rows[r.rows.length-1]?.id||'':''};
    }
    function setActive(id){active=id||null;if(active)role(active).visited=++clock;}
    function needed(changes){
      const removed=new Set(changes.deleteMessageIds),ids=new Set();
      const currentRoles=changes.replace.roles&&new Set(changes.replace.roles.map(r=>r.id));
      for(const [id,r] of roles){
        if(currentRoles&&!currentRoles.has(id))continue;
        if(r.head&&removed.has(r.head.id)||r.detached&&r.rows.length&&r.rows.every(m=>removed.has(m.id)))ids.add(id);
      }
      for(const m of changes.upsertMessages){
        const r=roles.get(m.roleId);
        if(ids.has(m.roleId)||currentRoles&&!currentRoles.has(m.roleId))continue;
        // The v0.13.28 journal uses the same record for inserts and edits. Ask for the
        // tail before deciding that an unseen historical edit is a new message.
        if(!r||r.head?.id!==m.id&&!r.rows.some(row=>row.id===m.id))ids.add(m.roleId);
      }
      return ids;
    }
    function appendTail(id,changes){
      const current=roles.get(id),head=current?.head,tail=changes.tail;
      if(tail?.roleId===id&&(!tail.hasMore||!head||tail.messages.some(row=>row.id===head.id)||
        current?.rows.some(row=>tail.messages.some(item=>item.id===row.id))))return tail;
      if(!changes.appended?.length||changes.deleteMessageIds.length)return null;
      const rows=changes.upsertMessages.filter(row=>row.roleId===id);
      if(!rows.length||rows.some(row=>!changes.appended.includes(row.id)&&row.id!==head?.id))return null;
      const messages=rows.filter(row=>row.id!==head?.id);
      if(head)messages.unshift(rows.find(row=>row.id===head.id)||head);
      return {messages,hasMore:Boolean(head&&(!current.loaded||current.hasMore||current.rows.length>1))};
    }
    async function readTail(fetch,id,removed){
      const r=roles.get(id);
      if(!r?.loaded||r.detached&&r.rows.some(m=>!removed.has(m.id)))return read(fetch,id,'',1);
      const tail=await read(fetch,id);
      // A burst can exceed a page. Follow the same server-side order until the old
      // tail overlaps, without discarding the reading window or fabricating a gap.
      if(!r.head||removed.has(r.head.id))return tail;
      while(tail.hasMore&&!tail.messages.some(m=>m.id===r.head.id)&&tail.messages.length<budget){
        const previous=await read(fetch,id,tail.messages[0].id);
        if(previous.epoch!==tail.epoch||previous.revision!==tail.revision)return previous;
        tail.messages=previous.messages.concat(tail.messages);tail.hasMore=previous.hasMore;
      }
      return tail;
    }
    function merge(changes,tails){
      const removed=new Set(changes.deleteMessageIds),updates=new Map(changes.upsertMessages.map(m=>[m.id,m])),fresh=[];
      if(changes.replace.roles){
        const kept=new Set(changes.replace.roles.map(r=>r.id));
        for(const id of roles.keys())if(!kept.has(id))roles.delete(id);
      }
      for(const id of tails.keys())role(id);
      for(const [id,r] of roles){
        const oldHead=r.head;
        const affected=removed.size||changes.upsertMessages.some(message=>message.roleId===id);
        if(affected){
          const update=rows=>{let next=null;for(let index=0;index<rows.length;index++){const row=rows[index],value=removed.has(row.id)?null:updates.get(row.id)||row;if(value!==row&&!next)next=rows.slice(0,index);if(next&&value)next.push(value);}return next||rows;};
          r.rows=update(r.rows);r.recent=update(r.recent);
        }
        if(oldHead)r.head=removed.has(oldHead.id)?null:updates.get(oldHead.id)||oldHead;
        const tail=tails.get(id);if(!tail)continue;
        const rows=tail.messages,head=rows[rows.length-1]||null;
        if(r.detached&&!r.recent.some(previous=>rows.some(row=>row.id===previous.id)))r.recentLoaded=false;
        retainRecent(r,rows,tail.hasMore);
        let cut=oldHead?rows.findIndex(m=>m.id===oldHead.id):-1;
        if(cut<0&&r.loaded&&!r.detached){
          const previous=new Set(r.rows.map(m=>m.id));
          for(let i=rows.length-1;i>=0;i--)if(previous.has(rows[i].id)){cut=i;break;}
        }
        const added=rows.slice(cut+1).filter(m=>updates.has(m.id)&&m.id!==oldHead?.id);
        // A deletion can reveal an older, edited head. It must not trigger a notification.
        if(!oldHead||!removed.has(oldHead.id)||cut>=0)fresh.push(...added);
        if(r.loaded&&!r.detached){
          if(oldHead&&cut<0&&tail.hasMore&&r.rows.length)r.detached=true;
          else{
            const existing=new Set(r.rows.map(m=>m.id));
            r.rows=r.rows.concat(rows.slice(cut+1).filter(m=>!existing.has(m.id)));
          }
        }
        r.head=head;
        if(r.detached&&(!r.rows.length||r.rows[r.rows.length-1].id===head?.id)){
          if(!r.rows.length)latest(id,tail);else r.detached=false;
        }
      }
      return fresh;
    }
    function checkpoint(){
      return [...roles].map(([roleId,r])=>({roleId,rows:r.recent,head:r.head,loaded:r.recentLoaded&&r.recent.length>0,hasMore:r.recentMore,detached:false,visited:r.visited}));
    }
    function hydrate(record){
      const r=role(record.roleId);r.rows=record.rows;r.head=record.head;r.loaded=record.loaded;r.hasMore=record.hasMore;r.detached=false;r.visited=record.visited||0;r.recent=r.rows.length>recentLimit?r.rows.slice(-recentLimit):r.rows;r.recentMore=r.hasMore||r.rows.length>recentLimit;r.recentLoaded=record.loaded===true;clock=Math.max(clock,r.visited);
    }
    function restore(records,focus){
      clear();clock=0;
      for(const record of records)hydrate(record);
      active=roles.has(focus)?focus:null;return flatten(active);
    }
    return {clear,heads,read,valid,latest,prepend,around,newer,followLatest,flatten,needed,appendTail,readTail,merge,info,setActive,checkpoint,restore,hydrate,get active(){return active;},rows:id=>roles.get(id)?.rows||[]};
  }
  const api={create};if(typeof module==='object')module.exports=api;else globalThis.PipiMessagePages=api;
})();
