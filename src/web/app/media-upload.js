// SPDX-License-Identifier: AGPL-3.0-only
(() => {
  'use strict';
  const modules = window.PipiAppModules || (window.PipiAppModules = {});
  modules.mediaUpload = deps => {
  const {
    overlay, icons, sessionWritable, forwardDetails, thumbnailAttempts,
    thumbnailQueue, chatImageSizes, chatPreviewStatus, esc, safeImage,
    readComposerSelection, roleName, avatar, toast, setState,
    receiveState, api, apiRaw, act, trackModalHistory,
    closeModal, openNestedPage, captureModalParent, mountModalParent, restoreModalParent,
    formValues, reduceMotion, refresh, persistChatDrafts, paintImagePreview,
    updateComposer, forwardMessages, chatNearBottom, syncChatViewportHeight, showPendingSend, removePendingSend,
    sendMessage, stopSpeech, hintOfflineWrite, scheduleViewport
  } = deps;
  let thumbnailWorkers=0;
  const previewWarmups=new Map();
  function readBlobData(blob){return new Promise((resolve,reject)=>{const reader=new FileReader();reader.onload=()=>resolve(reader.result);reader.onerror=()=>reject(new Error('媒体读取失败，请重新选择'));reader.readAsDataURL(blob);});}
  function mediaLimits(){return globalThis.window?.__pipiMediaLimits||{imageBytes:(deps.binaryMedia?20:5)*1024*1024,animatedImageBytes:(deps.binaryMedia?10:5)*1024*1024,audioBytes:8*1024*1024,profileImageBytes:(deps.binaryMedia?20:5)*1024*1024,preserveOriginal:false};}
  function configureMediaLimits(status){
    const binary=status.binaryMedia===true,declared=status.mediaLimits,legacy={imageBytes:(binary?20:5)*1024*1024,animatedImageBytes:(binary?10:5)*1024*1024,audioBytes:8*1024*1024,profileImageBytes:(binary?20:5)*1024*1024,preserveOriginal:false};
    if(declared===undefined){window.__pipiMediaLimits=legacy;return;}
    const ceilings={imageBytes:64*1024*1024,animatedImageBytes:10*1024*1024,audioBytes:8*1024*1024,profileImageBytes:20*1024*1024};
    if(!declared||typeof declared!=='object'||Array.isArray(declared)||Object.entries(ceilings).some(([key,max])=>!Number.isSafeInteger(declared[key])||declared[key]<=0||declared[key]>max))throw new Error('服务器媒体上限声明无效，请更新后重试');
    window.__pipiMediaLimits={...Object.fromEntries(Object.keys(ceilings).map(key=>[key,binary?declared[key]:Math.min(declared[key],legacy[key])])),preserveOriginal:binary&&declared.imageBytes>20*1024*1024};
  }
  async function uploadMedia(blob,{requireUrl=false}={}){if(deps.binaryMedia)return (await apiRaw('/api/media/upload',blob)).url;const source=await readBlobData(blob);return requireUrl?(await api('/api/media/upload',{image:source})).url:source;}
  function imageBlob(source){const comma=source.indexOf(','),data=atob(source.slice(comma+1)),bytes=new Uint8Array(data.length);for(let i=0;i<data.length;i++)bytes[i]=data.charCodeAt(i);return new Blob([bytes],{type:source.slice(5,source.indexOf(';'))});}
  async function uploadImageData(source,{requireUrl=false}={}){return source.startsWith('data:')&&(deps.binaryMedia||requireUrl)?uploadMedia(imageBlob(source),{requireUrl}):source;}
  async function uploadImage(file,convertSticker=false){
    const epoch=deps.authEpoch,blob=await readImage(file,convertSticker,true);
    if(epoch!==deps.authEpoch)throw new Error('登录状态已变化，请重新选图');
    return uploadMedia(blob);
  }
  async function uploadProfileImage(file,options){
    const epoch=deps.authEpoch,blob=await readProfileImage(file,true);
    if(epoch!==deps.authEpoch)throw new Error('登录状态已变化，请重新选图');
    return uploadMedia(blob,options);
  }
  async function imageVariant(source,longEdge,quality,thumbnail=false){
    const width=source.naturalWidth||source.width,height=source.naturalHeight||source.height,ratio=Math.min(1,longEdge/Math.max(width,height)),canvas=document.createElement('canvas');
    canvas.width=Math.max(1,Math.round(width*ratio));canvas.height=Math.max(1,Math.round(height*ratio));
    const context=canvas.getContext('2d');context.drawImage(source,0,0,canvas.width,canvas.height);
    const mime=thumbnail?thumbnailFormat(context,canvas.width,canvas.height):'image/jpeg';
    if(!mime)return null;
    const blob=await new Promise(resolve=>canvas.toBlob(resolve,mime,quality));if(!blob)throw new Error('图片副本生成失败');return blob;
  }
  function imageThumbnail(source,size=320){return deps.mediaThumbnails&&/^\/api\/media\/[a-f0-9]{32,64}\.(?:png|jpe?g|webp)$/i.test(source)?source+'?thumb='+size:source;}
  function bindImageThumbnails(root){
    for(const img of root.querySelectorAll('img[data-image-original]'))if(!img.dataset.thumbnailBound){img.dataset.thumbnailBound='true';img.addEventListener('error',()=>{img.removeAttribute('srcset');img.src=img.dataset.imageOriginal;},{once:true});}
  }
  function thumbnailFormat(context,width,height){
    const pixels=context.getImageData(0,0,width,height).data;
    let hasAlpha=false,visible=false,hasColor=false;
    for(let i=0;i<pixels.length;i+=4){
      const alpha=pixels[i+3];
      if(alpha<255)hasAlpha=true;
      if(alpha>0){
        visible=true;
        if(Math.max(pixels[i],pixels[i+1],pixels[i+2])>3)hasColor=true;
      }
      if(hasAlpha&&visible&&hasColor)break;
    }
    // A transparent first frame or a blank black raster is better served by the original.
    if(!visible||(!hasAlpha&&!hasColor))return null;
    if(!hasAlpha)return 'image/jpeg';
    let webp=true;
    try{const probe=document.createElement('canvas');probe.width=probe.height=1;if(typeof probe.toDataURL==='function')webp=probe.toDataURL('image/webp').startsWith('data:image/webp');}catch{webp=false;}
    return webp?'image/webp':'image/png';
  }
  function checkStoredThumbnail(img){
    const sample=document.createElement('canvas');sample.width=sample.height=16;
    try{
      const context=sample.getContext('2d');
      context.drawImage(img,0,0,16,16);
      return Boolean(thumbnailFormat(context,16,16));
    }catch{return false;} // A device that blocks pixel reads can still display the original.
  }
  function rememberChatPreview(source,usable){
    chatPreviewStatus.set(source,usable);
    if(chatPreviewStatus.size>256)chatPreviewStatus.delete(chatPreviewStatus.keys().next().value);
  }
  window.PipiNativeHost?.on?.('media-compressed',info=>{
    if(typeof info.name!=='string'||!/^[-a-f0-9]{36}\.(?:jpg|png)$/.test(info.name)||!Number.isSafeInteger(info.width)||!Number.isSafeInteger(info.height)||info.width<1||info.height<1||info.width>50000||info.height>50000)return;
    deps.nativePickedImage={name:info.name,width:info.width,height:info.height,scope:deps.sessionScope};
  });
  // Read JPEG/PNG headers before asking the decoder for a bounded model-size bitmap.
  async function encodedPhotoSize(blob){
    if(blob.type!=='image/jpeg'&&blob.type!=='image/png')return null;
    const bytes=new DataView(await blob.slice(0,256*1024).arrayBuffer());
    if(bytes.byteLength<24)return null;
    if(blob.type==='image/png')return bytes.getUint32(0)===0x89504e47?{width:bytes.getUint32(16),height:bytes.getUint32(20)}:null;
    if(bytes.getUint16(0)!==0xffd8)return null;
    for(let offset=2;offset+9<bytes.byteLength;){
      if(bytes.getUint8(offset++)!==255)break;
      const marker=bytes.getUint8(offset++);if(marker===255){offset--;continue;}
      if(marker===0xda||marker===0xd9)break;
      const length=bytes.getUint16(offset);if(length<2)break;
      if(marker>=0xc0&&marker<=0xcf&&![0xc4,0xc8,0xcc].includes(marker))return {width:bytes.getUint16(offset+5),height:bytes.getUint16(offset+3)};
      offset+=length;
    }
    return null;
  }
  async function prepareChatImage(file, stillCurrent = () => true){
    const picked=deps.nativePickedImage;deps.nativePickedImage=null;
    const blob=await readImage(file,false,true);
    if(!stillCurrent())return;
    const image=await readBlobData(blob),result={image};
    if(!stillCurrent())return;
    if(!deps.imageVariants||await detectAnimatedImage(blob,blob.type))return result;
    const dimensions=picked&&picked.name===file.name&&picked.scope===deps.sessionScope?{width:picked.width,height:picked.height}:await encodedPhotoSize(blob);
    let bitmap,needsModel=blob.size>4*1024*1024;
    if(dimensions){
      const longest=Math.max(dimensions.width,dimensions.height);needsModel=needsModel||longest>2560;
      if(longest>2560){const byWidth=dimensions.width>=dimensions.height;
        try{bitmap=await createImageBitmap(blob,byWidth?{resizeWidth:2048}:{resizeHeight:2048});}catch{}
      }
    }
    if(!bitmap)try{bitmap=await createImageBitmap(blob);}catch{return result;}
    try{
      try{const thumb=await imageVariant(bitmap,320,.78,true);if(!stillCurrent())return;if(thumb)result.thumb=await readBlobData(thumb);}catch{}
      if(!stillCurrent())return;
      if(needsModel||Math.max(bitmap.width,bitmap.height)>2560)try{const model=await imageVariant(bitmap,2048,.88);if(!stillCurrent())return;result.modelImage=await readBlobData(model);}catch{}
      return result;
    }finally{bitmap.close();}
  }
  async function backfillThumbnail(img){
    if(!deps.imageVariants||!img.isConnected||!img.naturalWidth)return;
    const messageId=img.closest('[data-bubble]').dataset.bubble,message=deps.state.messages.find(item=>item.id===messageId),originalImage=message?.type==='image'?message.content:message?.meta?.image;
    if(!message||/\.gif(?:[?#]|$)|^data:image\/gif;/i.test(originalImage)||message.meta?.thumb||message.meta?.stickerId||message.meta?.expired||thumbnailAttempts.has(messageId)||!safeImage(originalImage)||img.getAttribute('src')!==originalImage)return;
    thumbnailAttempts.add(messageId);
    const epoch=deps.authEpoch;
    try{
      const variant=await imageVariant(img,320,.78,true);
      if(!variant||epoch!==deps.authEpoch)return;
      const thumb=await uploadMedia(variant);
      if(epoch!==deps.authEpoch)return;
      const current=deps.state.messages.find(item=>item.id===messageId),image=current?.type==='image'?current.content:current?.meta?.image;
      if(!current||current.meta?.thumb||image!==originalImage)return;
      const result=await api('/api/chat/media/thumbnail',{messageId,thumb,originalImage});if(result.state)setState(result.state);
    }catch{} // Missing previews are best effort; each message is attempted once per page load.
  }
  function queueChatThumbnail(img){
    if(img.dataset.thumbnailQueued)return;
    img.dataset.thumbnailQueued='true';thumbnailQueue.push(img);drainChatThumbnails();
  }
  function drainChatThumbnails(){
    while(thumbnailWorkers<2&&thumbnailQueue.length){const img=thumbnailQueue.shift();if(!img.isConnected)continue;thumbnailWorkers++;void backfillThumbnail(img).finally(()=>{thumbnailWorkers--;drainChatThumbnails();});}
  }
  function fitChatImage(width,height){
    const scale=Math.min(150/width,186/height);
    return {width:Math.max(1,Math.round(width*scale)),height:Math.max(1,Math.round(height*scale))};
  }
  function chatImageMarkup(message,original,alt,sticker=false,prioritize=false){
    const {thumb,width,height}=message.meta||{},animated=/\.gif(?:[?#]|$)|^data:image\/gif;/i.test(original);
    const validThumb=!sticker&&!animated&&thumb&&safeImage(thumb)&&chatPreviewStatus.get(thumb)!==false?thumb:'';
    const autoThumb=!thumb&&!sticker&&!animated&&deps.mediaThumbnails&&/^\/api\/media\/[a-f0-9]{32,64}\.(?:png|jpe?g|webp)$/i.test(original)?original+'?thumb=320':'';
    const source=!sticker&&!animated?(validThumb||(autoThumb&&chatPreviewStatus.get(autoThumb)!==false?autoThumb:original)):original;
    const knownSize=width>0&&height>0,size=knownSize?fitChatImage(width,height):chatImageSizes.get(source);
    const srcset=!sticker&&source!==original&&/^\/api\/media\/[a-f0-9]{32,64}\.(?:png|jpe?g|webp)$/i.test(original)?` srcset="${esc(source)} 1x,${esc(original)}?thumb=640 2x"`:'';
    const loading=prioritize&&source!==original?'loading="eager" fetchpriority="high"':'loading="lazy"';
    return `<img class="message-image${sticker?'':' chat-photo'}" data-media-preview="${source===original?'original':'thumbnail'}" ${knownSize?'data-photo-sized ':''}src="${esc(source)}"${srcset} alt="${alt}" ${loading} decoding="async"${sticker?' width="112" height="112" style="object-fit:contain"':` width="${size?.width||120}" height="${size?.height||120}" style="width:${size?.width||120}px;height:${size?.height||120}px"`}>`;
  }
  function scheduleChatPreviewWarmup(roleIds){
    const connection=navigator.connection;
    if(deps.previewWarmupTimer||previewWarmups.size>=4||connection?.saveData||['slow-2g','2g','3g'].includes(connection?.effectiveType))return;
    const epoch=deps.authEpoch;
    deps.previewWarmupTimer=setTimeout(()=>{
      const warm=()=>{
        // The timer may already have handed off to an idle callback when the session ends.
        if(epoch!==deps.authEpoch)return;
        deps.previewWarmupTimer=0;if(!deps.state||deps.route.name!=='chats'||document.hidden)return;
        const counts=new Map(),recent=deps.state.messages.slice(-200);
        for(let index=recent.length-1;index>=0&&previewWarmups.size<4;index--){
          const message=recent[index],source=message.meta?.thumb;
          if(!roleIds.includes(message.roleId)||(counts.get(message.roleId)||0)>=2||message.meta?.expired||message.meta?.stickerId||!safeImage(source)||chatPreviewStatus.get(source)===false)continue;
          counts.set(message.roleId,(counts.get(message.roleId)||0)+1);if(previewWarmups.has(source))continue;
          const image=new Image();image.decoding='async';image.fetchPriority='low';previewWarmups.set(source,image);image.src=source;
          // Optional warming failures leave the normal visible image request in charge.
          void image.decode().then(()=>{
            if(epoch!==deps.authEpoch||previewWarmups.get(source)!==image)return;
            chatImageSizes.set(source,fitChatImage(image.naturalWidth,image.naturalHeight));
            if(chatImageSizes.size>256)chatImageSizes.delete(chatImageSizes.keys().next().value);
          },()=>{});
        }
      };
      if(window.requestIdleCallback)window.requestIdleCallback(warm,{timeout:1000});else warm();
    },400);
  }
  function bindChatThumbnails(root=deps.view){
    for(const img of root.querySelectorAll('.chat-photo')){
      const useOriginal=()=>{
        if(!img.isConnected||img.dataset.mediaPreview!=='thumbnail')return;
        const messageId=img.closest('[data-bubble]').dataset.bubble,message=deps.state.messages.find(item=>item.id===messageId);
        const original=message?.type==='image'?message.content:message?.meta?.image;
        const autoThumb=!message?.meta?.thumb&&deps.mediaThumbnails&&/^\/api\/media\/[a-f0-9]{32,64}\.(?:png|jpe?g|webp)$/i.test(original)?original+'?thumb=320':'';
        const expectedThumb=message?.meta?.thumb||autoThumb;
        if(message?.meta?.expired||!safeImage(original)||!expectedThumb||img.getAttribute('src')!==expectedThumb)return;
        rememberChatPreview(expectedThumb,false);
        img.dataset.mediaPreview='original';img.removeAttribute('srcset');img.src=original;
      };
      const loaded=()=>{
        if(!img.isConnected||!img.naturalWidth)return;
        const source=img.getAttribute('src');
        if(img.dataset.mediaPreview==='thumbnail'){
          if(!chatPreviewStatus.has(source))rememberChatPreview(source,checkStoredThumbnail(img));
          if(!chatPreviewStatus.get(source)){useOriginal();return;}
        }
        if(img.hasAttribute('data-photo-sized')){if(deps.imageVariants)queueChatThumbnail(img);return;}
        const {width,height}=fitChatImage(img.naturalWidth,img.naturalHeight);
        chatImageSizes.delete(source);chatImageSizes.set(source,{width,height});if(chatImageSizes.size>256)chatImageSizes.delete(chatImageSizes.keys().next().value);
        const list=img.closest('#chat-messages');
        const sizePhoto=()=>{img.style.width=width+'px';img.style.height=height+'px';img.width=width;img.height=height;};
        // During a back transition the outgoing chat stays connected after its ids are retired.
        if(!list){sizePhoto();return;}
        syncChatViewportHeight(list);
        const ready=list.dataset.scrollReady==='true'&&list.isConnected&&list.clientHeight>=40&&!list.closest('.view-stack-underlay, [aria-hidden="true"]'),bottom=ready&&list.dataset.pinned==='true',top=list.getBoundingClientRect().top;
        let low=0,high=list.children.length;while(low<high){const middle=(low+high)>>1;if(list.children[middle].getBoundingClientRect().bottom<=top)low=middle+1;else high=middle;}
        const anchor=list.children[low],before=anchor?.getBoundingClientRect().top;
        sizePhoto();
        if(ready){if(bottom)list.scrollTop=list.scrollHeight;else if(anchor)list.scrollTop+=anchor.getBoundingClientRect().top-before;if(list._vp)list._vp.top=list.scrollTop;}
        if(deps.imageVariants)queueChatThumbnail(img);
      };
      img.addEventListener('load',loaded);
      img.addEventListener('error',useOriginal);
      if(img.complete){if(img.naturalWidth)loaded();else useOriginal();}
    }
  }
  function chooseComposerFiles(selector, onSelect) {
    const template = deps.view.querySelector(selector);
    if (!template) return;
    const origin = deps.route, epoch = deps.authEpoch;
    const editor = deps.view.querySelector('#compose-text');
    if (editor && document.activeElement === editor) {
      deps.composerSelection = readComposerSelection(editor);
      editor.blur();
    }
    persistChatDrafts();
    deps.systemFilePicker?.remove();
    // The native chooser can outlive a view refresh. Keep its input outside
    // the rebuilt composer so the browser can deliver change or cancel.
    const picker = document.createElement('input');
    picker.type = 'file';
    picker.accept = template.accept;
    picker.multiple = template.multiple;
    picker.hidden = true;
    deps.systemFilePicker = picker;
    deps.view.after(picker);
    function settle() {
      picker.remove();
      if (deps.systemFilePicker !== picker) return false;
      deps.systemFilePicker = null;
      scheduleViewport();
      return (deps.route===origin||origin.name==='chat'&&deps.route.name==='chat'&&deps.route.arg===origin.arg)&&deps.authEpoch===epoch;
    }
    picker.addEventListener('cancel', settle, {once:true});
    picker.addEventListener('change', () => {
      const files = [...picker.files];
      if(settle()){if(files.length)void onSelect(files,origin,epoch);}else if(files.length&&origin.name==='chat')toast('已离开聊天，图片没有发送');
    }, {once:true});
    if (window.PipiAndroidPage && selector==='#chat-image-file') picker.dataset.androidChatPhoto = origin.arg;
    picker.click();
  }
  async function useChatImage(files, origin, epoch) {
    if (!files.length) return;
    const sequence=++deps.chatImageSequence,roleId=origin.arg;
    const inChat=()=>deps.route.name==='chat'&&deps.route.arg===roleId&&deps.authEpoch===epoch;
    if(!inChat()){toast('已离开聊天，图片没有发送');return;}
    if(deps.processingImage)toast('已换为新选的图片',true);
    const url=URL.createObjectURL(files[0]);
    deps.processingImage={roleId,epoch,url};deps.composeImage='';deps.composeImageMeta=null;deps.composeStickerId='';paintImagePreview();
    const stillCurrent=()=>sequence===deps.chatImageSequence&&inChat();
    try{
      const data=await prepareChatImage(files[0],stillCurrent);
      if(sequence!==deps.chatImageSequence)return;
      if(!inChat()){toast('已离开聊天，图片没有发送');return;}
      if(!data)return;
      deps.composeImage=data.image;deps.composeImageMeta={thumb:data.thumb,modelImage:data.modelImage};deps.composeStickerId='';deps.panel='';
      deps.processingImage=null;paintImagePreview();updateComposer();
    }catch(error){if(stillCurrent())toast(error.message);}
    finally{URL.revokeObjectURL(url);if(sequence===deps.chatImageSequence&&deps.processingImage){deps.processingImage=null;if(inChat())paintImagePreview();}}
  }
  let sendingDesktopImages=false;
  function transferredImages(data){
    return Array.from(data?.files||[]).filter(file=>file.type.startsWith('image/')||
      /\.(?:png|jpe?g|gif|webp|bmp|avif|heic|ico|tiff?)$/i.test(file.name));
  }
  async function sendDesktopImages(files,roleId,epoch){
    if(sendingDesktopImages){toast('正在发送图片，请稍候');return;}
    if(!deps.mayQueueChat()){hintOfflineWrite();return;}
    if(files.length===1)return useChatImage(files,deps.route,epoch);
    // Multiple files are separate messages. Ask once, and never consume an
    // unrelated caption, photo or quote already in the input field.
    const opened=deps.route,sequence=deps.chatImageSequence,selected=Array.from(files);
    const current=()=>deps.authEpoch===epoch&&deps.route===opened&&deps.route.name==='chat'&&deps.route.arg===roleId&&
      sequence===deps.chatImageSequence&&files.length===selected.length&&selected.every((file,i)=>file===files[i]);
    deps.confirmDialog(`发送这 ${files.length} 张图片？`,'每张图片单独发送，输入框里的草稿会保留。',async isCurrent=>{
      const active=()=>isCurrent()&&current()&&deps.mayQueueChat();
      if(sendingDesktopImages||!active())return;
      let sent=0,started=false;
      sendingDesktopImages=true;
      try{
        for(const file of selected){
          if(!await deps.withChatModel(active,()=>true)||!active())break;
          started=true;
          const data=await prepareChatImage(file,active);
          if(!data||!active())break;
          let stored=false;
          const success=await deps.submitOutgoing({roleId,text:'',quote:'',stickerId:'',image:data.image,imageMeta:{thumb:data.thumb,modelImage:data.modelImage},requestId:crypto.randomUUID()},()=>{stored=true;});
          if(!success&&!stored)break;
          sent++;
        }
      }catch(error){
        if(active()&&!error.stale)toast(error.message);
      }finally{
        sendingDesktopImages=false;
        if(started&&sent<selected.length&&current())toast(`已确认发送 ${sent} 张，请检查剩余图片`);
      }
    },'发送',{destructive:false});
  }
  function currentMediaMessage(id){
    if(!id)return;
    return deps.state.messages.find(message=>message.id===id)||window.PipiStateSync?.client?.paging?.delta(deps.state)?.upserts?.find(message=>message.id===id);
  }
  function syncExpiredMedia(){
    if(!deps.state)return;
    const delta=window.PipiStateSync?.client?.paging?.delta(deps.state);
    if(deps.speechSession&&(delta?.deletedIds?.includes(deps.speechSession.id)||(currentMediaMessage(deps.speechSession.id)||deps.speechSession.getSource?.())?.meta?.expired?.kind==='voice'))stopSpeech();
    deps.syncImageViewer?.();for(const [root,update]of forwardDetails){if(!root.isConnected)forwardDetails.delete(root);else if(!root.closest('[inert]'))update();}
  }
  function lightbox(src,alt='图片',options={}) {
    if(!safeImage(src))return;
    let images=(options.images||[src]).filter(safeImage);if(!images.includes(src))images=[src];
    let index=Number.isInteger(options.index)&&images[options.index]===src?options.index:images.indexOf(src),downloadName='',scale=1,x=0,y=0,dragX=0,dragY=0,dragScale=1,alpha=1;
    let startX=0,startY=0,startPanX=0,startPanY=0,pinchStart=0,pinchScale=1,pinchAnchor,pinchPan,pinched=false,mode='',startedAt=0,gestureMoved=false,closing=false,motion;
    const pointers=new Map(),parent=captureModalParent();deps.modalCloseCallback=parent?()=>restoreModalParent(parent):null;deps.modalReturnFocus=document.activeElement;deps.modalOpen=true;trackModalHistory(!!parent);
    overlay.innerHTML=`<div class="lightbox image-viewer" role="dialog" aria-modal="true" aria-label="查看图片"><div class="image-stage" tabindex="0" aria-label="图片，可双指缩放、双击放大、左右滑动切图或下拉关闭"><div class="image-stage-preview" aria-hidden="true" hidden></div><img alt="${esc(alt)}" draggable="false"></div><button type="button" class="lightbox-close" aria-label="关闭图片">${icons.close}</button><span class="image-counter" aria-live="polite"></span><div class="opt-lb-pill" role="group" aria-label="图片操作"><button type="button" data-image-forward>转发</button><button type="button" data-image-favorite>收藏</button><button type="button" class="image-save">保存原图</button></div></div>`;
    mountModalParent(parent);
    deps.syncOverlayState();window.Pipi.syncNativeChrome();
    const box=overlay.querySelector(':scope > .image-viewer'),stage=box.querySelector('.image-stage'),previewLayer=stage.querySelector('.image-stage-preview'),save=box.querySelector('.image-save');
    let img=stage.querySelector('img');
    const loading=document.createElement('span');
    loading.className='image-loading-label';loading.textContent='图片加载中…';loading.setAttribute('role','status');loading.hidden=true;stage.append(loading);
    const pill=box.querySelector('.opt-lb-pill'),forward=box.querySelector('[data-image-forward]'),favorite=box.querySelector('[data-image-favorite]');
    const currentMedia=()=>options.getMedia?options.getMedia(index):currentMediaMessage(options.messageIds?.[index]);
    const transform=()=>{const value=`translate(${x+dragX}px,${y+dragY}px) scale(${scale*dragScale})`;img.style.transform=value;previewLayer.style.transform=value;box.style.setProperty('--lb-alpha',alpha);};
    const zoom=value=>{if(img.hidden||stage.matches('.media-expired,.media-unavailable'))return;scale=Math.max(1,Math.min(4,value));if(scale===1){x=0;y=0;}transform();};
    const allowImageActions=allowed=>{
      const message=currentMedia(),messageId=options.messageIds?.[index];
      pill.hidden=!allowed;save.disabled=!allowed;
      forward.disabled=!allowed||Boolean(messageId&&(!message||message.sender==='system'||message.status!=='sent'));
      favorite.disabled=!allowed||Boolean(messageId&&(!message||message.sender==='system'));
    };
    const paint=()=>{
      motion?.cancel();scale=1;x=0;y=0;dragX=0;dragY=0;dragScale=1;alpha=1;
      pill.classList.remove('is-hidden');pill.inert=false;pill.removeAttribute('aria-hidden');
      stage.classList.remove('media-unavailable');stage.querySelector('.unavailable-viewer-label')?.remove();
      const message=currentMedia(),expired=Boolean(message?.meta?.expired),source=expired?message.meta.thumb:images[index];
      stage.classList.toggle('media-expired',expired);
      let previewSrc='';
      if(!expired&&source&&!/\.gif(?:[?#]|$)|^data:image\/gif;/i.test(source)){
        const isServerMedia=deps.mediaThumbnails&&/^\/api\/media\/[a-f0-9]{32,64}\.(?:png|jpe?g|webp)$/i.test(source);
        const savedThumb=typeof message?.meta?.thumb==='string'?message.meta.thumb.trim():'';
        const validSavedThumb=savedThumb&&safeImage(savedThumb)&&chatPreviewStatus.get(savedThumb)!==false?savedThumb:'';
        if(isServerMedia&&(window.devicePixelRatio||1)>=2)previewSrc=imageThumbnail(source,640);
        else if(validSavedThumb)previewSrc=validSavedThumb;
        else if(isServerMedia)previewSrc=imageThumbnail(source,320);
      }
      previewLayer.style.backgroundImage='';previewLayer.hidden=true;
      // The same image element can keep painting the preceding source while the next one loads.
      const nextImage=document.createElement('img');
      nextImage.alt=alt;nextImage.draggable=false;nextImage.hidden=true;
      img.replaceWith(nextImage);img=nextImage;
      loading.hidden=expired||!source;
      allowImageActions(false);
      let settled=false;
      if(!expired&&previewSrc&&previewSrc!==source){
        const showPreview=()=>{
          if(settled||img!==nextImage||!box.isConnected)return;
          previewLayer.style.backgroundImage=`url("${previewSrc.replace(/[\\"\r\n]/g,encodeURIComponent)}")`;
          previewLayer.hidden=false;loading.hidden=true;
        };
        const previewProbe=new Image();
        previewProbe.onload=showPreview;
        previewProbe.onerror=()=>{};
        previewProbe.src=previewSrc;
        if(previewProbe.complete&&previewProbe.naturalWidth)showPreview();
      }
      const reveal=()=>{
        if(settled||img!==nextImage||!box.isConnected)return;
        settled=true;
        nextImage.hidden=false;previewLayer.hidden=true;previewLayer.style.backgroundImage='';loading.hidden=true;
        allowImageActions(!expired);
      };
      const loaded=()=>{
        if(settled||img!==nextImage||!box.isConnected)return;
        if(typeof nextImage.decode==='function')void nextImage.decode().then(reveal,reveal);
        else reveal();
      };
      nextImage.onload=loaded;
      nextImage.onerror=()=>{
        if(img!==nextImage||!box.isConnected||expired)return;
        settled=true;
        loading.hidden=true;previewLayer.hidden=true;previewLayer.style.backgroundImage='';stage.classList.add('media-unavailable');
        const label=document.createElement('span');label.className='unavailable-viewer-label';label.textContent='图片不可用';stage.append(label);
      };
      let expiryLabel=stage.querySelector('.expired-viewer-label');
      if(expired&&!expiryLabel){expiryLabel=document.createElement('span');expiryLabel.className='expired-viewer-label';expiryLabel.textContent='图片已过期';stage.append(expiryLabel);}
      if(expiryLabel)expiryLabel.hidden=!expired;
      if(source){nextImage.src=source;if(nextImage.complete&&nextImage.naturalWidth)loaded();}
      box.querySelector('.image-counter').textContent=images.length>1?`${index+1} / ${images.length}`:'';
      const extMatch=/^data:image\/([^;]+)/.exec(images[index])||/\.([a-z0-9]+)$/i.exec(images[index]);downloadName=`pipi-image-${index+1}.${({png:'png',jpeg:'jpg',jpg:'jpg',webp:'webp',gif:'gif'})[extMatch?.[1]?.toLowerCase()]||'png'}`;
      transform();
    };
    save.onclick=async()=>{try{if(currentMedia()?.meta?.expired){toast('图片已过期');return;}const data=images[index],name=downloadName;let blob;if(data.startsWith('data:')){const comma=data.indexOf(','),binary=atob(data.slice(comma+1)),bytes=new Uint8Array(binary.length);for(let i=0;i<binary.length;i++)bytes[i]=binary.charCodeAt(i);blob=new Blob([bytes],{type:data.slice(5,data.indexOf(';'))});}else{const resp=await window.PipiNetwork.request(data,{credentials:'same-origin',responseType:'blob'});if(!resp.ok)throw new Error('图片下载失败（'+resp.status+'）');blob=await resp.blob();}const url=URL.createObjectURL(blob),link=document.createElement('a');link.href=url;link.download=name;document.body.append(link);link.click();link.remove();setTimeout(()=>URL.revokeObjectURL(url),1000);toast('已开始保存图片');}catch(error){toast('保存图片失败：'+error.message);}};
    forward.onclick=async()=>{
      if(currentMedia()?.meta?.expired){toast('图片已过期，无法转发。');return;}
      const id=options.messageIds?.[index];if(id){await forwardMessages([id],true);return;}
      const image=images[index],requestId=crypto.randomUUID(),recipients=(deps.state.roles||[]).filter(role=>!role.permissions?.blocked).map(role=>`<label class="cell forward-recipient">${avatar(role,40)}<span class="cell-body cell-title">${esc(roleName(role))}</span><input type="radio" name="targetRoleId" value="${esc(role.id)}" required></label>`).join('');
      openNestedPage('转发给朋友',`<p class="page-note">请选择接收图片的朋友并确认发送。</p><section class="section forward-recipients">${recipients||'<p class="page-note">暂无可接收转发的朋友</p>'}</section>`,async form=>{
        await act('image.forward',{image,requestId,targetRoleId:formValues(form).targetRoleId});if(form.isConnected){closeModal();refresh();toast('已转发');}
      },'发送');
    };
    favorite.onclick=async()=>{
      if(currentMedia()?.meta?.expired){toast('图片已过期，无法收藏。');return;}
      const id=options.messageIds?.[index],image=images[index];favorite.disabled=true;
      try{await act(id?'message.favorite':'image.favorite',id?{id,roleId:currentMedia()?.roleId}:{image});toast('已加入收藏');}
      catch(err){toast(err.message);}finally{if(box.isConnected&&!currentMedia()?.meta?.expired)favorite.disabled=false;}
    };
    const move=step=>{const next=index+step;if(next<0||next>=images.length)return false;index=next;paint();const target=!img.hidden?img:!previewLayer.hidden?previewLayer:null;if(target&&!reduceMotion.matches)motion=target.animate([{transform:`translateX(${step>0?60:-60}px)`,opacity:.5},{transform:'translateX(0)',opacity:1}],{duration:200,easing:'cubic-bezier(.32,.72,0,1)'});return true;};
    box.querySelector('.lightbox-close').onclick=()=>closeModal();
    let tapTimer=0,tapPoint=null,wasTap=true,doubleTapHandled=false,lastPointerType='';
    stage.onclick=event=>{
      if(!wasTap||closing)return;
      if(tapTimer&&tapPoint&&Math.hypot(event.clientX-tapPoint.x,event.clientY-tapPoint.y)<24){
        clearTimeout(tapTimer);tapTimer=0;doubleTapHandled=true;zoom(scale>1?1:2.2);return;
      }
      doubleTapHandled=false;clearTimeout(tapTimer);tapPoint={x:event.clientX,y:event.clientY};
      tapTimer=setTimeout(()=>{tapTimer=0;if(box.isConnected&&!box.closest('[inert]')){const hidden=!pill.classList.contains('is-hidden');pill.classList.toggle('is-hidden',hidden);pill.inert=hidden;pill.setAttribute('aria-hidden',String(hidden));}},300);
    };
    stage.ondblclick=()=>{if(lastPointerType==='touch'){doubleTapHandled=false;return;}clearTimeout(tapTimer);tapTimer=0;if(!doubleTapHandled)zoom(scale>1?1:2.2);doubleTapHandled=false;};
    box.onkeydown=event=>{if(event.key==='ArrowLeft'){event.preventDefault();move(-1);}if(event.key==='ArrowRight'){event.preventDefault();move(1);}if(event.key==='+'||event.key==='='){event.preventDefault();zoom(scale+.5);}if(event.key==='-'){event.preventDefault();zoom(scale-.5);}};
    stage.addEventListener('wheel',event=>{event.preventDefault();zoom(scale+(event.deltaY<0?.25:-.25));},{passive:false});
    const distance=()=>{const [a,b]=[...pointers.values()];return Math.hypot(a.x-b.x,a.y-b.y);};
    function settle(){
      const from=img.style.transform,fromAlpha=alpha;dragX=0;dragY=0;dragScale=1;alpha=1;transform();box.classList.remove('is-dragging');
      if(!reduceMotion.matches){motion=img.animate([{transform:from},{transform:img.style.transform}],{duration:240,easing:'cubic-bezier(.32,.72,0,1)'});box.animate([{backgroundColor:`rgba(0,0,0,${fromAlpha})`},{backgroundColor:'#000'}],{duration:240});}
    }
    function pan(){
      const fit=Math.min(stage.clientWidth/img.naturalWidth,stage.clientHeight/img.naturalHeight),maxX=Math.max(0,(img.naturalWidth*fit*scale-stage.clientWidth)/2),maxY=Math.max(0,(img.naturalHeight*fit*scale-stage.clientHeight)/2);
      x=Math.max(-maxX,Math.min(maxX,x));y=Math.max(-maxY,Math.min(maxY,y));
    }
    stage.onpointerdown=event=>{
      if(event.button!==0||closing||pointers.size>=2)return;lastPointerType=event.pointerType;motion?.cancel();try{stage.setPointerCapture(event.pointerId);}catch{}pointers.set(event.pointerId,{x:event.clientX,y:event.clientY});
      if(pointers.size===1){startX=event.clientX;startY=event.clientY;startPanX=x;startPanY=y;pinched=false;mode='';gestureMoved=false;wasTap=true;startedAt=performance.now();}
      else if(pointers.size===2){clearTimeout(tapTimer);tapTimer=0;pinchStart=distance();pinchScale=scale;pinched=true;mode='pinch';gestureMoved=true;dragX=0;dragY=0;dragScale=1;alpha=1;box.classList.remove('is-dragging');
        const [a,b]=[...pointers.values()],bounds=stage.getBoundingClientRect();pinchAnchor={x:(a.x+b.x)/2-bounds.left-bounds.width/2,y:(a.y+b.y)/2-bounds.top-bounds.height/2};pinchPan={x,y};
      }
    };
    stage.onpointermove=event=>{
      if(!pointers.has(event.pointerId)||closing)return;pointers.set(event.pointerId,{x:event.clientX,y:event.clientY});
      if(pointers.size===2){if(img.hidden||!pinchStart)return;scale=Math.max(1,Math.min(4,pinchScale*distance()/pinchStart));x=pinchPan.x+(pinchAnchor.x-pinchPan.x)*(1-scale/pinchScale);y=pinchPan.y+(pinchAnchor.y-pinchPan.y)*(1-scale/pinchScale);pan();transform();return;}
      const dx=event.clientX-startX,dy=event.clientY-startY;
      if(Math.hypot(dx,dy)>8){gestureMoved=true;clearTimeout(tapTimer);tapTimer=0;}
      if(scale>1||pinched){mode='pan';x=startPanX+dx;y=startPanY+dy;if(!img.hidden)pan();transform();return;}
      if(!mode&&gestureMoved){if(dy>0&&dy>Math.abs(dx)*1.15)mode='dismiss';else if(Math.abs(dx)>Math.abs(dy)*1.15)mode='swipe';}
      if(mode==='dismiss'){const progress=Math.min(1,Math.max(0,dy)/220);dragX=dx;dragY=Math.max(0,dy);dragScale=1-.28*progress;alpha=1-.75*progress;box.classList.add('is-dragging');transform();}
      else if(mode==='swipe'){dragX=dx*((dx>0&&index===0||dx<0&&index===images.length-1)?0.25:1);transform();}
    };
    stage.onpointerup=event=>{
      if(!pointers.has(event.pointerId))return;const dx=event.clientX-startX,dy=event.clientY-startY;
      wasTap=!pinched&&!gestureMoved&&Math.hypot(dx,dy)<8;pointers.delete(event.pointerId);
      if(pointers.size===1){const remaining=[...pointers.values()][0];startX=remaining.x;startY=remaining.y;startPanX=x;startPanY=y;return;}
      if(pointers.size)return;const speed=Math.hypot(dx,dy)/Math.max(1,performance.now()-startedAt);
      if(mode==='dismiss'&&(dy>90||dy>35&&speed>.65)){
        closing=true;box.classList.add('is-dismissing');dragY=Math.max(dy,stage.clientHeight*.8);dragScale=.6;alpha=0;transform();
        setTimeout(()=>{if(box.isConnected&&!box.closest('[inert]'))closeModal();},reduceMotion.matches?0:180);
      }else if(mode==='swipe'&&(Math.abs(dx)>Math.min(80,stage.clientWidth*.18)||Math.abs(dx)>24&&speed>.45)){
        if(!move(dx>0?-1:1))settle();
      }else if(gestureMoved)settle();
    };
    deps.syncImageViewer=()=>{if(!box.isConnected){deps.syncImageViewer=null;return;}if(box.closest('[inert]'))return;
      if(window.PipiStateSync?.client?.paging?.delta(deps.state)?.deletedIds?.includes(options.messageIds?.[index])){closeModal();return;}
      if(currentMedia()?.meta?.expired&&!stage.classList.contains('media-expired'))paint();};
    stage.onpointercancel=()=>{wasTap=false;pointers.clear();settle();};
    stage.onlostpointercapture=event=>{if(pointers.has(event.pointerId))stage.onpointercancel();};
    paint();box.querySelector('.lightbox-close').focus({preventScroll:true});
  }
  async function readImage(file,convertSticker=false,asBlob=false) {
    if(!file)throw new Error('请选择一张图片');
    const inputLimit=convertSticker&&!deps.binaryMedia?20:mediaLimits().imageBytes/1024/1024;
    if(file.size>inputLimit*1024*1024)throw new Error('图片不能超过 '+inputLimit+' MB');
    const mime=await sniffImageMime(file);
    if(mime==='image/svg+xml')throw new Error('不支持 SVG 图片，请换用 PNG、JPG、WebP 或 GIF');
    const native=['image/png','image/jpeg','image/webp','image/gif'].includes(mime);
    if(!native&&!['image/bmp','image/avif','image/heic','image/x-icon','image/tiff'].includes(mime))throw new Error('支持 PNG、JPG、WebP、GIF、BMP、AVIF 等常见图片格式，不支持 SVG');
    let result=file,animated=await detectAnimatedImage(file,mime);
    const animationLimit=mediaLimits().animatedImageBytes/1024/1024;
    if(animated&&file.size>animationLimit*1024*1024)throw new Error('动图不能超过 '+animationLimit+' MB');
    if(animated&&!native)throw new Error('动态 AVIF 暂不支持，请换用 GIF 或动态 WebP');
    if(mime==='image/jpeg'&&file.size>=4){
      const head=new Uint8Array(await file.slice(0,3).arrayBuffer());
      if(head[0]===255&&head[1]===216&&head[2]===255){
        const tail=new Uint8Array(await file.slice(-2).arrayBuffer());
        if(!(tail[0]===255&&tail[1]===217)){
          const trimmed=await repairJpegTrailer(file);
          if(trimmed)result=trimmed;
        }
      }
    }
    if(native&&result===file&&file.type!==mime)result=new Blob([file],{type:mime});
    if(!native||(convertSticker&&!animated)){
      const maxEdge=convertSticker?1024:2048;
      const decoded=await decodeImageSource(result).catch(()=>{
        if(mime==='image/heic')throw new Error('当前浏览器无法直接解析 HEIC/HEIF 照片，请在手机相册转为 JPG/PNG，或在 iPhone「设置 → 相机 → 格式」选「兼容性最佳」后重试');
        throw new Error('无法读取 '+(file.name||'这张图片')+'，请换用 PNG、JPG、WebP 或 GIF');
      });
      try{
        const ratio=Math.min(1,maxEdge/Math.max(decoded.width,decoded.height)),canvas=document.createElement('canvas');
        canvas.width=Math.max(1,Math.round(decoded.width*ratio));canvas.height=Math.max(1,Math.round(decoded.height*ratio));
        canvas.getContext('2d').drawImage(decoded.source,0,0,canvas.width,canvas.height);
        const alpha=convertSticker||mime==='image/png'||mime==='image/webp'||mime==='image/x-icon';
        const compressed=await encodeCanvas(canvas,{quality:convertSticker?.9:.92,preferWebp:true,alpha});
        if(!compressed)throw new Error((file.name||'图片')+' 压缩失败，请重新选择图片');
        if(!native||compressed.size<result.size)result=compressed;
      }finally{decoded.close();}
    }
    const outputLimit=(animated?mediaLimits().animatedImageBytes:mediaLimits().imageBytes)/1024/1024;
    if(result.size>outputLimit*1024*1024)throw new Error((animated?'动图':'图片')+'不能超过 '+outputLimit+' MB');
    if(asBlob)return result;
    const source=await readBlobData(result);if(!safeImage(source))throw new Error('图片格式无法读取');return source;
  }
  let cachedWebpEncode;
  function supportsWebpEncode(){
    if(cachedWebpEncode!==undefined)return cachedWebpEncode;
    try{
      const canvas=document.createElement('canvas');
      canvas.width=canvas.height=1;
      cachedWebpEncode=typeof canvas.toDataURL==='function'?canvas.toDataURL('image/webp').startsWith('data:image/webp'):true;
    }catch{cachedWebpEncode=false;}
    return cachedWebpEncode;
  }
  async function encodeCanvas(canvas,{quality=.9,preferWebp=true,alpha=false}={}){
    const mime=preferWebp&&supportsWebpEncode()?'image/webp':alpha?'image/png':'image/jpeg';
    const encode=type=>new Promise(resolve=>canvas.toBlob(resolve,type,quality));
    let blob=await encode(mime);
    if(blob&&mime==='image/webp'&&blob.type&&blob.type!=='image/webp'){
      cachedWebpEncode=false;
      blob=await encode(alpha?'image/png':'image/jpeg');
    }
    return blob;
  }
  async function decodeImageSource(blob){
    if(typeof createImageBitmap==='function'){
      try{
        const bitmap=await createImageBitmap(blob);
        return {source:bitmap,width:bitmap.width,height:bitmap.height,close(){bitmap.close();}};
      }catch{}
    }
    const url=await readBlobData(blob);
    const img=new Image();
    img.src=url;
    await img.decode();
    return {source:img,width:img.naturalWidth||img.width||1,height:img.naturalHeight||img.height||1,close(){}};
  }
  async function sniffImageMime(file){
    const rawType=String(file.type||'').split(';')[0].trim().toLowerCase();
    if(rawType==='image/svg+xml'||rawType==='text/html'||rawType==='application/xhtml+xml')return 'image/svg+xml';
    const header=new Uint8Array(await file.slice(0,64).arrayBuffer());
    const tag=(start,end)=>String.fromCharCode(...header.subarray(start,Math.min(end,header.length)));
    const headText=tag(0,64).replace(/^\uFEFF/,'').trimStart().toLowerCase();
    if(headText.startsWith('<svg')||headText.startsWith('<!doctype')||headText.startsWith('<html')||headText.startsWith('<?xml'))return 'image/svg+xml';
    if(header.length>=24&&tag(0,8)==='\x89PNG\r\n\x1a\n'&&tag(12,16)==='IHDR')return 'image/png';
    if(header.length>=3&&header[0]===255&&header[1]===216&&header[2]===255)return 'image/jpeg';
    if(header.length>=13&&['GIF87a','GIF89a'].includes(tag(0,6)))return 'image/gif';
    if(header.length>=16&&tag(0,4)==='RIFF'&&tag(8,12)==='WEBP')return 'image/webp';
    if(header.length>=2&&tag(0,2)==='BM')return 'image/bmp';
    if(header.length>=4&&header[0]===0&&header[1]===0&&header[2]===1&&header[3]===0)return 'image/x-icon';
    if(header.length>=4&&(tag(0,4)==='II*\x00'||tag(0,4)==='MM\x00*'))return 'image/tiff';
    if(header.length>=12&&tag(4,8)==='ftyp'){
      const boxSize=Math.min(header.length,new DataView(header.buffer,header.byteOffset,header.byteLength).getUint32(0)||header.length);
      let isHeic=false;
      for(let off=8;off+4<=boxSize;off+=4){
        if(off===12)continue;
        const brand=tag(off,off+4);
        if(brand==='avif'||brand==='avis')return 'image/avif';
        if(['heic','heix','hevc','hevx','mif1','msf1'].includes(brand))isHeic=true;
      }
      if(isHeic)return 'image/heic';
    }
    const aliases={'image/jpg':'image/jpeg','image/pjpeg':'image/jpeg','image/x-png':'image/png','image/x-ms-bmp':'image/bmp','image/heif':'image/heic','image/heic-sequence':'image/heic','image/heif-sequence':'image/heic'};
    if(aliases[rawType])return aliases[rawType];
    if(['image/png','image/jpeg','image/webp','image/gif','image/bmp','image/avif','image/heic','image/x-icon','image/tiff'].includes(rawType))return rawType;
    const ext=(String(file.name||'').match(/\.([a-z0-9]+)$/i)||[])[1]?.toLowerCase()||'';
    if(ext==='heic'||ext==='heif')return 'image/heic';
    if(ext==='avif')return 'image/avif';
    if(ext==='bmp')return 'image/bmp';
    if(ext==='svg')return 'image/svg+xml';
    return '';
  }
  async function detectAnimatedImage(file,mime){
    if(mime==='image/gif')return true;
    if(!['image/png','image/webp','image/avif'].includes(mime))return false;
    const bytes=await file.arrayBuffer(),data=new DataView(bytes),tag=at=>String.fromCharCode(...new Uint8Array(bytes,at,4));
    if(mime==='image/avif'){
      if(data.byteLength>=12&&tag(4)==='ftyp'){
        const end=Math.min(data.byteLength,data.getUint32(0)||data.byteLength);
        for(let at=8;at+4<=end;at+=4){if(at!==12&&tag(at)==='avis')return true;}
      }
      return false;
    }
    const webp=mime==='image/webp';
    for(let at=webp?12:8;at+8<=data.byteLength;){
      const chunk=tag(at+(webp?0:4));
      if(webp?(chunk==='ANIM'||chunk==='ANMF'):chunk==='acTL')return true;
      if(!webp&&chunk==='IDAT')return false;
      const size=data.getUint32(at+(webp?4:0),webp);
      at+=size+(webp?8+(size%2):12);
    }
    return false;
  }
  async function repairJpegTrailer(file){
    const bytes=new Uint8Array(await file.arrayBuffer());
    for(let i=bytes.length-2;i>=2;i--){
      if(bytes[i]===255&&bytes[i+1]===217)return new Blob([bytes.subarray(0,i+2)],{type:'image/jpeg'});
    }
    const decoded=await decodeImageSource(new Blob([bytes],{type:'image/jpeg'})).catch(()=>null);
    if(!decoded)return null;
    try{
      const ratio=Math.min(1,2048/Math.max(decoded.width,decoded.height)),canvas=document.createElement('canvas');
      canvas.width=Math.max(1,Math.round(decoded.width*ratio));canvas.height=Math.max(1,Math.round(decoded.height*ratio));
      canvas.getContext('2d').drawImage(decoded.source,0,0,canvas.width,canvas.height);
      return await new Promise(resolve=>canvas.toBlob(resolve,'image/jpeg',.94));
    }finally{decoded.close();}
  }
  const profileImageAccept='image/*';
  async function readProfileImage(file,asBlob=false){
    if(file&&file.size>mediaLimits().profileImageBytes)throw new Error('头像和背景图不能超过 '+mediaLimits().profileImageBytes/1024/1024+' MB');
    const blob=await readImage(file,false,true);
    const decoded=await decodeImageSource(blob).catch(()=>{throw new Error('无法读取这张图片，请重新选图');});
    decoded.close();
    if(asBlob)return blob;
    const source=await readBlobData(blob);
    if(!safeImage(source))throw new Error('图片格式无法读取');
    return source;
  }
  async function uploadStickers(files,origin,epoch){
    if(!files.length)return;
    if(deps.stickerUploadEpoch===epoch){toast('正在添加表情，请稍候',true);return;}
    const before=new Set((deps.state.stickers||[]).map(s=>s.id)),remaining=Math.max(0,200-before.size);
    deps.stickerUploadEpoch=epoch;
    try{
      const images=[];
      for(const item of files){
        if(deps.authEpoch!==epoch)return;
        images.push(await uploadImage(item,true));
      }
      if(deps.authEpoch!==epoch)return;
      // Pictures already in the library are skipped by the server and do not use up the 200 places.
      const fresh=new Set(images.filter(image=>!(deps.state.stickers||[]).some(s=>s.image===image))).size;
      if(fresh>remaining&&!(deps.state.stickers||[]).some(sticker=>sticker.image.startsWith('data:'))){toast(`表情库最多 200 张，还能添加 ${remaining} 张，这次选了 ${fresh} 张新表情`);return;}
      await act('sticker.add',{images,names:files.map(item=>item.name.replace(/\.[^.]+$/,'').slice(0,100))});
      const added=(deps.state.stickers||[]).filter(s=>!before.has(s.id)).length;
      if(deps.route===origin){if(deps.route.name==='stickers')refresh();else if(deps.route.name==='chat')updateComposer();}
      const next=deps.route===origin&&origin.name==='chat'?'，再点表情即可发送':'';
      toast((added?added<files.length?`已添加 ${added} 个表情，${files.length-added} 个重复未添加`:`已添加 ${added} 个表情`:'所选表情已在表情库中，未重复添加')+next);
    }catch(err){if(deps.authEpoch===epoch)toast(err.message);}
    finally{if(deps.stickerUploadEpoch===epoch)deps.stickerUploadEpoch=-1;}
  }
  return {
    previewWarmups, readBlobData, mediaLimits, configureMediaLimits, uploadMedia,
    uploadImageData, uploadImage, uploadProfileImage, imageThumbnail, bindImageThumbnails,
    chatImageMarkup, scheduleChatPreviewWarmup, bindChatThumbnails, chooseComposerFiles, useChatImage,
    transferredImages, sendDesktopImages, syncExpiredMedia, lightbox, readImage,
    supportsWebpEncode, encodeCanvas, decodeImageSource, sniffImageMime, detectAnimatedImage,
    profileImageAccept, readProfileImage, uploadStickers
  };
  };
})();
