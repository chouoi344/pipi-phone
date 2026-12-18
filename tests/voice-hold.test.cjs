'use strict';
const {appSource,appFunction,linkAppDependencies}=require('./fixtures/app-source.cjs');
// Exercise the production recording/dispatch functions without a microphone or provider.
const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const source = fs.readFileSync(path.join(__dirname, '../public/app.js'), 'utf8');
const turn = () => new Promise(resolve => setImmediate(resolve));
const funcs = ['startRecording','stopRecording','finishRecording','releaseMicrophone','releaseRecordingSession','applyDictationTranscript','recordingError','paintVoiceConfirm','recordingAudio','sendRecordedMessage','showPendingSend','removePendingSend'];
function fixture({enabled=['voiceUnderstanding','stt'], metadata=false, microphone, writable=true, recognize=async()=>({text:'到了'}),upload=async()=>({url:'/api/media/'+'a'.repeat(64)+'.wav'}),send=async()=>({state:{}})} = {}) {
  const calls=[],uploads=[], notices=[], tracks=[], timers=new Set();
  let time=1000;
  class Recorder {
    constructor(stream){this.stream=stream;this.mimeType='audio/webm';this.state='inactive';}
    static isTypeSupported(){return true;}
    start(){this.state='recording';}
    stop(){
      this.state='inactive';
      queueMicrotask(()=>{this.ondataavailable?.({data:new Blob(['sample'])});this.onstop?.();});
    }
  }
  class Reader {readAsDataURL(){this.result='data:audio/wav;base64,dGVzdA==';this.onload();}}
  const stream=()=>{const track={ended:false,stop(){this.ended=true;}};tracks.push(track);return {getTracks:()=>[track]};};
  const scope=vm.createContext({
    mayQueueChat:()=>writable,withChatModel:(current,send)=>current()&&send(),
    readBlobData:async wav=>wav,
    async submitOutgoing(item,stored){
      const {roleId,requestId,text,quote,durationMs}=item;
      const body={roleId,requestId,quoteId:quote};
      scope.pendingSends.set(requestId,item);
      try{
        if(item.audio){
          const session=scope.testUI.session();
          body.audio=session.uploadedAudio||=await scope.uploadMedia(item.audio);
          body.durationMs=durationMs;
        }else body.text=text;
        await scope.api(item.audio?'/api/chat/send':'/api/chat',body);
        stored();return true;
      }finally{scope.pendingSends.delete(requestId);}
    },
    sessionWritable:()=>writable,hintOfflineWrite:()=>notices.push('已探测连接'),
    window:{PipiStateSync:{needsMetadata:()=>metadata},MediaRecorder:Recorder,PipiEngine:{serviceReady:kind=>enabled.includes(kind),resetActivity(){}},PipiAudio:{recordingWav:async x=>x}},
    navigator:{mediaDevices:{getUserMedia:()=>microphone?microphone(stream):Promise.resolve(stream())}},
    Date:{now:()=>time},AbortController, Blob,FileReader:Reader,MediaRecorder:Recorder,crypto:require('node:crypto').webcrypto,
    pendingSends:new Map(),view:{querySelector(){return null;}},document:{hidden:false,querySelector(){return null;}},syncComposerControls(){},refresh(){},receiveState(){},
    setTimeout(fn){timers.add(fn);return fn;},clearTimeout(fn){timers.delete(fn);},
    async apiRaw(url,blob){uploads.push({url,blob});return upload(blob);},
    async api(url,body){calls.push([url,JSON.parse(JSON.stringify(body))]);return url==='/api/voice/transcribe'?recognize():send(url,body);},
    closeModal(){const card=scope.testUI.session()?.card;if(card)card.isConnected=false;},afterOverlayBack:async()=>{},toast:text=>notices.push(text)
  });
  linkAppDependencies(scope);
  vm.runInContext(
    "let modalCloseCallback=null;let binaryMedia=true;let recordingSession=null,dictationBusy=false,sending=false,composeComposing=false,composeText='已有草稿',composeImage='',quoteId='q1',forceBottomRole='',pendingRender=false;let route={name:'chat',arg:'alice'};const state={messages:[{id:'q1',roleId:'alice'}]};"+
    source.match(/^  function quotedMessage.*$/m)[0]+'\n'+appFunction('uploadMedia','media-upload')+'\n'+
    funcs.map(name=>appFunction(name,'voice-session','app')).join('\n')+
    "\nfunction openVoiceConfirm(session){const parts=Object.fromEntries(['.voice-confirm-loading','.voice-confirm-text','.voice-confirm-error','[data-voice-original]','[data-voice-confirm]','textarea'].map(key=>[key,{value:'',classList:{toggle(){}},hidden:false,disabled:false,textContent:''}]));parts['.voice-confirm-text']=parts.textarea;session.card={isConnected:true,querySelector:key=>parts[key]};}globalThis.testUI={begin:controls=>startRecording('hold',controls),leave(){stopRecording(true);route.arg='bob';},draft:()=>[composeText,quoteId],session:()=>recordingSession,confirm:text=>sendRecordedMessage(recordingSession,text??recordingSession.card.querySelector('textarea').value),original:()=>sendRecordedMessage(recordingSession)};",scope);
  return {begin(){
    const ctl=new AbortController(),state={dismissed:false,capped:false};
    const ready=scope.testUI.begin({signal:ctl.signal,dismiss(){state.dismissed=true;},capped(){state.capped=true;}});
    return {ready,state,cancel:()=>ctl.abort()};
  },dictate:()=>scope.startRecording('dictation'),leave:scope.testUI.leave,draft:()=>[...scope.testUI.draft()],session:scope.testUI.session,confirm:scope.testUI.confirm,original:scope.testUI.original,cancel:()=>scope.stopRecording(true),
  advance:(ms=900)=>{time+=ms;},cap:()=>{for(const f of [...timers])f();},calls,uploads,notices,tracks,pending:scope.pendingSends};
}
test('hold: offline capture preserves the quoted draft without opening the microphone',async()=>{
  const offline=fixture({writable:false});
  await offline.begin().ready;
  assert.equal(offline.tracks.length,0);assert.equal(offline.uploads.length,0);assert.equal(offline.calls.length,0);
  assert.deepEqual(offline.draft(),['已有草稿','q1']);assert.match(offline.notices.join(' '),/联网/);assert.ok(offline.notices.includes('已探测连接'));
});
test('hold: original audio sends without STT while a transcription waits for edited confirmation',async()=>{
 const voice=fixture({enabled:[]}),control=await voice.begin().ready;voice.advance();control.stop('voice');await turn();assert.deepEqual(voice.calls.map(([url])=>url),['/api/chat/send']);assert.equal(voice.calls[0][1].durationMs,900);assert.equal(voice.uploads.length,1);assert.deepEqual(voice.draft(),['已有草稿','q1']);
 const f=fixture({enabled:['stt']}),text=await f.begin().ready;f.advance();text.stop('text');await turn();assert.deepEqual(f.calls.map(([url])=>url),['/api/voice/transcribe']);assert.equal(f.session().phase,'editing');assert.ok(f.session().blob instanceof Blob);await f.confirm('修改后确认的文字');assert.deepEqual(f.calls.map(([url])=>url),['/api/voice/transcribe','/api/chat']);assert.equal(f.calls[1][1].text,'修改后确认的文字');assert.equal(f.calls[1][1].audio,undefined);assert.equal(f.calls[1][1].quoteId,'q1');assert.deepEqual(f.draft(),['已有草稿','q1']);assert.equal(f.session(),null);
});

