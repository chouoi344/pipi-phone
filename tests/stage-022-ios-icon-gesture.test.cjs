// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const sharp = require('sharp');

const root = path.join(__dirname, '..');
const viewStackSource = fs.readFileSync(path.join(root, 'src/web/core/view-stack.js'), 'utf8');
const appSource = fs.readFileSync(path.join(root, 'public/app.js'), 'utf8');
const overlaySource = fs.readFileSync(path.join(root, 'src/web/core/overlay-stack.js'), 'utf8');

class FakeElement {
  constructor() {
    this.children = [];
    this.dataset = {};
    this.attributes = {};
    this.classes = new Set();
    this.style = {removeProperty: key => { delete this.style[key]; }};
    this.classList = {
      add: (...names) => names.forEach(name => this.classes.add(name)),
      remove: (...names) => names.forEach(name => this.classes.delete(name)),
      contains: name => this.classes.has(name),
    };
    this.events = new Map();
    this.scrollTop = 0;
    this.scrollLeft = 0;
    this.animations = [];
  }
  set className(value) { this.classes = new Set(String(value).split(/\s+/).filter(Boolean)); }
  set id(value) { this.attributes.id = value; }
  get id() { return this.attributes.id; }
  removeAttribute(name) { delete this.attributes[name]; }
  setAttribute(name, value) { this.attributes[name] = value; }
  prepend(node) { node.remove(); node.parentElement = this; this.children.unshift(node); }
  after(node) { node.remove(); node.parentElement = this.parentElement; const list = this.parentElement.children; list.splice(list.indexOf(this) + 1, 0, node); }
  remove() { if (this.parentElement) { const list = this.parentElement.children; list.splice(list.indexOf(this), 1); this.parentElement = null; } }
  addEventListener(name, handler) {
    if (!this.events.has(name)) this.events.set(name, []);
    this.events.get(name).push(handler);
  }
  emit(name, event = {}) {
    for (const handler of this.events.get(name) || []) handler(event);
  }
  getBoundingClientRect() { return {left: 0, right: 390, top: 0, bottom: 844, width: 390, height: 844}; }
  querySelectorAll() { return []; }
  animate(frames, options) {
    const anim = {frames, options, cancelled: false, cancel() { this.cancelled = true; }, onfinish: null};
    this.animations.push(anim);
    return anim;
  }
}

function createViewStackFixture({userAgent, platform = '', maxTouchPoints = 0, reducedMotion = false}) {
  const shell = new FakeElement();
  const view = new FakeElement();
  shell.prepend(view);
  let now = 1000;
  const window = {};
  vm.runInNewContext(viewStackSource, {
    window,
    navigator: {userAgent, platform, maxTouchPoints},
    document: {createElement: () => new FakeElement()},
    matchMedia: () => ({matches: reducedMotion}),
    performance: {now: () => now},
  });
  const api = window.PipiViewStack.create(view);
  let page = {name: 'discover', arg: null};
  const stack = [];
  let backs = 0;
  api.connect({
    canBack: () => stack.length > 0,
    previous: () => stack[stack.length - 1],
    target: () => api.element,
    back: () => { backs++; },
  });
  view.dataset.route = 'discover';
  api.rendered(page);
  function navigate(next, fromBack = false) {
    if (!fromBack) stack.push(page);
    else stack.pop();
    page = next;
    const entry = api.activate(next, stack, fromBack);
    entry.element.dataset.route = next.name;
    api.rendered(next);
    entry.play();
    return entry;
  }
  return {
    api,
    shell,
    view,
    navigate,
    advance(ms) { now += ms; },
    get backs() { return backs; },
  };
}

