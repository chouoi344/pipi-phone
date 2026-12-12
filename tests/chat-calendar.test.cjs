// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {execFileSync}=require('node:child_process'),fs=require('node:fs'),path=require('node:path');
const src=fs.readFileSync(path.resolve(__dirname,'../public/app.js'),'utf8');
const code=src.slice(src.indexOf('  const clockFormat='),src.indexOf('  function systemNoticeText('));
test('chat timestamps use 00 at midnight and compare local dates across daylight saving changes',()=>{
  const probe=`
    const RealDate=Date;
    let now='2026-03-09T01:00:00';
    class LocalDate extends RealDate { constructor(...args){super(...(args.length?args:[now]));} }
    global.Date=LocalDate;
    const formatter=Intl.DateTimeFormat;
    Intl.DateTimeFormat=function(locale,options){
      const f=new formatter(locale,options);
      if(f.resolvedOptions().hourCycle!=='h23')throw Error('expected 00-23 hours');
      return {format:date=>f.format(date).replace(/^00:/,'24:')};
    };
    ${code}
    const results=[shortTime('2026-03-09T00:08:00'),shortTime('2026-03-08T00:56:00'),shortTime('not-a-date')];
    now='2026-11-02T01:00:00';
    results.push(shortTime('2026-11-01T00:04:00',true));
    process.stdout.write(JSON.stringify(results));
  `;
  const res=execFileSync(process.execPath,['-e',probe],{encoding:'utf8',env:{...process.env,TZ:'America/Los_Angeles'}});
  assert.deepEqual(JSON.parse(res),['00:08','昨天 00:56','','昨天 00:04']);
});
