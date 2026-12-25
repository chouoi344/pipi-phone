// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const source=fs.readFileSync(path.join(__dirname,'../public/storage-ui.js'),'utf8'),turn=()=>new Promise(resolve=>setImmediate(resolve));
const report=(retention='forever',usage=null)=>({retention,usage,calculating:usage===null,lastCleanup:null,lastEarlyCleanup:null,migration:{status:'complete'}});
function fixture(api,{nativeHost,isLocalMode}={}){
 const events={},calls=[],toasts=[],received=[],modals=[],confirms=[];let route='storage',choice,closed=0;
 const buttons=new Map(['choose','save','retry'].map(name=>['[data-storage-'+name+']',{addEventListener:(event,fn)=>{events[name]=fn;},focus(){}}]));
 for(const name of ['clear','retry'])buttons.set('[data-native-cache-'+name+']',{addEventListener:(type,callback)=>{events['native-'+name]=callback;}});
 const P={api:async(url,body)=>{calls.push({url,body});return api(url,body);},refresh(){},esc:value=>String(value).replace(/[<&]/g,char=>char==='<'?'&lt;':'&amp;'),icons:{chevron:'>'},receiveState:state=>received.push(state),toast:value=>toasts.push(value),closeModal:()=>closed++,openModal:(...args)=>modals.push(args),confirmDialog:(...args)=>confirms.push(args)};
 P.isLocalMode=isLocalMode;
 const document={querySelector:selector=>selector==='#view'?{dataset:{route}}:selector==='#overlay > .page-editor'?{classList:{add(){}}}:buttons.get(selector)};
 const scope=vm.createContext({window:{Pipi:P,PipiNativeHost:nativeHost,PipiModels:{singleChoiceSheet:(...args)=>{choice=args;}}},document,requestAnimationFrame:fn=>fn(),setTimeout:()=>1,clearTimeout(){},Map,Number,Math,Date});vm.runInContext(source,scope);
 return {ui:scope.window.PipiStorage,calls,toasts,received,modals,confirms,events,route:value=>route=value,closed:()=>closed,async load(){scope.window.PipiStorage.enter();await turn();scope.window.PipiStorage.bind();},choose(value){events.choose();choice[3](String(value),{isConnected:true});},save:()=>events.save()};
}

test('Android local mode keeps originals and hides remote cache controls even after a late host response',async()=>{
 let local=true,reads=0;const listeners={};
 const nativeHost={platform:'android',capabilities:{mediaCompress:true},on:(event,fn)=>{listeners[event]=fn;},requestMediaCache(){reads++;return true;},clearMediaCache(){assert.fail('must not clear local media');}};
 const f=fixture(async()=>report(),{nativeHost,isLocalMode:()=>local});
 await f.load();listeners.capabilities();listeners['media-cache']({bytes:500,limit:1000});
 assert.equal(reads,0);assert.doesNotMatch(f.ui.render(),/本机缓存|这台手机的缓存/);
 local=false;listeners.capabilities();assert.equal(reads,1);
 listeners['media-cache']({bytes:1024,limit:2048});assert.match(f.ui.render(),/清理本机缓存/);
 local=true;listeners.capabilities();assert.doesNotMatch(f.ui.render(),/本机缓存/);
});

test('native cache controls appear only after capability negotiation and actual usage arrives',async()=>{
 const listeners={};let requested=0,cleared=0;
 const nativeHost={platform:'android',capabilities:{mediaCompress:false},on:(event,callback)=>{listeners[event]=callback;},requestMediaCache:()=>{requested++;return true;},clearMediaCache:()=>{cleared++;return true;}};
 const f=fixture(async()=>report(),{nativeHost});await f.load();assert.doesNotMatch(f.ui.render(),/这台手机的缓存/);assert.equal(requested,0);
 nativeHost.capabilities.mediaCompress=true;listeners.capabilities();assert.equal(requested,1);assert.match(f.ui.render(),/正在读取本机缓存/);
 listeners['media-cache']({bytes:1024*1024,limit:500*1024*1024});assert.match(f.ui.render(),/1 MB/);assert.match(f.ui.render(),/500 MB/);
 f.events['native-clear']();assert.equal(cleared,0);assert.equal(f.confirms.length,1);f.confirms[0][2]();assert.equal(cleared,1);assert.match(f.ui.render(),/正在清理/);
 listeners['media-cache']({bytes:0,limit:500*1024*1024});assert.match(f.ui.render(),/data-native-cache-clear disabled/);assert.doesNotMatch(f.ui.render(),/正在清理/);
 nativeHost.capabilities.mediaCompress=false;listeners.capabilities();assert.doesNotMatch(f.ui.render(),/这台手机的缓存/);
});