test('iOS and PWA icons match the Android waterdrop icon (opaque RGB PNGs + waterdrop SVG)', async () => {
  const expectedSizes = [
    ['apple-touch-icon.png', 180],
    ['pipi-192.png', 192],
    ['pipi-512.png', 512],
  ];
  for (const [file, size] of expectedSizes) {
    const full = path.join(root, 'public/icons', file);
    const image = sharp(full);
    const meta = await image.metadata();
    assert.equal(meta.width, size, `${file} width`);
    assert.equal(meta.height, size, `${file} height`);
    assert.equal(meta.hasAlpha, false, `${file} must be opaque so iOS does not render black corners`);
    const {data, info} = await image.raw().toBuffer({resolveWithObject: true});
    const pixel = (x, y) => {
      const i = (y * info.width + x) * info.channels;
      return [data[i], data[i + 1], data[i + 2]];
    };
    // Top-left corner should match lavender-blue gradient (#bac9eb), NOT old green (#07c160)
    const [tlR, tlG, tlB] = pixel(4, 4);
    assert.ok(tlR > 160 && tlG > 180 && tlB > 210, `${file} top-left corner should be lavender-blue, got rgb(${tlR},${tlG},${tlB})`);
    // Center should be pure white speech bubble
    const [cR, cG, cB] = pixel(Math.floor(size / 2), Math.floor(size / 2));
    assert.ok(cR > 245 && cG > 245 && cB > 245, `${file} center should be white speech bubble, got rgb(${cR},${cG},${cB})`);
  }
  const svg = fs.readFileSync(path.join(root, 'public/icons/pipi.svg'), 'utf8');
  assert.match(svg, /#bac9eb/i);
  assert.match(svg, /#d8bfdf/i);
  assert.doesNotMatch(svg, /#07c160/i);
});

test('iOS touch devices never double-fire history.back() on left-edge swipe and skip duplicate JS slide animation', () => {
  for (const env of [
    {userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148'},
    {userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15', platform: 'MacIntel', maxTouchPoints: 5},
  ]) {
    const f = createViewStackFixture(env);
    const moments = f.navigate({name: 'moments', arg: null}).element;
    moments.animations.length = 0;

    // Simulate iOS left-edge swipe where UIKit delivers touchstart + touchmove + touchend
    let prevented = false;
    f.shell.emit('touchstart', {touches: [{clientX: 8, clientY: 300}]});
    f.shell.emit('touchmove', {touches: [{clientX: 160, clientY: 304}], preventDefault() { prevented = true; }});
    f.shell.emit('touchend', {});
    assert.equal(prevented, false, 'must not preventDefault native iOS edge-swipe');
    assert.equal(f.backs, 0, 'JS view-stack must not call adapter.back() on iOS edge-swipe');

    // iOS fires popstate -> navigate back to discover: should skip redundant JS slide animation
    f.advance(120);
    f.navigate({name: 'discover', arg: null}, true);
    assert.equal(moments.animations.length, 0, 'must skip duplicate JS slide animation right after iOS native swipe');

    // Also test UIKit touchcancel path (common when UIScreenEdgePanGestureRecognizer claims touch early)
    const moments2 = f.navigate({name: 'moments', arg: null}).element;
    moments2.animations.length = 0;
    f.shell.emit('touchstart', {touches: [{clientX: 6, clientY: 300}]});
    f.shell.emit('touchcancel', {});
    assert.equal(f.backs, 0);
    f.advance(400);
    f.navigate({name: 'discover', arg: null}, true);
    assert.equal(moments2.animations.length, 0, 'touchcancel on left edge must also suppress duplicate JS slide');

    // Tapping top-left Back button emits click -> clears native-swipe flag so button back animates smoothly
    const moments3 = f.navigate({name: 'moments', arg: null}).element;
    moments3.animations.length = 0;
    f.shell.emit('touchstart', {touches: [{clientX: 18, clientY: 50}]});
    f.shell.emit('touchcancel', {});
    f.shell.emit('click', {});
    f.navigate({name: 'discover', arg: null}, true);
    assert.equal(moments3.animations.length, 1, 'explicit Back button click should still play smooth slide-back animation');
  }
});

test('non-iOS browsers without native edgeSwipe keep JS left-edge swipe-back intact', () => {
  const f = createViewStackFixture({
    userAgent: 'Mozilla/5.0 (Linux; Android 13; Pixel 7) AppleWebKit/537.36 Chrome/120.0.0.0 Mobile Safari/537.36',
  });
  f.navigate({name: 'moments', arg: null});
  let prevented = false;
  f.shell.emit('touchstart', {touches: [{clientX: 10, clientY: 300}]});
  f.advance(60);
  f.shell.emit('touchmove', {touches: [{clientX: 180, clientY: 302}], preventDefault() { prevented = true; }});
  f.advance(40);
  f.shell.emit('touchend', {});
  assert.equal(prevented, true);
  assert.equal(f.backs, 1, 'non-iOS browser should still commit one JS swipe-back');
});

test('switching root tabs uses replaceState so swiping back from discover -> moments never jumps to me', () => {
  function productFunction(name) {
    const start = appSource.indexOf('  function ' + name + '(');
    assert.ok(start >= 0, name + ' exists');
    const end = start + 1 + appSource.slice(start + 1).search(/\n  (?=(?:async )?function |(?:let|const) |document\.|window\.)/);
    assert.ok(end > start, name + ' boundary exists');
    return appSource.slice(start, end) + '\n';
  }
  const popLine = appSource.match(/window\.addEventListener\('popstate',.*$/m)?.[0];
  const overlayDeclaration = appSource.slice(appSource.indexOf('  const overlayStack='), appSource.indexOf('  function goBack('));
  const afterOverlayBack = appSource.match(/^  const afterOverlayBack=.*$/m)[0];

  const window = new EventTarget();
  const entries = [{pipi: true, route: {name: 'chats', arg: null}, stack: []}];
  let index = 0;
  const jobs = [];
  const history = {
    get state() { return entries[index]; },
    get length() { return entries.length; },
    pushState(state) { entries.splice(++index); entries.push(structuredClone(state)); },
    replaceState(state) { entries[index] = structuredClone(state); },
    back() { this.go(-1); },
    go(delta) {
      jobs.push(() => {
        index = Math.max(0, Math.min(entries.length - 1, index + delta));
        const event = new Event('popstate');
        event.state = history.state;
        window.dispatchEvent(event);
      });
    },
  };
  const overlay = {classList: {add() {}, remove() {}, contains: () => false}, matches: () => false, addEventListener() {}, querySelector: () => null, replaceChildren() {}};
  const context = vm.createContext({window, history, AbortController, EventTarget, Event, CustomEvent, overlay, setTimeout, clearTimeout, recordConnectionIssue() {}});
  vm.runInContext(overlaySource, context);
  vm.runInContext(`
    const state = null;
    let bootStale = false, modalOpen = false, modalCloseCallback = null, modalSaveInProgress = false, modalReturnFocus = null;
    let overlayBackPending = false, overlayCloseQueued = false, overlayBackTimer = 0, overlayBackTargetDepth = 0, queuedNestedDepth = 0;
    let childDialog = null, childDialogSequence = 0, queuedView = null, queuedBack = false;
    const overlayBackWaiters = [], navStack = [];
    let route = {name: 'chats', arg: null};
    let chatSelection = null, globalSearchTerm = '';
    function syncOverlayState() {} function persistChatDrafts() {} async function refreshOutbox() {}
    function activateChatPages() {} function syncVisibleChatRead() {} function stopSpeech() {} function syncChatProgress() {}
    function resetComposerPointerState() {} function roleById() { return null; } function refresh() {}
    let composeComposing = false, searchComposing = false, recordHeld = false, recordingSession = null, recording = false;
    let composeText = '', composeImage = '', composeImageMeta = null, composeStickerId = '', quoteId = '', forceBottomRole = null;
    let composerSelection = {}, composerScroll = {input: 0, emoji: 0}, panel = '', searchOpen = false, searchTerm = '';
    let morePage = 0, emojiPage = 0, emojiTab = 'all', emojiSearch = '', emojiExpandedHeight = 0;
    let slowReplyRole = '', chatProgressSequence = 0, contactsReturn = null, chatsReturn = 0;
    const drafts = new Map(), chatScrolls = new Map(), rootTabScrolls = new Map(), newChatMessageIds = new Set();
    let view = {dataset: {}, querySelector: () => null}, reuseViewLayer = false;
    const viewStack = {activate: () => ({element: view, reused: false, play() {}})};
    ${afterOverlayBack}
    ${['beginOverlayBack', 'settleOverlayBack', 'trackModalHistory', 'openChildDialog', 'closeChildDialog', 'closeModal', 'hasPageDraft', 'confirmPageLeave', 'showView', 'goBack'].map(productFunction).join('\n')}
    ${overlayDeclaration}
    ${popLine}
    globalThis.api = {showView, goBack, getRoute: () => ({...route})};
  `, context);
  const flush = () => { while (jobs.length) jobs.shift()(); };

  // Switch between bottom tabs: chats -> me -> discover
  context.api.showView('me');
  context.api.showView('discover');
  assert.equal(entries.length, 1, 'root tab switches must replaceState instead of piling up history');
  assert.equal(index, 0);
  assert.equal(history.state.route.name, 'discover');

  // Open moments from discover -> pushes 1 history entry
  context.api.showView('moments');
  assert.equal(entries.length, 2);
  assert.equal(index, 1);
  assert.equal(history.state.route.name, 'moments');

  // Native swipe-back pops once to discover
  history.back();
  flush();
  assert.equal(index, 0);
  assert.equal(context.api.getRoute().name, 'discover');

  // Another swipe-back on discover cannot jump back to me (already at index 0)
  history.back();
  flush();
  assert.equal(index, 0);
  assert.equal(context.api.getRoute().name, 'discover');
});

test('root overscroll touch lock skips left/right edge swipe zones on mobile', () => {
  assert.match(appSource, /finger\.clientX<=28\|\|\(window\.innerWidth>0&&finger\.clientX>=window\.innerWidth-28\)/);
});
