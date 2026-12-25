'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),os=require('node:os');
const {setImmediate:turn}=require('node:timers/promises');
const S=require('../lib/state.cjs'),R=require('../lib/engine/registry.cjs'),D=R.get('schedule'),Data=require('../lib/engine/schedule-data.cjs');
const T=require('../lib/engine/time.cjs'),Core=require('../lib/engine/schedule-core.cjs'),Weather=require('../lib/engine/schedule-weather.cjs');
const Panel=require('../lib/engine/life-panel.cjs'),Memory=R.get('memory'),Store=require('../lib/engine/memory-store.cjs');
const Models=require('../lib/engine/models.cjs'),Pool=require('../lib/engine/background-pool.cjs');
const day='2028-02-28',at=Date.parse(day+'T10:25:43Z'),tomorrow=T.addDays(day,1);
const full=Object.fromEntries(Data.PROFILE_FIELDS.map(k=>[k,'已填'+k]));
const slots=()=>Array.from({length:12},(_,i)=>({start:String(i*2).padStart(2,'0')+':00',end:i===11?'23:59':String(i*2+2).padStart(2,'0')+':00',activity:'读书'+i,scene:'书店',phone:'free',outfitType:'outdoor'}));
function fixture(t,{disk=false,empty=false}={}){
 const s=require('../scripts/sample-data.cjs').sampleState(),roleId=s.roles[0].id;
 s.messages=[];s.settings.timezone='UTC';s.memories=[];R.apply(s,'memory',{enabled:true});
 D.saveSettings(s,roleId,{autoGenerate:false,weatherEnabled:false,surpriseProbability:0,enabled:true});
 D.saveProfile(s,roleId,full);
 if(!empty)D.saveForRole(s,roleId,{slots:slots(),outfit:'旧蓝衣',mood:'惬意'},at-3600000);
 const dataDir=disk?fs.mkdtempSync(path.join(os.tmpdir(),'pipi-roles-day-')):undefined;
 if(disk)t.after(async()=>{await f.closeApp?.();Store.close(dataDir);assert.equal(path.dirname(dataDir),path.resolve(os.tmpdir()));assert.match(path.basename(dataDir),/^pipi-roles-day-/);fs.rmSync(dataDir,{recursive:true,force:true,maxRetries:3});});
 const f={s,roleId,dataDir,getState:()=>s,mutate:fn=>({state:s,value:fn(s)}),now:()=>at,scope:roleId};
 t.after(()=>D.close(f.getState));return f;
}
const reply=value=>({message:{content:JSON.stringify(value)}});
const fake=(value,inspect)=>({async call(s,o){o.beforeRequest?.();await inspect?.(o);return reply(value);}});
const adjust=(f,value,userText='',inspect)=>D.applyScheduleChange({...f,fromChat:true,userText,reason:'本轮',modelApi:fake(value,inspect)});
function inject(f,more={}){
 const ctx={...f,kind:'chat',turnNow:f.now(),turnNotes:[],...more};
 D.hooks.afterAssemble(ctx);return ctx.turnNotes.join('\n');
}
function delivered(t,f,answer){
 t.mock.method(Models,'hasReadyChatModel',()=>true);
 t.mock.timers.enable({apis:['setTimeout']});
 const pool=Pool.create();t.after(()=>pool.close());
 const requests=[];
 const send=(id,text,voice=false,parts=['嗯。','我知道啦。'],extra={},earlier=[])=>{
   const user={id,roleId:f.roleId,sender:'user',type:voice?'voice':'text',createdAt:f.now()-1,status:'sent',content:voice?'语音':text,...(voice?{meta:{transcript:text}}:{})};
   Object.assign(user,extra);
   if(!f.s.messages.some(m=>m.id===id))f.s.messages.push(user);
   const ctx={...f,kind:'chat',userTurn:true,userMessageIds:[...earlier,id],turnId:id,runBackground:(work,options)=>pool.run(signal=>work({signal}),options),
     modelApi:{async call(_,o){o.beforeRequest();const text=o.messages[1].content;requests.push(text);return reply(await answer(text,requests.length));}}};
   for(const [i,content] of parts.entries()){
     const msg={id:id+i,roleId:f.roleId,sender:'assistant',status:'sent',type:'text',createdAt:f.now(),content};
     if(!f.s.messages.some(m=>m.id===msg.id))f.s.messages.push(msg);
     D.hooks.afterDeliver({...ctx,text:content,delivered:[msg],finalTurn:false});
   }
   D.hooks.afterDeliver({...ctx,text:'',finalTurn:true});
 };
 const flush=async()=>{t.mock.timers.tick(5000);await turn();await turn();};
 return {send,flush,requests};
}
const walk={scheduleChanges:[{start:'10:00',end:'12:00',activity:'散步',scene:'湖边',phone:'glance'}],promises:[{type:'do',content:'散步',date:day,dueHm:'11:00'}]};
test('明早明确约好碰面，送达后才判断一次，存到明天并保留今天原计划',async t=>{
 const f=fixture(t),d=Data.data(f.s),id=f.roleId,original=structuredClone(d.days[id]);
 const {send,flush,requests}=delivered(t,f,()=>({...walk,moodUpdate:'紧张',promises:[{type:'do',content:'在公园门口碰面',dueHm:'08:00'}]}));
 const deliver=()=>send('first','明早八点公园门口见',true,['好，','不见不散。']);
 deliver();deliver();
 assert.equal(requests.length,0);t.mock.timers.tick(4999);await turn();assert.equal(requests.length,0);
 await flush();assert.equal(requests.length,1);
 assert.match(requests[0],/本轮用户：明早八点公园门口见\n实际回复：好，\n不见不散。/);
 const saved=d.promises[id];assert.equal(saved.length,1);
 assert.equal(saved[0].date,tomorrow);assert.equal(saved[0].dueHm,'08:00');
 assert.equal(saved[0].dueAt,Date.parse(tomorrow+'T08:00:00Z'));assert.equal(saved[0].status,'pending');
 assert.deepEqual(d.days[id],original);
 send('again','明早八点公园门口见',false,['行，到时候见']);await flush();
 assert.equal(d.promises[id].length,1);
});
test('双方确认的具体见面、接送和碰头可交后台判断，空判断不创建约定',async t=>{
 const f=fixture(t),{send,flush,requests}=delivered(t,f,()=>({}));
 for(const [user,reply] of [['明天早上八点在公园门口见','好，不见不散'],['今晚九点，老地方见。','好啊，我等你。'],
  ['明天下午三点，咱们在咖啡馆碰头','行，到时候见'],['明早八点别忘了接我','好呀'],['明天早上七点你来接我','行，没问题。'],
  ['我明晚七点去找你','等你哦'],['周五下午三点来我家','行'],['明早 8:30\n公园门口见','不见不散'],
  ['明天上午8点在和平公园门口见','好，不见不散'],['明天早上八点在公园门口见，不见不散','好']]){
  const n=requests.length;send('meet'+n,user,false,[reply]);await flush();assert.equal(requests.length,n+1,user);
 }
 assert.equal((Data.data(f.s).promises[f.roleId]||[]).length,0);
});
test('明确的明早、后天和星期约定不会改写今天，按应用当地日期保存',async t=>{
 const f=fixture(t),d=Data.data(f.s),id=f.roleId,original=structuredClone(d.days[id]);
 const {send,flush}=delivered(t,f,(_,n)=>({...walk,promises:[{type:'do',content:'约定'+n,date:n===1?'明早':'',dueHm:n===1?'08:00':'15:00'}]}));
 for(const [i,when] of ['明早八点','后天下午三点','周五下午三点','下周一下午三点','下个星期一下午三点'].entries()){
  send('date'+i,when+'在车站碰面',false,['行']);await flush();
  assert.deepEqual(d.days[id],original);
 }
 assert.deepEqual(d.promises[id].map(p=>p.date),[tomorrow,'2028-03-01','2028-03-03','2028-03-06','2028-03-06']);
});
test('临近午夜发的邀约按原话发送日期算，跨日等待不多推一天',async t=>{
 const f=fixture(t,{empty:true});let clock=Date.parse(day+'T23:59:58Z');f.now=()=>clock;
 const {send,flush}=delivered(t,f,()=>({promises:[{type:'do',content:'在公园碰头',dueHm:'08:00'}]}));
 send('late','明早八点在公园门口见',false,['好，不见不散']);clock+=5000;await flush();
 const [p]=Data.data(f.s).promises[f.roleId];
 assert.equal(p.date,tomorrow);assert.equal(p.dueAt,Date.parse(tomorrow+'T08:00:00Z'));
});
test('跨午夜连发，依照说出明早的那句话计算日期',async t=>{
 const f=fixture(t,{empty:true}),midnight=Date.parse(tomorrow+'T00:00:00Z');f.now=()=>midnight+1000;
 const first=S.message(f.s,S.role(f.s,f.roleId),'user','明早八点');first.createdAt=midnight-1000;
 const {send,flush}=delivered(t,f,()=>({promises:[{type:'do',content:'在公园碰头',dueHm:'08:00'}]}));
 send('place','在公园门口见',false,['好，不见不散'],{},[first.id]);await flush();
 const [p]=Data.data(f.s).promises[f.roleId];
 assert.equal(p.date,tomorrow);assert.equal(p.dueAt,midnight+8*3600000);
});
test('时间明确且只有一个双方确认的约定，模型写错日期或没填时保留用户原意',async t=>{
 const f=fixture(t),d=Data.data(f.s),id=f.roleId,original=structuredClone(d.days[id]);
 const {send,flush}=delivered(t,f,(_,n)=>({...walk,promises:[{type:'do',content:n===1?'见面':'聚餐',date:n===1?day:'',dueHm:'15:00'}]}));
 send('wrong','明天下午三点在公园门口见',false,['好']);await flush();
 send('meal','周五下午三点一起吃饭吧',false,['好呀']);await flush();
 assert.deepEqual(d.promises[id].map(p=>p.date),[tomorrow,'2028-03-03']);
 assert.deepEqual(d.days[id],original);
});
test('多条约定和角色另提日期时，保留各自明确的日期',async t=>{
 const f=fixture(t),id=f.roleId;
 const {send,flush}=delivered(t,f,(_,n)=>({promises:n===1?
  [{type:'do',content:'在公园碰面',date:tomorrow,dueHm:'08:00'},{type:'do',content:'去书店',date:'2028-03-03',dueHm:'11:00'}]:
  [{type:'do',content:'在车站碰面',date:'2028-03-01',dueHm:'09:00'}]}));
 send('two','明早八点在公园碰面',false,['行']);await flush();
 send('change','明早九点在车站见',false,['好，改到后天九点吧']);await flush();
 assert.deepEqual(Data.data(f.s).promises[id].map(p=>p.date),[tomorrow,'2028-03-03','2028-03-01']);
});
test('复述同日、明确改期与聚餐，模型漏填或误填时以明确日期为准',async t=>{
 const f=fixture(t),id=f.roleId;
 const {send,flush}=delivered(t,f,(_,n)=>({promises:[{type:'do',content:'约定'+n,date:n===2?'':day,dueHm:n===3?'15:00':'08:00'}]}));
 send('echo','明早八点在公园门口见',false,['好，明早八点见']);await flush();
 send('change','明早八点在公园门口见',false,['好，改到后天吧']);await flush();
 send('meal','周五下午三点一起吃饭吧',false,['好呀']);await flush();
 assert.deepEqual(Data.data(f.s).promises[id].map(p=>p.date),[tomorrow,'2028-03-01','2028-03-03']);
});
test('今晚约见面有具体日期，改到后天也不会写入今天的日程',async t=>{
 const f=fixture(t),d=Data.data(f.s),id=f.roleId;
 const {send,flush}=delivered(t,f,(_,n)=>({...(n===2?walk:{}),promises:[{type:'do',content:'公园碰头',dueHm:'20:00'}]}));
 send('tonight','今晚八点在公园门口见',false,['行']);await flush();
 const original=structuredClone(d.days[id]);
 send('later','我明天下午有事，咱们改到后天吧',false,['好']);await flush();
 assert.deepEqual(d.days[id],original);
 assert.deepEqual(d.promises[id].map(p=>p.date),[day,'2028-03-01']);
 assert.equal(d.promises[id][0].dueAt,Date.parse(day+'T20:00:00Z'));
});
test('刚说定又改口，取消消息入队时就拦下旧约定，普通闲聊不打断',async t=>{
 const f=fixture(t),{send,flush,requests}=delivered(t,f,()=>({}));let n=0;
 for(const text of ['明天不见了','先别来','算了吧','我的钥匙不见了']){
  send('ask'+n,'明早八点在公园门口见',false,['好，不见不散']);
  D.onChatEnqueue(f.getState,f.roleId,()=>({sender:'user',roleId:f.roleId,id:'cancel'+n++,content:text}));
  await flush();assert.equal(requests.length,text.includes('钥匙')?1:0,text);
 }
});
test('过了午夜但角色还没开始新一天，明早仍以当地日历为准',async t=>{
 const f=fixture(t,{empty:true}),now=Date.parse(day+'T17:00:00Z');
 f.s.settings.timezone='Asia/Shanghai';f.now=()=>now;
 const {send,flush}=delivered(t,f,()=>({promises:[{type:'do',content:'在公园碰头',dueHm:'08:00'}]}));
 send('night','明早八点公园见',false,['行']);await flush();
 const [p]=Data.data(f.s).promises[f.roleId];
 assert.equal(p.date,'2028-03-01');assert.equal(p.dueAt,Date.parse('2028-03-01T00:00:00Z'));
});
test('转述、旧事、假设、提醒、拒绝或分泡后反悔，不为见面增加判断',async t=>{
 const f=fixture(t),{send,flush,requests}=delivered(t,f,()=>({}));let n=0;
 for(const [user,parts=['好，不见不散。'],extra] of [
  ['昨天八点公园门口见过他'],['昨天八点在公园门口见'],['同事说，明早八点公园门口见'],['他说“明早八点公园门口见”'],
  ['我明早八点跟小林在公园门口见'],['小林说，明早八点公园门口见'],['我约了小林明早八点公园门口见'],
  ['小王约我明早八点在公园门口见',['好']],['麻烦转告小王，明早八点在公园门口见',['好，我会告诉他']],
  ['明早八点公园门口见',['好，我不来']],
  ['如果明天八点在公园门口见，你觉得呢？'],['明早八点提醒我在公园门口见'],
  ['明天早上八点来叫我起床'],['明天见'],['明早八点公园门口见',[]],['明早八点公园门口见',['好呀','不过明天没空，还是下次吧。']],
  ['明早八点公园门口见',['到时再看吧']],['明早八点公园门口见',['好像不行']],['明早八点公园门口见',['我没答应']],
  ['明早八点公园门口见',['好的'],{meta:{forwardedFromRole:f.s.roles[1].id}}]
 ]){
  send('ignore'+n++,user,false,parts,extra);await flush();assert.equal(requests.length,0,user+parts.join('/'));
 }
});
test('聊天调整只为本轮实际安排请求判断，转述和旧事不盖过后面的直接邀约',async t=>{
 const f=fixture(t),{send,flush,requests}=delivered(t,f,()=>({}));
 let id=0;
 for(const text of ['我刚到家','今天加班好累啊','同事说他明天要出差。','去年出差时买的包还在。','朋友说“明晚一起看电影吧”','上周我们一起去看展了','昨天加班到十一点','那件事就算了吧','你穿的那件外套真好看','你刚到家吗','你明天要出差吗？',
   '上周一起去看的电影很好看','听说小张明天出差','我取消订单了','记得明天八点提醒我吃药','你穿裙子一定很好看']){
   send('skip'+id++,text);await flush();assert.equal(requests.length,0,text);
 }
 for(const text of ['同事明天要出差，我们明晚一起看电影吧','我明天要去上海出差三天','我今晚临时要加班','改到明天下午三点吧','取消今晚的约会','你换件白衬衫吧','今晚不去了','我明天上午有面试',
   '今晚去游泳吧','他说“走吧”，咱俩周末去公园吧','我明天约了医生','我们说好了，明天三点','刚刚临时改期']){
   const before=requests.length;
   send('act'+id++,text);await flush();assert.equal(requests.length,before+1,text);
 }
});
test('新意图按真实分泡和语音聚合，重放、旧约闲聊零调用，到楼下有约才判',async t=>{
 const f=fixture(t),{send,flush,requests}=delivered(t,f,(_,n)=>n===1?walk:{});
 for(const [i,text] of ['早安','哈哈','我到楼下了'].entries()){send('chat'+i,text);await flush();}
 assert.equal(requests.length,0);
 send('a','要不要一起去散步？',true);send('a','要不要一起去散步？',true);await flush();
 assert.equal(requests.length,1);assert.match(requests[0],/本轮用户：要不要一起去散步？\n实际回复：嗯。\n我知道啦。/);
 assert.equal(D.currentState(f.s,f.roleId,at).activity,'散步');
 send('b','哈哈');await flush();assert.equal(requests.length,1);
 send('c','我到楼下了');await flush();assert.equal(requests.length,2);
 assert.equal(Data.data(f.s).promises[f.roleId].length,1);
});
test('等待调整时手动改过日程，旧意图不再请求模型或覆盖新版本',async t=>{
 const f=fixture(t),{send,flush,requests}=delivered(t,f,()=>walk);
 send('first','陪我散散步');D.saveForRole(f.s,f.roleId,{slots:slots(),outfit:'新手改'},at);
 await flush();assert.equal(requests.length,0);assert.equal(D.currentState(f.s,f.roleId,at).outfit,'新手改');
 send('next','我们出去散散步');await flush();assert.equal(requests.length,1);
});
for(const phase of ['等待','在途','已生效'])test('取消散步在'+phase+'期间不被旧请求覆盖',async t=>{
 const f=fixture(t),d=Data.data(f.s),id=f.roleId;
 const gate=Promise.withResolvers();
 const {send,flush,requests}=delivered(t,f,async text=>{
   if(/本轮用户：取消/.test(text))return {promiseUpdates:(d.promises[id]||[]).map(p=>({id:p.id,status:'cancelled',note:'本轮取消'}))};
   if(phase==='在途')await gate.promise;
   return walk;
 });
 send('walk','一起散步吧');
 if(phase!=='等待')await flush();
 if(phase==='已生效')assert.equal(D.currentState(f.s,id,at).activity,'散步');
 send('cancel','取消散步');await flush();gate.resolve();await turn();await turn();
 assert.equal(requests.length,phase==='等待'?1:2);
 assert.equal((d.promises[id]||[]).filter(x=>x.status==='pending').length,0);
 assert.equal(d.days[id].slots.filter(x=>x.endAt>at&&x.activity==='散步').length,0);
});
test('迟回只改提交时刻之后，历史、原计划、知晓时间和手机一致，空段与相同活动不计变更',async t=>{
 const f=fixture(t),d=Data.data(f.s),id=f.roleId,plan=d.days[id],initial=structuredClone(plan);
 const before=JSON.stringify(plan);
 await adjust(f,{scheduleChanges:[{start:'09:00',end:'11:00'},{start:'11:00',end:'11:00',activity:'空'},{start:'08:00',end:'09:00',activity:'过去'},{start:'10:00',end:'12:00',activity:'读书5'}]});
 assert.equal(JSON.stringify(plan),before);
 let time=at;f.now=()=>time;
 await adjust(f,walk,'一起散步',()=>{time+=90000;});
 assert.equal(D.currentState(f.s,id,time-1).activity,'读书5');
 assert.equal(D.currentState(f.s,id,time).phone,'glance');
 assert.equal(D.currentState(f.s,id,time).currentSlot.startAt,time);
 assert.deepEqual(plan.originalSlots,initial.originalSlots);assert.equal(plan.knownFrom,initial.knownFrom);
 time+=5000;await adjust(f,{moodUpdate:'开心'});
 assert.equal(D.currentState(f.s,id,time-1).mood,'惬意');assert.equal(D.currentState(f.s,id,time).mood,'开心');assert.equal(plan.mood,'惬意');
 assert.deepEqual(d.history[id][0].actualSlots,plan.actualSlots);
 const previous=structuredClone(plan);
 await assert.rejects(adjust(f,{moodUpdate:'过时'},'',()=>{time+=86400000;}),/业务日/);
 assert.deepEqual(plan,previous);
});
test('旧 HH:mm 日程转绝对时间后只改剩余，春季夏令时跨段无重叠',async t=>{
 const f=fixture(t),d=Data.data(f.s);f.s.settings.timezone='America/New_York';const time=Date.parse('2028-03-12T06:40:25Z');f.now=()=>time;
 d.days[f.roleId]={day:'2028-03-12',slots:[{start:'00:00',end:'23:59',activity:'夜读'}]};
 await adjust(f,{scheduleChanges:[{start:'01:00',end:'04:00',activity:'散步'}]});
 const rows=d.days[f.roleId].slots;
 assert.deepEqual(rows.map(x=>x.activity),['夜读','散步','夜读']);assert.equal(rows[1].startAt,time);
 assert.equal(rows[1].endAt,Date.parse('2028-03-12T08:00:00Z'));assert.equal(rows[0].endAt,rows[1].startAt);
});
test('无今日计划时也记明日约定，21 条竞争下有 1 段，无提醒，取消后不再生成',async t=>{
 const f=fixture(t,{empty:true}),d=Data.data(f.s),id=f.roleId;
 await adjust(f,{...walk,promises:[{type:'do',date:'明天',dueHm:'15:00',content:'一起看展'}]},'明天一起看展吧');
 assert.equal(d.days[id],undefined);assert.equal(d.promises[id][0].date,tomorrow);
 for(let i=0;i<21;i++)D.addPromise(f.s,id,{content:'其他事项'+i,type:'avoid'},at);
 f.now=()=>at+86400000;
 await D.generateForRole(f.s,{...f,modelApi:fake({slots:slots()},o=>assert.match(o.messages[1].content,/一起看展/))});
 assert.equal(d.days[id].slots.filter(s=>s.activity==='一起看展'&&s.start==='15:00').length,1);
 const promise=d.promises[id][0];
 await adjust(f,{promiseUpdates:[{id:promise.id,status:'cancelled',note:'约定取消'}]},'取消看展',o=>assert.match(o.messages[1].content,/一起看展/));
 assert.equal(promise.status,'cancelled');assert.equal(d.days[id].slots.filter(s=>s.activity==='一起看展').length,0);
 await D.generateForRole(f.s,{...f,force:true,modelApi:fake({slots:slots()},o=>{
   const lines=o.messages[1].content.split('\n').filter(row=>row.includes('一起看展'));
   assert.equal(lines.length,1);assert.match(lines[0],/^今日已取消约定.*禁止复排.*15:00/);
 })});
 assert.equal(d.days[id].slots.filter(s=>s.activity==='一起看展').length,0);assert.equal(f.s.engine.jobs.length,0);
});
test('角色出差和休养去重，2～7 自然日边界、主体、非法日期和在途事件',async t=>{
 const f=fixture(t,{empty:true}),d=Data.data(f.s),id=f.roleId;
 const add=(content,n,extra={},text='你去出差三天')=>adjust(f,{longEvents:[{content,owner:'role',startDate:day,endDate:T.addDays(day,n-1),...extra}]},text);
 for(const name of ['出差','休养']){await add(name,3);await add(name,3);}
 for(const days of [1,8])await add('无效',days);
 await add('坏日期',3,{startDate:'2028-02-30'});await add('错人',3,{roleId:'other'});await add('误建',3,{},'我要出差三天');await add('误建2',3,{},'我明天要去上海出差三天');await add('误建3',3,{subject:'user'});
 assert.equal(d.events[id].length,2);
 for(const n of [0,1,2,3])assert.equal(D.view(f.s,id,at+n*86400000).events.filter(x=>x.phase==='ongoing').length,n===3?0:2);
 await add('旅行',2);await add('培训',7);assert.equal(d.events[id].length,4);
 f.now=()=>at+86400000;
 await D.generateForRole(f.s,{...f,modelApi:fake({slots:slots()},o=>assert.match(o.messages[1].content,/出差.*休养/))});
});
test('手填一项只补九项，两个补缺与自动生成共享同一次请求，完整档案直接生成',async t=>{
 const f=fixture(t,{empty:true}),d=Data.data(f.s),id=f.roleId;
 delete d.profiles[id];delete d.profileMeta[id];
 D.saveProfile(f.s,id,{identity:'我的身份',weeklyFixed:'  '});
 const purposes=[],modelApi={async call(_,o){purposes.push(o.usagePurpose);await turn();if(o.usagePurpose==='profile')return reply(full);assert.match(o.messages[1].content,/我的身份/);return reply({slots:slots()});}};
 const run=opts=>D.generateForRole(f.s,{...f,modelApi,...opts});
 await Promise.all([run({}),run({fillMissing:true}),run({fillMissing:true})]);
 assert.deepEqual(purposes,['profile','schedule']);assert.deepEqual(d.profiles[id],{...full,identity:'我的身份'});
 await run({fillMissing:true});assert.equal(purposes.length,2);await run({force:true});assert.deepEqual(purposes,['profile','schedule','schedule']);
 D.saveSettings(f.s,id,{enabled:false});assert.deepEqual(Panel.view(f.s,id,{now:at}).schedule.timeline,[]);assert(d.history[id].length);
 await assert.rejects(run({fillMissing:true}),/关闭/);assert.equal(purposes.length,3);
});
test('补档期间只填持续空白的项目，手动清空不重填，恢复的部分档案不被覆盖',async t=>{
 const f=fixture(t,{empty:true}),d=Data.data(f.s),id=f.roleId;
 D.saveProfile(f.s,id,{identity:'店员',living:'宿舍'});
 const fill=inspect=>D.generateProfile(f.s,{...f,fillOnly:true,modelApi:fake(full,inspect)});
 await fill(()=>D.saveProfile(f.s,id,{identity:'经理',living:'',socialCircle:'同事'}));
 assert.deepEqual(d.profiles[id],{...full,identity:'经理',living:'',socialCircle:'同事'});
 d.profileMeta[id].backups=[{at,profile:{identity:'恢复的内容'}}];
 const restored=await fill(()=>D.restoreProfileBackup(f.s,id,0));
 assert.equal(restored.identity,'恢复的内容');assert.equal(restored.weeklyFixed,'');
});
test('按好友和睡眠段只初醒一次，午睡与开会分开提示，自动轮不冒充真人来信',t=>{
 const f=fixture(t),id=f.roleId;
 D.saveForRole(f.s,id,{slots:[{start:'07:00',end:'11:00',activity:'熟睡',restType:'night_sleep'},{start:'11:00',end:'13:00',activity:'午睡',restType:'nap'},{start:'13:00',end:'15:00',activity:'开会',phone:'offline'}]},at);
 const round=hour=>{const targetId=S.message(f.s,f.s.roles[0],'user','还好吗','text',{status:'pending'}).id;return inject(f,{targetId,turnNow:at+hour*3600000});};
 const first=round(0),second=round(0);assert.match(first,/刚才在熟睡，这条消息把你叫醒了/);assert.doesNotMatch(second,/把你叫醒了/);assert.match(second,/已经被消息叫醒过/);assert.doesNotMatch(first+second,/刚好看到了/);
 const nap=round(1),meeting=round(3);assert.match(nap,/刚才在小睡/);assert.match(meeting,/开会[^]*抽空看到了这条消息/);
 for(const text of [first,second,nap,meeting])assert.doesNotMatch(text,/关心|轻声|简短|短短|长聊|长篇|睡意/);
 assert.doesNotMatch(inject(f,{outreach:true}),/把你叫醒了/);assert.equal(D.currentState(f.s,id,at).phone,'offline');
});
test('已解释的失约保持 missed，下一轮不再注入解释要求',async t=>{
 const f=fixture(t),id=f.roleId,item=D.addPromise(f.s,id,{content:'去公园',type:'do'},at);
 D.markPromiseStatus(f.s,id,item.id,'missed','临时开会',at);
 assert.match(inject(f),/已失约，还没向对方说明/);
 await adjust({...f,replyText:'昨天临时开会。'},{promiseUpdates:[{id:item.id,status:'explained',note:'昨天临时开会。'}]});
 assert.equal(item.status,'missed');assert.doesNotMatch(inject(f),/已失约/);
});

