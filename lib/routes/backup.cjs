// SPDX-License-Identifier: MIT
'use strict';
const Media=require('../media-store.cjs');
const Models=require('../engine/models.cjs');
const S=require('../state.cjs');
function create(services){
  const {
    Readable,authorized,checkProviderUrls,dataDir,db,downloadBackup,json,logger,mediaClock,messageStore,
    pipeline,publish,readMeta,recordBackup,restoreBusy,storageLock,streamingBackup,syncJournal,transaction,
    transfer,withBackupSnapshot,
  }=services;
  function retireOldRequests(){
    // New sends carry their data epoch. For older unscoped request IDs keep
    // only a bounded, installation-local rejection list, never their bodies,
    // signatures, roles or delivery receipts. Both restore paths run this in
    // the same transaction as the state replacement.
    db.exec('CREATE TABLE IF NOT EXISTS retired_chat_requests (fingerprint TEXT PRIMARY KEY)');
    const remember=db.prepare('INSERT OR IGNORE INTO retired_chat_requests(fingerprint) VALUES(?)');
    for(const {id} of db.prepare('SELECT id FROM requests ORDER BY rowid').iterate()){
      if(!/^p2_[ir][a-f0-9]{24}_/.test(id))remember.run(services.digest(services.installationId+':'+id));
    }
    db.exec('DELETE FROM retired_chat_requests WHERE rowid <= (SELECT rowid FROM retired_chat_requests ORDER BY rowid DESC LIMIT 1 OFFSET 5000)');
    services.setMeta('chatEpoch','r'+require('node:crypto').randomBytes(12).toString('hex'));
    db.exec('DELETE FROM requests');
    if(services.localMode)return;
    // In this same restore transaction, retire every old phone's outbox
    // binding. Even a delayed request must not enter the replacement history.
    services.setMeta('phoneDataVersion',require('node:crypto').randomUUID());
    if(db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='phone_log'").get())db.exec('DELETE FROM phone_log');
  }
  function markMissingMedia(state,available){
    // The single expiration marker already describes the image (and its quotes).
    // Missing optional speech must not turn it into an expired voice with a thumbnail.
    function checkSpeech(row){
      const meta=row.meta;
      if(row.type==='text'&&meta?.expired?.kind==='image'&&meta.audio&&!available(meta.audio))delete meta.audio;
      if(row.type==='forward')for(const entry of meta.entries)checkSpeech(entry);
    }
    for(const message of state.messages)checkSpeech(message);
    streamingBackup.missingMedia(state,available,mediaClock());
  }
  function restoreResponse(res,current,restored,modelKeyCounts){
    const previousAI=Models.sanitize(current.settings.ai),nextAI=Models.sanitize(restored.settings.ai);
    const clearedModelKeys=nextAI.sources.some(source=>!source.keySet&&previousAI.sources.some(previous=>previous.id===source.id&&previous.keySet));
    // A restore starts a new epoch. Paged clients bootstrap directly from the
    // fresh heads and fetch the selected conversation, never the entire history.
    const headers=res.req?.headers;
    const result=headers?.['x-pipi-message-coverage']==='pages'&&headers['x-pipi-state-mode']==='delta'
      ?{sync:services.syncResponse(res.req,null)}:{state:S.publicState(restored)};
    return json(res,200,{...result,clearedModelKeys,...modelKeyCounts});
  }
  async function getBackupDownload(req,res,u,auth){
    const unlock=storageLock('download');
    let snapshot;
    try{snapshot=streamingBackup.take(S.text(u.searchParams.get('token'),100),auth.hash);}catch(error){unlock();throw error;}
    return await transfer(req,res,async signal=>{
      let disposing;
      const dispose=()=>disposing??=snapshot.dispose();
      const archive=(async function*(){
        let last;
        for await(const chunk of streamingBackup.pack(snapshot.entries)){if(last)yield last;last=chunk;}
        // Hold the final TAR padding until cleanup finishes: clients can complete a
        // Content-Length response before pipeline's finally has otherwise run.
        await dispose();unlock();
        if(!signal.aborted&&!res.destroyed)recordBackup();
        yield last;
      })();
      try{
        res.writeHead(200,{'Content-Type':'application/x-tar','Content-Disposition':`attachment; filename="${snapshot.filename}"`,'Content-Length':snapshot.estimatedBytes});
        await pipeline(Readable.from(archive),res,{signal});
      }finally{try{await dispose();}finally{unlock();}}
    },{idle:true});
  }
  async function postRestoreTar(req,res){
    const type=String(req.headers['content-type']||'').split(';')[0].trim().toLowerCase();
    if(!['application/x-tar','application/octet-stream'].includes(type))S.fail('请选择 TAR 备份文件',415);
    if(restoreBusy())S.fail('后台任务进行中，请完成后再恢复',409,'BUSY');
    const unlock=storageLock('restore');
    return await transfer(req,res,async signal=>{
      let received,rollback;
      try{
        received=await streamingBackup.receive({readable:req.iterator({destroyOnReturn:false}),signal});
        authorized(req,true);
        if(restoreBusy())S.fail('后台任务进行中，请完成后再恢复',409,'BUSY');
        const current=readMeta(),payload=received.payload,restored=S.validateBackup(payload,current,{restore:true,consume:true});
        const modelKeyCounts=Models.restoreBackupKeys(restored.settings.ai,payload.modelKeys);checkProviderUrls(restored);
        const MemoryStore=require('../engine/memory-store.cjs'),living=MemoryStore.validateBackup(payload.livingMemory,restored,{replace:true});
        const available=ref=>{if(!Media.isMediaUrl(ref)&&!Media.isAudioMediaUrl(ref))return false;const name=ref.slice('/api/media/'.length);return received.files.has(name)||Boolean(Media.describeMediaFile(dataDir,name));};
        const unavailable=Media.missingNames({state:restored,livingMemory:payload.livingMemory},received.manifest.unavailableMedia,name=>received.files.has(name));
        if(received.manifest.includeMedia){
          if(received.manifest.missingMediaCount!==undefined&&received.manifest.missingMediaCount!==unavailable.size)S.fail('缺失媒体数量与清单不符',400,'BACKUP_MEDIA');
          for(const name of Media.backupReferences(restored))if(!received.files.has(name)&&!unavailable.has(name)&&!Media.describeMediaFile(dataDir,name))S.fail('完整备份缺少已引用的媒体',400,'BACKUP_MEDIA');
        }
        if(!received.manifest.includeMedia||unavailable.size)markMissingMedia(restored,available);
        rollback=await streamingBackup.merge(received,{state:restored,livingMemory:payload.livingMemory});
        Object.defineProperty(restored,Symbol.for('pipi.mediaDir'),{value:dataDir});S.limit(restored,undefined,{restore:true});signal.throwIfAborted();
        if(services.closed||services.storageOperation!=='restore')S.fail('恢复已中断，原资料已保留',503,'SERVER_CLOSING');
        authorized(req,true);
        if(restoreBusy())S.fail('后台任务进行中，请完成后再恢复',409,'BUSY');
        const commit=()=>{transaction(()=>{if(living)MemoryStore.restoreAttached(db,living,restored);restored.revision=current.revision+1;messageStore.replace(restored);retireOldRequests();});rollback=null;};
        if(living)MemoryStore.withRestoreJournal(db,dataDir,commit);else commit();
        services.runtime?.deferTick?.(1500);
        syncJournal.reset(restored.revision);
        publish('revision',{revision:restored.revision});
        try{services.stickerQueue.recover();services.stickerQueue.idle().catch(error=>logger.error('恢复后表情识别失败',error));}catch(error){logger.error('恢复后无法继续表情识别',error);}
        await received.dispose();received=null;
        return restoreResponse(res,current,restored,modelKeyCounts);
      }finally{try{if(rollback)await rollback();}finally{unlock();if(received)await received.dispose();}}
    },{idle:true});
  }
  async function getBackup(res){
    return downloadBackup(res);
  }
  async function postBackupPrepare(req,res,auth,b){
    if(typeof b.includeKeys!=='boolean'||typeof b.includeMedia!=='boolean')S.fail('请明确选择是否包含密钥和媒体');
    const unlock=storageLock('prepare');
    try{return await transfer(req,res,signal=>withBackupSnapshot(b.includeKeys,async(payload,messageRows)=>json(res,200,await streamingBackup.prepare(payload,{session:auth.hash,includeKeys:b.includeKeys,includeMedia:b.includeMedia,signal,messageRows}))));}
    finally{unlock();}
  }
  async function postBackup(res,b){
    if(typeof b.includeModelKeys!=='boolean')S.fail('是否包含模型密钥必须明确指定');
    return downloadBackup(res,b.includeModelKeys);
  }
  async function postRestore(res,b){
    if(b.confirm!==true)S.fail('恢复需要 confirm: true');
    if(services.storageOperation)S.fail('资料正在备份或恢复，请稍后重试',409,'BUSY');
    if(restoreBusy())S.fail('后台任务进行中，请完成后再恢复',409,'BUSY');
    services.storageOperation='restore';
    try{
    const current=readMeta(),restored=S.validateBackup(b.backup,current,{restore:true,consume:true});
    const modelKeyCounts=Models.restoreBackupKeys(restored.settings.ai,b.backup.modelKeys);
    checkProviderUrls(restored);
    const MemoryStore=require('../engine/memory-store.cjs');
    const living=MemoryStore.validateBackup(b.backup.livingMemory,restored,{replace:true});
    const unavailable=b.backup.media===undefined?null:Media.restoreImages(dataDir,restored,b.backup.media,b.backup.unavailableMedia);
    if(unavailable?.size)markMissingMedia(restored,ref=>!ref.startsWith('/api/media/')||Boolean(Media.describeMediaFile(dataDir,ref.slice('/api/media/'.length))));
    Media.externalize(dataDir,restored,{unavailable});
    Object.defineProperty(restored,Symbol.for('pipi.mediaDir'),{value:dataDir});
    S.limit(restored,undefined,{restore:true});
    const commit=()=>transaction(()=>{
      if(living)MemoryStore.restoreAttached(db,living,restored);
      restored.revision=current.revision+1;
      messageStore.replace(restored);
      retireOldRequests();
    });
    if(living)MemoryStore.withRestoreJournal(db,dataDir,commit);else commit();
    services.runtime?.deferTick?.(1500);
    syncJournal.reset(restored.revision);
    publish('revision',{revision:restored.revision});
    // Restored stickers still waiting for analysis continue without a restart; the restore itself has already succeeded.
    try{services.stickerQueue.recover();services.stickerQueue.idle().catch(error=>logger.error('Sticker analysis failed after restore:',error?.stack||String(error)));}
    catch(error){logger.error('Unable to resume sticker analysis after restore:',error?.stack||String(error));}
    return restoreResponse(res,current,restored,modelKeyCounts);
    }finally{services.storageOperation=null;}
  }
  return {
    getBackupDownload,postRestoreTar,getBackup,postBackupPrepare,postBackup,postRestore,
  };
}
module.exports={create};
