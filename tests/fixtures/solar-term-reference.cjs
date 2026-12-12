// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
// Developer-side reproducibility check, independent of the application and old calendars.
// Use astronomy-engine@2.1.19 (MIT, Don Cross) in a scratch NODE_PATH, with scripts disabled.
// npm install --prefix <scratch> --ignore-scripts --no-audit --no-fund astronomy-engine@2.1.19
// Set NODE_PATH to <scratch>/node_modules. No arguments print the regenerated UTC seconds.
// node tests/fixtures/solar-term-reference.cjs --verify
// https://github.com/cosinekitty/astronomy/blob/master/source/js/README.md#SearchSunLongitude
// No astronomy-engine code or dependencies are used by the deployed calendar.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const {createHash} = require('node:crypto');

function compute() {
  const entry = require.resolve('astronomy-engine');
  const hash = createHash('sha256').update(fs.readFileSync(entry)).digest('hex');
  assert.equal(hash, '729c0ce37cc1a8096034a689039a5f04585ee8184177c638e8c74dec4fa3185a',
    'Expected astronomy-engine@2.1.19 from npm');
  const {SearchSunLongitude} = require(entry);
  // The first crossing is 小寒 at 285°. Start each search from the first
  // midnight of the month. An interval of one month includes both crossings.
  const result = {};
  for (let year=2025; year<=2030; year++) {
    result[year] = Array.from({length:24}, (_,i) => {
      const month = Math.floor(i/2);
      const degrees = (285 + i*15) % 360;
      const t = SearchSunLongitude(degrees, new Date(Date.UTC(year,month,1)), 28);
      assert.ok(t && t.date.getUTCFullYear() === year && t.date.getUTCMonth() === month);
      const seconds = Math.round(t.date.getTime()/1000);
      // Flag near-midnight crossings instead of silently rounding across days.
      const local = (seconds + 8*3600) % 86400;
      assert.ok(Math.min(local, 86400-local)>60, 'Check UTC+8 civil date for '+t.date.toISOString());
      return seconds;
    });
  }
  return result;
}

if (require.main === module) {
  const rows = compute();
  if (process.argv.includes('--verify')) {
    const source = fs.readFileSync(require.resolve('../../lib/engine/schedule-calendar.cjs'),'utf8').replace(/\s+/g,'');
    for (const [year,times] of Object.entries(rows)) {
      assert.ok(source.includes(year+':['+times.join(',')+']'), 'Unexpected solar term data in '+year);
    }
    console.log('Verified 144 UTC solar longitude crossings for 2025–2030.');
  } else {
    process.stdout.write(JSON.stringify(rows)+'\n');
  }
}
