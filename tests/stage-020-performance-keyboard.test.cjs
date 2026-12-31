// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const root = path.resolve(__dirname, '..');
const read = rel => fs.readFileSync(path.join(root, rel), 'utf8');

test('020 4-layer keyboard engine: Android API 30+ insets, OEM display-frame fallback, JS fallback, iOS PWA reset', () => {
  const mainJava = read('android/app/src/main/java/com/pipiphone/app/MainActivity.java');
  assert.match(mainJava, /DISPATCH_MODE_CONTINUE_ON_SUBTREE/);
  assert.match(mainJava, /getWindowVisibleDisplayFrame/);
  assert.match(mainJava, /getLocationOnScreen\(decorLocation\)/);
  assert.match(mainJava, /isInLayout\(\)/);
  assert.match(mainJava, /applied\s*>\s*0/);
  assert.match(mainJava, /"ime",/);
  assert.doesNotMatch(mainJava, /web\.setLayerType\(View\.LAYER_TYPE_HARDWARE/);
  assert.match(mainJava, /onTrimMemory\(int level\)[\s\S]*?!isDestroyed\(\)/);
  assert.match(mainJava, /removeOnGlobalLayoutListener/);
  assert.match(mainJava, /applyStatusBarAppearance\(\)[\s\S]*?getWindow\(\)\.getDecorView\(\)/);
  assert.doesNotMatch(mainJava, /SYSTEM_UI_FLAG_LIGHT_STATUS_BAR[\s\S]{0,200}setDecorFitsSystemWindows/);

  const bridgeJs = read('src/web/core/native-bridge.js');
  assert.match(bridgeJs, /pipiImeHeight/);
  assert.match(bridgeJs, /--pipi-ime-height/);

  const appJs = read('public/app.js');
  assert.match(appJs, /nativeIme/);
  assert.match(appJs, /nativeUnshrunk=androidApp&&!zoomed&&androidBaseHeight-innerHeight<40/);
  assert.match(appJs, /noKeyboardSignal/);
  assert.match(appJs, /wasKeyboardOpen/);
  assert.match(appJs, /window\.scrollTo\(0,0\)/);
  assert.match(appJs, /setTimeout\(resetScroll,320\)/);
  assert.match(appJs, /drafts\.delete\(r\.id\);composerHistories\.delete\(r\.id\);\s*window\.PipiPageState\?\.schedule\(\{immediate:Boolean\(original\|\|reference\)\}\);/);
});

test('020 Waterdrop iOS 26 Liquid Crystal pipeline: ambient radial mesh, sakura webp, active crystal glass with 4-way optical rim, voice HUD glass, zero scroll-card blur, dark-first 3-tone wallpaper adaptation', () => {
  assert.ok(fs.existsSync(path.join(root, 'public/icons/waterdrop-sakura.webp')), 'waterdrop-sakura.webp must exist');

  const tokensCss = read('src/web/styles/tokens.css');
  assert.match(tokensCss, /--wd-canvas:\s*radial-gradient\(/);
  assert.match(tokensCss, /--glass-fixed-filter:\s*blur\(8px\) saturate\(205%\)/);
  assert.match(tokensCss, /--glass-scroll-filter:\s*blur\(4\.5px\) saturate\(205%\)/);
  assert.match(tokensCss, /--glass-rim-top:/);
  assert.match(tokensCss, /--glass-rim-bottom:/);

  const globalCss = read('public/global-ui.css');
  assert.match(globalCss, /--waterdrop-sakura-wallpaper:\s*url\("\/icons\/waterdrop-sakura\.webp"\);/);
  assert.doesNotMatch(globalCss, /--waterdrop-sakura-wallpaper:[^;]*cover/);
  assert.match(globalCss, /--glass-fixed-filter:\s*blur\(8px\) saturate\(205%\)/);
  assert.match(globalCss, /--glass-scroll-filter:\s*blur\(4\.5px\) saturate\(205%\)/);
  assert.match(globalCss, /--ui-card-filter:\s*none/);
  assert.match(globalCss, /--wd-sheet-filter:\s*blur\(22px\) saturate\(200%\)/);
  assert.match(globalCss, /@media \(prefers-reduced-transparency:reduce\)[\s\S]*--glass-fixed-filter:none/);
  assert.doesNotMatch(globalCss, /\.view-stack-sliding\s*\{[\s\S]*--glass-fixed-filter:none/);
  assert.match(globalCss, /html\[data-skin="waterdrop"\] \.model-guide[\s\S]*backdrop-filter:var\(--glass-scroll-filter\)/);

  const waterdropChatCss = read('public/waterdrop-chat.css');
  assert.doesNotMatch(waterdropChatCss, /mask-composite:\s*exclude/);
  assert.match(waterdropChatCss, /border-top-color:var\(--glass-rim-top/);
  assert.match(waterdropChatCss, /data-wallpaper-tone="dark"\] \.topbar \.back-btn::before/);
  assert.match(waterdropChatCss, /data-wallpaper-tone="dark"\] \.classic-compose-row > \.icon-btn::before/);
  assert.match(waterdropChatCss, /data-wallpaper-tone="dark"\] \.message-quote/);

  const voiceHoldCss = read('public/voice-hold.css');
  assert.doesNotMatch(voiceHoldCss, /html\[data-skin="waterdrop"\] \.vg-bubble[^}]*rgba\(162,\s*236,\s*152/);
  assert.match(voiceHoldCss, /html\[data-skin="waterdrop"\] \.vg-time\{/);
  assert.match(voiceHoldCss, /html\[data-skin="waterdrop"\] \.vg-bubble\{[\s\S]*border-top-color:/);

  const waterdropChatJs = read('public/waterdrop-chat.js');
  assert.match(waterdropChatJs, /const dark=mean<92/);
  assert.match(waterdropChatJs, /resolve\(dark \? 'dark' : busy \? 'busy' : 'light'\)/);

  const skinsCss = read('public/skins.css');
  assert.doesNotMatch(skinsCss, /mask-composite:\s*exclude/);

  const viewStackJs = read('src/web/core/view-stack.js');
  assert.match(viewStackJs, /translate3d\(/);
  assert.match(viewStackJs, /playFrame\s*=\s*requestAnimationFrame/);
  assert.match(viewStackJs, /cancelAnimationFrame\(playFrame\)/);
});

test('020 runtime stability & resource limits: bounded wallpaper cache, passive scroll, deduped UI writes, tighter sharp cache', () => {
  const waterdropChatJs = read('public/waterdrop-chat.js');
  assert.match(waterdropChatJs, /MAX_WALLPAPER_TONES\s*=\s*16/);
  assert.match(waterdropChatJs, /canvas\.width\s*=\s*0;\s*canvas\.height\s*=\s*0/);
  assert.match(waterdropChatJs, /wallpaperTones\.delete\(url\)/);

  const androidPageJs = read('public/android-page.js');
  assert.match(androidPageJs, /addEventListener\('scroll',\s*scheduleCheckpoint,\s*\{capture:true,\s*passive:true\}\)/);
  assert.match(androidPageJs, /lastSavedUiJson/);
  assert.match(androidPageJs, /uiWritesInFlight === 0/);

  const imageProcessorCjs = read('lib/image-processor.cjs');
  assert.match(imageProcessorCjs, /sharp\.cache\(\{memory:16,files:0,items:24\}\)/);
});