test('hold: missing STT retains the recording and only explicit original-audio selection sends',async()=>{
 const f=fixture({enabled:[]}),control=await f.begin().ready;assert.equal(control.canTranscribe,false);f.advance();control.stop('text');await turn();assert.equal(f.calls.length,0);assert.equal(f.uploads.length,0);assert.equal(f.session().phase,'failed');assert.match(f.session().error,/未配置语音转文字模型，已保留原语音/);await f.original();assert.deepEqual(f.calls.map(([url])=>url),['/api/chat/send']);assert.equal(f.uploads.length,1);
 const cancel=fixture(),held=cancel.begin();await held.ready;held.cancel();await turn();assert.deepEqual(cancel.calls,[]);assert.equal(cancel.tracks[0].ended,true);
});

test('hold: failed and empty transcription preserve the blob, expose safe Chinese errors and never blind-send',async()=>{
 for(const recognize of [async()=>{throw Object.assign(Error('识别服务拒绝 sk-private-key token=secret https://provider.invalid/private'),{status:503});},async()=>({text:'  '})]){
  const f=fixture({recognize}),control=await f.begin().ready;f.advance();control.stop('text');await turn();assert.deepEqual(f.calls.map(([url])=>url),['/api/voice/transcribe']);assert.equal(f.session().phase,'failed');assert.doesNotMatch(f.session().error,/sk-private|secret|provider.invalid/);assert.ok(f.session().blob instanceof Blob);await Promise.all([f.original(),f.original()]);assert.equal(f.uploads.length,1);assert.equal(f.calls.filter(([url])=>url==='/api/chat/send').length,1);
 }
});

