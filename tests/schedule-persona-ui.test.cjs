'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');

test('schedule selector renders the persona default and preserves all three explicit legacy choices',()=>{
  const window={Pipi:{esc:String}},Event=function(type,settings){this.type=type;Object.assign(this,settings);};
  vm.runInNewContext(fs.readFileSync(path.join(__dirname,'../public/schedule-ui.js'),'utf8'),{window,Event});
  const ui=window.PipiSchedule;
  assert.match(ui.renderSleepProfile(),/name="sleepProfile"[^>]*value="follow_persona"/);assert.match(ui.renderSleepProfile(),/>跟随人设</);
  for(const [value,label]of [['follow_persona','跟随人设'],['day_normal','正常'],['night_owl','夜猫子'],['free','自由']])assert.match(ui.renderSleepProfile(value),new RegExp('data-sleep-profile-label>'+label+'<'));
  const input={value:'follow_persona',dispatchEvent:event=>{assert.equal(event.type,'input');assert.equal(event.bubbles,true);}},label={},row={querySelector:()=>input},button={closest:()=>row};
  window.PipiModels={singleChoiceSheet(title,options,current,select,settings){assert.equal(title,'作息类型');assert.equal(current,'follow_persona');assert.deepEqual(Array.from(options,o=>o.value),['follow_persona','day_normal','night_owl','free']);assert.equal(settings.selectImmediately,true);select('night_owl');}};
  row.querySelector=selector=>selector==='[name=sleepProfile]'?input:label;
  ui.bindSleepProfile({querySelectorAll:()=>[button]});button.onclick();assert.equal(input.value,'night_owl');assert.equal(label.textContent,'夜猫子');
});

test('friend overview and full timeline show one plain weather credit and never credit simulations',()=>{
  let timeline;
  const scroll={focus(){},querySelector:()=>null};
  const dialog={classList:new Set(),querySelector:q=>q==='.life-timeline-scroll'?scroll:null};
  const document={querySelector:()=>({querySelector:()=>dialog,prepend(){}}),createElement:()=>({setAttribute(){}})};
  const scope=vm.createContext({document,window:{Pipi:{esc:String,openModal(title,body){assert.equal(title,'全天日程');timeline=body;}},addEventListener(){}}});
  const read=file=>fs.readFileSync(path.join(__dirname,'../public',file),'utf8');
  vm.runInContext(read('schedule-ui.js'),scope);
  vm.runInContext(read('life-ui.js').replace('window.PipiLife={','window.PipiLife={currentLife,openTimeline,'),scope);
  function render(data){
    const schedule={settings:{enabled:true},timeline:[{start:'08:00',end:'09:00',activity:'读书'}],...data};
    timeline=null;
    scope.window.PipiLife.openTimeline({data:{schedule}});
    assert.match(timeline,/life-timeline-rows/);
    return [scope.window.PipiLife.currentLife(schedule),timeline];
  }
  const online={source:'metno',provider:'metno',summary:'多云',temp:14};
  for(const weather of [online,{...online,source:'cache',stale:true},{source:'open-meteo'},{kind:'cache'}]){
    const provider=weather.provider==='metno'?'MET Norway':'Open-Meteo';
    for(const data of [{current:{weather,currentSlot:{}}},{plan:{weather}}]){
      for(const html of render(data)){
        assert.equal(html.match(/weather-source-credit/g)?.length,1);
        assert.ok(html.includes('<span class="weather-source-credit">'+provider+' · CC BY 4.0</span>'));
        assert.doesNotMatch(html,/<a\b|href=|onclick=/i);
      }
    }
  }
  for(const weather of [{},{source:'seasonal'},{source:'simulated'},{source:'unavailable'},{...online,aiSimulated:true}]){
    for(const html of render({current:{weather},plan:{weather:online}}))
      assert.doesNotMatch(html,/weather-source-credit|MET Norway|Open-Meteo|CC BY/);
  }
  for(const html of render({settings:{enabled:false},plan:{weather:online}}))assert.doesNotMatch(html,/weather-source-credit/);
});

test('standalone schedule profile generation is neutral while restore and wardrobe removal retain confirmation',async()=>{
  const confirmations=[],buttons=['generateProfile','restoreProfileBackup','removeWardrobe'].map(schedule=>({dataset:{schedule,index:'0',id:'outfit'}}));
  const root={querySelectorAll:selector=>selector==='[data-schedule]'?buttons:[],querySelector:()=>null};
  const window={Pipi:{esc:String,confirmDialog:(title,description,callback,label,options)=>confirmations.push({title,label,options}),toast:assert.fail}};
  vm.runInNewContext(fs.readFileSync(path.join(__dirname,'../public/schedule-ui.js'),'utf8'),{window,document:{querySelector:()=>root}});
  window.PipiSchedule.bind('friend');
  for(const button of buttons)await button.onclick();
  assert.equal(confirmations[0].label,'生成');assert.equal(confirmations[0].options.destructive,false);
  assert.equal(confirmations[1].title,'恢复生活档案？');assert.notEqual(confirmations[1].options?.destructive,false);
  assert.equal(confirmations[2].title,'删除这套穿搭？');assert.notEqual(confirmations[2].options?.destructive,false);
});
