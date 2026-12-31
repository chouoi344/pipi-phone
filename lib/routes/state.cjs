// SPDX-License-Identifier: MIT
'use strict';
const {paymentAvailability}=require('../engine/modules/actions.cjs');
const S=require('../state.cjs');
const LocalModePolicy=require('../local-mode-policy.cjs');
const {importReceipt}=require('../state/worldbooks.cjs');
const Receipts=require('./draft-receipts.cjs');
const {checkOwner,retryable}=require('../state/messages.cjs');
function create(services){
  const {
    androidSessionScope,dataDir,eventStream,json,messageStore,metadataActions,mutate,read,stateResponse,
    syncResponse,
  }=services;
  // The receipt is written alongside the change. It survives a lost HTTP
  // response, a restart and deletion of the original post without replay.
  // 0.16.3 sends the exact sync cursor instead of per-action receipts.
  // Compare it inside the same write transaction. Every accepted write
  // advances the revision, so a delayed or repeated old action cannot
  // operate on a newer conversation. Never infer a missing modern boundary.
  function replay(s,type,payload,req){
    if(payload&&payload.requestId===undefined&&payload.throughMessageId===undefined&&
      payload.throughPaymentId===undefined&&payload.outboxIds===undefined&&
      ['conversation.clear','conversation.delete','message.pat','message.forward','image.forward'].includes(type)&&
      req.headers['x-pipi-state-mode']==='delta'&&req.headers['x-pipi-sync-cursor']&&
      !req.headers['x-pipi-device-id']&&!req.headers['x-pipi-inline-tail']&&!req.headers['x-pipi-engine-parts']&&
      req.headers['x-pipi-message-coverage']==='pages'){
      const cursor=req.headers['x-pipi-sync-cursor'];
      if(cursor!==services.syncJournal.describe(undefined,s.revision).cursor)
        S.fail('聊天内容已更新，请刷新页面后重新操作',409,'CONVERSATION_CHANGED');
      if(type==='conversation.clear'||type==='conversation.delete'){
        S.role(s,payload.roleId);
        if(s.wallet.transactions.some(t=>t.roleId===payload.roleId&&t.status==='pending'))
          S.fail('聊天里还有待处理的款项，请刷新页面后重新确认',409,'CONVERSATION_CHANGED');
      }
      return false;
    }
    if(type==='conversation.clear'||type==='conversation.delete'){
      const {replayed}=Receipts.claim(services,type,payload,'clear:');
      const {roleId,throughMessageId,throughPaymentId}=payload;
      S.role(s,roleId);
      if(throughMessageId===undefined)S.fail('聊天记录确认信息缺失，请刷新页面后重试');
      const latest=s.messages.findLast(m=>m.roleId===roleId)?.id??null;
      // A payment can still be pending after its bubble was deleted.
      const payment=s.wallet.transactions.findLast(t=>t.roleId===roleId)?.id??null;
      if(latest!==(replayed?null:throughMessageId)||payment!==(throughPaymentId??null))
        S.fail('聊天记录或款项已变化，请查看后重新确认',409,'CONVERSATION_CHANGED');
      return replayed;
    }
    if(['image.forward','message.forward','message.pat'].includes(type))return Receipts.claim(services,type,payload,type+':').replayed;
    if(!['moment.create','moment.comment','favorite.save'].includes(type)||type==='favorite.save'&&payload?.id||payload?.requestId===undefined)return false;
    return Receipts.claim(services,type,payload).replayed;
  }
  async function getState(res,u){
    // Background refresh sends the revision it already has; an unchanged revision skips re-sending the whole state.
    const since=u.searchParams.get('since');
    if(since!==null){
      const revision=services.clientSync.currentRevision();
      if(revision!==null&&revision!==undefined&&String(revision)===since)return json(res,200,{revision,unchanged:true});
    }
    return json(res,200,S.publicState(read()));
  }
  async function getSync(req,res,u,auth){
    const expectedScope=req.headers['x-pipi-for-session'];
    if(expectedScope!==undefined&&expectedScope!==androidSessionScope(auth.hash))S.fail('登录状态已变化，请刷新重试',409,'SESSION_CHANGED');
    return json(res,200,syncResponse(req,u.searchParams.get('since_seq')??u.searchParams.get('cursor')));
  }
  async function getEvents(req,res,u,auth){
    return eventStream(req,res,auth,u.pathname==='/api/sse'?null:u.searchParams.get('heartbeat'),u.searchParams.get('role'),u.searchParams.get('device_id'),u.searchParams.get('updates')==='1');
  }
  async function postAction(req,res,b){
    const type=S.text(b.type,100);
    LocalModePolicy.assertAction(services.localMode,type);
    if(type==='sticker.add'){
      // Decode the entire batch before committing any sticker. Chat reuses these copies.
      const {images}=require('../engine/stickers.cjs').addition(b.payload);
      await require('../engine/model-images.cjs').prepareReferences(dataDir,images);
      services.authorized(req,true);services.assertWritable();
    }
    if(type==='wallet.handle'&&services.options.phoneProfile&&services.readMeta().wallet.transactions.some(t=>t.id===b.payload?.id&&t.serverOwned)){
      await services.phonePayment(b.payload);
      return json(res,200,stateResponse(req,read,{}));
    }
    if(type==='role.save'&&services.options?.phoneProfile)LocalModePolicy.assertRoleSave(services.options.phoneProfile,services.readMeta(),b.payload);
    if(type==='settings.save'&&req.headers['sec-fetch-site']&&(b.payload?.providers!==undefined||b.payload?.preset!==undefined))S.fail('模型页面已更新，请刷新后到模型页面保存服务商',409,'PROVIDER_CONFIG_CHANGED');
    let paymentReplay=false;
    const targetRole=type==='role.delete'?b.payload?.id:b.payload?.roleId;
    const clearing=['role.delete','conversation.clear','conversation.delete'].includes(type);
    const editing=['message.delete','message.deleteMany','message.recall'].includes(type);
    const single=editing&&type!=='message.deleteMany'&&messageStore.byId(b.payload?.id);
    if(single)checkOwner(single,b.payload.roleId);
    const editRole=editing&&(type==='message.deleteMany'?b.payload?.roleId:single?.roleId);
    const editIds=type==='message.deleteMany'?b.payload?.ids:[b.payload?.id];
    let reindex,patId;
    const receipt={};
    const commit=(waitingIds,prepareCancellation,queuedOnly)=>mutate(s=>{
      if(type==='wallet.transfer'&&b.payload?.requestId)paymentReplay=s.wallet.transactions.some(t=>t.requestId===b.payload.requestId);
      if(replay(s,type,b.payload,req))return;
      const p=b.payload??{};
      // Older full forms carry no evidence that the user actually changed
      // the audience. Never accept one as an instruction to re-grant access.
      const editingBook=(type==='worldbook.save'&&p.id)||type==='worldbook.bind';
      const hasScope=p.scope!==undefined||p.manualRoleIds!==undefined||p.roleIds!==undefined;
      const uncheckedScope=!p.expectedFields||p.scope===undefined||
        (p.roleIds===undefined?p.manualRoleIds===undefined:p.manualRoleIds!==undefined||!Array.isArray(p.expectedFields.roleIds));
      const replaceAll=type==='worldbook.bindRole'&&p.addBookIds===undefined&&p.removeBookIds===undefined;
      if((editingBook&&hasScope&&uncheckedScope)||replaceAll)
        S.fail('请刷新页面，重新核对世界书生效范围',409,'EDIT_CONFLICT');
      let draft;
      if(type==='memory.save'&&!p.id)draft=Receipts.manualMemory(services,p);
      if(type==='worldbook.import'||(!p.id&&['role.save','worldbook.save','worldbook.entry.save'].includes(type)))
        draft=Receipts.draft(services,type,p.requestId,p);
      if(draft?.replayed){Object.assign(receipt,draft.prior);return;}
      // Include ledger rows created before receipts were introduced. Their
      // stable ledger-<draft> IDs already guard replays while they are live.
      if(type==='ledger.save'&&!p.id&&typeof p.requestId==='string'&&/^[-\w]{8,90}$/.test(p.requestId)
        &&Receipts.removal(services,'ledger','ledger-'+p.requestId).replayed)return;
      if(waitingIds)Object.defineProperty(s,Symbol.for('pipi.waitingIds'),{value:waitingIds});
      if(queuedOnly)Object.defineProperty(s,Symbol.for('pipi.queuedIds'),{value:waitingIds});
      if(clearing){
        prepareCancellation(s);
        if(services.options.phoneProfile){
          if(type==='role.delete')services.db.prepare('DELETE FROM local_outbox WHERE role=?').run(targetRole||'');
          else{
            const ids=b.payload.outboxIds??[];
            if(!Array.isArray(ids)||ids.some(id=>typeof id!=='string'))S.fail('待发记录编号无效');
            services.db.prepare('DELETE FROM local_outbox WHERE role=? AND id IN (SELECT value FROM json_each(?))').run(targetRole,JSON.stringify(ids));
          }
        }
        services.db.prepare('UPDATE chat_receipts SET invalid=1,signature=NULL WHERE roleId=?').run(targetRole||'');
        services.setMeta('chatCleared:'+targetRole,require('node:crypto').randomUUID());
      }
      if(type==='message.delete'&&b.payload?.expectedFailureId!==undefined){
        const m=s.messages.find(row=>row.id===b.payload.id);
        if(req.headers['x-pipi-chat-epoch']!==services.getMeta('chatEpoch')||!retryable(m)||
          (b.payload.roleId!==undefined&&m.roleId!==b.payload.roleId)||(m.failureId||m.id)!==b.payload.expectedFailureId)
          S.fail('消息状态已变化，请返回聊天查看。',409,'FAILURE_CHANGED');
      }
      if(type==='memory.delete'){
        Object.assign(receipt,Receipts.deleteMemory(services,s,p.roleId,S.text(p.id,100)));
        return;
      }
      if(type==='conversation.read'||type==='message.delete'||type==='message.deleteMany'){
        Object.defineProperty(s,Symbol.for('pipi.incomingAfter'),{value:messageStore.incomingAfter});
        Object.defineProperty(s,Symbol.for('pipi.unreadCandidate'),{value:messageStore.unreadCandidate});
      }
      const payload=type==='worldbook.import'?{...b.payload,[importReceipt]:receipt}:b.payload===undefined?{}:b.payload;
      const roleCount=s.roles.length,value=S.apply(s,type,payload);
      if(type==='ledger.delete'&&p.id.startsWith('ledger-'))Receipts.removal(services,'ledger',p.id).save({deleted:true});
      if(type==='message.pat')patId=s.messages.at(-1).id;
      if(type==='conversation.read')services.phoneRead?.(b.payload.roleId,b.payload.throughMessageId);
      if(type==='memory.save'){
        const memory=b.payload.id?s.memories.find(row=>row.id===b.payload.id):s.memories.at(-1);
        const store=require('../engine/memory-store.cjs');
        const existing=store.getCard(dataDir,s,memory.roleId,memory.id);
        if(!memory.content.trim())S.fail('记忆内容不能为空');
        const card=store.upsertCard(dataDir,s,memory.roleId,{...existing,...memory,summary:memory.content,updatedAt:Date.now()});
        if(!p.id)receipt.createdId=card.id;
        if(!b.payload.id||existing?.content!==card.content)reindex=card;
      }
      if(type==='role.delete')require('../engine/memory-store.cjs').removeRole(dataDir,null,b.payload.id);
      if(type==='rolePersona.save'&&!p.id)receipt.createdId=s.rolePersonas.at(-1).id;
      if(type==='worldbook.save'&&!p.id)receipt.createdId=s.worldbooks.at(-1).id;
      if(type==='worldbook.entry.save'&&!p.id)receipt.createdId=S.find(s.worldbooks,p.bookId).entries.at(-1).id;
      if(type==='role.save'&&s.roles.length>roleCount){
        const r=s.roles.at(-1);
        receipt.createdId=r.id;
        S.message(s,r,'system',`你已添加了“${r.remark||r.name}”，现在可以开始聊天了。`);
      }
      draft?.save(receipt);
      return value;
    },{messages:type==='wallet.handle'||type==='role.save'&&!b.payload?.id?{append:true}:['message.delete','message.deleteMany','message.recall','message.favorite'].includes(type)?{ids:type==='message.deleteMany'?(Array.isArray(b.payload?.ids)?b.payload.ids:[]):[b.payload?.id],sparse:true,references:type!=='message.favorite'}:!metadataActions.has(type)});
    const result=clearing?services.runtime.clearConversation(targetRole,commit):editRole?services.runtime.editMessages(editRole,type,editIds,commit):commit();
    if(editing)services.runtime.cancelPhotosForMessages(editIds);
    if(patId)services.runtime.notePat(targetRole,patId);
    if(reindex)void require('../engine/modules/memory.cjs').reindexEdit(services,reindex).catch(()=>{});
    if(['rolePersona.bind','rolePersona.save','rolePersona.delete','role.save'].includes(type))services.runtime.checkChatPersonas(result.state);
    if(type==='role.save'&&result.state.roles.find(r=>r.id===b.payload?.id)?.permissions.blocked)services.runtime.cancel(b.payload.id);
    if(type==='wallet.transfer'&&!paymentReplay){
      const s=result.state,r=S.role(s,b.payload.roleId);
      if(paymentAvailability(s,r).modelReady){
        const payment=s.wallet.transactions.find(t=>t.requestId===b.payload.requestId),message=s.messages.find(m=>m.meta?.transactionId===payment.id);
        services.runtime.enqueue(r.id,message.id);
      }
    }
    return json(res,200,stateResponse(req,read,receipt));
  }
  return {
    getState,getSync,getEvents,postAction,
  };
}
module.exports={create};