test('hold: original audio can be chosen while transcription is pending and late text is ignored',async()=>{
 let complete;const f=fixture({recognize:()=>new Promise(resolve=>complete=resolve)}),control=await f.begin().ready;f.advance();control.stop('text');await turn();const controller=f.session().transcribeController;await f.original();assert.equal(controller.signal.aborted,true);complete({text:'不应盲发的晚到文字'});await turn();assert.deepEqual(f.calls.map(([url])=>url),['/api/voice/transcribe','/api/chat/send']);assert.equal(f.uploads.length,1);assert.equal(f.session(),null);
});

test('hold: a failed transcription upload can retry the same recording as original audio',async()=>{
 let attempts=0;const audio='/api/media/'+'b'.repeat(64)+'.wav';
 const f=fixture({upload:async()=>{if(++attempts===1)throw Object.assign(Error('network down'),{code:'NETWORK_ERROR'});return {url:audio};}}),control=await f.begin().ready;
 f.advance();control.stop('text');await turn();
 const session=f.session(),blob=session.blob;
 assert.equal(session.phase,'failed');assert.equal(session.audioPromise,null);assert.ok(blob instanceof Blob);assert.match(session.error,/网络连接失败/);assert.deepEqual(f.calls,[]);
 await Promise.all([f.original(),f.original()]);
 assert.equal(f.uploads.length,2);assert.equal(f.uploads[0].blob,blob);assert.equal(f.uploads[1].blob,blob);
 assert.deepEqual(f.calls.map(([url])=>url),['/api/chat/send']);assert.equal(f.calls[0][1].audio,audio);assert.equal(f.calls[0][1].durationMs,900);assert.equal(f.calls[0][1].quoteId,'q1');assert.equal(f.session(),null);assert.equal(f.pending.size,0);
});

test('hold: a failed text send retains its confirmation card, edited draft and recording for retry',async()=>{
 let attempts=0;const f=fixture({send:async()=>{if(++attempts===1)throw Error('发送失败，请重试');return {state:{}};}}),control=await f.begin().ready;
 f.advance();control.stop('text');await turn();
 const session=f.session(),blob=session.blob,card=session.card,textarea=card.querySelector('textarea');textarea.value='确认卡里改过的文字';
 await f.confirm();
 assert.equal(f.session(),session);assert.equal(session.blob,blob);assert.equal(session.card,card);assert.equal(card.isConnected,true);assert.equal(session.sending,false);assert.equal(session.phase,'editing');assert.equal(textarea.value,'确认卡里改过的文字');assert.equal(textarea.hidden,false);assert.equal(textarea.disabled,false);assert.equal(card.querySelector('[data-voice-confirm]').disabled,false);assert.equal(card.querySelector('[data-voice-original]').disabled,false);assert.equal(card.querySelector('.voice-confirm-error').hidden,false);assert.match(card.querySelector('.voice-confirm-error').textContent,/发送失败/);assert.equal(f.pending.size,0);assert.deepEqual(f.draft(),['已有草稿','q1']);
 await f.confirm();
 const sent=f.calls.filter(([url])=>url==='/api/chat');assert.equal(sent.length,2);assert.equal(sent[0][1].text,'确认卡里改过的文字');assert.deepEqual(sent[1][1],sent[0][1]);assert.equal(f.uploads.length,1);assert.equal(f.session(),null);assert.equal(session.blob,null);assert.equal(card.isConnected,false);assert.equal(f.pending.size,0);
});

