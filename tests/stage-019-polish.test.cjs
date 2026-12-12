// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const root = path.resolve(__dirname, '..');
const read = rel => fs.readFileSync(path.join(root, rel), 'utf8');

test('019 keyboard layout: phone-frame avoids 100vh trap and MainActivity avoids per-frame IME relayout', () => {
  const phoneFrameCss = read('public/phone-frame.css');
  assert.doesNotMatch(phoneFrameCss, /data-pipi-ime-resized[^\n]*--app-height\s*:\s*100vh/);
  assert.match(phoneFrameCss, /data-pipi-ime-resized="true"\]:not\(\[data-pipi-ime-fallback="true"\]\)\s+\.phone-shell\{height:100%;--viewport-top:0px\}/);

  const globalCss = read('public/global-ui.css');
  assert.doesNotMatch(globalCss, /@media \(display-mode: standalone\)[^\n]*\{\s*html,\s*body\s*\{height:100vh;\}/);
  assert.match(globalCss, /html\[data-pipi-ios-fullbleed="true"\]:not\(\[data-pipi-android="true"\]\):not\(\[data-pipi-soft-keyboard="true"\]\)\s+body,/);
  assert.match(globalCss, /html\[data-pipi-ios-fullbleed="true"\]:not\(\[data-pipi-android="true"\]\):not\(\[data-pipi-soft-keyboard="true"\]\)\s+\.phone-shell:not\(\.phone-desktop-preview\)\s*\{height:100vh;\}/);
  assert.match(globalCss, /html:not\(\[data-pipi-android="true"\]\):not\(\[data-pipi-ios-fullbleed="true"\]\)\s+\.phone-shell:not\(\.phone-desktop-preview\)\s*\{height:var\(--app-height,100%\);\}/);

  const mainJava = read('android/app/src/main/java/com/pipiphone/app/MainActivity.java');
  assert.doesNotMatch(mainJava, /animatingIme/);
  assert.match(mainJava, /onProgress\([\s\S]*?return insets;\s*\}/);
  assert.match(mainJava, /getRootWindowInsets\(\)/);
  assert.match(mainJava, /onWindowFocusChanged\(boolean hasFocus\)/);

  const classicSettingsCss = read('public/classic-settings.css');
  assert.doesNotMatch(classicSettingsCss, /max-height\s*:\s*82vh/);
  assert.match(classicSettingsCss, /html\[data-pipi-soft-keyboard="true"\] body #overlay > \.pt-settings-sheet\.model-sheet/);

  const appJs = read('public/app.js');
  assert.match(appJs, /resizedKeyboard=/);
  assert.match(appJs, /function isEditableField\(/);
});

test('019/020 smoothness: iOS 26 Liquid Crystal keeps clear crystal glass on floating/chat layers while keeping scrolling list cards zero-blur', () => {
  const tokensCss = read('src/web/styles/tokens.css');
  assert.match(tokensCss, /--glass-fixed-filter:\s*blur\(8px\) saturate\(205%\);/);
  assert.match(tokensCss, /--glass-scroll-filter:\s*blur\(4\.5px\) saturate\(205%\);/);
  assert.match(tokensCss, /--glass-rim-top:/);
  assert.match(tokensCss, /--glass-rim-bottom:/);

  const globalCss = read('public/global-ui.css');
  assert.match(globalCss, /--ui-card-filter:\s*none;/);
  assert.match(globalCss, /--glass-fixed-filter:\s*blur\(8px\) saturate\(205%\);/);
  assert.match(globalCss, /\.pt-settings-group \.cell/);
  assert.doesNotMatch(globalCss, /#view \.discover\s*\{[^}]*mask-image/);

  const navCss = read('public/navigation.css');
  assert.match(navCss, /contain:layout style paint/);

  const phoneFrameJs = read('public/phone-frame.js');
  assert.doesNotMatch(phoneFrameJs, /attributeFilter:\s*\[\s*'style'/);
  assert.match(phoneFrameJs, /pipi:android-insets/);
});

test('019 focus rings: touch and pointer clicks suppress raw browser outlines while preserving keyboard navigation', () => {
  const compatJs = read('public/browser-compat.js');
  const modalityPos = compatJs.indexOf("dataset.pipiInput = 'keyboard'");
  const earlyReturnPos = compatJs.indexOf('if (signalSupported) return;');
  assert.ok(modalityPos > 0 && earlyReturnPos > modalityPos, 'input modality tracking must run before WebView 83 early return');

  const globalCss = read('public/global-ui.css');
  assert.doesNotMatch(globalCss, /\.skin-option input:checked ~ \.skin-sample\s*\{outline:/);
  assert.match(globalCss, /html:not\(\[data-pipi-input="keyboard"\]\) button:focus,/);
  assert.match(globalCss, /html:not\(\[data-pipi-input="keyboard"\]\) button:focus-visible,/);
  assert.doesNotMatch(globalCss, /button:focus,\s*\n\s*html:not\(\[data-pipi-input="keyboard"\]\) button:focus-visible/);

  const skinsCss = read('public/skins.css');
  assert.doesNotMatch(skinsCss, /^\.skin-option:focus-within\{outline:/m);
  assert.match(skinsCss, /html\[data-pipi-input="keyboard"\] \.skin-option:focus-within/);
});

test('019 avatar crispness: retina srcset in app.js and non-overshooting inSampleSize in LocalImageProcessor', () => {
  const appJs = read('public/app.js');
  assert.match(appJs, /function avatarSrcset\(/);
  assert.match(appJs, /srcset=/);
  assert.match(appJs, /removeAttribute\('srcset'\)/);

  const localImageJava = read('android/app/src/main/java/com/pipiphone/app/LocalImageProcessor.java');
  assert.match(localImageJava, /bounds\.outWidth \/ \(sample \* 2\)/);
  assert.match(localImageJava, /encode\(bitmap,\s*webpFormat\(\),\s*86\)/);

  const imageProcessorCjs = read('lib/image-processor.cjs');
  assert.match(imageProcessorCjs, /webp\(\{quality:86/);
});

test('019 waterdrop glass & station sheet typography: translucent cards, no nested provider card, structured relay groups', () => {
  const tokensCss = read('src/web/styles/tokens.css');
  assert.doesNotMatch(tokensCss, /--bg-surface-panel:[^;]*0\.98/);

  const globalCss = read('public/global-ui.css');
  assert.match(globalCss, /\.source-card \.inline-provider-form \.form-block[\s\S]*?background:transparent/);
  assert.match(globalCss, /#overlay \.model-sheet \.relay-key-group/);

  const modelJs = read('public/model-settings.js');
  assert.match(modelJs, /relay-form-block/);
  assert.match(modelJs, /relay-group-head/);
  assert.match(modelJs, /relay-group-state/);
  for (const label of ['对话模型', '语音模型', 'GPT画图模型', '辅助模型']) {
    assert.ok(modelJs.includes(label), `expected exact group label ${label}`);
  }
});