test('a web host cannot expose or clear an Android private cache',async()=>{
 let requests=0;const f=fixture(async()=>report(),{nativeHost:{platform:'web',capabilities:{mediaCompress:true},on(){},requestMediaCache(){requests++;},clearMediaCache(){requests++;}}});await f.load();assert.doesNotMatch(f.ui.render(),/这台手机的缓存/);assert.equal(requests,0);
});

test('native cache above its automatic limit keeps actual usage visible and cleanup available',async()=>{
 const listeners={};let cleared=0;
 const nativeHost={platform:'android',capabilities:{mediaCompress:true},on:(event,callback)=>{listeners[event]=callback;},requestMediaCache:()=>true,clearMediaCache:()=>{cleared++;return true;}};
 const f=fixture(async()=>report(),{nativeHost});await f.load();
 const limit=1024;listeners['media-cache']({bytes:limit+1024,limit});
 const html=f.ui.render();assert.match(html,/图片和语音<\/span><strong>2 KB/);assert.match(html,/自动清理上限<\/span><strong>1 KB/);assert.doesNotMatch(html,/本机缓存大小读取失败|data-native-cache-clear disabled/);
 f.events['native-clear']();assert.equal(f.confirms.length,1);f.confirms[0][2]();assert.equal(cleared,1);assert.match(f.ui.render(),/正在清理/);
});

test('native cache failures remain visible and never claim a successful clear',async()=>{
 const listeners={},nativeHost={platform:'android',capabilities:{mediaCompress:true},on:(type,callback)=>{listeners[type]=callback;},requestMediaCache:()=>true,clearMediaCache:()=>false};
 const f=fixture(async()=>report(),{nativeHost});await f.load();listeners['media-cache']({bytes:1024,limit:500*1024*1024});f.events['native-clear']();f.confirms[0][2]();assert.match(f.ui.render(),/暂时无法清理本机缓存/);assert.match(f.ui.render(),/1 KB/);
 listeners['media-cache']({bytes:-1,limit:500*1024*1024});assert.match(f.ui.render(),/本机缓存大小读取失败/);
});
test('storage shows pending statistics without inventing zero usage',async()=>{const f=fixture(async()=>report());await f.load();assert.match(f.ui.render(),/正在计算空间大小/);assert.doesNotMatch(f.ui.render(),/>0 MB</);});
test('storage chooser edits only its draft and apply uses the preview token',async()=>{const f=fixture(async(url,body)=>!body?report():body.preview?{requiresConfirmation:false,confirmationToken:'preview-token'}:{storage:report(30,{mediaBytes:1024,textBytes:2048,diskFreeBytes:4096,diskTotalBytes:8192}),state:{revision:2}});await f.load();f.choose(30);assert.equal(f.calls.length,1);assert.match(f.ui.render(),/30 天/);await f.save();assert.deepEqual(JSON.parse(JSON.stringify(f.calls.slice(1))),[{url:'/api/storage/retention',body:{retention:30,preview:true}},{url:'/api/storage/retention',body:{retention:30,confirmationToken:'preview-token'}}]);assert.equal(f.received[0].revision,2);assert.deepEqual(f.toasts,['保存时长已更新']);assert.match(f.ui.render(),/1 KB/);});
test('storage failed save keeps its selected duration and exposes the error',async()=>{const f=fixture(async(url,body)=>{if(body)throw new Error('隔离保存失败');return report();});await f.load();f.choose(7);await f.save();assert.match(f.ui.render(),/7 天/);assert.match(f.ui.render(),/隔离保存失败/);assert.equal(f.toasts.length,0);assert.equal(f.modals.length,0);});
test('storage changed candidates replace the current confirmation and require another click',async()=>{let applies=0;const f=fixture(async(url,body)=>!body?report():body.preview?{requiresConfirmation:true,affected:{images:3,voices:2,bytes:1024},confirmationToken:'first'}:++applies===1?{requiresConfirmation:true,affected:{images:4,voices:2,bytes:2048},confirmationToken:'second'}:{storage:report(7),state:{revision:3}});await f.load();f.choose(7);await f.save();assert.equal(f.modals.length,1);assert.match(f.modals[0][1],/3 张图片、2 条语音/);const copy={textContent:''},form={isConnected:true,querySelector:()=>copy},submit=f.modals[0][2];await submit(form);assert.match(copy.textContent,/资料已有变化.*4 张图片、2 条语音/);assert.equal(f.toasts.length,0);await submit(form);assert.equal(f.calls.at(-1).body.confirmationToken,'second');assert.equal(f.received[0].revision,3);assert.deepEqual(f.toasts,['保存时长已更新']);});
test('storage late preview cannot open a confirmation over a later page',async()=>{let finish;const f=fixture(async(url,body)=>body?new Promise(resolve=>finish=resolve):report());await f.load();f.choose(7);const task=f.save();await turn();f.route('settings');finish({requiresConfirmation:true,affected:{images:1,voices:0,bytes:1024},confirmationToken:'late'});await task;assert.equal(f.modals.length,0);assert.equal(f.calls.length,2);assert.equal(f.toasts.length,0);});
test('storage re-entry discards a late preview while keeping the new page usable',async()=>{let finish;const f=fixture(async(url,body)=>body?new Promise(resolve=>finish=resolve):report());await f.load();f.choose(7);const task=f.save();await turn();await f.load();finish({requiresConfirmation:true,affected:{images:1,voices:0,bytes:1024},confirmationToken:'late'});await task;assert.equal(f.modals.length,0);assert.match(f.ui.render(),/永久/);assert.doesNotMatch(f.ui.render(),/正在保存/);});