test('hold: an original-audio send failure opens retry controls without reuploading successful audio',async()=>{
 let attempts=0;const f=fixture({send:async()=>{if(++attempts===1)throw Error('语音发送失败');return {state:{}};}}),control=await f.begin().ready;
 f.advance();control.stop('voice');await turn();
 const session=f.session(),blob=session.blob;
 assert.ok(blob instanceof Blob);assert.equal(session.phase,'failed');assert.equal(session.sending,false);assert.equal(session.card.isConnected,true);assert.equal(session.card.querySelector('[data-voice-original]').disabled,false);assert.equal(f.pending.size,0);
 await f.original();assert.equal(f.uploads.length,1);assert.equal(f.calls.length,2);assert.deepEqual(f.calls[1],f.calls[0]);assert.equal(f.session(),null);assert.equal(session.blob,null);
});

test('hold: changing failed text or choosing audio uses a request ID for the new payload',async()=>{
 let attempts=0;
 const f=fixture({send:async()=>{if(++attempts<3)throw Error('网络暂不可用');return {state:{}};}}),control=await f.begin().ready;
 f.advance();control.stop('text');await turn();
 await f.confirm('第一次确认');await f.confirm('修改后再提交');await f.original();
 const sent=f.calls.filter(([url])=>url!=='/api/voice/transcribe');
 assert.deepEqual(sent.map(([url])=>url),['/api/chat','/api/chat','/api/chat/send']);
 assert.equal(new Set(sent.map(([,body])=>body.requestId)).size,3);
 assert.equal(f.uploads.length,1);assert.equal(f.session(),null);
});

test('hold: cancelling while a send is pending prevents a late failure from restoring its recording',async()=>{
 let fail;const f=fixture({send:()=>new Promise((_resolve,reject)=>{fail=reject;})}),control=await f.begin().ready;
 f.advance();control.stop('text');await turn();
 const session=f.session(),card=session.card;card.querySelector('textarea').value='发送中的文字';const sending=f.confirm();await turn();
 assert.equal(card.querySelector('[data-voice-confirm]').disabled,true);assert.equal(card.querySelector('[data-voice-original]').disabled,true);assert.equal(f.pending.size,1);
 f.cancel();assert.equal(f.session(),null);assert.equal(session.blob,null);fail(Error('取消后的迟到错误'));await sending;
 assert.equal(f.session(),null);assert.equal(session.blob,null);assert.equal(card.isConnected,false);assert.equal(f.pending.size,0);assert.equal(f.notices.includes('取消后的迟到错误'),false);
});

test('hold: late microphone permission and late transcription cannot send after leaving',async()=>{
  let allow,complete;
  const denied=fixture({microphone:stream=>new Promise(resolve=>{allow=()=>resolve(stream());})}),held=denied.begin();
  held.cancel();allow();await held.ready;
  assert.deepEqual(denied.calls,[]);assert.equal(denied.tracks[0].ended,true);
  const f=fixture({recognize:()=>new Promise(resolve=>{complete=resolve;})}),control=await f.begin().ready;
  f.advance();control.stop('text');await turn();f.leave();complete({text:'不要发到另一个对话'});await turn();
  assert.deepEqual(f.calls.map(x=>x[0]),['/api/voice/transcribe']);assert.equal(f.session(),null);
});
test('hold: the 60-second cap releases the microphone and waits for the final gesture',async()=>{
  const f=fixture(),held=f.begin(),control=await held.ready;
  f.advance(60000);f.cap();await turn();assert.equal(held.state.capped,true);
  assert.equal(f.tracks[0].ended,true);assert.deepEqual(f.calls,[]);
  f.advance(9000);control.stop('voice');await turn();assert.equal(f.calls[0][1].durationMs,60000);
});

test('v2.1 hold: unknown cold metadata defers both voice choices to their actual server routes',async()=>{
 for(const choice of ['voice','text']){const f=fixture({enabled:[],metadata:true}),control=await f.begin().ready;assert.ok(control);f.advance();control.stop(choice);await turn();assert.equal(f.notices.length,0);assert.equal(f.uploads.length,1);assert.deepEqual(f.calls.map(([url])=>url),choice==='text'?['/api/voice/transcribe']:['/api/chat/send']);if(choice==='text')f.cancel();}
});
test('v2.1 dictation: an online cold cache can request the microphone before complete model metadata',async()=>{
 const f=fixture({enabled:[],metadata:true});await f.dictate();assert.equal(f.tracks.length,1);assert.equal(f.notices.length,0);f.leave();
});
