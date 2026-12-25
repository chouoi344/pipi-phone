// SPDX-License-Identifier: AGPL-3.0-only
(() => {
  'use strict';
  const modules = window.PipiAppModules || (window.PipiAppModules = {});
  modules.voiceSession = deps => {
  const {
    overlay, icons, sessionWritable, transcriptViews, afterOverlayBack,
    esc, safeAudio, readComposerSelection, toast, setState,
    receiveState, api, displayMessages, trackModalHistory, closeModal,
    syncOverlayState, refresh, captureChatLayout, restoreChatLayout, syncComposerControls,
    quotedMessage, insertComposerText, showPendingSend, removePendingSend, hintOfflineWrite,
    uploadMedia
  } = deps;
  function speechIndicator(id){
    return `<button type="button" class="message-speech" data-message-speech="${esc(id)}" hidden>${icons.voiceWave}<span class="speech-spinner" aria-hidden="true"></span></button>`;
  }
  function renderVoiceTranscript(message){
    const ui=transcriptViews.get(message.id),transcript=message.meta?.transcript;
    if(!ui?.expanded)return '';
    let body;
    if(transcript){
      const demo=message.meta.transcriptSource==='demo'||ui.demo;
      body=`<span class="transcript-text">${esc(transcript)}</span>${demo?'<small class="transcript-demo">演示预设文字，非真实识别结果</small>':''}`;
    }else if(message.meta?.expired){
      body='<span class="transcript-error" role="alert">语音已过期，无法转文字。</span>';
    }else if(ui.phase==='loading'||(ui.phase==='waiting'&&message.status==='pending')){
      body='<span class="transcript-progress" role="status">正在识别…</span>';
    }else{
      body=`<span class="transcript-error" role="alert">${esc(ui.error||message.error||'未获得识别文字')}</span><button data-transcribe="${esc(message.id)}">重试</button>`;
    }
    return `<div class="voice-transcript transcript-content" aria-label="语音转文字">${body}</div>`;
  }
  function paintTranscript(message){
    if(!message||deps.route.name!=='chat'||deps.route.arg!==message.roleId||message.type!=='voice')return;
    const body=deps.view.querySelector(`[data-message="${CSS.escape(message.id)}"] .voice-body`);
    if(!body)return;
    const anchor=captureChatLayout();
    body.querySelector('.voice-transcript')?.remove();
    const html=renderVoiceTranscript(message);
    if(html){
      const next=body.querySelector('.message-range');
      if(next)next.insertAdjacentHTML('beforebegin',html);else body.insertAdjacentHTML('beforeend',html);
      const retry=body.querySelector('[data-transcribe]');if(retry)retry.onclick=()=>transcribeMessage(message.id);
    }
    restoreChatLayout(anchor);
  }
  async function transcribeMessage(id,expanded=true){
    const epoch=deps.authEpoch;
    await afterOverlayBack();
    if(epoch!==deps.authEpoch)return;
    const message=deps.state.messages.find(m=>m.id===id);
    if(message?.type!=='voice'||deps.route.name!=='chat'||deps.route.arg!==message.roleId)return;
    const ui=transcriptViews.get(id)||{};
    transcriptViews.set(id,ui);ui.expanded=expanded;
    if(!expanded||message.meta?.transcript||ui.phase==='loading'){paintTranscript(message);return;}
    if(message.meta?.expired){ui.phase='error';ui.error=message.meta.expired.reason==='tooLarge'?'原文件超过 8 MB，仅保存在原设备':message.meta.expired.reason?'原文件不可用':'语音已过期，无法转文字。';paintTranscript(message);return;}
    if(message.sender==='user'&&message.status==='pending'){
      // The reply engine is already responsible for understanding this recording.
      ui.phase='waiting';delete ui.error;paintTranscript(message);return;
    }
    const unknownModel=window.PipiStateSync?.needsMetadata?.()&&sessionWritable();
    if(!unknownModel&&!window.PipiEngine?.serviceReady('voiceUnderstanding')){ui.phase='error';ui.error='请先在「发现 → 模型配置」里选择「语音条理解」或「语音转文字」模型。';paintTranscript(message);return;}
    ui.phase='loading';delete ui.error;paintTranscript(message);
    try{
      const result=await api('/api/voice/transcribe',{messageId:id,roleId:message.roleId});
      if(epoch!==deps.authEpoch)return;
      if(result.state)setState(result.state);
      ui.phase='success';ui.demo=!!result.demo;
    }catch(err){if(epoch!==deps.authEpoch||err.stale)return;ui.phase='error';ui.error=err.message;}
    paintTranscript(deps.state.messages.find(m=>m.id===id));
  }
  function paintSpeech(id){
    if(!id)return;
    const selector=CSS.escape(id),voice=deps.view.querySelector(`.voice-body > [data-bubble="${selector}"]`);
    const phase=deps.speechSession?.id===id?deps.speechSession.phase:'';
    if(voice){
      const playing=phase==='playing';
      voice.classList.toggle('voice-playing',playing);
      voice.setAttribute('aria-pressed',String(playing));
      voice.dataset.voiceState=phase;
    }
    const button=deps.view.querySelector(`[data-message-speech="${selector}"]`);if(!button)return;
    button.hidden=!phase;
    button.dataset.phase=phase;
    button.setAttribute('aria-label',({synthesizing:'合成中，点击取消朗读',playing:'停止朗读',ready:'播放朗读'})[phase]||'朗读');
  }
  function stopSpeech(continueAudio=false){
    const session=deps.speechSession;if(!session)return;
    deps.speechSession=null;
    if(session.nativeAudio)void window.PipiNativeHost.stopVoice(session.nativeId);
    if(!continueAudio){session.audio?.pause();session.audio?.remove();}
    if(session.objectUrl){try{URL.revokeObjectURL(session.objectUrl);}catch{}session.objectUrl='';}
    paintSpeech(session.id);
  }
  function markHeard(session){
    if(!session.voice||session.heard||deps.speechSession!==session)return;
    const message=deps.state.messages.find(m=>m.id===session.id&&m.roleId===session.roleId);
    if(message?.sender!=='assistant'||message.type!=='voice'||message.meta?.voiceUnread!==true)return;
    const {id,roleId}=message,epoch=deps.authEpoch;
    session.heard=true;
    delete message.meta.voiceUnread;
    deps.view.querySelector(`[data-message="${CSS.escape(id)}"] .voice-unread`)?.remove();
    void api('/api/voice/heard',{messageId:id,roleId}).catch(()=>{
      if(epoch!==deps.authEpoch)return;
      const current=deps.state.messages.find(m=>m.id===id&&m.roleId===roleId);
      if(current?.type!=='voice'||!current.meta?.audio||current.meta.expired)return;
      session.heard=false;
      current.meta.voiceUnread=true;
      refresh();
      toast('已听状态未保存，请联网后重试');
    });
  }
  async function startSpeechAudio(session){
    if(!safeAudio(session.data)){stopSpeech();toast('没有可播放的安全音频');return;}
    const host=window.PipiNativeHost;
    if(session.nativeAudio&&!host?.capabilities.audioRoute){session.nativeAudio=false;session.nativeFailed=true;}
    if(!session.nativeFailed&&host?.capabilities.audioRoute&&/^\/api\/media\//.test(session.data)){
      const resume=session.nativeAudio;session.nativeAudio=true;session.nativeId=session.nativeId||session.id||crypto.randomUUID();
      const accepted=await(resume?host.resumeVoice(session.nativeId):host.playVoice(session.data,session.nativeId));
      if(deps.speechSession!==session){if(accepted)void host.stopVoice(session.nativeId);return;}
      if(accepted)return;
      session.nativeAudio=false;session.nativeFailed=true;
    }
    const audio=session.audio??(session.audio=new Audio(session.data));
    if(!audio.isConnected){audio.hidden=true;document.body.append(audio);}
    // Accept either browser confirmation. A rejected play or failed fallback never counts.
    const play=async()=>{
      const started=audio.play();
      if(started){await started;markHeard(session);}
    };
    const tryBlobFallback=()=>{
      if(deps.speechSession!==session||!session.data.startsWith('/api/media/'))return false;
      if(!session.blobFallback)session.blobFallback=(async()=>{
        try{
          const res=await window.PipiNetwork.request(session.data,{credentials:'same-origin',responseType:'blob'});
          if(deps.speechSession!==session)return false;
          if(!res.ok)return res.status===404&&session.repair?await session.repair():false;
          const blob=await res.blob();
          if(deps.speechSession!==session)return false;
          session.objectUrl=URL.createObjectURL(blob);
          audio.src=session.objectUrl;
          if(session.phase!=='paused'){
            try{await play();}
            catch(error){
              if(session.repair&&error.name==='NotSupportedError'&&deps.speechSession===session)return await session.repair();
              return false;
            }
          }
          return true;
        }catch{return false;}
      })();
      return session.blobFallback;
    };
    audio.onended=()=>finishSpeechAudio(session);
    audio.onplaying=()=>{if(deps.speechSession===session&&!audio.paused){markHeard(session);session.phase='playing';paintSpeech(session.id);}};
    audio.onerror=async()=>{
      if(deps.speechSession!==session)return;
      if(await tryBlobFallback())return;
      if(deps.speechSession===session&&session.phase!=='paused'){stopSpeech();toast('这条音频无法解码，可能已损坏或格式不受支持');}
    };
    try{await play();}
    catch(error){
      if(deps.speechSession!==session)return;
      if(error.name==='NotAllowedError'&&!session.voice){session.phase='ready';paintSpeech(session.id);return;}
      if(error.name==='AbortError'&&session.phase==='paused')return;
      if(error.name!=='NotAllowedError'&&await tryBlobFallback())return;
      if(deps.speechSession===session&&session.phase!=='paused'){stopSpeech();toast(error.name==='NotAllowedError'?'浏览器阻止了播放，请允许此网页播放声音':'音频播放失败，请重试');}
    }
  }
  function finishSpeechAudio(session){
    if(deps.speechSession!==session)return;
    if(!session.continuous||!session.roleId||deps.route.name!=='chat'||deps.route.arg!==session.roleId){stopSpeech();return;}
    const messages=displayMessages(deps.state.messages).filter(message=>message.roleId===session.roleId);
    const current=messages.findIndex(message=>message.id===session.id);
    const next=current<0?null:messages.slice(current+1).find(message=>message.sender==='assistant'&&message.type==='voice'&&message.meta?.voiceUnread===true&&!message.meta.expired&&safeAudio(message.meta.audio));
    stopSpeech(Boolean(next));
    if(next){
      // Mobile browsers carry the user's playback permission on this element.
      const audio=session.audio,data=next.meta.audio;
      if(audio)audio.src=data;
      deps.speechSession={id:next.id,data,voice:true,continuous:true,roleId:next.roleId,phase:'loading',...(audio?{audio}:{})};
      void startSpeechAudio(deps.speechSession);
    }
  }
  async function speakMessage(id,repairAudio) {
    const m=deps.state.messages?.find(x=>x.id===id);if(!m)return;
    if(m.meta?.expired?.kind==='voice'){toast('语音已过期，可以查看或复制原文字。');return;}
    if(deps.speechSession?.id===id&&!repairAudio){stopSpeech();return;}
    if(!m.meta?.audio&&!(window.PipiStateSync?.needsMetadata?.()&&sessionWritable())&&!window.PipiEngine?.serviceReady('tts')){toast('请先在「发现 → 模型配置 → 发语音模型」配置文字转语音');return;}
    stopSpeech();
    const session={id,phase:'synthesizing',data:repairAudio?'':m.meta?.audio};deps.speechSession=session;paintSpeech(id);
    try{
      if(!session.data){
        const result=await api('/api/voice/speak',{messageId:id,roleId:m.roleId,...(repairAudio?{repairAudio}:{})});
        if(result.state)setState(result.state);
        if(deps.speechSession!==session)return;
        session.data=result.audio;
      }else if(m.type==='text'&&session.data.startsWith('/api/media/')){
        // Only a previously stored read-aloud gets one server-side check. Never retry a voice message.
        session.repair=async()=>{
          if(deps.speechSession!==session||!sessionWritable())return false;
          await speakMessage(id,session.data);
          return true;
        };
      }
      await startSpeechAudio(session);
    }catch(error){if(deps.speechSession===session){stopSpeech();toast(error.message);}}
  }
  function playAudio(data,id,getSource) {
    const message=id?deps.state.messages.find(item=>item.id===id):null;
    if(message?.meta?.expired){toast(message.meta.expired.reason==='tooLarge'?'原文件超过 8 MB，仅保存在原设备':message.meta.expired.reason?'原文件不可用':'语音已过期');return;}
    if(!safeAudio(data)){toast('这条语音没有可播放的音频');return;}
    const active=deps.speechSession;
    if(active?.voice&&active.id===id&&active.data===data){
      if(active.phase==='paused'){
        active.phase='loading';
        paintSpeech(active.id);
        return startSpeechAudio(active);
      }
      active.phase='paused';
      if(active.nativeAudio)void window.PipiNativeHost.pauseVoice(active.nativeId);else active.audio?.pause();
      paintSpeech(active.id);
      return;
    }
    stopSpeech();
    // Capture the user's choice before playing clears the unread flag.
    const continuous=message?.sender==='assistant'&&message.type==='voice'&&message.meta?.voiceUnread===true;
    const session={id,data,voice:true,getSource,roleId:message?.roleId,continuous,phase:'loading'};deps.speechSession=session;
    return startSpeechAudio(session);
  }
  window.PipiNativeHost?.on?.('voice-playback',event=>{
    const session=deps.speechSession;if(!session?.nativeAudio||session.nativeId!==event.id)return;
    if(event.phase==='ended'){finishSpeechAudio(session);return;}
    if(event.phase==='error'){session.nativeAudio=false;session.nativeFailed=true;void startSpeechAudio(session);return;}
    if(event.phase==='playing'&&session.phase==='paused'){void window.PipiNativeHost.pauseVoice(session.nativeId);return;}
    if(event.phase==='playing')markHeard(session);
    session.phase=event.phase;paintSpeech(session.id);
  });
  function syncDictationState(){
    const session=deps.recordingSession?.mode==='dictation'?deps.recordingSession:null,phase=session?.phase||'',button=deps.view.querySelector('.compose-dictation'),status=deps.view.querySelector('.dictation-status');
    const hold=deps.view.querySelector('[data-record]');
    if(hold){
      hold.disabled=!!((deps.recordingSession&&deps.recordingSession.mode!=='hold'));
      hold.classList.toggle('recording',deps.recordingSession?.mode==='hold'&&deps.recordingSession.phase==='recording');
      hold.textContent=deps.recordingSession?.mode==='voice'?'正在发送…':deps.recordingSession?.mode==='text'?'正在转文字…':'按住 说话';
    }
    if(button){button.classList.toggle('recording',phase==='recording');button.classList.toggle('transcribing',!!deps.dictationBusy);button.classList.toggle('requesting',phase==='requesting');button.setAttribute('aria-pressed',String(phase==='recording'));button.disabled=!!(deps.dictationBusy);button.setAttribute('aria-label',phase==='recording'?'停止录音并转换为文字':phase==='requesting'?'取消语音输入':deps.dictationBusy?'正在转换为文字':'语音转文字');}
    if(status){status.hidden=!session;const text=status.querySelector('span');if(text)text.textContent=phase==='requesting'?'正在请求麦克风…':phase==='recording'?'正在听，点完成转换为文字':phase==='awaiting-composition'?'识别完成，结束文字输入后加入草稿':'正在转换为文字…';status.querySelector('[data-action=finish-dictation]').disabled=phase!=='recording';}
  }
  function releaseMicrophone(session){
    clearTimeout(session.timer);
    session.stream?.getTracks().forEach(track=>track.stop());
    session.stream=null;
    if(session.volumeContext){session.volumeContext.close?.().catch(()=>{});session.volumeContext=null;}
  }
  function releaseRecordingSession(session){
    releaseMicrophone(session);
    session.hold?.dismiss();
    if(deps.recordingSession!==session)return;
    session.transcribeController?.abort();
    if(session.card?.isConnected){deps.modalCloseCallback=null;closeModal();}session.card=null;
    session.blob=null;session.chunks=[];
    deps.recordingSession=null;deps.dictationBusy=false;syncComposerControls();
    if(session.hold&&deps.pendingRender)requestAnimationFrame(()=>{
      if(deps.pendingRender&&!deps.recordingSession&&!deps.modalOpen&&deps.route.name==='chat'&&deps.route.arg===session.roleId)refresh();
    });
  }
  function applyDictationTranscript(session){
    if(deps.recordingSession!==session||session.cancelled||!session.transcript)return;
    if(deps.route.name!=='chat'||deps.route.arg!==session.roleId||document.hidden){session.cancelled=true;releaseRecordingSession(session);return;}
    if(deps.composeComposing){session.phase='awaiting-composition';syncDictationState();return;}
    insertComposerText(session.transcript);releaseRecordingSession(session);
  }
  function recordingError(error,retained){
    const suffix=retained?'，原语音已保留':'';
    if(error.code==='NETWORK_TIMEOUT')return '语音转文字请求超时，请稍后重试'+suffix;
    if(error.code==='NETWORK_ERROR'||error.name==='TypeError')return '网络连接失败，请检查网络'+suffix;
    if(error.status===429)return '语音转文字请求过多，请稍后重试'+suffix;
    const message=String(error.message||'').replace(/https?:\/\/[^\s<>"']+/gi,'[服务地址已隐藏]').replace(/\bBearer\s+[\w.-]+/gi,'[密钥已隐藏]').replace(/\bsk-[\w-]+/gi,'[密钥已隐藏]').replace(/((?:api[_-]?key|token|authorization)["']?\s*[:=]\s*["']?)[^\s,"'}]+/gi,'$1[已隐藏]').replace(/<[^>]*>/g,'').slice(0,200);
    if(/[\u3400-\u9fff]/.test(message))return message;
    return (error.status===401||error.status===403?'语音转文字服务鉴权失败，请检查模型配置':error.status>=500?'语音转文字服务暂时不可用（HTTP '+error.status+'）':'语音转文字没有返回可用文字')+suffix;
  }
  function paintVoiceConfirm(session){
    const card=session.card;if(!card?.isConnected)return;
    const ready=session.phase==='editing',failed=session.phase==='failed',sending=!!session.sending;
    const showEditor=ready||(sending&&session.mode==='text');
    card.querySelector('.voice-confirm-loading').hidden=ready||failed||sending;
    const textarea=card.querySelector('.voice-confirm-text');textarea.hidden=!showEditor;textarea.disabled=sending;
    const error=card.querySelector('.voice-confirm-error');error.hidden=sending||!session.error;error.textContent=session.error||'';
    const original=card.querySelector('[data-voice-original]');original.classList.toggle('is-primary',failed);
    original.disabled=sending;original.textContent=sending&&session.mode==='voice'?'正在发送…':'改发原语音';
    const confirm=card.querySelector('[data-voice-confirm]');
    confirm.disabled=sending||!ready||!textarea.value.trim();
    confirm.textContent=sending&&session.mode==='text'?'正在发送…':'确认发送';
  }
  function openVoiceConfirm(session){
    overlay.lastElementChild?.sheetExit?.finish();
    deps.modalReturnFocus=deps.view.querySelector('[data-record]');deps.modalOpen=true;deps.modalCloseCallback=()=>{if(deps.recordingSession===session)stopRecording(true);};trackModalHistory();
    const seconds=Math.round(session.durationMs/1000),duration=String(Math.floor(seconds/60)).padStart(2,'0')+':'+String(seconds%60).padStart(2,'0');
    overlay.innerHTML=`<div class="overlay-mask" data-voice-cancel></div><section class="modal-sheet voice-confirm-card" role="dialog" aria-modal="true" aria-label="语音转文字确认" tabindex="-1"><div class="voice-confirm-heading"><span>语音转文字 · 可修改错别字</span><time>${duration}</time></div><div class="voice-confirm-loading" role="status"><div class="pipi-skeleton"></div><div class="pipi-skeleton"></div>正在转为文字…</div><textarea class="voice-confirm-text" maxlength="16000" aria-label="确认发送的文字" hidden></textarea><div class="voice-confirm-error" role="alert" hidden></div><div class="voice-confirm-actions"><button type="button" data-voice-cancel>取消</button><button type="button" data-voice-original>改发原语音</button><button type="button" data-voice-confirm disabled>确认发送</button></div></section>`;
    syncOverlayState();const card=session.card=overlay.querySelector('.voice-confirm-card');
    overlay.querySelectorAll('[data-voice-cancel]').forEach(button=>button.onclick=()=>closeModal());
    card.querySelector('[data-voice-original]').onclick=()=>sendRecordedMessage(session);
    card.querySelector('[data-voice-confirm]').onclick=()=>sendRecordedMessage(session,card.querySelector('textarea').value.trim());
    card.querySelector('textarea').oninput=()=>paintVoiceConfirm(session);
    queueMicrotask(()=>{if(card.isConnected)card.querySelector('button').focus({preventScroll:true});});
  }
  function recordingAudio(session){
    if(!session.audioPromise){
      const pending=(async()=>{
        const wav=await window.PipiAudio.recordingWav(session.blob);
        if(wav.size>8*1024*1024)throw new Error('录音过大，请缩短后重试');
        if(session.cancelled||deps.recordingSession!==session)return;
        session.wav=wav;
        const url=await uploadMedia(wav);session.uploadedAudio=url;return url;
      })().catch(error=>{if(session.audioPromise===pending)session.audioPromise=null;throw error;});
      session.audioPromise=pending;
    }
    return session.audioPromise;
  }
  async function sendRecordedMessage(session,text){
    if(session.cancelled||deps.recordingSession!==session||session.sending||text!==undefined&&!text)return;
    session.sending=true;session.mode=text===undefined?'voice':'text';session.phase='sending';session.transcribeController?.abort();
    paintVoiceConfirm(session);
    if(!session.requestId||session.requestText!==text){
      session.requestId=crypto.randomUUID();
      session.requestText=text;
    }
    let sent=false;
    try{
      const item={roleId:session.roleId,requestId:session.requestId,quote:quotedMessage(session.quoteId,session.roleId)?.id||'',text:text||''};
      if(text===undefined){
        const wav=session.wav||await window.PipiAudio.recordingWav(session.blob);
        if(wav.size>8*1024*1024)throw Error('录音过大，请缩短后重试');
        item.audio=await deps.readBlobData(wav);item.durationMs=session.durationMs;item.uploadedAudio=session.uploadedAudio;
      }
      const current=()=>!session.cancelled&&deps.recordingSession===session&&deps.route.name==='chat'&&deps.route.arg===session.roleId;
      if(!current())return;
      await deps.withChatModel(current,()=>deps.submitOutgoing(item,()=>{
        sent=true;
        if(current()){
          if(!deps.composeText&&!deps.composeImage&&deps.quoteId===session.quoteId)deps.quoteId='';
          deps.forceBottomRole=session.roleId;releaseRecordingSession(session);
        }
      }));
      if(!sent&&current())throw Error('语音未发送，已保留录音。');
    }catch(error){if(!session.cancelled&&deps.recordingSession===session){
      session.error=error.message||'语音发送失败，请重试';toast(session.error);if(error.state)receiveState(error.state);
      if(!session.card?.isConnected)openVoiceConfirm(session);
      session.phase=session.card.querySelector('textarea').value.trim()?'editing':'failed';
    }}
    finally{removePendingSend(session.requestId);session.sending=false;if(deps.recordingSession===session){if(sent)releaseRecordingSession(session);else{paintVoiceConfirm(session);syncComposerControls();}if(deps.route.name==='chat'&&deps.route.arg===session.roleId)refresh();}}
  }
  async function finishRecording(session){
    if(session.cancelled||deps.recordingSession!==session)return;
    const durationMs=session.durationMs,chunks=session.chunks;
    if(!chunks.length){toast('没有录到声音，请按住稍久一点再试');releaseRecordingSession(session);return;}
    if(durationMs<500){toast('说话时间太短');releaseRecordingSession(session);return;}
    const mime=String(session.recorder?.mimeType||chunks[0]?.type||'').split(';')[0].trim();
    session.blob=new Blob(chunks,mime?{type:mime}:undefined);
    if(session.blob.size>8*1024*1024){toast('录音过大，请缩短后重试');releaseRecordingSession(session);return;}
    if(session.mode==='voice'){await sendRecordedMessage(session);return;}
    const confirm=session.mode==='text';session.phase='transcribing';deps.dictationBusy=!confirm;
    if(confirm){
      openVoiceConfirm(session);
      if(!(window.PipiStateSync?.needsMetadata?.()&&sessionWritable())&&!window.PipiEngine?.serviceReady('stt')){session.phase='failed';session.error='未配置语音转文字模型，已保留原语音';paintVoiceConfirm(session);toast(session.error);return;}
    }
    syncComposerControls();
    const controller=session.transcribeController=new AbortController();
    try{
      const audio=await recordingAudio(session);
      if(session.cancelled||deps.recordingSession!==session||controller.signal.aborted)return;
      const result=await api('/api/voice/transcribe',{audio,roleId:session.roleId},undefined,false,{signal:controller.signal});
      if(session.cancelled||deps.recordingSession!==session||controller.signal.aborted)return;
      const text=String(result.text||'').trim();if(!text)throw Error(confirm?'没有识别到文字，原语音已保留':'没有识别到文字，请重新听写');
      if(confirm){session.phase='editing';session.card.querySelector('textarea').value=text;paintVoiceConfirm(session);}
      else{session.transcript=text;applyDictationTranscript(session);}
    }catch(error){if(!session.cancelled&&deps.recordingSession===session&&!controller.signal.aborted){if(confirm){session.phase='failed';session.error=recordingError(error,true);paintVoiceConfirm(session);}else toast(recordingError(error,false));if(error.state)receiveState(error.state);}}
    finally{
      if(!confirm&&deps.recordingSession===session&&session.phase!=='awaiting-composition')releaseRecordingSession(session);
    }
  }
  function androidVoiceRecorder(token){
    const command=action=>window.PipiNativeHost?.capabilities.voiceCapture?window.PipiNativeHost.voiceCapture(action):window.prompt('pipi-recording:'+token,action);
    return {
      state:'inactive',mimeType:'audio/wav',
      start(){
        const reply=command('start');
        if(reply==='permission')return false;
        if(reply!=='ok')throw new Error(reply||'录音已取消');
        this.state='recording';
        return true;
      },
      stop(){
        this.state='inactive';
        if(!this.onstop){command('cancel');return;}
        const reply=command('finish');
        if(reply?.startsWith('url:')){
          const mediaUrl=reply.slice(4);
          window.PipiNetwork.request(mediaUrl,{credentials:'same-origin',responseType:'blob'}).then(r=>{
            if(!r.ok)throw new Error('录音读取失败');
            return r.blob();
          }).then(blob=>{
            this.mimeType=blob.type||'audio/wav';
            this.ondataavailable?.({data:blob});
            this.onstop?.();
          }).catch(()=>this.onerror?.());
          return;
        }
        if(reply?.startsWith('wav:')){
          this.mimeType='audio/wav';
          const bytes=Uint8Array.from(atob(reply.slice(4)),c=>c.charCodeAt(0));
          this.ondataavailable?.({data:new Blob([bytes],{type:'audio/wav'})});
          this.onstop?.();
          return;
        }
        if(!reply?.startsWith('audio:')){this.onerror?.();return;}
        this.mimeType='audio/mp4';
        const bytes=Uint8Array.from(atob(reply.slice(6)),c=>c.charCodeAt(0));
        this.ondataavailable?.({data:new Blob([bytes],{type:'audio/mp4'})});
        this.onstop?.();
      },
    };
  }
  window.addEventListener('pipi-recording-interrupted',()=>{
    if(deps.recordingSession){stopRecording(true);toast('录音中断，请重新按住说话');}
  });
  async function startRecording(mode,hold) {
    if(!sessionWritable()&&(mode==='dictation'||!deps.mayQueueChat())){hintOfflineWrite();toast('请先联网确认登录和模型，当前可继续写文字草稿。');return;}
    if(deps.recordingSession||deps.dictationBusy)return;
    const nativeToken=document.querySelector('meta[name="pipi-recording"]')?.content;
    const AudioCtx=window.AudioContext||window.webkitAudioContext;
    const canWebRecord=Boolean(navigator.mediaDevices?.getUserMedia&&(window.MediaRecorder||AudioCtx));
    if(!nativeToken&&!canWebRecord){
      toast(window.isSecureContext===false?'这个网址无法使用麦克风，请用 HTTPS 网址再试。':'当前设备暂时无法录音，你仍然可以发文字和图片。');
      return;
    }
    if(mode==='dictation'&&!(window.PipiStateSync?.needsMetadata?.()&&sessionWritable())&&!window.PipiEngine?.serviceReady('stt')){toast('请先在「发现 → 模型配置」里选择「语音转文字」模型。');return;}
    const input=deps.view.querySelector('#compose-text');if(input){deps.composerSelection=readComposerSelection(input);}
    // Create AudioContext synchronously inside user gesture so iOS Safari unlocks WebAudio cleanly.
    let gestureCtx=null;
    if(!nativeToken&&AudioCtx){
      try{gestureCtx=new AudioCtx();if(gestureCtx.state==='suspended')gestureCtx.resume?.().catch(()=>{});}catch{gestureCtx=null;}
    }
    const session={mode,hold,roleId:deps.route.arg,quoteId:quotedMessage(deps.quoteId)?.id||'',phase:'requesting',cancelled:false,chunks:[],volumeContext:gestureCtx};
    deps.recordingSession=session;syncComposerControls();
    hold?.signal.addEventListener('abort',()=>{if(deps.recordingSession===session)stopRecording(true);},{once:true});
    try{
      const isIOSWebKit=/iP(?:hone|ad|od)|Macintosh/i.test(navigator.userAgent)&&('ontouchend' in document)||/AppleWebKit/i.test(navigator.userAgent)&&!/Chrome|Chromium|Edg|Firefox/i.test(navigator.userAgent);
      let usePcmDirect=false;
      if(nativeToken){
        // Yield once so pointerdown finishes and ACKs mobile touch before synchronous native bridge runs.
        await new Promise(resolve=>setTimeout(resolve,0));
        if(session.cancelled||deps.recordingSession!==session||deps.route.name!=='chat'||deps.route.arg!==session.roleId||document.hidden){releaseRecordingSession(session);return;}
        session.recorder=androidVoiceRecorder(nativeToken);
      }else{
        session.stream=await navigator.mediaDevices.getUserMedia({audio:true});
        if(session.cancelled||deps.recordingSession!==session||deps.route.name!=='chat'||deps.route.arg!==session.roleId||document.hidden){releaseRecordingSession(session);return;}
        if((isIOSWebKit||!window.MediaRecorder)&&window.PipiAudio?.createPcmRecorder&&AudioCtx){
          usePcmDirect=true;
          session.recorder=window.PipiAudio.createPcmRecorder(session.stream,gestureCtx);
        }else{
          const canCheck=typeof MediaRecorder.isTypeSupported==='function';
          const mime=canCheck?['audio/webm;codecs=opus','audio/mp4;codecs=mp4a.40.2','audio/mp4','audio/webm','audio/ogg;codecs=opus'].find(t=>MediaRecorder.isTypeSupported(t)):'';
          session.recorder=new MediaRecorder(session.stream,mime?{mimeType:mime}:undefined);
        }
      }
      session.recorder.ondataavailable=event=>{if(!session.cancelled&&event?.data?.size)session.chunks.push(event.data);};
      session.recorder.onerror=()=>{if(deps.recordingSession===session){stopRecording(true);toast('录音中断，请重新按住说话');}};
      session.recorder.onstop=()=>{
        releaseMicrophone(session);
        if(deps.recordingSession!==session||session.cancelled)return;
        if(session.durationMs==null)session.durationMs=Math.min(60000,Date.now()-session.startedAt);
        session.phase='recorded';
        if(session.mode==='hold')session.hold.capped();else void finishRecording(session);
      };
      const started=nativeToken||usePcmDirect?session.recorder.start():session.recorder.start(250);
      if(started===false){releaseRecordingSession(session);if(hold)toast('第一次录音，请松手后允许使用麦克风');return;}
      session.startedAt=Date.now();session.phase='recording';
      session.timer=setTimeout(()=>{if(deps.recordingSession===session)stopRecording(false);},60000);
      syncComposerControls();
      if(!hold)return;
      let level;
      if(nativeToken&&typeof window.PipiNativeHost?.recordingLevel==='number'){
        level=()=>window.PipiNativeHost.recordingLevel;
      }else if(usePcmDirect&&typeof session.recorder.level==='function'){
        level=session.recorder.level;
      }else if(session.stream&&!isIOSWebKit&&AudioCtx){
        try{
          const context=gestureCtx&&gestureCtx.state!=='closed'?gestureCtx:new AudioCtx(),analyser=context.createAnalyser();
          session.volumeContext=context;analyser.fftSize=512;
          context.createMediaStreamSource(session.stream).connect(analyser);
          const samples=new Uint8Array(analyser.fftSize);
          level=()=>{
            if(!session.volumeContext)return 0;
            analyser.getByteTimeDomainData(samples);
            let power=0;for(let i=0;i<samples.length;i++){const v=(samples[i]-128)/128;power+=v*v;}
            return Math.min(1,Math.sqrt(power/samples.length)*6);
          };
        }catch{level=undefined;}
      }
      return {level,elapsed:()=>Math.min(60000,Date.now()-session.startedAt),canTranscribe:window.PipiStateSync?.needsMetadata?.()||window.PipiEngine?.serviceReady('stt'),stop(choice){
        if(deps.recordingSession!==session)return;
        session.mode=choice;
        if(session.phase==='recorded')void finishRecording(session);else stopRecording(false);
      }};
    }catch(err){
      const errName=err&&err.name,errMsg=(err&&err.message)||'请检查麦克风权限后重试';
      const permError=['NotAllowedError','PermissionDeniedError','NotFoundError','NotReadableError'].includes(errName);
      if((deps.recordingSession===session&&!session.cancelled)||permError){
        if(deps.recordingSession===session)releaseRecordingSession(session);
        else releaseMicrophone(session);
        toast(errName==='NotAllowedError'||errName==='PermissionDeniedError'
          ?(/\bPipiPhoneAndroid\//.test(navigator.userAgent)?'麦克风权限未开启，请在系统设置中允许屁屁机录音':'麦克风权限未开启，请在浏览器设置中允许录音')
          :errName==='NotFoundError'?'没有检测到可用的麦克风'
          :errName==='NotReadableError'?'麦克风正被其他应用占用，请稍后再试'
          :'无法开始录音：'+errMsg);
      }else{
        releaseMicrophone(session);
      }
    }
  }
  function stopRecording(cancel=false) {
    const session=deps.recordingSession;
    if(!session)return;
    if(cancel||session.phase==='requesting'){
      session.cancelled=true;session.chunks=[];
      if(session.recorder&&session.recorder.state!=='inactive'){
        session.recorder.ondataavailable=null;session.recorder.onstop=null;
        try{session.recorder.stop();}catch{}
      }
      releaseRecordingSession(session);
    }else if(session.recorder&&session.recorder.state!=='inactive'){
      session.durationMs=Math.min(60000,Date.now()-session.startedAt);
      if(session.durationMs<500){
        session.cancelled=true;session.chunks=[];
        session.recorder.ondataavailable=null;session.recorder.onstop=null;
        try{session.recorder.stop();}catch{}
        releaseRecordingSession(session);
        toast('说话时间太短');
        return;
      }
      session.phase='stopping';if(session.mode==='dictation')deps.dictationBusy=true;
      try{session.recorder.stop();syncComposerControls();}
      catch{releaseRecordingSession(session);toast('录音中断，请重新按住说话');}
    }
  }
  return {
    speechIndicator, renderVoiceTranscript, transcribeMessage, paintSpeech, stopSpeech,
    startSpeechAudio, speakMessage, playAudio, syncDictationState, applyDictationTranscript,
    startRecording, stopRecording
  };
  };
})();
