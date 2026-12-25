// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
const S=require('./state.cjs');
const Response=require('./engine/response.cjs');
const log=require('./log.cjs').forModule('chat-generations');

// Provisional assistant messages live outside the transcript: they must never
// count as unread, enter prompts, or trigger tools, notifications or backups.
function create({db,installationId,publish,getMessage}){
  db.exec(`CREATE TABLE IF NOT EXISTS chat_generations(
    run_id TEXT PRIMARY KEY, user_id TEXT NOT NULL, client_msg_id TEXT NOT NULL,
    roleId TEXT NOT NULL, messageId TEXT NOT NULL UNIQUE, sender TEXT NOT NULL DEFAULT 'assistant',
    status TEXT NOT NULL DEFAULT 'generating', content TEXT NOT NULL DEFAULT '',
    version INTEGER NOT NULL DEFAULT 0, delivered TEXT NOT NULL DEFAULT '[]',
    UNIQUE(user_id,client_msg_id));
    CREATE INDEX IF NOT EXISTS chat_generations_active ON chat_generations(roleId) WHERE status='generating';
    CREATE TRIGGER IF NOT EXISTS delete_chat_generation AFTER DELETE ON chat_receipts
      BEGIN DELETE FROM chat_generations WHERE client_msg_id=old.id; END;
    UPDATE chat_generations SET status='failed',content='',version=version+1 WHERE status='generating';`);
  const select=db.prepare('SELECT * FROM chat_generations WHERE messageId=?');
  const active=id=>{const row=select.get(id);return row?.status==='generating'?row:null;};
  function start(m,clientId,userId=installationId){
    const id=S.id();
    db.prepare('INSERT INTO chat_generations(run_id,user_id,client_msg_id,roleId,messageId) VALUES(?,?,?,?,?)')
      .run(id,userId,clientId,m.roleId,m.id);
    return id;
  }
  function retry(id){
    db.prepare("UPDATE chat_generations SET run_id=?,status='generating',content='',delivered='[]',version=0 WHERE messageId=?").run(S.id(),id);
  }
  function snapshot(row){
    if(!row)return null;
    const {run_id,roleId,messageId,client_msg_id,status,version,sender}=row;
    // Use the current transcript for final text so edits/deletions cannot
    // leave a second readable copy of old messages in the snapshot table.
    const content=status==='completed'?JSON.parse(row.delivered).map(id=>getMessage(id))
      .filter(m=>m?.roleId===roleId&&m.sender==='assistant'&&m.type==='text'&&!m.meta?.recalled).map(m=>m.content).join('\n'):row.content;
    return {run_id,roleId,messageId,client_msg_id,sender,status,version,content,offset:content.length};
  }
  const byRun=db.prepare('SELECT * FROM chat_generations WHERE user_id=? AND run_id=?');
  function resume(id,userId=installationId){
    const row=byRun.get(userId,id);
    return row&&getMessage(row.messageId)?snapshot(row):null;
  }
  function get(id,userId){
    const result=resume(id,userId);
    if(!result)S.fail('回复不存在',404,'NOT_FOUND');
    return result;
  }
  const finishStmt=db.prepare("UPDATE chat_generations SET content='',status=?,delivered=?,version=version+1 WHERE run_id=? AND status='generating' RETURNING *");
  function finish(row,status,delivered=[]){
    if(!row)return;
    const next=finishStmt.get(status,JSON.stringify(delivered),row.run_id);
    if(next)publish('chat_snapshot',{...snapshot(next),content:'',offset:0});
  }
  function cancel(ids){
    for(const id of ids)finish(active(id),'cancelled');
  }
  function reconcile(change){
    for(const id of change.deleted)db.prepare('DELETE FROM chat_generations WHERE messageId=?').run(id);
    for(const {message:m} of change.upsert){
      if(m.meta?.kind==='recalled'){finish(active(m.id),'cancelled');continue;}
      if(m.sender!=='user'||m.status!=='error')continue;
      finish(active(m.id),m.error==='回复已取消，请重试'?'cancelled':'failed');
    }
  }
  const store=db.prepare("UPDATE chat_generations SET content=?,version=version+1 WHERE run_id=? AND status='generating' RETURNING *");
  function begin(ids,signal,filterPreview){
    let rows=ids.map(active).filter(Boolean);
    if(!rows.length)return;
    let raw='',dirty=false,timer,closed=false;
    function update(row,text){
      if(row.content===text)return;
      const next=store.get(text,row.run_id);
      if(!next)return;
      const from=text.startsWith(row.content)?row.content.length:0;
      row.content=text;
      const {content,...data}=snapshot(next);
      publish('chat_snapshot',{...data,from,delta:text.slice(from)});
    }
    // Release pending sends synchronously. The next turn reuses their IDs
    // and may already be streaming when the interrupted provider settles.
    function interrupt(){
      if(!['replaced','cancel'].includes(signal.reason?.abortSource))return;
      clearTimeout(timer);
      rows=rows.filter(row=>{
        if(getMessage(row.messageId)?.status!=='pending')return true;
        try{update(row,'');}catch(error){log.error('聊天草稿清空失败',error);}
        return false;
      });
    }
    signal.addEventListener('abort',interrupt,{once:true});
    function flush(){
      timer=null;
      if(!dirty||closed||signal.aborted)return;
      try{
        // Only authored, plain dialogue is eligible for live preview.
        // Reasoning and tool deltas never enter the draft.
        const text=Response.dialogueText(raw,undefined,{partial:true,truncated:true});
        dirty=false;
        const visible=filterPreview?filterPreview(text):text;
        for(const row of rows)update(row,visible);
      }catch(error){log.error('聊天快照写入失败',error);}
    }
    function observe(event){
      if(closed||signal.aborted)return;
      if(event.type==='reset')raw='';
      else if(event.type==='text'&&typeof event.text==='string')raw=(raw+event.text).slice(0,64000);
      else return;
      dirty=true;
      if(!timer){timer=setTimeout(flush,400);timer.unref();}
    }
    observe.reset=()=>observe({type:'reset'});
    return {observe,close(delivered,failed){
      closed=true;clearTimeout(timer);signal.removeEventListener('abort',interrupt);
      for(const row of rows){
        const sent=signal.reason?.abortSource==='replaced'&&getMessage(row.messageId)?.status==='sent';
        finish(row,failed&&!sent?'failed':'completed',delivered);
      }
    }};
  }
  return {start,retry,get,resume,begin,cancel,reconcile,active,snapshot,lookup:id=>snapshot(select.get(id))};
}
module.exports={create};