test('storage re-entry immediately keeps last result and ignores superseded reads',async()=>{let finish;let reads=0;const f=fixture(()=>++reads===1?report(30,{mediaBytes:1024,textBytes:0,diskFreeBytes:2048}):new Promise(resolve=>finish=resolve));await f.load();f.ui.enter();assert.match(f.ui.render(),/1 KB/);f.ui.reset();finish(report(7));await turn();assert.doesNotMatch(f.ui.render(),/1 KB|7 天/);});
test('storage refresh preserves an edited retention draft',async()=>{let reads=0;const f=fixture(async()=>report(++reads===1?30:90));await f.load();f.choose(7);await f.load();assert.match(f.ui.render(),/7 天/);});

test('P1-13: first storage entry explains the currently effective duration and its existing change entry',async()=>{for(const days of [30,7,90,'forever']){const f=fixture(async()=>report(days));await f.load();assert.match(f.ui.render(),new RegExp('cell-value">'+(days==='forever'?'永久':days+' 天')));assert.doesNotMatch(f.ui.render(),/当前生效：/);assert.match(f.ui.render(),/data-storage-choose/);}});
test('P1-13: an unsaved chooser draft does not change the displayed effective retention',async()=>{const f=fixture(async()=>report(30));await f.load();f.choose(7);assert.doesNotMatch(f.ui.render(),/当前生效：/);assert.match(f.ui.render(),/cell-value">7 天/);assert.equal(f.calls.length,1);});

test('migration card only appears while running and pressure deletion is gone',async()=>{
  for(const status of ['running','complete','failed','skipped']){
    const f=fixture(async()=>({...report(),migration:{status}}));await f.load();
    assert.equal(f.ui.render().includes('旧图片和语音整理'),status==='running');
    assert.match(f.ui.render(),/改短后，超过期限的原件会永久删除/);
    assert.doesNotMatch(f.ui.render(),/提前清理|硬盘空间不足/);
    f.ui.reset();
  }
});