for(const voice of [false,true])test((voice?'语音':'文本')+'遗忘清十项和备份，恢复、重启、调整及只读查询不回流，隐去的 ID 不改写',async t=>{
 const f=fixture(t,{disk:true}),{s,roleId:id,dataDir}=f,d=Data.data(s),secret='海盐榛果糖';
 const content='用户喜欢'+secret;
 const card=Store.upsertCard(dataDir,s,id,{content});
 const profile=Object.fromEntries(Data.PROFILE_FIELDS.map(k=>[k,content+'。保留片段']));
 D.saveProfile(s,id,profile);D.saveProfile(s,s.roles[1].id,profile);d.profileMeta[id].backups=[{profile:{...profile}}];
 const p=D.addPromise(s,id,{type:'do',content:'去图书馆'},at),u=D.addUserEvent(s,id,{content:'午后见'},at);
 p.note=content;u.reason=content;
 const event=D.saveEvent(s,id,{content:'旅行',startDate:day,endDate:tomorrow},at);event.note=content;
 d.days[id].slots[2].activity=content;d.days[id].daySummary=content;
 const cmd='请忘掉'+secret;
 const target=S.message(s,s.roles[0],'user',voice?'语音':cmd,voice?'voice':'text',{status:'pending',...(voice?{meta:{transcript:cmd}}:{})});
 const version=d.profileMeta[id].revision;
 const outcome=Memory.forgetFromChat(s,{...f,targetId:target.id,kind:'chat'});
 assert.equal(outcome.forgotten,true);assert.equal(Store.getCard(dataDir,s,id,card.id).status,'forgotten');
 assert.equal(d.profileMeta[id].revision,version+1);assert.equal(Object.values(d.profiles[id]).filter(text=>text.includes('保留片段')&&!text.includes(secret)).length,10);
 assert(d.profiles[s.roles[1].id].identity.includes(secret));
 D.restoreProfileBackup(s,id,0);Store.close(dataDir);
 const restart=JSON.parse(JSON.stringify(s));D.validateRestore(restart);
 assert(!JSON.stringify(Panel.view(restart,id,{now:at})).includes(secret));
 assert(!JSON.stringify(await D.tools[0].execute('query_life_schedule',{},f)).includes(secret));
 assert(!inject(f).includes(secret));
 const requests=[];
 await adjust(f,{promiseUpdates:[{id:p.id,status:'done',note:'已完成'}],userEventDoneIds:[u.id],longEventUpdates:[{id:event.id,status:'done',note:'已完成'}]},'调整今天的计划',o=>requests.push(JSON.stringify(o.messages)));
 assert.equal(p.status,'pending');assert.equal(u.status,'pending');assert.equal(event.status,'active');
 await D.generateForRole(s,{...f,force:true,modelApi:fake({slots:slots()},o=>requests.push(JSON.stringify(o.messages)))});
 assert.equal(requests.length,2);assert(!requests.join('').includes(secret));
 assert(!requests[0].includes(p.id)&&!requests[0].includes(u.id)&&!requests[0].includes(event.id));
 D.saveProfile(s,id,profile);assert(!JSON.stringify(d.profiles[id]).includes(secret));
});
test('遗忘保留同词异主、否定、锁定和多义，同好友迟回补档与日生成均不重灌',async t=>{
 const f=fixture(t),{s,roleId:id}=f,d=Data.data(s);
 const add=(content,extra)=>Store.upsertCard(null,s,id,{content,...extra});
 const forget=term=>{
  const target=S.message(s,s.roles[0],'user','请忘掉'+term,'text',{status:'pending'});
  const value=Memory.forgetFromChat(s,{...f,targetId:target.id,kind:'chat'});target.status='sent';return value;
 };
 add('用户喜欢香草茶',{locked:true});assert.equal(forget('香草茶').locked,true);
 add('用户喜欢香草饼');assert.equal(forget('香草').needsConfirmation,true);
 add('用户喜欢香菜');D.saveProfile(s,id,{identity:'用户喜欢香菜。角色喜欢香菜。用户不喜欢香菜。'});
 await assert.rejects(D.generateForRole(s,{...f,force:true,modelApi:fake(full,()=>assert(forget('香菜').forgotten))}),{code:'MEMORY_CHANGED'});
 assert.match(d.profiles[id].identity,/角色喜欢香菜。用户不喜欢香菜/);
 assert(!d.profiles[id].identity.includes('用户喜欢香菜'));
 D.saveProfile(s,id,full);const before=structuredClone(d.days[id]);
 await assert.rejects(D.generateForRole(s,{...f,force:true,modelApi:fake({slots:slots()},()=>assert(forget('香草饼').forgotten))}),{code:'MEMORY_CHANGED'});
 assert.deepEqual(d.days[id],before);
});
for(const disk of [true,false])test((disk?'SQLite':'旧档')+'生日更正、闰日、跨年纪念日、关闭记忆和无效来源，访问计数不动',async t=>{
 const f=fixture(t,{disk,empty:true}),{s,roleId:id,dataDir}=f;
 const add=(content,extra={})=>Store.upsertCard(dataDir,s,id,{content,...extra});
 add('用户的生日是2月28日',{updatedAt:at-100});const current=add('用户的生日是2月29日',{updatedAt:at});
 add('我们的纪念日是1月1日');add('用户的结婚纪念日是2月28日',{status:'archived'});
 add('角色生日是2月28日');add('用户妈妈生日是2月28日');add('用户的相识纪念日是2月30日');
 Store.upsertCard(dataDir,s,s.roles[1].id,{content:'用户生日是2月28日'});
 const source=S.message(s,s.roles[0],'user','相遇纪念日是2月28日');source.meta={kind:'recalled'};
 add('用户相遇纪念日是2月28日',{sourceMessageIds:[source.id]});
 add('用户相恋纪念日是2月28日',{sourceMessageIds:['missing']});
 const check=async date=>{
  const now=()=>Date.parse(date+'T08:00:00Z');let text;
  await D.generateForRole(s,{...f,now,force:true,modelApi:fake({slots:slots()},o=>{text=o.messages[1].content;})});
  return JSON.parse(text.match(/今日重要日期：(.*)/)[1]);
 };
 assert.deepEqual(await check(day),[]);assert.deepEqual(await check(tomorrow),['用户生日']);
 assert.deepEqual(await check('2029-01-01'),['我们纪念日']);assert.deepEqual(await check('2029-02-28'),[]);
 assert.equal(Store.getCard(dataDir,s,id,current.id).accessCount,0);
 R.apply(s,'memory',{enabled:false});assert.deepEqual(await check('2032-02-29'),[]);
});
test('三天活动排重保留固定职业和约定，心情空值继承，卡片、弹窗和对话一致',async t=>{
 const f=fixture(t,{empty:true}),{s,roleId:id}=f,d=Data.data(s);
 D.saveProfile(s,id,{...full,weeklyFixed:'瑜伽课',identity:'书店店员'});
 d.history[id]=[1,2,3,4].map(n=>({day:T.addDays(day,-n),actualSlots:[{activity:'看电影'+n,scene:'影院'+n},{activity:'瑜伽课'},{activity:'工作值班'}]}));
 const raw=slots();raw[5].mood=' ';raw[6].mood='兴奋';
 let hints;
 const plan=await D.generateForRole(s,{...f,modelApi:fake({dayMood:'期待',slots:raw},o=>hints=o.messages[1].content.split('近三日休闲活动与去处：')[1].split('，尽量')[0])});
 for(const i of [1,2,3])assert(hints.includes('影院'+i));
 assert.doesNotMatch(hints,/影院4|瑜伽课|工作值班/);
 const panel=Panel.view(s,id,{now:at}).schedule;
 assert.equal(panel.current.mood,'期待');assert.equal(panel.timeline.find(x=>x.start==='12:00').mood,'兴奋');
 assert.equal(plan.slots.find(x=>x.start==='14:00').mood,'期待');assert.match(inject(f),/心情：期待/);
});
test('模拟天气合法覆盖夹紧，旧档与持久化一致；非法区间与真实逐时不修改',async t=>{
 const f=fixture(t,{empty:true}),{s,roleId:id}=f;
 t.mock.method(Weather,'resolveCityWeather',async()=>({source:'seasonal',summary:'模拟',temp:6,tempMin:2,tempMax:10}));
 for(const [lo,hi,temp] of [[30,40,30],[-20,-9,-9],[0,0,0],[7.2,7.9,7.2],[9,1,6],[null,3,6],[Infinity,6,6],[undefined,6,6]]){
  const sim={summary:'晴朗',tempMin:lo,tempMax:hi};
  const plan=await D.generateForRole(s,{...f,force:true,modelApi:fake({simulatedWeather:sim,slots:slots()})});
  assert.equal(plan.weather.temp,temp);assert.equal(Panel.view(s,id,{now:at}).schedule.current.weather.temp,temp);
  const valid=Number.isFinite(lo)&&Number.isFinite(hi)&&lo<=hi&&lo>=-80&&hi<=65;
  if(valid)assert(inject(f).includes(temp+'℃'));
  else{assert.doesNotMatch(inject(f),/晴朗|℃/);assert.equal(plan.weather.aiSimulated,undefined);assert.equal(plan.weather.temp,6);}
  assert.equal(Data.data(s).history[id][0].weather.temp,temp);
 }
 const old={source:'seasonal',temp:6,tempMin:30,tempMax:40};
 assert.equal(Weather.currentSlice(old,'').temp,30);assert.equal(old.temp,6);
 assert.equal(Weather.currentSlice({...old,source:'cache'},'').temp,6);
 assert.equal(Weather.currentSlice({...old,tempMin:-Infinity},'').temp,6);
});
test('角色世界的天气不带现实城市，真实预报刷新不覆盖也不触发调整，改城市后恢复真实预报',async t=>{
 const f=fixture(t,{empty:true}),{s,roleId:id}=f;
 D.saveSettings(s,id,{weatherEnabled:true,city:'杭州'});
 const real={city:'杭州',requestedCity:'杭州',source:'metno',provider:'metno',summary:'小雨',temp:20,tempMin:18,tempMax:23,precipProb:80,day,periods:{},hourly:[{time:day+'T10:00',at:at-1000,summary:'小雨',temp:20,precipProb:80}],observedAt:day+'T10:00'};
 let changed=true;
 t.mock.method(Weather,'resolveCityWeather',async()=>({...structuredClone(real),cacheEntry:null,significantChange:changed}));
 await D.generateForRole(s,{...f,force:true,modelApi:fake({simulatedWeather:{summary:'灵雾弥漫',tempMin:-5,tempMax:3},slots:slots()})});
 const own=()=>{const text=inject(f);assert.match(text,/灵雾弥漫 3℃/);assert.doesNotMatch(text,/杭州|小雨|metno/);};
 own();
 const modelApi={call:async()=>assert.fail('角色世界的天气没变，不应请求模型')};
 await D.refreshWeather(s,{...f,modelApi,force:false});own();
 assert.equal(Panel.view(s,id,{now:at}).schedule.current.weather.summary,'灵雾弥漫');
 changed=false;D.saveSettings(s,id,{city:'上海'},at);
 await D.refreshWeather(s,{...f,modelApi});assert.equal(Data.data(s).days[id].weather.source,'metno');assert.match(inject(f),/小雨/);
});
test('模型没写心情时整天留空，不补成平静，也不进聊天背景',async t=>{
 const f=fixture(t,{empty:true}),{s}=f;
 const plan=await D.generateForRole(s,{...f,force:true,modelApi:fake({slots:slots()})});
 assert.equal(plan.mood,'');assert.deepEqual([...new Set(plan.slots.map(x=>x.mood))],['']);assert.doesNotMatch(inject(f),/心情/);
});
test('私聊只改动作或表情沿用所在地点，逐张指定新地点时不混入旧环境',()=>{
 const {buildShotPrompts}=require('../lib/engine/photo-core.cjs');
 const build=(text,opts={})=>buildShotPrompts({role:{},userText:text,activityRequest:text,rawPrompt:'自拍',
   scheduleState:{scene:'靠窗木桌，一杯冰美式',weatherText:'晴朗微凉',activity:'翻阅杂志',outfit:'蓝色外套'},...opts}).map(s=>s.prompt);
 for(const request of ['对着镜头比耶','笑一个','挥挥手','现在微笑','在镜头前挥手','不要换背景，笑一个']){
   const [p]=build(request);
   assert.match(p,/靠窗木桌/);assert.match(p,/晴朗微凉/);assert.doesNotMatch(p,/翻阅杂志/);
 }
 for(const [p] of [build('在海边对着镜头比耶'),build('自拍',{rawPrompt:'坐在星河书屋看书'}),build('换个地方拍')]){
   assert.doesNotMatch(p,/靠窗木桌|晴朗微凉/);assert.match(p,/蓝色外套/);
 }
 const [a,b]=build('第一张笑一个。第二张去海边比耶',{count:2});
 assert.match(a,/靠窗木桌/);assert.doesNotMatch(b,/靠窗木桌/);
});

