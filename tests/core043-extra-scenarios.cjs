// SPDX-License-Identifier: MIT
'use strict';
// Extra coverage for the disposable UI account. Direct API writes create and
// remove named fixtures only; the behavior under test uses visible controls.
const fs=require('node:fs/promises');
const path=require('node:path');
const zlib=require('node:zlib');

function pngPixels(buffer){
  let width,height,channels;const data=[];
  for(let i=8;i<buffer.length;){const size=buffer.readUInt32BE(i),type=buffer.toString('ascii',i+4,i+8),part=buffer.subarray(i+8,i+8+size);if(type==='IHDR'){width=part.readUInt32BE(0);height=part.readUInt32BE(4);if(part[8]!==8||![2,6].includes(part[9]))throw Error('Unsupported screenshot PNG format');channels=part[9]===6?4:3;}if(type==='IDAT')data.push(part);i+=size+12;}
  const bytes=zlib.inflateSync(Buffer.concat(data)),stride=width*channels,pixels=Buffer.alloc(width*height*channels);let offset=0;
  const paeth=(a,b,c)=>{const p=a+b-c,pa=Math.abs(p-a),pb=Math.abs(p-b),pc=Math.abs(p-c);return pa<=pb&&pa<=pc?a:pb<=pc?b:c;};
  for(let y=0;y<height;y++){const filter=bytes[offset++];for(let x=0;x<stride;x++){const left=x>=channels?pixels[y*stride+x-channels]:0,up=y?pixels[(y-1)*stride+x]:0,corner=y&&x>=channels?pixels[(y-1)*stride+x-channels]:0;const predict=filter===0?0:filter===1?left:filter===2?up:filter===3?Math.floor((left+up)/2):filter===4?paeth(left,up,corner):NaN;if(!Number.isFinite(predict))throw Error('Unsupported PNG filter');pixels[y*stride+x]=(bytes[offset++]+predict)&255;}}
  return {width,height,channels,pixels};
}

