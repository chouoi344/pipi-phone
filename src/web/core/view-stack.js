/* SPDX-License-Identifier: AGPL-3.0-only */
(() => {
  'use strict';
  const tabs = new Set(['chats', 'contacts', 'discover', 'me']);
  const key = page => JSON.stringify([page.name, page.arg ?? null]);
  const reduced = matchMedia('(prefers-reduced-motion: reduce)');
  const ease = 'cubic-bezier(0.28, 0.78, 0.12, 1)';
  const isIosTouch = (() => {
    if (typeof navigator === 'undefined') return false;
    const ua = String(navigator.userAgent || '');
    return /iPhone|iPad|iPod/i.test(ua) || (navigator.platform === 'MacIntel' && Number(navigator.maxTouchPoints || 0) > 1);
  })();
  let activeStack;

  function create(initial) {
    const shell = initial.parentElement, pages = new Map();
    let current = initial, currentPage, animations = [], finishing, playFrame = 0, gesture, pendingSwipe, adapter;
    let iosEdgeTouch = null, iosEdgeGestureAt = 0;
    initial.classList.add('view-stack-layer');
    function finish() {
      if (playFrame) { cancelAnimationFrame(playFrame); playFrame = 0; }
      const cleanup = finishing; finishing = null;
      for (const animation of animations) animation.cancel();
      animations = [];
      cleanup?.();
    }
    function hidden(node) {
      if (!node.viewStackScrolls) captureScroll(node);
      deactivateIds(node);
      node.removeAttribute('id'); node.setAttribute('aria-hidden', 'true'); node.inert = true;
      node.classList.remove('view-stack-underlay', 'view-stack-dragging', 'view-stack-sliding');
      node.style.removeProperty('transform'); node.remove();
    }
    function captureScroll(node) {
      node.viewStackScrolls = [...node.querySelectorAll('.content,.chat-messages,.emoji-scroll,[contenteditable="true"]')].map(element => ({element, top:element.scrollTop, left:element.scrollLeft}));
    }
    function restoreScroll(node) {
      for (const item of node.viewStackScrolls || []) { item.element.scrollTop = item.top; item.element.scrollLeft = item.left; }
    }
    function deactivateIds(node) {
      if (node.viewStackIds) return;
      node.viewStackIds = [...node.querySelectorAll('[id]')].map(element => ({element, id:element.id}));
      for (const item of node.viewStackIds) item.element.removeAttribute('id');
    }
    function reveal(node) {
      for (const item of node.viewStackIds || []) item.element.id = item.id;
      delete node.viewStackIds;
      node.id = 'view'; node.removeAttribute('aria-hidden'); node.inert = false;
      node.classList.remove('view-stack-underlay');
      shell.prepend(node);
      restoreScroll(node);
    }
    function animate(node, frames, duration = 240) {
      if (reduced.matches) return null;
      const animation = node.animate(frames, {duration, easing:ease, fill:'both'});
      animations.push(animation); return animation;
    }
    function activate(page, stack, fromBack = false) {
      finish(); cancelGesture();
      const swipe = fromBack ? pendingSwipe : null;
      pendingSwipe = null;
      const skipIosNativeBack = Boolean(fromBack && isIosTouch && !swipe && iosEdgeGestureAt > 0 && (performance.now() - iosEdgeGestureAt) < 3000);
      if (skipIosNativeBack) iosEdgeGestureAt = 0;
      if (currentPage && key(currentPage) === key(page)) return {element:current, reused:true, play() {}};
      const outgoing = current, outgoingPage = currentPage;
      if (outgoingPage) pages.set(key(outgoingPage), outgoing);
      current = pages.get(key(page));
      const reused = Boolean(current);
      if (!current) { current = document.createElement('div'); current.className = 'view view-stack-layer'; pages.set(key(page), current); }
      currentPage = {...page};
      captureScroll(outgoing);
      outgoing.removeAttribute('id'); outgoing.setAttribute('aria-hidden', 'true'); outgoing.inert = true;
      deactivateIds(outgoing);
      outgoing.classList.add('view-stack-underlay');
      reveal(current);
      const keep = new Set([...stack, page].map(key));
      finishing = () => {
        current.classList.remove('view-stack-underlay', 'view-stack-sliding');
        outgoing.classList.remove('view-stack-sliding');
        if (outgoing !== current) hidden(outgoing);
        current.style.removeProperty('transform');
        for (const [id, node] of pages) if (!tabs.has(node.dataset.route) && !keep.has(id)) { if (node !== current) hidden(node); pages.delete(id); }
      };
      return {element:current, reused, play() {
        if (!outgoingPage || (!fromBack && tabs.has(page.name)) || (fromBack && tabs.has(outgoingPage.name)) || reduced.matches || skipIosNativeBack) { finish(); return; }
        const top = fromBack ? outgoing : current, under = fromBack ? current : outgoing;
        top.classList.remove('view-stack-underlay'); under.classList.add('view-stack-underlay');
        top.classList.add('view-stack-sliding'); under.classList.add('view-stack-sliding');
        const {progress = 0, direction = 1} = swipe || {};
        const duration = Math.max(90, Math.round(240 * (1 - progress)));
        const slide = percent => 'translate3d(' + percent + '%,0,0)';
        const topStart = slide(fromBack ? progress * direction * 100 : 100);
        const topEnd = slide(fromBack ? direction * 100 : 0);
        const underStart = slide(fromBack ? -25 + progress * 25 : 0);
        const underEnd = slide(fromBack ? 0 : -25);
        top.style.transform = topStart;
        under.style.transform = underStart;
        const startMotion = () => {
          playFrame = 0;
          if (!finishing) return;
          const motion = animate(top, [{transform:topStart}, {transform:topEnd}], duration);
          animate(under, [{transform:underStart}, {transform:underEnd}], duration);
          top.style.removeProperty('transform');
          under.style.removeProperty('transform');
          if (motion) motion.onfinish = finish;
          else finish();
        };
        if (typeof requestAnimationFrame === 'function') playFrame = requestAnimationFrame(startMotion);
        else startMotion();
      }};
    }
    function cancelGesture() {
      if (!gesture) return;
      gesture.target.classList.remove('view-stack-dragging'); gesture.target.style.removeProperty('transform');
      if (gesture.under) hidden(gesture.under);
      gesture = null;
    }
    function back(stage, progress = 0, edge = 'left') {
      if (stage === 'cancel') { cancelGesture(); return true; }
      if (stage === 'commit') {
        if (!adapter?.canBack()) { cancelGesture(); return false; }
        if (gesture?.target === current) pendingSwipe = {progress:gesture.progress, direction:gesture.direction};
        cancelGesture(); adapter.back(); return true;
      }
      if (stage === 'start') {
        finish(); cancelGesture();
        if (!adapter?.canBack()) return false;
        const target = adapter.target(), previous = adapter.previous();
        const under = target === current && previous ? pages.get(key(previous)) : null;
        if (under && under !== current) {
          under.removeAttribute('id'); under.inert = true; under.setAttribute('aria-hidden','true');
          under.classList.add('view-stack-underlay', 'view-stack-sliding'); current.after(under);
          restoreScroll(under);
        }
        gesture = {target, under:under === current ? null : under, direction:edge === 'right' ? -1 : 1};
        target.classList.add('view-stack-dragging');
      }
      if (!gesture) return false;
      const value = Math.max(0, Math.min(1, progress));
      gesture.progress = value;
      gesture.target.style.transform = 'translate3d(' + value * gesture.direction * 100 + '%,0,0)';
      if (gesture.under) gesture.under.style.transform = 'translate3d(' + (-25 + value * 25) + '%,0,0)';
      return true;
    }
    function reset() {
      finish(); cancelGesture();
      pendingSwipe = null;
      iosEdgeTouch = null;
      iosEdgeGestureAt = 0;
      for (const node of pages.values()) if (node !== current) hidden(node);
      pages.clear(); currentPage = null;
    }
    let touch;
    if (isIosTouch) {
      // iOS Safari and iOS standalone PWAs provide native interactive edge-swipe
      // navigation. Running a second JS edge-swipe handler here races with WKWebView
      // and causes double history.back() pops plus duplicate slide animations.
      shell.addEventListener('touchstart', event => {
        if (event.touches.length !== 1) { iosEdgeTouch = null; return; }
        const point = event.touches[0], bounds = shell.getBoundingClientRect();
        const fromLeft = point.clientX - bounds.left <= 36;
        const fromRight = bounds.right - point.clientX <= 36;
        iosEdgeTouch = fromLeft || fromRight ? {x:point.clientX, y:point.clientY, moved:false} : null;
      }, {passive:true});
      shell.addEventListener('touchmove', event => {
        if (!iosEdgeTouch || event.touches.length !== 1) return;
        const point = event.touches[0], dx = point.clientX - iosEdgeTouch.x, dy = point.clientY - iosEdgeTouch.y;
        if (Math.abs(dx) >= 14 && Math.abs(dx) > Math.abs(dy)) {
          iosEdgeTouch.moved = true;
          iosEdgeGestureAt = performance.now();
        }
      }, {passive:true});
      shell.addEventListener('touchend', () => {
        if (iosEdgeTouch?.moved) iosEdgeGestureAt = performance.now();
        iosEdgeTouch = null;
      }, {passive:true});
      shell.addEventListener('touchcancel', () => {
        if (iosEdgeTouch) iosEdgeGestureAt = performance.now();
        iosEdgeTouch = null;
      }, {passive:true});
      shell.addEventListener('click', () => { iosEdgeGestureAt = 0; }, true);
    } else {
      shell.addEventListener('touchstart', event => {
        if (window.PipiNativeHost?.capabilities.edgeSwipe || event.touches.length !== 1) return;
        const point = event.touches[0], bounds = shell.getBoundingClientRect();
        if (point.clientX - bounds.left > 24 || !adapter?.canBack()) return;
        touch = {x:point.clientX, y:point.clientY, width:adapter.target().getBoundingClientRect().width, started:false, distance:0, at:performance.now()};
      }, {passive:true});
      shell.addEventListener('touchmove', event => {
        if (!touch) return;
        const point = event.touches[0], dx = point.clientX - touch.x, dy = point.clientY - touch.y;
        if (!touch.started) {
          if (Math.abs(dy) > Math.abs(dx) && Math.abs(dy) > 8) { touch = null; return; }
          if (dx < 8) return;
          touch.started = back('start');
        }
        if (touch.started) { event.preventDefault(); touch.distance = Math.max(0, dx); back('progress', touch.distance / touch.width); }
      }, {passive:false});
      shell.addEventListener('touchend', () => {
        if (!touch) return;
        const entry = touch; touch = null;
        if (entry.started) back(entry.distance > entry.width * .32 || entry.distance > 50 && entry.distance / (performance.now() - entry.at) > .4 ? 'commit' : 'cancel');
      });
      shell.addEventListener('touchcancel', () => { touch = null; cancelGesture(); });
    }
    const api = {activate, back, reset, cancelGesture, invalidate() { for (const node of pages.values()) if (node !== current) node.dataset.keepAliveDirty = 'true'; }, rendered:page => { currentPage = {...page}; pages.set(key(page), current); }, connect:value => { adapter = value; }, get element() { return current; }};
    activeStack = api; return api;
  }

  const arrivals = new Map();
  let incomingPat = '';
  function patAvatar(button) {
    if (!button || reduced.matches) return;
    button.classList.remove('avatar-patting'); void button.offsetWidth;
    button.classList.add('avatar-patting');
    button.addEventListener('animationend', () => button.classList.remove('avatar-patting'), {once:true});
  }
  function observeChatState(previous, next, view, candidates = next.messages) {
    if (previous?.revision !== next.revision) activeStack?.invalidate();
    const now = Date.now();
    for (const [id, item] of arrivals) if (item.until < now) arrivals.delete(id);
    if (!previous || view.dataset.route !== 'chat' || document.hidden || reduced.matches) return;
    const known = new Set(previous.messages.map(message => message.id)), roleId = view.dataset.chatRole;
    for (const message of candidates) {
      if (message.roleId !== roleId || known.has(message.id)) continue;
      if (message.sender === 'system') { if (message.meta?.kind === 'pat' && message.meta.author === roleId && message.meta.target === 'self') incomingPat = roleId; continue; }
      if (document.documentElement.dataset.skin !== 'waterdrop') arrivals.set(message.id, {roleId, until:now + 1200, mine:message.sender === 'user' || message.meta?.author === 'me'});
    }
  }
  function decorateView(view, route) {
    const scroller = view.querySelector(':scope > .content, :scope > #chat-messages'), scrolled = Boolean(scroller && scroller.scrollTop > 2);
    if (view.classList.contains('is-content-scrolled') !== scrolled) view.classList.toggle('is-content-scrolled', scrolled);
    if (route.name !== 'chat') return;
    if (incomingPat === route.arg) { const avatars = view.querySelectorAll('[data-chat-avatar="self"]'); patAvatar(avatars[avatars.length - 1]); }
    incomingPat = '';
    for (const row of view.querySelectorAll('.message-row[data-message]')) {
      const arrival = arrivals.get(row.dataset.message);
      if (!arrival) continue;
      arrivals.delete(row.dataset.message);
      if (arrival.roleId === route.arg && arrival.until >= Date.now() && !reduced.matches) row.animate([{opacity:.35, transform:'translate(' + (arrival.mine?0:-5) + 'px,10px) scale(.975)'}, {opacity:1, transform:'translate(0,0) scale(1)'}], {duration:210, easing:ease});
    }
  }
  window.PipiViewStack = Object.freeze({create, active:() => activeStack, observeChatState, decorateView, patAvatar});
})();