test('私聊逐张补动作，明确场景、无人、改图、相册、停用联动均不带活动',t=>{
 const f=fixture(t),{s}=f,photo=R.get('selfie');
 const build=opts=>photo.buildPhotoPlan(s,s.roles[0],{source:'chat',kind:'selfie',at,userText:'想看你',prompt:'近景',...opts}).shots.map(x=>x.prompt);
 const activity='读书5';
 assert.equal(build({})[0].split(activity).length-1,1);
 for(const opts of [{userText:'站在海边拍'},{userText:'不要人物，只看风景'},{source:'album'},{stitchSchedule:false},{kind:'edit',mode:'edit',sourceImage:'原图'}])assert(!build(opts)[0].includes(activity));
 const [a,b]=build({userText:'第一张想看你。第二张站在海边拍',count:2});assert(a.includes(activity));assert(!b.includes(activity));
 const [negative]=build({userText:'拍张自拍，自然光，不要磨皮'});assert.match(negative,/不要磨皮/);
});

test('同类点名换衣，重启后私聊自拍和刚结束活动的自动圈各用白衫图一次，删衣不按同名重绑',async t=>{
 const f=fixture(t,{disk:true}),{s,roleId:id,dataDir}=f;
 const png=async color=>'data:image/png;base64,'+(await require('sharp')({create:{width:5,height:5,channels:3,background:color}}).png().toBuffer()).toString('base64');
 const add=async(description,color)=>D.addWardrobeItem(s,id,{description,category:'外出',image:await png(color)},{dataDir});
 const blue=await add('蓝色衬衫','#0011ff'),white=await add('白色衬衫','#ffffff');
 D.saveForRole(s,id,{outfits:{outdoor:blue,home:{description:'睡衣'}},slots:[
  {start:'07:00',end:'12:00',activity:'挑选画册',scene:'书店',mood:'兴奋',outfitType:'outdoor'},
  {start:'12:00',end:'23:59',activity:'休息',scene:'家中',mood:'疲惫',outfitType:'home'}
 ]},at-3600000);
 await adjust(f,{scheduleChanges:[{start:'10:00',end:'12:00',outfitId:white.id,outfitSnapshot:blue,image:blue.image}]},'换上白色衬衫',o=>{
  const text=o.messages[1].content;assert(text.includes(white.id)&&text.includes('白色衬衫'));assert(!text.includes('/api/media/'));
 });
 assert.equal(D.currentState(s,id,at-1).outfitImage,blue.image);
 const snap=D.currentState(s,id,at).currentSlot.outfitSnapshot;
 assert.deepEqual([snap.id,snap.type,snap.description,snap.image],[white.id,'outdoor','白色衬衫',white.image]);
 const ai=s.settings.ai;ai.sources.push({id:'fixture',baseUrl:'https://isolated.invalid',key:'test'});
 ai.models.push({id:'camera',sourceId:'fixture',model:'camera',kind:'image'},{id:'caption',sourceId:'fixture',model:'caption',kind:'chat',capabilities:['text','image']});
 ai.assign.image='camera';ai.assign.caption='caption';
 const storage=require('./fixtures/stored-state.cjs'),start=()=>require('../server.cjs').createApp({dataDir,host:'127.0.0.1',port:0,initialState:()=>s,mediaTimers:false});
 let app=start();storage.writeState(app.db,s);await app.close();app=start();f.closeApp=()=>app.close();
 const live=storage.readState(app.db);D.validateRestore(live);
 const refs=[],photo=await png('#ffee22'),moments=R.get('life-moments');
 t.mock.method(require('../lib/providers.cjs'),'generateImage',async(_,prompt,opts)=>{refs.push(opts.references);assert.match(prompt,/白色衬衫/);assert.doesNotMatch(prompt,/蓝色衬衫|疲惫|睡衣/);return photo;});
 await R.get('selfie').generateRolePhoto(live,live.roles[0],{at,dataDir,source:'chat',kind:'selfie',prompt:'自拍',userText:'想看你'});
 const time=Date.parse(day+'T12:14:10Z'),calls=[];
 const ctx={roleId:id,dataDir,getState:()=>live,mutate:fn=>({state:live,value:fn(live)}),now:time,clock:()=>time,modelApi:{async call(_,o){
  calls.push(o.purpose);const text=JSON.stringify(o.messages[1]);for(const word of ['挑选画册','兴奋','书店','白色衬衫'])assert(text.includes(word),text.slice(0,300));assert.doesNotMatch(text,/疲惫|睡衣|家中/);
  if(o.purpose==='caption'&&calls.length===2)throw Object.assign(Error('模拟配文超时'),{status:503});
  return reply(o.purpose==='chat'?{skip:false,text:'挑了一本画册',kind:'selfie',imagePrompt:'在书店自拍'}:{skip:false,text:'今天挑了本画册。'});
 }}};
 await assert.rejects(moments.runNow(ctx),/模拟配文超时/);
 ctx.now+=31000;ctx.clock=()=>ctx.now;
 assert.equal((await moments.runNow(ctx)).status,'published');await moments.runNow(ctx);
 assert.deepEqual(calls,['chat','caption','caption']);assert.equal(live.moments.length,1);
 assert.deepEqual(refs,[[white.image],[white.image]]);
 D.removeWardrobeItem(live,id,white.id);
 D.addWardrobeItem(live,id,{description:white.description,category:'外出',image:blue.image},{dataDir});
 assert.equal(D.currentState(live,id,at).outfit,white.description);assert.equal(D.currentState(live,id,at).outfitImage,'');
 assert.equal(D.currentState(live,id,time).previousSlot.outfitSnapshot.image,white.image);
 delete live.engine.data.schedule.wardrobes[id];assert.equal(D.currentState(live,id,at).outfitImage,'');
});
test('错好友、在途换图、临时描述和不同 ID 相邻片段不混用图像',async t=>{
 const f=fixture(t),{s,roleId:id}=f,d=Data.data(s);
 const white={id:'one',category:'外出',description:'白衬衫',image:'旧图'};
 d.wardrobes[id]=[white];d.wardrobes[s.roles[1].id]=[{...white,id:'other',image:'他人图'}];
 const change=fields=>({scheduleChanges:[{start:'10:00',end:'12:00',...fields}]});
 const before=structuredClone(d.days[id]);
 await adjust(f,change({outfitId:'other',image:'伪图',outfitSnapshot:white}));assert.deepEqual(d.days[id],before);
 await adjust(f,change({outfitId:white.id}),'换上白衬衫',()=>white.image='新图');assert.deepEqual(d.days[id],before);
 await adjust(f,change({outfitDescription:'浅绿披肩',image:'伪图'}));
 const current=D.currentState(s,id,at);assert.equal(current.outfit,'浅绿披肩');assert.equal(current.outfitImage,'');assert.equal(current.currentSlot.outfitSnapshot.temporary,true);
 const two=Core.repairSlots([{start:'07:00',end:'08:00',activity:'读书',outfitId:'a'},{start:'08:00',end:'09:00',activity:'读书',outfitId:'b'}]);
 assert.deepEqual(two.filter(x=>x.activity==='读书').map(x=>x.outfitId),['a','b']);
});

