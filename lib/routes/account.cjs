// SPDX-License-Identifier: MIT
'use strict';
const ClientSync=require('../client-sync.cjs');
const Media=require('../media-store.cjs');
const MediaThumbnails=require('../media-thumbnails.cjs');
const MessageStore=require('../message-store.cjs');
const RequestLimits=require('../request-limits.cjs');
const S=require('../state.cjs');
const Waterdrop=require('../waterdrop-activation.cjs');
const Moon=require('../moon-activation.cjs');
const crypto=require('node:crypto');
function create(services){
  const {
    VERSION,account,androidSessionScope,appearance,assertWritable,authorized,body,clients,db,
    getLastBackupAt,getMeta,installationId,json,limits,makeSession,passwordHash,proxy,pushDispatcher,
    rate,read,readMeta,revokeOthers,safeEqual,session,setMeta,stateResponse,
    transaction,waterdropPublicKey,moonPublicKey,
  }=services;
  const paired=Boolean(services.options.phoneProfile);
  const capabilities={canChangePassword:!paired,canRestore:!paired,sessionOwner:services.localMode?'device':'server',
    jobOwner:paired||!services.localMode?'server':'device',jobSettingsSynced:!paired};
  async function getStatus(req,res){
    const auth=session(req,res);
    return json(res,200,{
      ...capabilities,sseProbe:true,...(services.localMode?{localMode:true,...(services.options.phoneProfile?{phonePaired:true}:{})}:auth?{phoneSync:1,phoneChunks:1,phoneMediaSync:1,phoneMediaFallback:1,phoneReadSync:1,phoneDataVersion:getMeta('phoneDataVersion')||installationId}:{}),setupRequired:!getMeta('password')&&!getMeta('accountInitialized'),authenticated:!!auth,...(auth?{
        ...require('../engine/memory-store.cjs').memoryStatus(services.dataDir),
        ...(services.options.phoneProfile?{phoneProfileId:getMeta('phoneProfile')}:{}),csrfToken:auth.csrf,appSessionScope:androidSessionScope(auth.hash),appearance:appearance(),scopedStartupSync:true,lastBackupAt:getLastBackupAt()
      }:{}),version:VERSION,clientProtocol:ClientSync.protocol,sourceUrl:services.sourceUrl,rolePanel:true,softwareUpdates:true,binaryMedia:true,mediaLimits:{imageBytes:Media.MAX_IMAGE_BYTES,animatedImageBytes:Media.MAX_ANIMATED_BYTES,audioBytes:Media.MAX_AUDIO_BYTES,profileImageBytes:20*1024*1024},imageVariants:true,mediaThumbnails:MediaThumbnails.available,storageMaintenance:true,streamingBackup:true,accountSecurity:true,messageLimit:null,...(auth?{storageLow:services.chatStorageLow()}:{}),momentExclusions:true
    });
  }
  function checkFirstSetup(){
    if(getMeta('password'))S.fail('已完成初始化',409,'SETUP_DONE');
    if(getMeta('accountInitialized'))S.fail('请由管理员在服务器终端重设访问密码',403,'SETUP_CLOSED');
  }
  async function postSetup(req,res,clientAddress,p){
    const address=RequestLimits.clientKey(clientAddress),failureKey='password:'+address;
    if(p==='/api/setup')rate('setup:'+address,10,15*60000);
    else rate('login:'+address,60,60000);
    const b=await body(req,65536);
    const password=S.text(b.password,256);
    if(p==='/api/setup'){
      checkFirstSetup();
      if(password.length<8)S.fail('密码至少需要 8 个字符');
      const salt=crypto.randomBytes(24).toString('hex'),hash=await passwordHash(password,salt);
      assertWritable();
      const created=transaction(()=>{
        checkFirstSetup();
        setMeta('password',JSON.stringify({
          salt,hash
        }));
        setMeta('accountInitialized','1');
        const s=readMeta();s.profile.name=S.text(b.displayName,80,'我');s.revision++;
        if(!services.messageStore.normalized())s.messages=MessageStore.readState(db).messages;
        db.prepare('UPDATE app SET json=? WHERE id=1').run(JSON.stringify(s));
        return makeSession(req,res);
      });
      return json(res,200,stateResponse(req,read,{...created,appearance:appearance()}));
    }
    return limits.attempt(failureKey,10,async()=>{
      const stored=getMeta('password');
      if(!stored){checkFirstSetup();S.fail('请先初始化',409,'SETUP_REQUIRED');}
      const {salt,hash}=JSON.parse(stored);
      if(!safeEqual(await passwordHash(password,salt),hash)){limits.record(failureKey,15*60000);S.fail('密码错误',401,'INVALID_PASSWORD');}
      if(services.closed)S.fail('服务器正在关闭',503,'CLOSING');
      // A server administrator can change the password from another process.
      const created=transaction(()=>{
        if(getMeta('password')!==stored)S.fail('密码已更新，请重新登录',401,'INVALID_PASSWORD');
        return makeSession(req,res);
      });
      limits.clear(failureKey);
      return json(res,200,stateResponse(req,read,{...created,appearance:appearance()}));
    });
  }
  async function getAccount(res,auth){
    return json(res,200,{...account(auth),...capabilities});
  }
  async function getAppearance(res){
    return json(res,200,appearance());
  }
  async function postAppearanceMoon(req,res){
    const input=await body(req,4096);authorized(req,true);assertWritable();
    if(!moonPublicKey)S.fail('此版本尚未开放月白激活，请勿购买',409,'MOON_UNAVAILABLE');
    const code=typeof input?.code==='string'?input.code.trim():'';
    if(!/^PIPI-M1-[A-Za-z0-9_-]{86}$/.test(code))S.fail('请粘贴完整的月白激活码',400,'MOON_CODE_INVALID');
    if(!Moon.verifyCode(installationId,code,moonPublicKey))S.fail('激活码与这套屁屁机不匹配，请核对设备码',400,'MOON_CODE_MISMATCH');
    setMeta('moonCode',code);
    return json(res,200,appearance());
  }
  async function postAppearanceWaterdrop(req,res){
    const input=await body(req,4096);authorized(req,true);assertWritable();
    if(typeof input.code!=='string'||!input.code.trim())S.fail('请填写水滴激活码',400,'WATERDROP_CODE_REQUIRED');
    const code=input.code.trim();
    if(!/^PIPI-W1-[A-Za-z0-9_-]{86}$/.test(code))S.fail('水滴激活码格式无效，请检查是否完整复制',400,'WATERDROP_CODE_INVALID');
    if(!Waterdrop.verifyCode(installationId,code,waterdropPublicKey))S.fail('水滴激活码与当前设备不匹配，请核对本机设备码',400,'WATERDROP_CODE_MISMATCH');
    setMeta('waterdropCode',code);
    return json(res,200,appearance());
  }
  async function postAccountPassword(req,res,clientAddress,auth,b){
    const address=RequestLimits.clientKey(clientAddress),failureKey='password:'+address;
    rate('login:'+address,60,60000);
    const currentPassword=S.text(b.currentPassword,256),newPassword=S.text(b.newPassword,256),confirmPassword=S.text(b.confirmPassword,256);
    if(newPassword.length<8)S.fail('新密码至少需要 8 个字符');
    if(newPassword!==confirmPassword)S.fail('两次输入的新密码不一致');
    return limits.attempt(failureKey,10,async()=>{
      const stored=getMeta('password'),current=JSON.parse(stored);
      if(!safeEqual(await passwordHash(currentPassword,current.salt),current.hash)){limits.record(failureKey,15*60000);S.fail('当前密码错误',401,'INVALID_PASSWORD');}
      const salt=crypto.randomBytes(24).toString('hex'),hash=await passwordHash(newPassword,salt);
      authorized(req,true);assertWritable();
      transaction(()=>{
        if(getMeta('password')!==stored)S.fail('密码已更新，请重新输入当前密码',409,'PASSWORD_CHANGED');
        setMeta('password',JSON.stringify({salt,hash}));revokeOthers(auth);
      });
      limits.clear(failureKey);
      return json(res,200,{ok:true,...account(auth),message:'密码已修改，其他设备需要重新登录'});
    });
  }
  async function postAccountSessionsRevoke(res,auth){
    revokeOthers(auth);
            return json(res,200,{ok:true,...account(auth),message:'已退出其他设备'});
  }
  async function postLogout(req,res,auth){
    db.prepare('DELETE FROM sessions WHERE hash=?').run(auth.hash);
          pushDispatcher.removeSession(auth.hash);
          for(const client of clients)if(client.hash===auth.hash){client.res.end();clients.delete(client);}
          res.setHeader('Set-Cookie',`pipi_session=; Path=/; HttpOnly; SameSite=Strict; Max-Age=0${proxy.context(req).secure||process.env.COOKIE_SECURE==='1'?'; Secure':''}`);
          return json(res,200,{
            ok:true
          });
  }
  return {
    getStatus,postSetup,getAccount,getAppearance,postAppearanceMoon,postAppearanceWaterdrop,postAccountPassword,
    postAccountSessionsRevoke,postLogout,
  };
}
module.exports={create};
