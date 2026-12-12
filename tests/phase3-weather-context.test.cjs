// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const S=require('../lib/state.cjs'),R=require('../lib/engine/registry.cjs'),Schedule=require('../lib/engine/modules/schedule.cjs'),Core=require('../lib/engine/schedule-core.cjs');
test('聊天和主动消息按当前小时取天气，不沿用日程生成时的天气或误把旧值当作实况',()=>{
  const s=S.initial(),at=Date.parse('2026-12-12T13:45:00+08:00');
  R.ensure(s);s.settings.timezone='Asia/Shanghai';S.apply(s,'role.save',{name:'书店店员',city:'杭州'});
  const id=s.roles[0].id;
  Schedule.saveSettings(s,id,{enabled:true,weatherEnabled:true,autoGenerate:false,boundary:'07:00'},at);
  Schedule.saveForRole(s,id,{slots:[{start:'00:00',end:'23:59',activity:'整理书架',phone:'free',restType:'none'}]},at);
  const plan=s.engine.data.schedule.days[id];
  plan.weather={city:'杭州',summary:'大雨',source:'open-meteo',temp:10,hourly:[{time:'2026-12-12T14:00',temp:16,summary:'多云',precipProb:10},{time:'2026-12-13T00:00',temp:8,summary:'晴',precipProb:0}]};
  const now=Schedule.currentState(s,id,at+30*60000);
  assert.equal(now.weather.temp,16);assert.equal(now.weather.summary,'多云');assert.equal(now.weather.precipProb,10);
  assert.equal(plan.weather.temp,10);assert.equal(Schedule.currentState(s,id,Date.parse('2026-12-13T00:05:00+08:00')).weather.temp,8);
  const inject=weather=>Core.buildLifeInjection({weather,currentSlot:now.currentSlot,nowHm:'14:15',dayKey:plan.day});
  assert.match(inject(now.weather),/杭州 多云 16℃/);
  assert.match(inject({...now.weather,stale:true}),/上次预报/);
  assert.doesNotMatch(inject({source:'unavailable',summary:'无数据'}),/杭州 多云/);
});