for(const prefix of ['因为','是因为','我记得','原因是：','听说：','其实','据说','之前偶然听人提过'])for(const voice of [false,true])test('01 前缀事实遗忘后真实关库恢复和请求均不回流 '+prefix+(voice?'语音':'文本'),async t=>{
 const f=fixture(t,{disk:true}),{s,roleId:id,dataDir}=f,d=Data.data(s);
 const storage=require('./fixtures/stored-state.cjs'),open=()=>require('../server.cjs').createApp({port:0,host:'127.0.0.1',initialState:()=>s,dataDir,demoModel:true,mediaTimers:false});
 let app=open();f.closeApp=()=>app.close();await app.listen();
 const word='海盐榛果糖',fact='用户喜欢'+word,phrase=prefix+fact+'。',other='天台有棵松树';
 const card=Store.upsertCard(dataDir,s,id,{content:fact});
 const archived=Store.upsertCard(dataDir,s,id,{content:'用户喜欢牛奶',status:'archived'});
 const profile=Object.fromEntries(Data.PROFILE_FIELDS.map(k=>[k,phrase+other]));
 D.saveProfile(s,id,profile);D.saveProfile(s,s.roles[1].id,profile);
 const meta=d.profileMeta[id],revision=meta.revision;meta.backups=[{at,profile:{...profile}}];
 const a=D.addPromise(s,id,{type:'do',content:'去公园'},at),b=D.addUserEvent(s,id,{content:'去山上'},at);
 const c=D.saveEvent(s,id,{content:'旅行',startDate:day,endDate:tomorrow},at);
 a.note=phrase;b.reason=phrase;c.note=phrase;d.days[id].slots[8].activity=phrase;
 for(const group of [d.days[id].slots,d.days[id].actualSlots,d.days[id].originalSlots])group.at(-1).promiseId=a.id;
 const text='请忘掉'+word,target=S.message(s,s.roles[0],'user',voice?'语音':text,voice?'voice':'text',{status:'pending',...(voice?{meta:{transcript:text}}:{})});
 assert(Memory.forgetFromChat(s,{...f,targetId:target.id,kind:'chat'}).forgotten);target.status='sent';
 storage.writeState(app.db,s);await app.close();app=open();await app.listen();
 const state=storage.readState(app.db),live=Data.data(state);
 const own={...f,s:state,getState:()=>state,mutate:fn=>({state,value:fn(state)})};
 assert.equal(Store.getCard(dataDir,state,id,card.id).status,'forgotten');
 assert.equal(Store.getCard(dataDir,state,id,archived.id).status,'archived');
 await assert.rejects(Panel.act({roleId:id,action:'saveConfiguration',sections:{profile},profileRevision:revision},own),{status:409,code:'PROFILE_CHANGED'});
 const panel=()=>Panel.view(state,id,{now:at}).schedule,first=panel();
 const backup=live.profileMeta[id].backups[0].profile;
 assert(!JSON.stringify(live.profiles[id]).includes(word));
 D.restoreProfileBackup(state,id,0);
 const requests=[];
 await adjust(own,{promiseUpdates:[{id:a.id,status:'done',note:'完成'}],userEventDoneIds:[b.id],longEventUpdates:[{id:c.id,status:'done',note:'完成'}]},'调整日程',o=>requests.push(o.messages));
 await D.generateForRole(state,{...own,force:true,modelApi:fake({slots:slots()},o=>requests.push(o.messages))});
 assert.equal(requests.length,2);
 assert.deepEqual([first,backup,live.profiles[id],...requests].map(value=>JSON.stringify(value).split(word).length-1),[0,0,0,0,0]);
 for(const hidden of [a,b,c])assert(!JSON.stringify([first,...requests]).includes(hidden.id));
 assert.deepEqual([live.promises[id][0].status,live.userEvents[id][0].status,live.events[id][0].status],['pending','pending','active']);
 for(const row of [live.profiles[id],backup])assert.equal(Object.values(row).filter(v=>v.includes(other)).length,10);
 assert.equal(live.profiles[s.roles[1].id].identity,profile.identity);
 const safe=['角色','室友','朋友','用户的妹妹','同事','他','她','别人'].map(owner=>prefix+owner+'喜欢'+word+'。').join('')+prefix+'用户不喜欢'+word+'。'+prefix+'用户并非喜欢'+word+'。';
 D.saveProfile(state,id,{identity:safe});assert.equal(live.profiles[id].identity,safe);
});
for(const detail of [true,false])test('05 按ID和履约窗口取消，保留独立活动 '+(detail?'近义':'同名'),async t=>{
 const f=fixture(t),{s,roleId:id}=f,d=Data.data(s);
 const raw=slots();raw[9].activity='饭后散步';D.saveForRole(s,id,{slots:raw},at-10000);
 const title=detail?'一起散步':'散步',activity=detail?'在湖边散步':'散步';
 await adjust(f,{scheduleChanges:[{start:'11:00',end:'12:00',activity}],promises:[{content:title,date:day,type:'do',dueHm:'11:00'}]},'11点一起散步吧');
 const p=d.promises[id][0],past=structuredClone(d.days[id].slots.filter(x=>x.endAt<=at));
 await adjust(f,{promiseUpdates:[{id:p.id,status:'cancelled',note:'取消上午活动'}]},'算了别去散步了');
 const actual=d.days[id].slots;
 assert.deepEqual([actual.filter(x=>x.activity===activity).length,actual.filter(x=>x.activity==='饭后散步').length],[0,1]);
 assert.deepEqual(actual.filter(x=>x.endAt<=at),past);
});
for(const distraction of ['一起看展','准备一起看展的资料'])test('08 明天15点有效履约，不被过时或准备活动占位 '+distraction,async t=>{
 const f=fixture(t,{empty:true}),{s,roleId:id}=f;
 f.now=()=>Date.parse(day+'T22:00:00Z');
 await adjust(f,{promises:[{type:'do',content:'一起看展',date:'明天',dueHm:'15:00'}]},'明天下午三点一起看展吧');
 for(let i=0;i<21;i++)D.addPromise(s,id,{type:'avoid',content:'其他'+i},f.now());
 const raw=slots();raw[distraction.startsWith('准备')?6:4].activity=distraction;
 f.now=()=>at+86400000;
 const plan=await D.generateForRole(s,{...f,modelApi:fake({slots:raw},o=>assert.match(o.messages[1].content,/一起看展/))});
 const due=Date.parse(tomorrow+'T15:00:00Z');
 assert.equal(plan.slots.filter(x=>x.startAt<=due&&due<x.endAt&&x.activity==='一起看展').length,1);
 assert.equal(s.engine.jobs.length,0);
});
for(const title of ['一起看展','一起看展览','一起看展（市美术馆）','一起看展览 (东馆)'])for(const viaChat of [true,false])test('09 重排不能复活已取消的展览，重新约定后才能排回 '+title+(viaChat?'聊天取消':'手动取消'),async t=>{
 const f=fixture(t,{empty:true}),{s,roleId:id}=f;
 const proposal={type:'do',date:day,time:'15:00',content:'一起看展'},p=D.addPromise(s,id,proposal,at);
 let prompt;
 const run=async repeated=>{const raw=slots();if(repeated)raw[7].activity=title;raw[9].activity='饭后散步';
   return D.generateForRole(s,{...f,force:true,modelApi:fake({slots:raw},o=>{prompt=o.messages[1].content;})});};
 const count=plan=>plan.slots.filter(x=>x.endAt>at&&x.activity.includes('一起看展')).length;
 assert.equal(count(await run(!viaChat)),1);
 if(viaChat)await adjust(f,{promiseUpdates:[{id:p.id,status:'cancelled',note:'取消'}]},'取消看展');
 else D.markPromiseStatus(s,id,p.id,'cancelled','',at);
 assert.equal(count(Data.data(s).days[id]),0);
 const next=await run(true);assert.equal(count(next),0);assert.equal(next.slots.filter(x=>x.activity==='饭后散步').length,1);
 assert.match(prompt,/已取消[^\n]*一起看展/);
 D.addPromise(s,id,proposal,at+1);assert.equal(count(await run(true)),1);
});
test('11 逐张保护叉腰、泳池、无人和弹钢琴，普通自拍仍带活动',t=>{
 const f=fixture(t),{s,roleId:id}=f,photo=R.get('selfie'),activity='书店双手捧画册阅读';
 R.apply(s,'selfie',{enabled:true,stylePrompt:'自然光不要黑白滤镜',useScheduleOutfit:true});
 D.saveForRole(s,id,{slots:[{start:'07:00',end:'23:59',activity,scene:'书店'}]},at);
 const build=(userText,count=1)=>photo.buildPhotoPlan(s,s.roles[0],{source:'chat',kind:'selfie',userText,at,prompt:'近景',count}).shots;
 const [one,two]=build('拍两张自拍，第一张用硬光，第二张要彩色，双手弹钢琴',2);
 const conflicts=[...['双手叉腰的自拍','泳池自拍','无人风景照，无人物'].map(x=>build(x)[0]),two];
 assert.deepEqual(conflicts.map(x=>/书店/.test(x.prompt)),[true,false,false,true]);
 for(const shot of conflicts)assert.doesNotMatch(shot.prompt,/捧画册/);
 assert.equal(conflicts[2].roleInFrame,false);assert.deepEqual(conflicts[2].references,[]);assert.match(conflicts[2].prompt,/人物不入镜/);
 for(const shot of [one,build('想看你')[0]])assert.equal(shot.prompt.split(activity).length-1,1);
 assert.match(one.prompt,/硬光/);assert.match(two.prompt,/彩色/);assert.match(one.prompt,/不要黑白滤镜/);
});
test('日程按实际画面补空，用户和角色的具体画面优先，去掉冲突的穿搭参考',()=>{
 const photo=R.get('selfie'),s=S.initial();R.ensure(s);S.apply(s,'role.save',{name:'阿禾'});
 const role=s.roles[0];role.faceReferences=['face'];
 const scheduleState={activity:'在书店翻画册',scene:'书店',outfit:'绿色针织衫',outfitImage:'green',mood:'开心',weatherText:'雨天'};
 const shot=(prompt,userText='来张自拍')=>photo.buildPhotoPlan(s,role,{source:'chat',kind:'selfie',userText,prompt,scheduleState,stitchSchedule:true}).shots[0];
 const ordinary=shot('一张自拍');
 assert.deepEqual(ordinary.references,['face','green']);
 assert.match(ordinary.prompt,/书店/);
 for(const selected of [shot('穿白衬衫在海边，表情严肃'),shot('海边自拍','在海边穿白衬衫自拍，不要笑')]){
   assert.deepEqual(selected.references,['face']);
   assert.doesNotMatch(selected.prompt,/绿色针织衫|书店|画册|雨天|开心/);
   assert.match(selected.prompt,/海边/);
 }
 assert.deepEqual(shot('海边的空镜').references,[]);
 assert.deepEqual(shot('一张自拍','不要空镜，只要你，不要有其他人').references,['face','green']);
});
test('N1 同一睡眠被心情切片后首轮初醒、下轮继续',async t=>{
 const f=fixture(t),{s,roleId:id}=f;
 D.saveForRole(s,id,{slots:[{start:'07:00',end:'13:00',activity:'熟睡',restType:'night_sleep'}]},at-1000);
 const turn=()=>inject(f,{targetId:S.message(s,s.roles[0],'user','在吗','text',{status:'pending'}).id});
 const a=turn();f.now=()=>at+1000;await adjust(f,{moodUpdate:'迷糊'});f.now=()=>at+2000;
 const b=turn();assert.deepEqual([(a+b).split('把你叫醒了').length-1,(a+b).split('已经被消息叫醒过').length-1],[1,1]);
});
test('N2 手动清空的生活档案字段不再被后台补齐',async t=>{
 const f=fixture(t,{empty:true}),{s,roleId:id}=f;
 await Panel.act({roleId:id,action:'saveConfiguration',sections:{profile:{living:''}}},f);
 const calls=[];
 await D.generateForRole(s,{...f,modelApi:{async call(_,o){calls.push(o.usagePurpose);return reply(o.usagePurpose==='profile'?full:{slots:slots()});}}});
 assert.equal(Data.data(s).profiles[id].living,'');assert.deepEqual(calls,['schedule']);
});
test('N3 同一答复同时新建和延长出差仅留原 ID',async t=>{
 const f=fixture(t),{s,roleId:id}=f,old=D.saveEvent(s,id,{content:'出差',startDate:day,endDate:tomorrow},at);
 const item={content:'出差',startDate:day,endDate:T.addDays(day,2)};
 await adjust(f,{longEvents:[item],longEventUpdates:[{...item,id:old.id,note:'延长一天'}]},'你出差再延长一天');
 assert.deepEqual(Data.data(s).events[id].map(x=>[x.id,x.endDate]),[[old.id,item.endDate]]);
});
test('N4 书店固定工作不参与去重，含你的用户出差不记成角色事件',async t=>{
 const f=fixture(t),{s,roleId:id}=f;
 const ctx=require('../lib/engine/schedule-context.cjs');
 const items=ctx.recentLeisure([{day:T.addDays(day,-1),actualSlots:[{activity:'书店整理书架',scene:'书店'},{activity:'在公园看小说',scene:'公园'}]}],day,{identity:'书店店员',weeklyFixed:'每周一到周五在书店值班'},[]);
 assert.deepEqual(items,['在公园看小说 · 公园']);
 for(const words of ['我明天出差三天，你要好好吃饭','我跟你说，我要去出差三天，你也照顾好自己','我明天去你那边出差三天'])await adjust(f,{longEvents:[{content:'出差',startDate:day,endDate:T.addDays(day,2)}]},words);
 assert.equal(Data.data(s).events[id]?.length||0,0);
});

