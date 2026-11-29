/* SPDX-License-Identifier: AGPL-3.0-only
 * Native 60fps Motion & Micro-Interaction Engine (WebView 83 compatible).
 * Strictly GPU-composited (transform + opacity only). Pure visual presentation:
 * never mutates app history stacks, drafts, send queues or network state.
 */
(() => {
  'use strict';

  const PRIMARY_TABS = ['chats', 'contacts', 'discover', 'me'];
  const BOTTOM_SHEET_CLASSES = [
    'sheet-actions',
    'pt-settings-sheet',
    'model-sheet',
    'usage-sheet',
    'classic-entry-sheet',
    'contact-remark-editor',
    'chat-background-editor',
    'skin-activation-sheet'
  ];
  const BACKDROP_CLASSES = ['overlay-mask', 'menu-dismiss', 'classic-entry-backdrop'];
  const EASE_NAV = 'cubic-bezier(0.32, 0.72, 0, 1)';
  const EASE_OUT = 'cubic-bezier(0.22, 1, 0.36, 1)';
  const EASE_SPRING = 'cubic-bezier(0.32, 1.25, 0.36, 1)';
  const reduceMotion = matchMedia('(prefers-reduced-motion: reduce)');

  let activeAnimations = [];
  let activeCleanup = null;
  let exitStage = null;
  let exitAnimations = [];
  let exitCreatedAt = 0;
  let skipNextBackTransition = false;
  let skipNextOverlayExit = false;
  const previews = new Map(), previewCounts = {hits:0, misses:0, warmed:0};
  const motionClasses = new Set(['navigation-entering','ui-nav-push-top','ui-nav-pop-top','ui-nav-animating','ui-nav-auth-out','android-back-moving','ui-swipe-dragging']);
  let previewView, previewKey = '', previewVersion = 0, previewReady = false, previewObserver, previewRoots = [], previewTimer = 0, previewIdle = 0, lastPreviewUse = null;
  let previewMutationFrame=0,previewMutationAll=false;

  function changedPreview(record) {
    if (record.type !== 'attributes') return true;
    const current = record.target.getAttribute(record.attributeName);
    if (record.oldValue === current) return false;
    if (record.target === previewView && record.attributeName === 'class') {
      const stable = value => (value || '').split(/\s+/).filter(name => name && !motionClasses.has(name)).join(' ');
      return stable(record.oldValue) !== stable(current);
    }
    return true;
  }
  function invalidatePreviews(all = false) {
    previewVersion++;
    if (all) previews.clear(); else previews.delete(previewKey);
    schedulePreviewWarm();
  }
  function queuePreviewInvalidation(all=false){
    previewMutationAll=previewMutationAll||all;
    if(!previewMutationFrame)previewMutationFrame=requestAnimationFrame(()=>{previewMutationFrame=0;const entire=previewMutationAll;previewMutationAll=false;invalidatePreviews(entire);});
  }
  function drainPreviewChanges() {
    let rootsChanged = false;
    for (const observer of previewRoots) if (observer.takeRecords().some(changedPreview)) rootsChanged = true;
    const viewChanged = previewObserver?.takeRecords().some(changedPreview);
    if (rootsChanged || viewChanged || previewMutationFrame){cancelAnimationFrame(previewMutationFrame);previewMutationFrame=0;const entire=rootsChanged||previewMutationAll;previewMutationAll=false;invalidatePreviews(entire);}
  }
  function previewViewport() { return window.innerWidth + ':' + window.innerHeight; }
  function rememberPreview(key, preview, version = -1) {
    const entry = {preview, version, viewport:previewViewport()};
    previews.delete(key); previews.set(key, entry);
    while (previews.size > 2) previews.delete(previews.keys().next().value);
    for (const image of preview.node.querySelectorAll('img')) if (!image.complete && !image.classList.contains('unavailable-media')) {
      const expired = () => {
        if (previews.get(key) !== entry) return;
        previews.delete(key);
        if (key === previewKey) invalidatePreviews();
      };
      image.addEventListener('load', expired, {once:true}); image.addEventListener('error', expired, {once:true});
    }
    return preview;
  }
  function takePreview(root, key) {
    const start = performance.now(); drainPreviewChanges();
    const entry = previews.get(key);
    if (entry && entry.viewport !== previewViewport()) invalidatePreviews(true);
    const hit = root === previewView && key === previewKey && previewReady && entry?.version === previewVersion && entry.preview.matchesLive(root);
    const preview = hit ? entry.preview : capturePreview(root);
    if (!hit && previewReady && key === previewKey) rememberPreview(key, preview, previewVersion);
    const metrics = {...preview.metrics, captureMs:hit ? 0 : preview.metrics.captureMs, warmedCaptureMs:hit ? preview.metrics.captureMs : 0, prepareMs:performance.now() - start, cache:hit ? 'hit' : 'miss'};
    previewCounts[hit ? 'hits' : 'misses']++; lastPreviewUse = metrics;
    return {...preview, metrics};
  }
  function schedulePreviewWarm(delay = 120) {
    clearTimeout(previewTimer);
    if (previewIdle) { window.cancelIdleCallback(previewIdle); previewIdle = 0; }
    if (!previewView || !previewKey || !previewReady || document.hidden) return;
    previewTimer = setTimeout(() => {
      const warm = () => {
        previewIdle = 0; drainPreviewChanges();
        if (!previewKey || !previewReady || document.hidden || typeof previewView.getAnimations !== 'function') return;
        const version = previewVersion, key = previewKey;
        if (previews.get(key)?.version === version) return;
        const moving = previewView.getAnimations({subtree:true}).filter(animation => animation.playState === 'running' && Number.isFinite(animation.effect?.getComputedTiming().endTime));
        if (moving.length) {
          Promise.all(moving.map(animation => animation.finished.catch(() => {}))).then(() => { if (version === previewVersion && key === previewKey) schedulePreviewWarm(0); });
          return;
        }
        rememberPreview(key, capturePreview(previewView), version); previewCounts.warmed++;
      };
      if (window.requestIdleCallback) previewIdle = window.requestIdleCallback(warm); else warm();
    }, delay);
  }
  function previewRendered(root, route) {
    if (root !== previewView || root.dataset.route === 'auth') return;
    drainPreviewChanges();
    const key = JSON.stringify([route.name, route.arg]);
    if (key !== previewKey) { previewKey = key; previews.delete(key); previewVersion++; }
    previewReady = true; schedulePreviewWarm();
  }
  function clearPreviews() {
    cancelAnimationFrame(previewMutationFrame);previewMutationFrame=0;previewMutationAll=false;
    previewReady = false; previewKey = ''; invalidatePreviews(true);
  }
  function storedPreview(key) {
    drainPreviewChanges();const entry = previews.get(key);
    if (entry && entry.viewport !== previewViewport()) { invalidatePreviews(true); return; }
    return entry?.preview;
  }
  function bindPreviewCache() {
    previewView = document.getElementById('view');
    if (!previewView) return;
    // Batched version invalidation only: no tree walk or layout read on input,
    // scrolling or mutations. Copying happens after the page has settled.
    previewObserver = new MutationObserver(records => { if (records.some(changedPreview)) queuePreviewInvalidation(); });
    previewObserver.observe(previewView, {subtree:true, childList:true, characterData:true, attributes:true, attributeOldValue:true});
    for (const root of [document.documentElement, document.body]) {
      const observer = new MutationObserver(records => { if (records.some(changedPreview)) queuePreviewInvalidation(true); });
      observer.observe(root, {attributes:true, attributeOldValue:true}); previewRoots.push(observer);
    }
    const overlayObserver = new MutationObserver(records => { if (records.some(changedPreview)) queuePreviewInvalidation(true); });
    overlayObserver.observe(document.getElementById('overlay'), {childList:true, attributes:true, attributeOldValue:true}); previewRoots.push(overlayObserver);
    if (window.ResizeObserver) new ResizeObserver(() => invalidatePreviews(true)).observe(previewView);
    for (const type of ['scroll','input','change','compositionstart','compositionend']) previewView.addEventListener(type, () => invalidatePreviews(), {capture:true, passive:true});
    previewView.addEventListener('load', () => invalidatePreviews(), true);
    for (const type of ['resize','pageshow','pipi:phone-frame','pipi:android-insets']) window.addEventListener(type, () => invalidatePreviews(true));
    window.visualViewport?.addEventListener('resize', () => invalidatePreviews(true));
    window.visualViewport?.addEventListener('scroll', () => invalidatePreviews(true));
    document.fonts?.addEventListener('loadingdone', () => invalidatePreviews(true));
    document.addEventListener('visibilitychange', () => invalidatePreviews(true));
  }

  const classicArrivals = new Map();
  let incomingPatRole = '';
  let lastAnimatedPanelKey = '';

  function isWaterdrop() {
    return document.documentElement.dataset.skin === 'waterdrop';
  }

  function isAndroidApp() {
    return /\bPipiPhoneAndroid\/1(?:\.|\b)/.test(navigator.userAgent)
      || document.documentElement.dataset.pipiAndroid === 'true';
  }

  function isBackdropNode(node) {
    if (!node || !node.classList) return false;
    return BACKDROP_CLASSES.some(cls => node.classList.contains(cls));
  }

  function isBottomSheetNode(node, shellHeight) {
    if (!node || !node.classList) return false;
    if (BOTTOM_SHEET_CLASSES.some(cls => node.classList.contains(cls))) return true;
    if (node.classList.contains('modal-sheet') && !node.classList.contains('page-editor')) return true;
    if (shellHeight > 0) {
      const rect = node.getBoundingClientRect();
      if (rect.height > 0 && rect.height < shellHeight * 0.92 && rect.bottom >= shellHeight - 24) return true;
    }
    return false;
  }

  function cancelPageTransition() {
    const anims = activeAnimations;
    activeAnimations = [];
    for (const anim of anims) {
      try { anim.cancel(); } catch {}
    }
    if (activeCleanup) {
      const fn = activeCleanup;
      activeCleanup = null;
      fn();
    }
  }

  function cancelOverlayExit() {
    const anims = exitAnimations;
    exitAnimations = [];
    for (const anim of anims) {
      try { anim.cancel(); } catch {}
    }
    if (exitStage) {
      exitStage.remove();
      exitStage = null;
    }
  }

  function runSafeAnimate(element, keyframes, options) {
    if (!element || typeof element.animate !== 'function') return null;
    try {
      return element.animate(keyframes, options);
    } catch {
      return null;
    }
  }

  // Copy only the viewport and one screen of overscan. The live list keeps all
  // of its rows; empty spacers preserve the preview's exact scroll geometry.
  function capturePreview(root) {
    const started = performance.now(), bounds = root.getBoundingClientRect();
    const top = bounds.top - bounds.height, bottom = bounds.bottom + bounds.height;
    const scrolls = [], controls = [];
    let retainedRows = 0, sourceRows = 0;
    const pathTo = element => {
      const path = [];
      for (let node = element; node !== root; node = node.parentElement) path.unshift(Array.prototype.indexOf.call(node.parentElement.children, node));
      return path;
    };
    const control = element => controls.push({path:pathTo(element), value:element.value, checked:element.checked, html:element.isContentEditable ? element.innerHTML : null});
    const spacer = height => {
      const element = document.createElement('div');
      element.setAttribute('aria-hidden', 'true');
      element.style.cssText = 'height:' + Math.max(0, height) + 'px;flex:none;grid-column:1 / -1;pointer-events:none';
      return element;
    };
    function copy(source) {
      if (source.nodeType !== 1) return source.cloneNode(false);
      if (source.matches('.conversation-wrap,.message-row,.moment-card,.moment-timeline-entry,[data-album-photo],.topbar,.bottom-tabs,.search-bar,.chat-composer') && !(source.matches('.moment-card') && source.querySelector('.moment-comments')?.children.length > 16) && !(source.matches('.chat-composer') && source.querySelector('.emoji-scroll'))) {
        const clone = source.cloneNode(true);
        clone.removeAttribute('id'); clone.querySelectorAll('[id]').forEach(element => element.removeAttribute('id'));
        if (source.classList.contains('conversation-wrap')) {
          const height = source.getBoundingClientRect().height;
          if (height > 0) clone.style.height = height + 'px';
          clone.style.contentVisibility = 'visible'; clone.style.containIntrinsicBlockSize = 'none';
        }
        if (source.matches('.topbar,.search-bar,.chat-composer')) source.querySelectorAll('input,textarea,select,[contenteditable="true"]').forEach(control);
        return clone;
      }
      const clone = source.cloneNode(false);
      clone.removeAttribute('id'); clone.removeAttribute('aria-live');
      if (source.matches('input,textarea,select')) clone.value = source.value;
      if (source.matches('input,textarea,select,[contenteditable="true"]')) control(source);
      if (source.matches('.content,.chat-messages,.emoji-scroll,.modal-body')) scrolls.push({node:clone, path:pathTo(source), top:source.scrollTop, left:source.scrollLeft});
      if (source.children.length > 16 && source.matches('.conversation-list,.waterdrop-conversation-group,.waterdrop-contact-group,.chat-messages,.moment-list,.moment-comments,.moment-own-timeline,.moment-timeline-items,.moment-media-grid,.contacts-list,.section')) {
        const rows = source.querySelectorAll(':scope > :not([hidden])'), length = rows.length;
        sourceRows += length;
        let low = 0, high = length;
        while (low < high) { const middle = (low + high) >>> 1; if (rows[middle].getBoundingClientRect().bottom < top) low = middle + 1; else high = middle; }
        const first = low;
        low = first; high = length;
        while (low < high) { const middle = (low + high) >>> 1; if (rows[middle].getBoundingClientRect().top <= bottom) low = middle + 1; else high = middle; }
        const end = low, rect = source.getBoundingClientRect(), style = getComputedStyle(source);
        const paddingTop = parseFloat(style.paddingTop) || 0, paddingBottom = parseFloat(style.paddingBottom) || 0;
        if (first === end) clone.append(spacer(source.scrollHeight - paddingTop - paddingBottom));
        else {
          const firstRect = rows[first].getBoundingClientRect(), lastRect = rows[end - 1].getBoundingClientRect();
          const firstMargin = parseFloat(getComputedStyle(rows[first]).marginTop) || 0, lastMargin = parseFloat(getComputedStyle(rows[end - 1]).marginBottom) || 0;
          const gap = parseFloat(style.rowGap) || 0;
          const before = firstRect.top - rect.top + source.scrollTop - paddingTop - firstMargin - (first > 0 ? gap : 0);
          const after = source.scrollHeight - (lastRect.bottom - rect.top + source.scrollTop) - paddingBottom - lastMargin - (end < length ? gap : 0);
          if (before > 0) clone.append(spacer(before));
          for (let index = first; index < end; index++) { clone.append(copy(rows[index])); retainedRows++; }
          if (after > 0) clone.append(spacer(after));
        }
      } else for (const child of source.childNodes) clone.append(copy(child));
      return clone;
    }
    const node = copy(root);
    node.classList.remove(...motionClasses);
    node.style.transform = '';
    node.style.removeProperty('--android-back-shift');
    node.setAttribute('aria-hidden', 'true'); node.inert = true;
    // Index paths keep freshness checks constant in list length; the cache must
    // not retain the old live page through a scroll-container reference.
    root = null;
    return {node, restore() { for (const item of scrolls) { item.node.scrollTop = item.top; item.node.scrollLeft = item.left; } }, matchesLive(liveRoot) {
      const at = path => { let element = liveRoot; for (const index of path) element = element.children[index]; return element; };
      return scrolls.every(item => { const element = at(item.path); return element.scrollTop === item.top && element.scrollLeft === item.left; }) && controls.every(item => { const element = at(item.path); return element.value === item.value && element.checked === item.checked && (item.html === null || element.innerHTML === item.html); });
    }, metrics:{captureMs:performance.now() - started, sourceRows, retainedRows}};
  }

  function preparePageTransition(view, route, name, nextArg, fromBack, preview) {
    cancelPageTransition();
    view.classList.remove('navigation-entering', 'ui-nav-push-top', 'ui-nav-pop-top', 'ui-nav-animating');
    view.style.transform = '';

    if (skipNextBackTransition) {
      skipNextBackTransition = false;
      return null;
    }
    if (!view.dataset.route || (route.name === name && route.arg === nextArg)) return null;
    if (reduceMotion.matches || typeof view.animate !== 'function') return null;

    // 1. Primary bottom-tab switch: ultra-clean subtle content fade + active tab icon micro-bounce.
    if (!fromBack && PRIMARY_TABS.includes(route.name) && PRIMARY_TABS.includes(name)) {
      return () => {
        const content = view.querySelector(':scope > .content');
        if (content) {
          runSafeAnimate(content, [
            { opacity: 0.88 },
            { opacity: 1 }
          ], { duration: 115, easing: 'ease-out' });
        }
        const activeIcon = view.querySelector(':scope > .bottom-tabs .tab.active > .icon');
        if (activeIcon) {
          runSafeAnimate(activeIcon, [
            { transform: 'scale(1)' },
            { transform: 'scale(0.88)', offset: 0.34 },
            { transform: 'scale(1.06)', offset: 0.72 },
            { transform: 'scale(1)' }
          ], { duration: 230, easing: EASE_SPRING });
        }
      };
    }

    // 2. Auth unlock -> home reveal ceremony
    if (view.dataset.route === 'auth' && name !== 'auth') {
      const captured = preview || capturePreview(view), snapshot = captured.node;
      snapshot.classList.add('navigation-snapshot', 'ui-nav-animating', 'ui-nav-auth-out');
      view.after(snapshot);

      return () => {
        const outAnim = runSafeAnimate(snapshot, [
          { opacity: 1, transform: 'scale(1)' },
          { opacity: 0, transform: 'scale(1.03)' }
        ], { duration: 240, easing: EASE_NAV });
        const inAnim = runSafeAnimate(view, [
          { opacity: 0.4, transform: 'scale(0.98)' },
          { opacity: 1, transform: 'scale(1)' }
        ], { duration: 260, easing: EASE_NAV });
        activeAnimations = [outAnim, inAnim].filter(Boolean);
        let done = false;
        const cleanup = () => {
          if (done) return;
          done = true;
          const anims = activeAnimations;
          activeAnimations = [];
          for (const a of anims) { try { a.cancel(); } catch {} }
          snapshot.remove();
          view.classList.remove('ui-nav-animating');
          view.style.transform = '';
          if (activeCleanup === cleanup) activeCleanup = null;
        };
        activeCleanup = cleanup;
        const finishTarget = inAnim || outAnim;
        if (finishTarget) {
          finishTarget.onfinish = cleanup;
          finishTarget.oncancel = cleanup;
        } else {
          cleanup();
        }
      };
    }

    // 3. Native Dual-Layer Parallax Push / Pop (iOS / WeChat Navigation Feel)
    const captured = preview || takePreview(view, JSON.stringify([route.name, route.arg])), snapshot = captured.node;
    snapshot.classList.add('navigation-snapshot', 'ui-nav-animating');

    const scrim = document.createElement('div');
    scrim.className = 'ui-nav-scrim';
    scrim.setAttribute('aria-hidden', 'true');

    view.after(snapshot);
    snapshot.after(scrim);

    if (fromBack) {
      snapshot.classList.add('ui-nav-pop-top');
      view.classList.add('ui-nav-animating');
    } else {
      view.classList.add('navigation-entering', 'ui-nav-push-top', 'ui-nav-animating');
    }

    return () => {
      captured.restore();

      const duration = fromBack ? 235 : 260;
      const scrimOpacity = isWaterdrop() ? 0.08 : 0.13;
      const timing = { duration, easing: EASE_NAV, fill: 'none' };

      let topAnim, bottomAnim, scrimAnim;
      if (fromBack) {
        topAnim = runSafeAnimate(snapshot, [
          { transform: 'translate3d(0, 0, 0)' },
          { transform: 'translate3d(100%, 0, 0)' }
        ], timing);
        bottomAnim = runSafeAnimate(view, [
          { transform: 'translate3d(-24%, 0, 0)' },
          { transform: 'translate3d(0, 0, 0)' }
        ], timing);
        scrimAnim = runSafeAnimate(scrim, [
          { opacity: scrimOpacity },
          { opacity: 0 }
        ], timing);
      } else {
        topAnim = runSafeAnimate(view, [
          { transform: 'translate3d(100%, 0, 0)' },
          { transform: 'translate3d(0, 0, 0)' }
        ], timing);
        bottomAnim = runSafeAnimate(snapshot, [
          { transform: 'translate3d(0, 0, 0)' },
          { transform: 'translate3d(-24%, 0, 0)' }
        ], timing);
        scrimAnim = runSafeAnimate(scrim, [
          { opacity: 0 },
          { opacity: scrimOpacity }
        ], timing);
      }

      activeAnimations = [topAnim, bottomAnim, scrimAnim].filter(Boolean);
      let done = false;
      const cleanup = () => {
        if (done) return;
        done = true;
        const anims = activeAnimations;
        activeAnimations = [];
        for (const a of anims) { try { a.cancel(); } catch {} }
        snapshot.remove();
        scrim.remove();
        view.classList.remove('navigation-entering', 'ui-nav-push-top', 'ui-nav-pop-top', 'ui-nav-animating');
        view.style.transform = '';
        if (activeCleanup === cleanup) activeCleanup = null;
      };
      activeCleanup = cleanup;
      if (topAnim) {
        topAnim.onfinish = cleanup;
        topAnim.oncancel = cleanup;
      } else {
        cleanup();
      }
    };
  }

  // Zero-blocking GPU exit animations for modals, sheets, menus, dialogs & lightboxes.
  // Cloned nodes have CSS animations strictly suppressed via .ui-exit-stage * { animation: none !important }
  // so dismissing NEVER replays entrance keyframes.
  function captureOverlayExit(overlay) {
    cancelOverlayExit();
    if (skipNextOverlayExit) {
      skipNextOverlayExit = false;
      return;
    }
    if (!overlay || !overlay.children.length || reduceMotion.matches) return;
    const shell = overlay.parentElement;
    if (!shell) return;
    const shellHeight = shell.getBoundingClientRect().height || 0;

    // Measure live children BEFORE cloning so sheet-vs-page detection uses true rendered geometry.
    const items = [];
    for (const child of [...overlay.children]) {
      if (child.classList.contains('modal-parent-underlay')) continue;
      let kind = 'sheet';
      if (isBackdropNode(child)) kind = 'backdrop';
      else if (child.classList.contains('lightbox') || child.classList.contains('image-viewer')) kind = 'lightbox';
      else if (child.classList.contains('alert-dialog') || child.classList.contains('confirm-dialog')) kind = 'dialog';
      else if (child.classList.contains('top-menu') || child.classList.contains('bubble-menu')) kind = 'menu';
      else if (child.classList.contains('page-editor') && !isBottomSheetNode(child, shellHeight)) kind = 'page';
      items.push({ child, kind });
    }
    if (!items.length) return;

    const stage = document.createElement('div');
    stage.className = 'ui-exit-stage overlay-root';
    if (overlay.classList.contains('pt-settings-overlay')) stage.classList.add('pt-settings-overlay');
    if (overlay.classList.contains('has-contact-remark')) stage.classList.add('has-contact-remark');
    if (overlay.classList.contains('has-chat-background')) stage.classList.add('has-chat-background');
    stage.setAttribute('aria-hidden', 'true');
    stage.inert = true;

    const animEntries = [];
    for (const { child, kind } of items) {
      const captured = capturePreview(child), clone = captured.node;
      stage.append(clone);
      animEntries.push({ node: clone, kind, captured });
    }

    overlay.after(stage);
    for (const entry of animEntries) entry.captured.restore();
    exitStage = stage;
    exitCreatedAt = performance.now();

    // Fade overlay-level backdrop dimming cleanly when overlay itself carried background dimming
    const overlayBg = getComputedStyle(overlay).backgroundColor;
    const anims = [];
    if (overlayBg && overlayBg !== 'transparent' && overlayBg !== 'rgba(0, 0, 0, 0)') {
      stage.style.backgroundColor = overlayBg;
      anims.push(runSafeAnimate(stage, [{ opacity: 1 }, { opacity: 0 }], {
        duration: 175, easing: 'ease-out', fill: 'forwards'
      }));
    }

    for (const { node, kind } of animEntries) {
      if (kind === 'backdrop') {
        anims.push(runSafeAnimate(node, [{ opacity: 1 }, { opacity: 0 }], {
          duration: 165, easing: 'ease-out', fill: 'forwards'
        }));
      } else if (kind === 'lightbox') {
        anims.push(runSafeAnimate(node, [
          { opacity: 1, transform: 'scale(1)' },
          { opacity: 0, transform: 'scale(0.955)' }
        ], { duration: 180, easing: EASE_OUT, fill: 'forwards' }));
      } else if (kind === 'dialog') {
        anims.push(runSafeAnimate(node, [
          { opacity: 1, transform: 'translate(-50%, -50%) scale(1)' },
          { opacity: 0, transform: 'translate(-50%, -50%) scale(0.94)' }
        ], { duration: 150, easing: 'ease-out', fill: 'forwards' }));
      } else if (kind === 'menu') {
        anims.push(runSafeAnimate(node, [
          { opacity: 1, transform: 'scale(1) translate3d(0, 0, 0)' },
          { opacity: 0, transform: 'scale(0.93) translate3d(0, -4px, 0)' }
        ], { duration: 130, easing: 'ease-out', fill: 'forwards' }));
      } else if (kind === 'page') {
        anims.push(runSafeAnimate(node, [
          { transform: 'translate3d(0, 0, 0)' },
          { transform: 'translate3d(100%, 0, 0)' }
        ], { duration: 235, easing: EASE_NAV, fill: 'forwards' }));
      } else {
        anims.push(runSafeAnimate(node, [
          { opacity: 1, transform: 'translate3d(0, 0, 0)' },
          { opacity: 0, transform: 'translate3d(0, 40px, 0)' }
        ], { duration: 210, easing: EASE_NAV, fill: 'forwards' }));
      }
    }

    exitAnimations = anims.filter(Boolean);
    if (!exitAnimations.length) {
      cancelOverlayExit();
      return;
    }
    const longest = exitAnimations[exitAnimations.length - 1];
    const finish = () => {
      if (exitStage === stage) cancelOverlayExit();
      else stage.remove();
    };
    longest.onfinish = finish;
    longest.oncancel = finish;
  }

  function patAvatar(button) {
    if (!button || reduceMotion.matches) return;
    if (button.classList.contains('avatar-patting')) {
      button.classList.remove('avatar-patting');
      void button.offsetWidth; // Restart the animation when the same avatar is patted again.
    }
    button.classList.add('avatar-patting');
    button.addEventListener?.('animationend',()=>button.classList.remove('avatar-patting'),{once:true});
  }

  function observeChatState(previous, next, view, candidates = next.messages) {
    if (!previous || previous.revision !== next.revision) { previewReady = false; invalidatePreviews(true); }
    const now = Date.now();
    for (const [id, item] of classicArrivals) {
      if (item.until < now) classicArrivals.delete(id);
    }
    if (!previous || !view || view.dataset.route !== 'chat' || document.hidden || reduceMotion.matches) return;
    const waterdrop = isWaterdrop();
    const roleId = view.dataset.chatRole;
    if (!roleId) return;
    const known = new Set((previous.messages || []).map(m => m.id));
    for (const msg of candidates) {
      if (msg.roleId !== roleId || known.has(msg.id)) continue;
      if (msg.sender === 'system') {
        if (msg.meta?.kind === 'pat' && msg.meta.author === roleId && msg.meta.target === 'self') incomingPatRole = roleId;
        continue;
      }
      if (waterdrop) continue;
      classicArrivals.set(msg.id, { roleId, until: now + 1200, mine: msg.sender === 'user' || msg.meta?.author === 'me' });
    }
  }

  function animateClassicChatArrivals(view) {
    if (view.dataset.route !== 'chat' || isWaterdrop() || reduceMotion.matches) {
      classicArrivals.clear();
      return;
    }
    const list = view.querySelector('#chat-messages');
    if (!list) return;
    const roleId = view.dataset.chatRole;
    let order = 0;
    const now = Date.now();
    for (const row of list.querySelectorAll('.message-row[data-message]')) {
      const arrival = classicArrivals.get(row.dataset.message);
      if (!arrival) continue;
      classicArrivals.delete(row.dataset.message);
      if (arrival.roleId !== roleId || arrival.until < now) continue;
      const dx = arrival.mine ? 0 : -5;
      runSafeAnimate(row, [
        { opacity: 0.35, transform: 'translate3d(' + dx + 'px, 10px, 0) scale(0.975)' },
        { opacity: 1, transform: 'translate3d(0, 0, 0) scale(1)' }
      ], {
        duration: 210,
        delay: Math.min(order++ * 32, 128),
        easing: EASE_OUT
      });
    }
  }

  function animateComposerTools(view) {
    if (view.dataset.route !== 'chat' || reduceMotion.matches) {
      lastAnimatedPanelKey = '';
      return;
    }
    const panel = view.querySelector('.compose-panel');
    if (!panel) {
      lastAnimatedPanelKey = '';
      return;
    }
    const activeDot = view.querySelector('.panel-dots button.active');
    const key = (activeDot ? activeDot.dataset.action : '0') + ':' + panel.children.length;
    if (key === lastAnimatedPanelKey) return;
    lastAnimatedPanelKey = key;
    const buttons = [...panel.children];
    buttons.forEach((btn, i) => {
      runSafeAnimate(btn, [
        { opacity: 0.35, transform: 'translate3d(0, 8px, 0) scale(0.95)' },
        { opacity: 1, transform: 'translate3d(0, 0, 0) scale(1)' }
      ], {
        duration: 185,
        delay: Math.min(i * 15, 105),
        easing: EASE_OUT,
        fill: 'backwards'
      });
    });
  }

  function syncScrollElevation(view) {
    if (!view) return;
    const scroller = view.querySelector(':scope > .content, :scope > #chat-messages');
    const scrolled = Boolean(scroller && scroller.scrollTop > 2);
    if (view.classList.contains('is-content-scrolled') !== scrolled) {
      view.classList.toggle('is-content-scrolled', scrolled);
    }
  }

  function decorateView(view, route) {
    if (!view) return;
    syncScrollElevation(view);
    if (incomingPatRole && route?.name === 'chat' && view.dataset.chatRole === incomingPatRole) {
      const avatars = view.querySelectorAll('#chat-messages [data-chat-avatar="self"]');
      patAvatar(avatars[avatars.length - 1]);
    }
    incomingPatRole = '';
    if (route?.name === 'chat') {
      animateClassicChatArrivals(view);
      animateComposerTools(view);
    } else {
      lastAnimatedPanelKey = '';
    }
  }

  // Interactive left-edge swipe-back gesture for #view subpages and true full-screen .page-editor overlays.
  // Automatically yields to Android's native predictive-back / edge-swipe system inside PipiPhoneAndroid.
  function bindEdgeSwipeBack() {
    if (isAndroidApp()) return;
    const shell = document.querySelector('.phone-shell');
    const view = document.getElementById('view');
    const overlay = document.getElementById('overlay');
    if (!shell || !view || !overlay) return;

    let indicator = null;
    let swipe = null;
    let rafId = 0;

    function ensureIndicator() {
      if (!indicator) {
        indicator = document.createElement('div');
        indicator.className = 'ui-swipe-indicator';
        indicator.setAttribute('aria-hidden', 'true');
        indicator.innerHTML = '<svg viewBox="0 0 10 18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M8 2 2 9l6 7"/></svg>';
        shell.append(indicator);
      }
      return indicator;
    }

    function hideIndicator() {
      if (indicator) {
        indicator.classList.remove('active', 'ready');
        indicator.style.transform = '';
        indicator.style.opacity = '';
      }
    }

    function findSwipeTarget(shellHeight) {
      if (overlay.children.length) {
        const editor = overlay.querySelector(':scope > .page-editor:not(.confirm-dialog)');
        if (!editor || isBottomSheetNode(editor, shellHeight)) return null;
        const closeBtn = editor.querySelector('.modal-header [data-close]');
        if (closeBtn && !closeBtn.disabled) {
          return { el: editor, trigger: closeBtn, isOverlay: true };
        }
        return null;
      }
      const backBtn = view.querySelector(':scope > .topbar .back-btn');
      if (backBtn && !backBtn.disabled && !backBtn.hidden) {
        return { el: view, trigger: backBtn, isOverlay: false };
      }
      return null;
    }

    function paintDrag() {
      rafId = 0;
      if (!swipe || !swipe.locked) return;
      const dx = Math.max(0, swipe.dx);
      const progress = Math.min(1, dx / Math.max(120, swipe.width * 0.34));
      swipe.target.el.style.transform = 'translate3d(' + dx + 'px, 0, 0)';
      const ind = ensureIndicator();
      ind.classList.add('active');
      ind.classList.toggle('ready', progress >= 1);
      ind.style.opacity = String(Math.min(1, progress * 1.15));
      ind.style.transform = 'translate3d(' + Math.round(Math.min(20, dx * 0.16)) + 'px, -50%, 0) scale(' + (0.82 + progress * 0.22).toFixed(3) + ')';
    }

    shell.addEventListener('pointerdown', event => {
      if (isAndroidApp() || reduceMotion.matches || !event.isPrimary || event.button !== 0) return;
      if (event.target && event.target.closest('input, textarea, [contenteditable="true"], [data-record], .image-stage')) return;
      const rect = shell.getBoundingClientRect();
      const localX = event.clientX - rect.left;
      if (localX < 0 || localX > 24) return;
      const target = findSwipeTarget(rect.height);
      if (!target) return;
      swipe = {
        id: event.pointerId,
        startX: event.clientX,
        startY: event.clientY,
        lastX: event.clientX,
        lastTime: performance.now(),
        velocity: 0,
        dx: 0,
        width: rect.width || 360,
        locked: false,
        target
      };
    }, { passive: true });

    shell.addEventListener('pointermove', event => {
      if (!swipe || event.pointerId !== swipe.id) return;
      const dx = event.clientX - swipe.startX;
      const dy = event.clientY - swipe.startY;
      if (!swipe.locked) {
        if (Math.abs(dy) > 14 && Math.abs(dy) >= dx) {
          swipe = null;
          return;
        }
        if (dx > 10 && dx > Math.abs(dy) * 1.35) {
          cancelPageTransition();
          cancelOverlayExit();
          swipe.locked = true;
          swipe.target.el.classList.add('ui-swipe-dragging');
          try { shell.setPointerCapture(event.pointerId); } catch {}
        } else {
          return;
        }
      }
      const now = performance.now();
      const dt = Math.max(1, now - swipe.lastTime);
      swipe.velocity = (event.clientX - swipe.lastX) / dt;
      swipe.lastX = event.clientX;
      swipe.lastTime = now;
      swipe.dx = Math.max(0, dx);
      if (!rafId) rafId = requestAnimationFrame(paintDrag);
    }, { passive: true });

    function finishSwipe(cancelled) {
      if (!swipe) return;
      const current = swipe;
      swipe = null;
      if (rafId) { cancelAnimationFrame(rafId); rafId = 0; }
      hideIndicator();
      if (!current.locked) return;

      const el = current.target.el;
      const shouldCommit = !cancelled && (current.dx > current.width * 0.32 || (current.velocity > 0.45 && current.dx > 34));
      if (shouldCommit) {
        const anim = runSafeAnimate(el, [
          { transform: 'translate3d(' + current.dx + 'px, 0, 0)' },
          { transform: 'translate3d(100%, 0, 0)' }
        ], { duration: 165, easing: EASE_OUT, fill: 'forwards' });
        let completed = false;
        const complete = () => {
          if (completed) return;
          completed = true;
          el.classList.remove('ui-swipe-dragging');
          el.style.transform = '';
          if (anim) { try { anim.cancel(); } catch {} }
          if (current.target.isOverlay) skipNextOverlayExit = true;
          else skipNextBackTransition = true;
          if (current.target.trigger.isConnected) current.target.trigger.click();
        };
        if (anim) {
          anim.onfinish = complete;
          anim.oncancel = complete;
        } else {
          complete();
        }
      } else {
        const anim = runSafeAnimate(el, [
          { transform: 'translate3d(' + current.dx + 'px, 0, 0)' },
          { transform: 'translate3d(0, 0, 0)' }
        ], { duration: 220, easing: EASE_NAV });
        const reset = () => {
          el.classList.remove('ui-swipe-dragging');
          el.style.transform = '';
        };
        if (anim) {
          anim.onfinish = reset;
          anim.oncancel = reset;
        } else {
          reset();
        }
      }
    }

    shell.addEventListener('pointerup', event => { if (swipe && event.pointerId === swipe.id) finishSwipe(false); });
    shell.addEventListener('pointercancel', event => { if (swipe && event.pointerId === swipe.id) finishSwipe(true); });
    shell.addEventListener('dragstart', event => { if (swipe) event.preventDefault(); });
  }

  function bindScrollAndOverlayObservers() {
    const view = document.getElementById('view');
    const overlay = document.getElementById('overlay');
    let scrollRaf = 0;

    if (view) {
      view.addEventListener('scroll', event => {
        const target = event.target;
        if (!target || (target !== view.querySelector(':scope > .content') && target.id !== 'chat-messages')) return;
        if (scrollRaf) return;
        scrollRaf = requestAnimationFrame(() => {
          scrollRaf = 0;
          syncScrollElevation(view);
        });
      }, { capture: true, passive: true });
    }

    if (overlay) {
      // Cancel any ghost exit animation if a brand-new modal opens asynchronously
      new MutationObserver(() => {
        if (overlay.children.length && exitStage && performance.now() - exitCreatedAt > 24) cancelOverlayExit();
      }).observe(overlay, { childList: true });

      overlay.addEventListener('scroll', event => {
        const target = event.target;
        if (!target || !target.classList || !target.classList.contains('modal-body')) return;
        const sheet = target.closest('.modal-sheet, .page-editor');
        if (sheet) sheet.classList.toggle('is-body-scrolled', target.scrollTop > 8);
      }, { capture: true, passive: true });
    }
  }

  function init() {
    bindPreviewCache();
    bindEdgeSwipeBack();
    bindScrollAndOverlayObservers();
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init, { once: true });
  } else {
    init();
  }

  window.PipiMotion = {
    capturePreview,
    takePreview,
    rememberPreview,
    storedPreview,
    invalidatePreviews,
    clearPreviews,
    previewRendered,
    previewCacheState() { return {...previewCounts, size:previews.size, ready:previewReady && previews.get(previewKey)?.version === previewVersion, last:lastPreviewUse}; },
    finishNativeBack(target) { if (target === 'page') skipNextBackTransition = true; else if (target === 'overlay') skipNextOverlayExit = true; },
    preparePageTransition,
    cancelPageTransition,
    captureOverlayExit,
    cancelOverlayExit,
    observeChatState,
    patAvatar,
    decorateView
  };
})();
