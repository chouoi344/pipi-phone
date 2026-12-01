// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const window = {};
vm.runInNewContext(fs.readFileSync(path.join(__dirname, '../src/web/core/view-stack.js'), 'utf8'), {
  window,
  document: {readyState: 'loading', addEventListener() {}},
  matchMedia: () => ({matches: false})
});

function decorate(scrollTop, hasShadow) {
  let updates = 0;
  const view = {
    querySelector: () => ({scrollTop}),
    classList: {
      contains: () => hasShadow,
      toggle(name, enabled) {
        assert.equal(name, 'is-content-scrolled');
        updates++;
        hasShadow = enabled;
      }
    }
  };
  window.PipiViewStack.decorateView(view, {name: 'chats'});
  return {hasShadow, updates};
}

test('returning to a list at the top clears its old shadow', () => {
  assert.deepEqual(decorate(0, true), {hasShadow: false, updates: 1});
});

test('restoring a scrolled list restores its visible top shadow', () => {
  assert.deepEqual(decorate(280, false), {hasShadow: true, updates: 1});
});

test('an already correct list shadow does not rewrite the class attribute', () => {
  assert.deepEqual(decorate(0, false), {hasShadow: false, updates: 0});
  assert.deepEqual(decorate(280, true), {hasShadow: true, updates: 0});
});
