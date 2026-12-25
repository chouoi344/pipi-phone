// SPDX-License-Identifier: MIT
'use strict';
const {checkAbort}=require('../../public/network-request.js');
const Media=require('../media-store.cjs');
const Models=require('../engine/models.cjs');
const S=require('../state.cjs');
const RestoreMessages=require('../restore-messages.cjs');
function create(services){
  const {
    Readable,authorized,checkProviderUrls,dataDir,db,downloadBackup,json,logger,mediaClock,messageStore,
    pipeline,publish,readMeta,recordBackup,restoreBusy,storageLock,streamingBackup,syncJournal,transaction,
    transfer,withBackupSnapshot,
  }=services;
  function retireOldRequests(){
    // New sends carry their data epoch. For older unscoped request IDs keep
    // only an installation-local rejection list, never their bodies,
    // signatures, roles or delivery receipts. Both restore paths run this in
    // the same transaction as the state replacement.
    db.exec('CREATE TABLE IF NOT EXISTS retired_chat_requests (fingerprint TEXT PRIMARY KEY)');
    const remember=db.prepare('INSERT OR IGNORE INTO retired_chat_requests(fingerprint) VALUES(?)');
    for(const {id} of db.prepare('SELECT id FROM chat_receipts').iterate()){
      if(!/^p2_[ir][a-f0-9]{24}_/.test(id))remember.run(services.digest(services.installationId+':'+id));
    }
    services.setMeta('chatEpoch','r'+require('node:crypto').randomBytes(12).toString('hex'));
    db.exec('DELETE FROM requests; DELETE FROM chat_receipts; DELETE FROM draft_receipts');
    if(services.localMode)return;
    // In this same restore transaction, retire every old phone's outbox
    // binding. Even a delayed request must not enter the replacement history.
    db.exec('DELETE FROM phone_boundaries');
    services.setMeta('phoneDataVersion',require('node:crypto').randomUUID());
    if(db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='phone_log'").get())db.exec('DELETE FROM phone_log');
    if(db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='phone_deleted'").get())db.exec('DELETE FROM phone_deleted');
  }
  function markMissingMedia(state,available){
    // The single expiration marker already describes the image (and its quotes).
    // Missing optional speech must not turn it into an expired voice with a thumbnail.
    function checkSpeech(row){
      const meta=row.meta;
      if(row.type==='text'&&meta?.expired?.kind==='image'&&meta.audio&&!available(meta.audio))delete meta.audio;
      if(row.type==='forward')for(const entry of meta.entries)checkSpeech(entry);
    }
    const stage=state.messages[RestoreMessages.staged];
    if(stage)stage.editMedia(checkSpeech);
    else for(const message of state.messages)checkSpeech(message);
    streamingBackup.missingMedia(state,available,mediaClock());
  }
  function restoreResponse(req,res,restored,result){
    const paged=req.headers['x-pipi-message-coverage']==='pages'&&req.headers['x-pipi-state-mode']==='delta';
    return json(res,200,{...result,...(paged?{sync:services.syncResponse(req,null)}:{state:S.publicState(restored||services.read())})});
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
  function operation(req,u,auth){
    const id=u.searchParams.get('operationId')??require('node:crypto').randomUUID();
    if(!/^[a-zA-Z0-9_-]{16,96}$/.test(id))S.fail('恢复操作号无效');
    const key=services.digest(auth.hash+':restore:'+id);
    const row=db.prepare('SELECT result FROM restore_results WHERE operation=?').get(key);
    return {id,key,result:row&&JSON.parse(row.result)};
  }
  function getRestoreResult(req,res,u,auth){
    const {result}=operation(req,u,auth);
    if(!result)S.fail('尚未查到恢复结果，请稍后核对资料',404,'RESTORE_UNKNOWN');
    return restoreResponse(req,res,null,result);
  }
  async function postRestore(req,res,u,auth,tar,limit){
    const type=String(req.headers['content-type']||'').split(';')[0].trim().toLowerCase();
    if(tar?!['application/x-tar','application/octet-stream'].includes(type):type!=='application/json')S.fail('备份文件类型无效',415);
    if(!tar&&Number(req.headers['content-length'])>limit)S.fail('请求数据过大',413);
    const {id,key,result}=operation(req,u,auth);
    if(result)return restoreResponse(req,res,null,result);
    const idle=()=>{if(restoreBusy())S.fail('后台任务进行中，请完成后再恢复',409,'BUSY');};
    idle();
    const unlock=storageLock('restore');
    return await transfer(req,res,async signal=>{
      let received,rollback,response,staged,committed=false;
      const guard=()=>{
        checkAbort(signal);
        if(services.closed||services.storageOperation!=='restore')S.fail('恢复已中断',503,'SERVER_CLOSING');
        if(authorized(req,true).hash!==auth.hash)S.fail('登录状态已变化',401);
        idle();
      };
      try{
        const receive=tar?streamingBackup.receive:streamingBackup.receiveJson;
        received=await receive({readable:req.iterator({destroyOnReturn:false}),signal,limit});
        guard();
        const current=readMeta(),{payload,manifest,files}=received;
        if(payload?.state?.messages?.[RestoreMessages.source]){
          staged=RestoreMessages.create(received.directory,{checkSpace:streamingBackup.checkSpace,signal,prepare:received.prepare});
        }
        const restored=staged?await S.validateStagedBackup(payload,current,staged,signal):
          S.validateBackup(payload,current,{restore:true,consume:true});
        guard();
        const counts=Models.restoreBackupKeys(restored.settings.ai,payload.modelKeys);
        checkProviderUrls(restored);
        const MemoryStore=require('../engine/memory-store.cjs'),memory=MemoryStore.backupData(payload);
        const living=MemoryStore.validateBackup(memory,restored,{replace:true});
        const snapshot={state:restored,memory};
        const unavailable=tar?Media.missingNames(snapshot,manifest.unavailableMedia,name=>files.has(name)):await received.stageMedia(restored);
        if(tar&&manifest.includeMedia){
          if(manifest.missingMediaCount!==undefined&&manifest.missingMediaCount!==unavailable.size)S.fail('缺失媒体数量与清单不符',400,'BACKUP_MEDIA');
          for(const name of Media.backupReferences(snapshot)){
            if(!files.has(name)&&!unavailable.has(name)&&(payload.dataVersion||!Media.describeMediaFile(dataDir,name)))S.fail('完整备份缺少已引用的媒体',400,'BACKUP_MEDIA');
          }
        }
        if(tar&&!manifest.includeMedia||unavailable.size)markMissingMedia(restored,ref=>{
          if(!ref.startsWith('/api/media/'))return true;
          const name=ref.slice('/api/media/'.length);
          return files.has(name)||Boolean(Media.describeMediaFile(dataDir,name));
        });
        Object.defineProperty(restored,Symbol.for('pipi.mediaDir'),{value:dataDir});
        S.limit(restored,undefined,{restore:true,stagedMedia:files});
        const previous=Models.sanitize(current.settings.ai);
        const clearedModelKeys=Models.sanitize(restored.settings.ai).sources.some(source=>!source.keySet&&previous.sources.some(old=>old.id===source.id&&old.keySet));
        const receipt={operationId:id,committed:true,revision:current.revision+1,clearedModelKeys,...counts};
        guard();
        rollback=await streamingBackup.merge(received,snapshot);
        streamingBackup.checkSpace(staged?.bytes||0);
        guard();
        MemoryStore.withRestoreJournal(db,dataDir,()=>transaction(()=>{
          MemoryStore.restoreAttached(db,living,restored);
          restored.revision=receipt.revision;
          services.usageStore.replace(restored);
          messageStore.replace(restored);
          retireOldRequests();
          db.prepare('INSERT INTO restore_results VALUES(?,?,?)').run(key,require('node:path').basename(received.directory),JSON.stringify(receipt));
        }));
        committed=true;
        try{services.clearVoicePreviews();}
        catch(error){logger.warn('恢复后清理音色试听缓存失败',error.code);}
        syncJournal.reset(restored.revision);
        publish('revision',{revision:restored.revision});
        try{
          services.runtime?.deferTick?.(1500);
          services.stickerQueue.recover();
          services.stickerQueue.idle().catch(error=>logger.error('Sticker analysis failed after restore',error));
        }catch(error){logger.error('Unable to resume sticker analysis after restore',error);}
        response=()=>restoreResponse(req,res,staged?null:restored,receipt);
      }catch(error){
        if(error instanceof SyntaxError)S.fail('备份文件格式无效');
        throw error;
      }finally{
        try{
          try{if(!committed&&rollback)await rollback();}
          finally{
            try{staged?.close();}finally{if(received)await received.dispose();}
          }
        }catch(error){logger.error('恢复临时文件将在重启时清理',error);}
        finally{unlock();}
      }
      return response();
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
  return {
    getBackupDownload,getRestoreResult,getBackup,postBackupPrepare,postBackup,postRestore,
  };
}
module.exports={create};
