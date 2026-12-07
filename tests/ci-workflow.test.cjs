'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
test('CI checks builds, syntax, both suites, changed-file endings and advisory audit',()=>{
 const workflow=fs.readFileSync(path.join(__dirname,'../.github/workflows/ci.yml'),'utf8');
 assert.match(workflow,/push:/);assert.match(workflow,/pull_request:/);assert.match(workflow,/contents: read/);
 assert.match(workflow,/npm ci/);assert.match(workflow,/npm run build:web/);
 assert.match(workflow,/node --check/);assert.match(workflow,/node_modules/);
 assert.match(workflow,/node --test --test-concurrency=2 --test-timeout=120000 tests\/\*\.test\.cjs/);
 assert.match(workflow,/node --test test\/\*\.test\.cjs/);
 assert.match(workflow,/git\('diff','--name-status','-z'/);assert.match(workflow,/git\('show'/);
 assert.match(workflow,/\\r\\n/);assert.match(workflow,/npm audit --omit=dev --audit-level=high/);
 assert.match(workflow,/continue-on-error: true/);
});
