// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { createHash } = require('node:crypto');
const { readFileSync } = require('node:fs');
const path = require('node:path');

test('MDI masks retain the exact upstream SVG named in the asset manifest', () => {
  const directory = path.resolve(__dirname, '../public/vendor/native-icons');
  const read = file => readFileSync(path.join(directory, file));
  const manifest = JSON.parse(read('assets-manifest.json'));
  const mdi = manifest.filter(item => item.repository === 'Templarian/MaterialDesign');
  assert.deepEqual(mdi.map(item => item.name).sort(), ['gift', 'nearby', 'shake']);
  for (const item of mdi) {
    assert.match(item.revision, /^[a-f0-9]{40}$/);
    assert.equal(item.license, 'Apache-2.0');
    const original = read(item.original);
    const sha = createHash('sha1').update('blob ' + original.length + '\0').update(original).digest('hex');
    assert.equal(sha, item.gitBlobSha, item.path);
    assert.deepEqual(read(item.name + '.svg'), original, item.name);
  }
});
