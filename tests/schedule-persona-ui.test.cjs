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

test('friend weather uses the same inline credits as the daily schedule and never credits simulated forecasts',()=>{
  const scope=vm.createContext({window:{Pipi:{esc:String},addEventListener(){}}});
  const read=file=>fs.readFileSync(path.join(__dirname,'../public',file),'utf8');
  vm.runInContext(read('schedule-ui.js'),scope);
  vm.runInContext(read('life-ui.js').replace('window.PipiLife={','window.PipiLife={currentLife,'),scope);
  const render=scope.window.PipiLife.currentLife;
  const online={source:'metno',provider:'metno',summary:'多云',temp:14};
  for(const weather of [online,{...online,source:'cache',stale:true},{source:'open-meteo'},{kind:'cache'}]){
    const credit=scope.window.PipiSchedule.weatherCredit(weather);
    assert.match(credit,weather.provider==='metno'?/MET Norway/:/Open-Meteo/);
    assert.match(credit,/CC BY 4\.0/);
    for(const data of [{current:{weather,currentSlot:{}}},{plan:{weather}}]){
      const html=render({settings:{enabled:true},...data});
      assert.ok(html.includes(credit+'</dd>'));
      assert.equal(html.match(/weather-source-credit/g).length,1);
    }
  }
  for(const weather of [{},{source:'seasonal'},{source:'simulated'},{source:'unavailable'},{...online,aiSimulated:true}]){
    const html=render({settings:{enabled:true},current:{weather},plan:{weather:online}});
    assert.doesNotMatch(html,/weather-source-credit|MET Norway|Open-Meteo|CC BY/);
  }
  assert.doesNotMatch(render({settings:{enabled:false},plan:{weather:online}}),/weather-source-credit/);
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
