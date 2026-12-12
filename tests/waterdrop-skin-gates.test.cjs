'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const root = path.resolve(__dirname, '..');
const read = rel => fs.readFileSync(path.join(root, rel), 'utf8');

test('waterdrop skin gate: phone-frame never stamps opaque inline grey onto waterdrop page-editor sheets', () => {
  const src = read('public/phone-frame.js');
  assert.match(src, /const hasWallpaper = skin === 'waterdrop' \|\| skin === 'moon'/);
  assert.match(src, /if\s*\(\s*hasWallpaper\s*\)\s*\{[\s\S]*?item\.style\.backgroundColor\s*=\s*''/, 'waterdrop must clear inline backgroundColor on .page-editor sheets');
});

test('waterdrop skin gate: bottom sheets stay bottom-anchored and native dialogs stay inside desktop preview frame', () => {
  const css = read('public/global-ui.css');
  assert.match(
    css,
    /html\[data-skin="waterdrop"\]\s+body\s+#overlay\s*>\s*\.page-editor:not\(\.life-view-dialog\):not\(\.pt-settings-sheet\):not\(\.model-sheet\):not\(\.usage-sheet\):not\(\.contact-remark-editor\):not\(\.chat-background-editor\):not\(\.classic-entry-sheet\):not\(\.skin-activation-sheet\):not\(\.wardrobe-import-dialog\)/,
    'full-screen .page-editor top:0 rule must explicitly exclude bottom-sheet classes'
  );
  assert.match(
    css,
    /\.contact-remark-editor[\s\S]*?\.chat-background-editor[\s\S]*?\.classic-entry-sheet[\s\S]*?\.wardrobe-import-dialog\s*\{[^}]*top:auto;[^}]*bottom:0;/,
    'waterdrop bottom sheets must explicitly declare top:auto and bottom:0'
  );
  const dialogBlock = css.match(/html\[data-skin="waterdrop"\]\s+body\s+#overlay\s*>\s*dialog\.pipi-picker-native[\s\S]*?\}/);
  assert.ok(dialogBlock, 'native dialog visual block must exist');
  assert.doesNotMatch(dialogBlock[0], /\bleft\s*:\s*0\b|\bwidth\s*:\s*100%/, 'native dialogs must preserve --pt-dialog-left/width in 1280px desktop phone frame');
});

test('waterdrop skin gate: chat composer buttons never nest backdrop-filter under compose-row', () => {
  const chatCss = read('public/waterdrop-chat.css');
  const rule = chatCss.match(/\.classic-compose-row\s*>\s*\.icon-btn::before[\s\S]*?\}/);
  assert.ok(rule, 'composer icon-btn::before rule must exist');
  assert.match(rule[0], /backdrop-filter\s*:\s*none/, 'composer button ::before must keep backdrop-filter:none');
  assert.doesNotMatch(rule[0], /backdrop-filter\s*:\s*var\(--glass-/, 'composer button ::before must not nest glass blur');
});

test('waterdrop skin gate: moments cover keeps 6:5 classic proportion, glass sheet avoids nested blur, and cover change button has glass override', () => {
  const shellCss = read('public/waterdrop-shell.css');
  const featCss = read('public/waterdrop-features.css');
  assert.match(shellCss, /html\[data-skin="waterdrop"\]\s+#view\s+\.moments-cover[\s\S]*?padding-top\s*:\s*83\.333333%/, 'waterdrop moments cover must match 6:5 ratio');
  assert.doesNotMatch(shellCss, /moments-cover\{[^}]*height\s*:\s*236px/, 'waterdrop moments cover must not clip to 236px');
  assert.match(shellCss, /html\[data-skin="waterdrop"\]\s+#view\s+\.moments-sheet[\s\S]*?backdrop-filter\s*:\s*blur\(/, 'waterdrop moments sheet must provide frosted glass backdrop below cover');
  assert.match(shellCss, /html\[data-skin="waterdrop"\]\s+#view\s+\.moment-card[\s\S]*?backdrop-filter\s*:\s*none/, 'moment-card inside blurred moments-sheet must not nest backdrop-filter');
  assert.match(featCss, /html\[data-skin="waterdrop"\]\s+\.moment-action-menu\{[^}]*backdrop-filter\s*:\s*none/, 'moment-action-menu inside blurred moments-sheet must not nest backdrop-filter');
  assert.match(featCss, /html\[data-skin="waterdrop"\][^{]*#moment-cover-change\s*\{[^}]*background\s*:\s*var\(--wd-btn-glass\)/, '更换相册封面 must use waterdrop liquid glass');
});

test('waterdrop skin gate: chat-search date trigger clears ghost box-shadow and memory toolbar avoids double card', () => {
  const globalCss = read('public/global-ui.css');
  const settingsCss = read('public/waterdrop-settings.css');
  assert.match(globalCss, /html\[data-skin="waterdrop"\]\s+#view\s+\.chat-search-grid\s+\.pipi-picker-trigger[\s\S]*?box-shadow\s*:\s*none/, 'chat-search date trigger must clear picker box-shadow');
  assert.match(settingsCss, /html\[data-skin="waterdrop"\][^{]*\.life-memory-toolbar\s+\.lm-toolbar\s*\{[^}]*box-shadow\s*:\s*none/, 'memory search toolbar inside card must not render a second card border/shadow');
});

test('waterdrop skin gate: confirmed opaque white/grey leaks have explicit waterdrop overrides', () => {
  const settingsCss = read('public/waterdrop-settings.css');
  const featCss = read('public/waterdrop-features.css');
  for (const token of ['.ref-slot', '.rp-detail h3', '.life-outreach-setting input', '.life-memory-months', '.inline-model-switch', '.composer-quote', '.chat-new-messages', '.message-speech', '.wb-paused-banner button']) {
    assert.ok(settingsCss.includes(token), `waterdrop-settings.css must override ${token}`);
  }
  assert.ok(featCss.includes('#redpacket-emoji'), 'waterdrop-features.css must override #redpacket-emoji');
});