test('01 主体按谓语归属判定，代词看视角，否定与转述第三人不误清',()=>{
 const redact=require('../lib/engine/summary-history.cjs').factRedactor([{content:'用户喜欢海盐榛果糖',term:'海盐榛果糖'}]);
 for(const x of ['陌生引语：主人喜欢','听朋友说你喜欢','TA喜欢','用户今天来了，也喜欢','听说是用户最喜欢'])assert(!redact(x+'海盐榛果糖','assistant').includes('海盐榛果糖'),x);
 for(const x of ['我听说室友喜欢','用户的朋友喜欢','用户说她喜欢','据说是别人喜欢','用户并不喜欢','用户不是很喜欢','用户不再喜欢','室友进来了，也喜欢','我喜欢'])assert.equal(redact(x+'海盐榛果糖','assistant'),x+'海盐榛果糖');
});
for(const legacy of [false,true])test('05a 紧邻两条同名约定只取消指定 ID '+(legacy?'旧档':'新建'),async t=>{
 const f=fixture(t),{s,roleId:id}=f,d=Data.data(s);
 const promises=['11:00','12:00'].map(dueHm=>({content:'一起散步',type:'do',date:day,dueHm}));
 await adjust(f,{scheduleChanges:promises.map(({dueHm:start},i)=>({start,end:i?'14:00':'12:00',activity:'一起散步'})),promises},'11点和12点各散一次步');
 const [a,b]=d.promises[id],plan=d.days[id];
 if(legacy)for(const x of plan.slots)delete x.promiseId;
 const past=structuredClone(plan.slots.filter(x=>x.endAt<=at));
 await adjust(f,{promiseUpdates:[{id:a.id,status:'cancelled',note:'只取消第一场'}]},'取消11点的散步');
 assert.deepEqual(plan.slots.filter(x=>x.activity==='一起散步').map(x=>[x.start,x.end]),[['12:00','14:00']]);
 assert.deepEqual([a.status,b.status],['cancelled','pending']);assert.deepEqual(plan.slots.filter(x=>x.endAt<=at),past);
 assert.equal(plan.slots.find(x=>x.start==='12:00').promiseId,b.id);
});
for(const manual of [true,false])test('05b 11点约定切片后11:06取消仅清余段 '+(manual?'手动':'聊天'),async t=>{
 const f=fixture(t),{s,roleId:id}=f,d=Data.data(s);
 await adjust(f,{scheduleChanges:[{start:'11:00',end:'12:00',activity:'在湖边散步'}],promises:walk.promises},'11点一起散步');
 const [p]=d.promises[id],plan=d.days[id];
 f.now=()=>Date.parse(day+'T11:05:00Z');await adjust(f,{moodUpdate:'轻松'});
 const parts=plan.slots.filter(x=>x.activity==='在湖边散步');assert.equal(parts.length,2);
 f.now=()=>Date.parse(day+'T11:06:00Z');
 if(manual)D.markPromiseStatus(s,id,p.id,'cancelled','取消',f.now());
 else await adjust(f,{promiseUpdates:[{id:p.id,status:'cancelled',note:'取消'}]},'算了不散步了');
 assert.deepEqual(plan.slots.filter(x=>x.activity==='在湖边散步').map(x=>[x.start,x.end]),[['11:00','11:05'],['11:05','11:06']]);
 assert.deepEqual(parts.map(x=>x.promiseId),[p.id,p.id]);assert.equal(p.status,'cancelled');
 for(const key of ['slots','actualSlots'])assert.equal(d.history[id].at(-1)[key].filter(x=>x.endAt>f.now()&&x.promiseId===p.id).length,0);
});
test('06 同主题改约明天保留，重复取消目标不建，其他主题同日保留',async t=>{
 const f=fixture(t),{s,roleId:id}=f,d=Data.data(s),p=D.addPromise(s,id,walk.promises[0],at);
 await adjust(f,{promiseUpdates:[{id:p.id,status:'cancelled',note:'取消'}],promises:[walk.promises[0],{...walk.promises[0],date:tomorrow},{...walk.promises[0],content:'看画展'}]},'取消散步了明天再散步今天看画展');
 assert.deepEqual(d.promises[id].filter(x=>x.status==='pending').map(x=>[x.content,x.date]),[['散步',tomorrow],['看画展',day]]);
});
test('11 分镜按场景和动作意图避让，只有画风和普通邀请仍补活动',t=>{
 const f=fixture(t),{s,roleId:id}=f,photo=R.get('selfie'),activity='书店双手捧画册阅读';
 R.apply(s,'selfie',{enabled:true,stylePrompt:'自然光不要黑白滤镜',useScheduleOutfit:true});
 D.saveForRole(s,id,{slots:[{start:'07:00',end:'23:59',activity,scene:'书店'}]},at);
 const build=(userText,count=1)=>photo.buildPhotoPlan(s,s.roles[0],{source:'chat',kind:'selfie',userText,at,prompt:'近景',count}).shots;
 const scenes='水下 泳池 海边 雪山 树林 街头 夜景 阳台 厨房 教室 游乐园 咖啡馆 旧码头'.split(' ');
 const actions='两手叉着腰 叉腰 单手托腮 比耶 比心 招手 伸懒腰 回头 躺着 趴着 拉小提琴 弹钢琴 弹吉他 吹笛 唱歌 跳舞 跑步 游泳 骑车 画画 做饭 举杯 喝果汁 编围巾'.split(' ');
 for(const action of actions){
   const {prompt}=build(action+'拍张自拍')[0];
   assert.match(prompt,/当前所处环境场景：书店/,action);assert.doesNotMatch(prompt,/捧画册/,action);
 }
 const conflicts=[...scenes.map(x=>'来张'+x+'自拍'),'去老城门拍','在桥洞里拍一张',...scenes.map(x=>x+'自拍')];
 assert.deepEqual(conflicts.filter(x=>/书店|捧画册/.test(build(x)[0].prompt)),[]);
 for(const text of ['想看你','拍张自拍','用硬光拍张自拍','来张自然光自拍','现在想看你','想看看你这会儿的样子','拍张自拍，自然光不要黑白滤镜'])assert.equal(build(text)[0].prompt.split(activity).length-1,1,text);
 const shots=build('拍两张自拍，第一张用硬光，第二张要彩色，拉小提琴',2);
 assert.deepEqual(shots.map(x=>x.prompt.split(activity).length-1),[1,0]);assert.match(shots[0].prompt,/不要黑白滤镜/);assert.match(shots[1].prompt,/彩色/);
});
test('11 空镜实际模型入口无人物参考和日程，普通自拍仍绑定人脸',async t=>{
 const f=fixture(t),{s,roleId:id}=f,photo=R.get('selfie'),role=s.roles[0];
 const image='data:image/png;base64,'+(await require('sharp')({create:{width:32,height:32,channels:3,background:'#445566'}}).png().toBuffer()).toString('base64');
 role.faceReferences=[image];role.appearancePrompt='角色独有的面容';
 R.apply(s,'selfie',{enabled:true,useScheduleOutfit:true});
 D.saveForRole(s,id,{slots:[{start:'07:00',end:'23:59',activity:'书店双手捧画册阅读',scene:'书店'}]},at);
 const calls=[];t.mock.method(require('../lib/providers.cjs'),'generateImage',async(_,prompt,opts)=>{calls.push({prompt,refs:opts.references,required:opts.requiredReferences});return image;});
 const empty=['拍张空镜，不要出现任何人','空镜','不要出现任何人','不要有人','没人','无人物','纯风景','只拍风景','别拍人','不要让任何人入镜','不要拍到人','画面里一个人都没有'];
 for(const userText of empty){
   const opts={at,source:'chat',kind:'selfie',userText,prompt:'自拍，人物微笑，女孩托腮'};
   await photo.generateRolePhoto(s,role,opts);
 }
 assert.deepEqual(empty.filter((x,i)=>calls[i].refs.length||calls[i].required.length||/角色独有|书店|捧画册|人物微笑|女孩托腮/.test(calls[i].prompt)),[]);
 await photo.generateRolePhoto(s,role,{at,source:'chat',kind:'selfie',count:2,userText:'第一张自拍，第二张空镜',prompt:'近景'});
 assert.deepEqual(calls.slice(-2).map(x=>x.refs.length),[1,0]);
});

