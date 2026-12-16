// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const publicDir = path.join(__dirname, '../public');
const readCss = name => fs.readFileSync(path.join(publicDir, name), 'utf8');

test('C4: brand greens across stylesheets are unified into --green and --green-dark tokens', () => {
  const strayGreens = [
    '#07c160', '#1ec96b', '#18bd62', '#06ad56', '#06a956',
    '#06a651', '#07a865', '#087b41', '#067c3f', '#077a3d',
    '#08793f', '#087e40', '#07883f', '#18ac59', '#16994f',
    '#0eb95e', '#16834a', '#19824b', '#17a85c', '#117540',
    '#0b7544', '#57be6a'
  ];
  const re = new RegExp(`(?<=[:\\s,(])(?:${strayGreens.join('|')})(?![0-9a-fA-F])`, 'gi');
  const violations = [];

  for (const file of fs.readdirSync(publicDir).filter(f => f.endsWith('.css') && f !== 'webview83.css')) {
    const raw = readCss(file);
    let cityAccentIndex = -1;
    if (file === 'personas.css') {
      // Only the region sheet's base palette may declare its own classic accent.
      const classic = readCss('../src/web/styles/tokens.css').match(/html\[data-skin="classic"\]\s*\{[^}]*?--accent:\s*(#[a-f0-9]{6});/i);
      assert.equal(classic?.[1], '#07c160');
      const city = raw.match(/(html body #overlay > \.page-editor\.rp-city-sheet\s*\{[^}]*?--city-accent:\s*)(#[a-f0-9]{6}|var\(--accent\));/i);
      assert.ok([classic[1], 'var(--accent)'].includes(city?.[2]));
      cityAccentIndex = city.index + city[1].length;
    }
    for (const m of raw.matchAll(re)) {
      const idx = m.index;
      if (idx === cityAccentIndex) continue;
      const before = raw.slice(Math.max(0, idx - 32), idx);
      if (/(?:--green|--green-dark|--wd-green)\s*:\s*$/.test(before)) continue;
      const lineStart = raw.lastIndexOf('\n', idx);
      const line = raw.slice(lineStart + 1, raw.indexOf('\n', idx) > -1 ? raw.indexOf('\n', idx) : raw.length);
      if (line.includes('data:image/') || line.includes('linear-gradient(')) continue;
      violations.push(`${file}: ${m[0]} in "${line.trim().slice(0, 90)}"`);
    }
  }
  assert.deepEqual(violations, [], `Found stray hardcoded brand greens:\n${violations.join('\n')}`);
});

test('C8: chat composer interactive controls enforce >= 44px touch targets in both skins', () => {
  const classicChat = readCss('classic-chat.css');
  assert.match(classicChat, /\.classic-inline-more[\s\S]*?min-width:\s*44px[\s\S]*?min-height:\s*44px/);
  const wdChat = readCss('waterdrop-chat.css');
  assert.match(wdChat, /\.classic-chat-send\s*\{[^}]*min-width:\s*44px[^}]*min-height:\s*44px/);
});

test('Design System: current renderer marks muted rows and skin styles retain their own payment surfaces', () => {
  const appJs=fs.readFileSync(path.join(publicDir,'app.js'),'utf8');
  assert.match(appJs,/classList.toggle\('is-muted'/);
  assert.match(readCss('classic-social.css'),/\.conversation\.is-muted\s+\.conversation-preview\s*\{[^}]*padding-right:\s*24px/);
  assert.match(readCss('classic-chat.css'),/html\[data-skin="classic"\][\s\S]*\.payment-card\.message-transfer/);
  assert.match(readCss('waterdrop-chat.css'),/html\[data-skin="waterdrop"\][\s\S]*\.payment-card\.message-transfer/);
  assert.match(readCss('classic-chat.css'),/@media\s*\(prefers-reduced-motion:\s*reduce\)/);
});

test('direct renderer keeps the chat identity, native composition, settings groups and single navigation engine', () => {
  const appJs=fs.readFileSync(path.join(publicDir,'app.js'),'utf8');
  const indexHtml=fs.readFileSync(path.join(publicDir,'index.html'),'utf8');
  const motionJs=fs.readFileSync(path.join(publicDir,'../src/web/core/view-stack.js'),'utf8');
  const tokens=fs.readFileSync(path.join(publicDir,'../src/web/styles/tokens.css'),'utf8');
  const life=fs.readFileSync(path.join(publicDir,'life-basic.js'),'utf8');
  const title=vm.runInNewContext('('+appJs.match(/function conversationTitle\(unread\)\{[^\n]+\}/)[0]+')');
  assert.deepEqual([title(0),title(3),title(100)],['屁屁机','屁屁机 (3)','屁屁机 (99+)']);
  assert.match(appJs,/\['chats','chat','消息'\]/);
  assert.match(appJs,/class="compose-row classic-compose-row"/);
  assert.match(appJs,/id="compose-text"[\s\S]*?contenteditable="true"/);
  assert.match(appJs,/classic-inline-more/);
  assert.doesNotMatch(appJs,/window\.(?:ClassicChat|ClassicSettings|ClassicSocial|WaterdropShell)/);
  assert.doesNotMatch(indexHtml,/classic-(?:chat|settings|social)\.js|waterdrop-shell\.js|wechat-classic/);
  for(const title of ['基础资料','语音与天气','签名与拍一拍'])assert.ok(life.includes(title));
  assert.doesNotMatch(life,/说话示例|lb-outreach/);
  for(const name of ['function activate','function back','touchstart'])assert.ok(motionJs.includes(name));
  assert.doesNotMatch(motionJs,/cloneNode|capturePreview|MutationObserver/);
  assert.doesNotMatch(indexHtml,/ui-motion\.js/);
  assert.match(tokens,/--font-sans:\s*-apple-system,[^;]+sans-serif/);
  assert.match(readCss('styles.css'),/font-family:\s*var\(--ui-font\)/);
  assert.match(readCss('styles.css'),/font-synthesis:\s*none/);
  assert.doesNotMatch(indexHtml,/as="font"|\/fonts\//);
});
