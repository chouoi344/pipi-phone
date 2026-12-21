'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const W=require('../lib/engine/schedule-weather.cjs'),T=require('../lib/engine/time.cjs');
test('港澳台在本地表中解析，无需联网查地名',()=>{
  for(const city of ['香港','澳门','台北','臺北','高雄市'])assert.ok(W.localCoordinates(city),city);
  assert.equal(W.localCoordinates('高雄市').latitude,22.63);
});
test('quiet end during repeated fall-back hour resolves after current instant',()=>{const role={quietStart:'22:00',quietEnd:'01:30'},at=Date.parse('2026-11-01T06:10:00Z');assert.equal(T.quiet(role,at,'America/New_York'),true);assert.equal(T.quietEnd(role,at,'America/New_York'),Date.parse('2026-11-01T06:30:00Z'));});
