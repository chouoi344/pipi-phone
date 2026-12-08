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
  assert.match(appJs, /drafts\.delete\(r\.id\);composerHistories\.delete\(r\.id\);window\.PipiPageState\?\.schedule\(\);/);
});

test('020 120fps Waterdrop GPU pipeline: single-pass aurora canvas, sakura webp, zero active backdrop-filter blur, zero frame-0 nav stall', () => {
  assert.ok(fs.existsSync(path.join(root, 'public/icons/waterdrop-sakura.webp')), 'waterdrop-sakura.webp must exist');

  const tokensCss = read('src/web/styles/tokens.css');
  assert.match(tokensCss, /--wd-canvas:\s*linear-gradient\(/);
  assert.doesNotMatch(tokensCss, /radial-gradient\(/);
  assert.doesNotMatch(tokensCss, /backdrop-filter\s*:\s*blur\(/);

  const globalCss = read('public/global-ui.css');
  assert.match(globalCss, /--waterdrop-sakura-wallpaper:\s*url\("\/icons\/waterdrop-sakura\.webp"\);/);
  assert.doesNotMatch(globalCss, /--waterdrop-sakura-wallpaper:[^;]*cover/);
  assert.doesNotMatch(globalCss, /--glass-fixed-filter:\s*blur\(/);
  assert.doesNotMatch(globalCss, /--wd-sheet-filter:\s*blur\(/);
  assert.doesNotMatch(globalCss, /filter:\s*saturate\(/);
  assert.match(globalCss, /html\[data-skin="waterdrop"\] body #overlay > \.alert-dialog \{border-radius:28px;background:rgba\(250,249,255,\.96\);\}/);

  const waterdropSettingsCss = read('public/waterdrop-settings.css');
  assert.match(waterdropSettingsCss, /#overlay > \.alert-dialog\{[^}]*background:rgba\(250,249,255,\.96\)/);

  const waterdropChatCss = read('public/waterdrop-chat.css');
  assert.doesNotMatch(waterdropChatCss, /backdrop-filter:\s*blur\(/);
  assert.doesNotMatch(waterdropChatCss, /mask-composite:\s*exclude/);
  assert.match(waterdropChatCss, /data-wallpaper-tone="dark"\] \.topbar \.back-btn::before/);
  assert.match(waterdropChatCss, /data-wallpaper-tone="dark"\] \.classic-compose-row > \.icon-btn::before/);

  const skinsCss = read('public/skins.css');
  assert.doesNotMatch(skinsCss, /backdrop-filter:\s*blur\(/);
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
  assert.match(imageProcessorCjs, /sharp\.cache\(\{memory:16,files:5,items:24\}\)/);
});