module.exports=async function core043ExtraScenarios(t){
  const {assert,command,evaluate,wait,click,fill,capture,check,delay,metrics,deviceScaleFactor,out,onCDP}=t;
  await command('Emulation.setDeviceMetricsOverride',{width:390,height:844,deviceScaleFactor,mobile:true});
  await command('Emulation.setTouchEmulationEnabled',{enabled:true,maxTouchPoints:1});
  const key=async name=>{await command('Input.dispatchKeyEvent',{type:'keyDown',key:name,code:name,windowsVirtualKeyCode:name==='Escape'?27:0});await command('Input.dispatchKeyEvent',{type:'keyUp',key:name,code:name,windowsVirtualKeyCode:name==='Escape'?27:0});await delay(130);};
  const back=async()=>{await click('[data-action=back]');await delay(130);};
  const root=async(tab='chats')=>{for(let i=0;i<6&&await evaluate('!!document.querySelector("#overlay").children.length');i++)await key('Escape');for(let i=0;i<25&&!await evaluate('["chats","contacts","discover","me"].includes(document.querySelector("#view").dataset.route)');i++)await back();await click('#view [data-nav='+tab+']');await delay(80);};
  const close=async()=>{await click('#overlay > .page-editor [data-close]');await delay(160);};
  const save=async()=>{await click('#overlay > .page-editor .modal-submit');await wait('!document.querySelector("#overlay > .page-editor")');await delay(150);};
  const reload=async()=>{await command('Page.reload');await wait('!!window.Pipi?.getState()?.roles?.length&&document.querySelector("#view").dataset.route!=="auth"');await root();};
  const settings=async()=>{await root('me');await click('[data-action=settings]');};
  const chat=async id=>{await root();await click('[data-open-chat="'+id+'"]');await wait('!!document.querySelector("#compose-text")');};
  const roleValue=(id,key)=>evaluate('Pipi.getState().roles.find(r=>r.id==='+JSON.stringify(id)+')['+JSON.stringify(key)+']');
  const records=id=>evaluate('(async()=>{const s=await(await fetch("/api/state")).json();return {revision:s.revision,messages:s.messages.filter(m=>m.roleId==='+JSON.stringify(id)+').length,memories:s.memories.filter(m=>m.roleId==='+JSON.stringify(id)+').length};})()');
  const outreach=id=>evaluate('(async()=>{const result=await Pipi.api("/api/engine/life?roleId="+'+JSON.stringify(id)+');return result.interaction.settings.enabled;})()');
  const act=async(type,payload)=>evaluate('(async()=>{await Pipi.act('+JSON.stringify(type)+','+JSON.stringify(payload)+');return Pipi.getState();})()');
  const createRole=async name=>{await act('role.save',{name,prompt:'A disposable core043 UI fixture; no provider is invoked.'});return evaluate('Pipi.getState().roles.find(r=>r.name==='+JSON.stringify(name)+').id');};
  const snap=async label=>{await evaluate('Promise.all([...document.querySelectorAll(".page-editor")].flatMap(e=>e.getAnimations()).map(a=>a.finished.catch(()=>{})))');await capture('core043-'+label);};
  const guarded=async(label,run,cleanup=async()=>{})=>{try{await run();}catch(error){await snap(label+'-failure').catch(()=>{});throw error;}finally{await cleanup();}};
  const cleanRole=async id=>{if(id&&await evaluate('Pipi.getState().roles.some(r=>r.id==='+JSON.stringify(id)+')'))await act('role.delete',{id});};
  const chooseRoleConfig=async id=>{await chat(id);await click('[data-action=chat-details]');await click('[data-action=open-role-config]');await click('[data-life-category=basic]');await wait('!!document.querySelector("[data-life-field=name]")');};
  const upload=async(selector,url,name='core043.png')=>evaluate(`(()=>{const raw=atob(${JSON.stringify(url.split(',')[1])}),bytes=Uint8Array.from(raw,c=>c.charCodeAt(0)),transfer=new DataTransfer();transfer.items.add(new File([bytes],${JSON.stringify(name)},{type:'image/png'}));const input=document.querySelector(${JSON.stringify(selector)});input.files=transfer.files;input.dispatchEvent(new Event('change',{bubbles:true}));})()`);
  const rejectFiles=async(selector,previewSelector,profile=false)=>{const revision=await evaluate('Pipi.getState().revision'),limit=await evaluate('Pipi.mediaLimits().'+(profile?'profileImageBytes':'imageBytes'));for(const invalid of ['svg','large']){await evaluate(`(()=>{const transfer=new DataTransfer(),large=${JSON.stringify(invalid)}==='large';transfer.items.add(new File([large?new Uint8Array(${limit}+1):'<svg xmlns="http://www.w3.org/2000/svg"/>'],large?'core043-large.png':'core043-unsupported.svg',{type:large?'image/png':'image/svg+xml'}));const input=document.querySelector(${JSON.stringify(selector)});input.files=transfer.files;input.dispatchEvent(new Event('change',{bubbles:true}));})()`);await wait('document.querySelector("#toast").textContent.includes('+JSON.stringify(invalid==='svg'?'不支持 SVG':limit/1024/1024+' MB')+')');await wait('!document.querySelector('+JSON.stringify(previewSelector)+')');assert.equal(await evaluate('Pipi.getState().revision'),revision,invalid+' must not commit server data');}};
  // Binary-media clients no longer read original files as data URLs. Delay the
  // real upload response instead; the server still receives actual image bytes.
  let heldUpload,unsubscribeUpload;
  const holdUpload=async()=>{heldUpload=null;unsubscribeUpload=onCDP('Fetch.requestPaused',request=>{heldUpload=request;});await command('Fetch.enable',{patterns:[{urlPattern:'*/api/media/upload',requestStage:'Response'}]});};
  const waitUpload=async()=>{for(let i=0;i<200&&!heldUpload;i++)await delay(25);assert.ok(heldUpload,'real upload response must be held');assert.equal(heldUpload.responseStatusCode,200);};
  const releaseUpload=async()=>{await waitUpload();await command('Fetch.continueResponse',{requestId:heldUpload.requestId});await delay(250);};
  const resetUpload=async()=>{if(unsubscribeUpload){await command('Fetch.disable');unsubscribeUpload();unsubscribeUpload=null;}};

  await check('core043 chat pin mute reload and destructive cancel preserve actual records',async()=>{
    let id;
    await guarded('chat-switches',async()=>{
      id=await createRole('CORE043 Switch Fixture');
      await evaluate(`(async()=>{const b=await Pipi.api('/api/backup');b.state.messages.push({id:'core043-clear-sentinel',roleId:${JSON.stringify(id)},sender:'assistant',type:'text',content:'CORE043_DO_NOT_CLEAR_ON_CANCEL',status:'sent',createdAt:Date.now()});const r=await Pipi.api('/api/restore',{backup:b,confirm:true});Pipi.setState(r.state);})()`);
      await act('memory.save',{roleId:id,content:'CORE043 memory survives cancelled deletion'});
      await chat(id);await click('[data-action=chat-details]');
      for(const [action,key] of [['toggle-pin','pinned'],['toggle-mute','muted']]){await click('[data-action='+action+']');await wait('document.querySelector("[data-action='+action+']").getAttribute("aria-checked")==="true"');assert.equal(await roleValue(id,key),true);}
      await reload();assert.equal(await roleValue(id,'pinned'),true);assert.equal(await roleValue(id,'muted'),true);await chat(id);await click('[data-action=chat-details]');
      for(const action of ['toggle-pin','toggle-mute']){await click('[data-action='+action+']');await wait('document.querySelector("[data-action='+action+']").getAttribute("aria-checked")==="false"');}
      await reload();assert.equal(await roleValue(id,'pinned'),false);assert.equal(await roleValue(id,'muted'),false);await chat(id);await click('[data-action=chat-details]');
      const before=await records(id);assert.equal(before.messages,1);assert.equal(before.memories,1,'the cancellation oracle must include the persisted memory, not a display-only cache');
      await click('[data-action=clear-conversation]');await wait('!!document.querySelector("#alert-confirm")');await click('.alert-actions [data-close]');await delay(160);assert.deepEqual(await records(id),before,'cancel clear must not mutate persisted messages or memory');
      await back();await back();await root('contacts');await click('[data-nav=role][data-arg="'+id+'"]');await click('[data-action=role-menu]');await click('[data-action=delete-role]');await key('Escape');assert.equal(await roleValue(id,'name'),'CORE043 Switch Fixture');assert.equal(await evaluate('Pipi.getState().revision'),before.revision);await snap('contact-delete-cancel');
      await click('[data-action=delete-role]');await click('#alert-confirm');await wait('!Pipi.getState().roles.some(r=>r.id==='+JSON.stringify(id)+')');assert.equal(await evaluate('Pipi.getState().messages.some(m=>m.roleId==='+JSON.stringify(id)+')'),false);assert.equal(await evaluate('Pipi.getState().memories.some(m=>m.roleId==='+JSON.stringify(id)+')'),false);await reload();assert.equal(await evaluate('Pipi.getState().roles.some(r=>r.id==='+JSON.stringify(id)+')'),false);
      metrics.push({kind:'core043-switches-cancel',pinnedReload:true,mutedReload:true,cancelClearRetainsRecords:true,cancelDeleteRetainsRecords:true,confirmedDelete:'temporary role only'});
    },async()=>{await cleanRole(id);});
  });

  await check('core043 current role workbench preserves persona bindings and persists basic and outreach settings',async()=>{
    let id,personaId;
    await guarded('role-proactive',async()=>{
      id=await createRole('CORE043 Configuration Fixture');await act('persona.save',{name:'CORE043 Bound Persona',prompt:'CORE043 concrete persona content'});personaId=await evaluate('Pipi.getState().personas.find(p=>p.name==="CORE043 Bound Persona").id');
      await act('role.save',{id,personaId,prompt:'CORE043 retained role instruction',relationship:'CORE043 retained relationship',outreachEnabled:false});
      await chooseRoleConfig(id);await fill('[data-life-field=name]','CORE043 Edited Role');await click('[data-life-scope=interaction] [data-life-field=enabled]');await click('[data-life-action=saveAll]');await wait('Pipi.getState().roles.find(r=>r.id==='+JSON.stringify(id)+').name==="CORE043 Edited Role"');await reload();
      await chooseRoleConfig(id);for(const [key,value]of [['name','CORE043 Edited Role'],['prompt','CORE043 retained role instruction'],['relationship','CORE043 retained relationship'],['personaId',personaId]])assert.equal(await roleValue(id,key),value,key);assert.equal(await outreach(id),true);
      assert.equal(await evaluate('document.querySelector("[data-life-scope=interaction] [data-life-field=enabled]").checked'),true);await snap('outreach-persisted');await click('[data-life-category=interaction]');
      if(!await evaluate('document.querySelector("[data-life-panel=interaction] [data-life-field=mode]").checked'))await click('[data-life-panel=interaction] [data-life-field=mode]');await wait('!document.querySelector("[data-outreach-settings]").hidden');const beforeInvalid=await records(id);await fill('[data-life-field=minIdleMinutes]','0');await click('[data-life-action=saveAll]');await wait('!!document.querySelector(".life-error")?.textContent');assert.equal((await records(id)).revision,beforeInvalid.revision,'invalid current interval must not commit');await snap('outreach-invalid-interval');await fill('[data-life-field=minIdleMinutes]','60');await click('[data-life-action=saveAll]');await wait('!document.querySelector("[data-life-action=saveAll]").disabled');assert.equal(await outreach(id),true);
      await click('[data-life-panel=interaction] [data-life-field=enabled]');await click('[data-life-action=saveAll]');await wait('!document.querySelector("[data-life-action=saveAll]").disabled');await reload();assert.equal(await outreach(id),false);await chooseRoleConfig(id);assert.equal(await roleValue(id,'personaId'),personaId);
      metrics.push({kind:'core043-role-binding-outreach',actualWorkbenchSave:true,preservedLegacyUserPersona:true,preservedRelationship:true,currentInvalidIntervalAtomic:true,currentIntervalMinutes:60,reload:true,providerCalls:0,retired:'settings personas/role-manager and proactive modal; current workbench outreach replaces proactive checkbox'});
    },async()=>{await cleanRole(id);if(personaId&&await evaluate('Pipi.getState().personas.some(p=>p.id==='+JSON.stringify(personaId)+')'))await act('persona.delete',{id:personaId});});
  });

  await check('core043 captioned photo preview removal and delayed binary upload stay with the origin role',async()=>{
    let origin,peer;
    await guarded('chat-images',async()=>{
      origin=await createRole('CORE043 Image Origin');peer=await createRole('CORE043 Image Peer');const image=await evaluate('(()=>{const c=document.createElement("canvas");c.width=c.height=2;c.getContext("2d").fillStyle="#d34a42";c.getContext("2d").fillRect(0,0,2,2);return c.toDataURL("image/png")})()');
      await chat(origin);await fill('#compose-text','CORE043_ORIGIN_PHOTO_CAPTION');await rejectFiles('#chat-image-file','.compose-image-preview');await upload('#chat-image-file',image);await wait('document.querySelector(".compose-image-preview img")?.getAttribute("src").startsWith("/api/media/")');const source=await evaluate('document.querySelector(".compose-image-preview img").getAttribute("src")');assert.match(source,/^\/api\/media\//);await snap('chat-image-preview');await click('[data-action=clear-image]');assert.equal(await evaluate('!!document.querySelector(".compose-image-preview")'),false);
      await holdUpload();await upload('#chat-image-file',image,'core043-late.png');await waitUpload();await back();await click('[data-open-chat="'+peer+'"]');await fill('#compose-text','CORE043_PEER_IMAGE_DRAFT');await releaseUpload();assert.equal(await evaluate('!!document.querySelector(".compose-image-preview")'),false,'late image must not attach to peer');assert.equal(await evaluate('document.querySelector("#compose-text").value'),'CORE043_PEER_IMAGE_DRAFT');await snap('chat-late-upload-isolated');await chat(origin);assert.equal(await evaluate('!!document.querySelector(".compose-image-preview")'),false);assert.equal(await evaluate('Pipi.getState().messages.some(m=>m.roleId==='+JSON.stringify(origin)+'&&m.type==="image")'),false,'an unsent captioned preview must not send an image');
      metrics.push({kind:'core043-chat-binary-upload',imageLimitBytes:await evaluate('Pipi.mediaLimits().imageBytes'),invalidSVGAndOversizeRejected:true,previewRemove:true,controlledUploadDelay:true,crossRoleDraftUnaffected:true,sentImages:0,retired:'blank photo selection may now auto-send; keep a caption draft to exercise the unsent preview'});
    },async()=>{await resetUpload();await cleanRole(origin);await cleanRole(peer);});
  });

  await check('core043 avatar crop remove reupload reload and late upload do not overwrite a new editor',async()=>{
    const oldAvatar=await evaluate('Pipi.getState().profile.avatar');
    await guarded('avatar-images',async()=>{
      const images=await evaluate('["#d34a42","#356abb"].map(color=>{const c=document.createElement("canvas");c.width=c.height=24;const x=c.getContext("2d");x.fillStyle=color;x.fillRect(0,0,24,24);return c.toDataURL("image/png")})');await act('profile.save',{avatar:''});await root('me');await click('[data-nav=profile]');await click('[data-action=profile-avatar]');await rejectFiles('[data-avatar-file]','.profile-avatar-preview img',true);await upload('[data-avatar-file]',images[0]);await click('.life-crop-dialog [data-crop-confirm]');await wait('Pipi.getState().profile.avatar.startsWith("/api/media/")');const first=await evaluate('Pipi.getState().profile.avatar');
      await click('[data-action=profile-avatar]');await click('[data-avatar-remove]');await click('#alert-confirm');await wait('Pipi.getState().profile.avatar===""');await wait('!document.querySelector("#overlay > .page-editor")');await click('[data-action=profile-avatar]');await upload('[data-avatar-file]',images[1]);await click('.life-crop-dialog [data-crop-confirm]');await wait('Pipi.getState().profile.avatar.startsWith("/api/media/")&&Pipi.getState().profile.avatar!=='+JSON.stringify(first));const saved=await evaluate('Pipi.getState().profile.avatar');await reload();assert.equal(await evaluate('Pipi.getState().profile.avatar'),saved);
      await root('me');await click('[data-nav=profile]');await click('[data-action=profile-avatar]');await holdUpload();await upload('[data-avatar-file]',images[0],'core043-late.png');await click('.life-crop-dialog [data-crop-confirm]');await waitUpload();await close();await click('[data-action=profile-avatar]');await releaseUpload();assert.equal(await evaluate('document.querySelector(".profile-avatar-preview img").getAttribute("src")'),saved);assert.equal(await evaluate('Pipi.getState().profile.avatar'),saved,'old upload cannot overwrite the new editor or saved identity');await snap('avatar-late-upload-isolated');await close();
      metrics.push({kind:'core043-avatar-binary-upload',emptyInitialAvatar:true,imageLimitBytes:await evaluate('Pipi.mediaLimits().profileImageBytes'),invalidSVGAndOversizeRejected:true,actualCropAndUpload:true,removeReupload:true,reload:true,lateOldEditorIgnored:true});
    },async()=>{await resetUpload();await act('profile.save',{avatar:oldAvatar||''});});
  });

  await check('core043 chat member add paints a plain plus inside its separate dashed square',async()=>{
    const id=await evaluate('Pipi.getState().roles[0].id');await chat(id);await click('[data-action=chat-details]');await delay(250);await snap('member-add-plain-plus');
    const bounds=await evaluate('(()=>{const e=document.querySelector(".member-add .icon"),r=e.getBoundingClientRect();return {x:r.x,y:r.y,width:r.width,height:r.height,border:getComputedStyle(e.closest(".member-add")).borderStyle}})()');assert.equal(bounds.border,'dashed');
    const shot=await command('Page.captureScreenshot',{format:'png',captureBeyondViewport:false,clip:{x:bounds.x,y:bounds.y,width:bounds.width,height:bounds.height,scale:1}}),buffer=Buffer.from(shot.data,'base64');await fs.writeFile(path.join(out,'core043-member-add-paint.png'),buffer);const {width,height,channels,pixels}=pngPixels(buffer);let crossPaint=0,quadrantRing=0;
    for(let y=0;y<height;y++)for(let x=0;x<width;x++){const dx=(x+.5)/width*32-16,dy=(y+.5)/height*32-16,i=(y*width+x)*channels,paint=Math.min(pixels[i],pixels[i+1],pixels[i+2])<230;if(!paint)continue;if((Math.abs(dx)<2&&Math.abs(dy)<10)||(Math.abs(dy)<2&&Math.abs(dx)<10))crossPaint++;if(Math.abs(dx)>5&&Math.abs(dy)>5&&Math.hypot(dx,dy)>11&&Math.hypot(dx,dy)<16.5)quadrantRing++;}
    assert.ok(crossPaint>30,'actual plus pixels must be visible');assert.ok(quadrantRing<10,'plain plus must not paint a circular ring in its diagonal quadrants: '+quadrantRing);metrics.push({kind:'core043-member-add-pixels',bounds,pixelWidth:width,pixelHeight:height,crossPaint,quadrantRing,semantics:'plain plus, separate dashed square',native8080PixelCertification:false});await root();
  });
};