test('05 手动保存的同名合并长段按约定切开，后续局部替换的独立活动不撤销',async t=>{
 const f=fixture(t),{s,roleId:id}=f,d=Data.data(s);
 const [a,b]=['11:00','12:00'].map(time=>D.addPromise(s,id,{type:'do',content:'散步',date:day,time},at));
 const plan=D.saveForRole(s,id,{slots:[{start:'11:00',end:'14:00',activity:'一起散步'}]},at);
 assert.deepEqual(plan.slots.filter(x=>x.activity==='一起散步').map(x=>x.promiseId),[a.id,b.id]);
 await adjust(f,{scheduleChanges:[{start:'11:30',end:'11:45',activity:'取快递'}]},'十一点半取快递');
 f.now=()=>Date.parse(day+'T11:31:00Z');assert.equal(Data.overdue(a,f.now(),s),false);
 await adjust(f,{promiseUpdates:[{id:a.id,status:'cancelled',note:'取消第一场'}]},'取消第一场散步');
 assert.equal(a.status,'cancelled');
 assert.deepEqual(d.days[id].slots.filter(x=>x.endAt>f.now()&&/散步|取快递/.test(x.activity)).map(x=>x.activity),['取快递','一起散步']);
});
test('10 同一分钟先换装再改心情，保存别处时真实秒级片段均保留',async t=>{
 const f=fixture(t),{s,roleId:id}=f,d=Data.data(s);
 const item=D.addWardrobeItem(s,id,{description:'白衫',category:'外出'});f.now=()=>at+3000;
 await adjust(f,{scheduleChanges:[{start:'10:00',end:'12:00',outfitId:item.id}]},'你换上白衫');
 f.now=()=>at+10000;await adjust(f,{moodUpdate:'开心'});
 const snapshot=()=>d.days[id].slots.filter(x=>x.activity==='读书5').map(x=>[x.startAt,x.endAt,x.outfitSnapshot.id,x.mood]);
 const initial=snapshot(),plan=D.view(s,id,f.now()).plan;
 plan.slots.find(x=>x.start==='18:00').mood='愉快';
 D.saveEditedPlan(s,id,{slots:plan.slots,outfit:plan.outfit,mood:plan.mood},f.now());
 assert.equal(initial.length,3);assert.deepEqual(snapshot(),initial);
});

test('05b 履约中途强制重排仍在做同一件事，再次取消能定位余段',async t=>{
 const f=fixture(t),{s,roleId:id}=f,d=Data.data(s);
 await adjust(f,{scheduleChanges:[{start:'11:00',end:'12:00',activity:'一起散步'}],promises:walk.promises},'11点一起散步');
 const [p]=d.promises[id],raw=slots();raw[5].activity='在湖边散步';
 f.now=()=>Date.parse(day+'T11:05:00Z');
 const plan=await D.generateForRole(s,{...f,force:true,modelApi:fake({slots:raw})});
 assert.equal(plan.slots.find(x=>x.startAt===f.now()).promiseId,p.id);
 f.now=()=>Date.parse(day+'T11:06:00Z');
 await adjust(f,{promiseUpdates:[{id:p.id,status:'cancelled',note:'取消'}]},'取消散步');
 assert.equal(plan.slots.filter(x=>x.endAt>f.now()&&x.activity.includes('散步')).length,0);
});
