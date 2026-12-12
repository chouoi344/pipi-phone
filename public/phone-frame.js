// SPDX-License-Identifier: GPL-3.0-only
/*
 * The device owns system chrome. Real devices use their reported safe areas;
 * a desktop browser can also have a touchscreen or no mouse attached.
 */
(() => {
  'use strict';
  const shell = document.querySelector('.phone-shell');
  const initialView = document.getElementById('view');
  const overlay = document.getElementById('overlay');
  if (!shell || !initialView || !overlay) return;
  const portraitNotice = document.getElementById('portrait-notice');
  let portraitWidth = 0;
  function syncOrientation(mobile, editing) {
    if (!portraitNotice) return;
    const width = window.innerWidth, height = window.innerHeight;
    if (height >= width) portraitWidth = width;
    // A keyboard can shrink the layout viewport below its width without
    // rotating the device. Rotation changes the width as well.
    const sameWidth = portraitWidth && Math.abs(width - portraitWidth) < 40;
    const keyboard = sameWidth && (editing || document.documentElement.dataset.pipiSoftKeyboard === 'true' ||
      document.documentElement.dataset.pipiKeyboardOpen === 'true' || window.screen?.height > window.screen?.width);
    const blocked = mobile && width > height && !keyboard;
    if (blocked === portraitNotice.hasAttribute('open')) return;
    if (blocked) {
      document.documentElement.setAttribute('data-pipi-portrait-required','true');
      if (typeof portraitNotice.showModal === 'function') portraitNotice.showModal();
      else portraitNotice.setAttribute('open','');
    } else {
      document.documentElement.removeAttribute('data-pipi-portrait-required');
      if (typeof portraitNotice.close === 'function') portraitNotice.close();
      else {
        portraitNotice.removeAttribute('open');
        portraitNotice.dispatchEvent(new Event('close'));
      }
    }
    window.dispatchEvent(new CustomEvent('pipi:portrait-change'));
  }
  if (portraitNotice) {
    window.addEventListener('cancel', event => {
      if (!portraitNotice.hasAttribute('open')) return;
      event.preventDefault();
      event.stopImmediatePropagation();
    }, true);
    window.addEventListener('keydown', event => {
      if (!portraitNotice.hasAttribute('open')) return;
      if (['Escape','Enter','Tab'].includes(event.key)) event.preventDefault();
      event.stopImmediatePropagation();
    }, true);
  }
  const activeView = () => document.getElementById('view') || initialView;
  let lastView = null, observedView = null;
  const probe = document.createElement('span');
  probe.className = 'phone-safe-probe';
  probe.setAttribute('aria-hidden', 'true');
  document.body.append(probe);
  const matchMedia = typeof window.matchMedia === 'function' ? window.matchMedia.bind(window) : null;
  const desktopPointer = matchMedia ? matchMedia('(hover: hover) and (pointer: fine)') : null;
  const standaloneMedia = matchMedia ? matchMedia('(display-mode: standalone)') : null;
  const fullscreenMedia = matchMedia ? matchMedia('(display-mode: fullscreen)') : null;
  let scheduled = false, lastLayout = '', lastTheme = '', keyboardCovered = false;
  const leafExclusion = ':scope > .bottom-tabs, :scope > .chat-composer, :scope > .message-selection-toolbar, :scope > .pt-settings-save, .status-editor-surface, .feature-page, .skin-dock';
  function background(element, fallback = '#ededed') {
    for (let node = element; node && node !== shell; node = node.parentElement) {
      const color = getComputedStyle(node).backgroundColor;
      if (color && color !== 'transparent' && color !== 'rgba(0, 0, 0, 0)') return color;
    }
    return fallback;
  }
  function rgb(hex) {
    return hex.startsWith('#') ? `rgb(${[1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16)).join(', ')})` : hex;
  }
  function refresh() {
    scheduled = false;
    const view = activeView();
    if (view !== lastView) { lastView = view; lastLayout = ''; lastTheme = ''; }
    const actual = getComputedStyle(probe);
    const rawTop = parseFloat(actual.paddingTop) || 0;
    const insets = {
      top: rawTop,
      right: parseFloat(actual.paddingRight) || 0,
      bottom: parseFloat(actual.paddingBottom) || 0,
      left: parseFloat(actual.paddingLeft) || 0,
    };
    const ua = navigator.userAgent || '';
    const android = /\bPipiPhoneAndroid\/1(?:\.|\b)/.test(ua);
    if (android) {
      const system = getComputedStyle(document.documentElement);
      for (const side of Object.keys(insets)) {
        const reported = parseFloat(system.getPropertyValue(`--pipi-system-${side}`));
        if (Number.isFinite(reported)) insets[side] = reported;
      }
    }
    const isIosDevice = !android && (navigator.standalone === true || /iPhone|iPad|iPod/i.test(ua) || (navigator.platform === 'MacIntel' && (navigator.maxTouchPoints || 0) > 1));
    const isStandalone = navigator.standalone === true || (navigator.standalone !== false && Boolean(standaloneMedia?.matches || fullscreenMedia?.matches));
    const iosFullbleed = isIosDevice && isStandalone && rawTop > 0;
    // iPadOS in desktop mode reports a Mac UA. Check it before desktop OS
    // hints, and keep physical phones edge to edge even with a mouse paired.
    const desktopOS = /Windows NT|CrOS|X11|Macintosh/i.test(ua);
    const mouseOnly = Boolean(desktopPointer?.matches) && navigator.maxTouchPoints === 0;
    const mobile = android || isIosDevice || /Android|Mobile/i.test(ua) || (!desktopOS && navigator.maxTouchPoints > 0);
    const desktopPreview = !mobile &&
      (desktopOS || mouseOnly) && Object.values(insets).every(value => value === 0);
    if (desktopPreview) { insets.top = 47; insets.bottom = 34; }
    const active = document.activeElement, viewport = window.visualViewport;
    const editing = active && !active.disabled && !active.readOnly && active.getAttribute('aria-disabled') !== 'true' && (
      active.isContentEditable || active.tagName === 'TEXTAREA' || (active.tagName === 'INPUT' && /^(text|search|email|tel|url|password|number)$/.test(active.type))
    );
    syncOrientation(mobile, editing);
    // iOS can keep its home inset while the keyboard shrinks the visual
    // viewport. Retain this state during blur/keyboard-dismiss animation.
    // Compare unzoomed heights so a pinch alone is not a keyboard, while a
    // keyboard still removes the covered inset when the user has zoomed in.
    const reduced = viewport && window.innerHeight - viewport.height * viewport.scale > 120;
    keyboardCovered = Boolean(reduced && (editing || keyboardCovered));
    if (keyboardCovered) insets.bottom = 0;
    // Bottom bars already consume the inset. Plain leaf pages need it once.
    const leaf = !view.querySelector(leafExclusion);
    const desktopKeyboard = document.documentElement.dataset?.pipiSoftKeyboard === 'true';
    const availableHeight = desktopKeyboard && viewport ? Math.min(window.innerHeight,viewport.height * viewport.scale) : window.innerHeight;
    const desktopFit = desktopPreview ? Math.min(1, Math.max(0.1, (availableHeight - 40) / (desktopKeyboard ? 420 : 600))) : 1;
    const layout = JSON.stringify([insets, leaf, desktopPreview, iosFullbleed, desktopFit]);
    if (layout !== lastLayout) {
      const update = () => {
        for (const [side, value] of Object.entries(insets)) shell.style.setProperty(`--safe-${side}`, `${value}px`);
        shell.classList.toggle('phone-desktop-preview', desktopPreview);
        if (desktopPreview) shell.style.setProperty('--phone-transform',desktopFit < 1 ? `scale(${desktopFit})` : 'none');
        view.classList.toggle('phone-frame-leaf', leaf);
        const root = document.documentElement;
        if (desktopPreview) root.setAttribute('data-pipi-desktop', 'true');
        else root.removeAttribute?.('data-pipi-desktop');
        if (iosFullbleed) root?.setAttribute?.('data-pipi-ios-fullbleed', 'true');
        else if (typeof root?.removeAttribute === 'function') root.removeAttribute('data-pipi-ios-fullbleed');
        else root?.setAttribute?.('data-pipi-ios-fullbleed', 'false');
      };
      if (window.Pipi?.preserveChatLayout) window.Pipi.preserveChatLayout(update); else update();
      lastLayout = layout;
      window.dispatchEvent(new CustomEvent('pipi:phone-frame'));
    }
    const statusPicker = view.querySelector('.status-picker-surface');
    const statusEditor = view.querySelector('.status-editor-surface');
    const photoHeader = view.querySelector('.moments-topbar:not(.is-scrolled)');
    const skin = document.documentElement?.dataset?.skin;
    const hasWallpaper = skin === 'waterdrop' || skin === 'moon';
    const fallbackBg = hasWallpaper ? 'transparent' : rgb('#ededed');
    let top = fallbackBg, bottom = top;
    if (statusPicker) {
      top = rgb('#283a4c'); bottom = rgb('#31251c');
    } else if (statusEditor) {
      top = rgb(getComputedStyle(statusEditor).getPropertyValue('--status-theme').trim() || '#56796a');
      bottom = rgb('#78998c');
      view.style.setProperty('--frame-status-theme', top);
    } else {
      top = photoHeader ? background(view.querySelector('.moments-cover'), hasWallpaper ? 'transparent' : rgb('#8b918f')) : background(view.querySelector(':scope > .topbar, .me-topspace'), fallbackBg);
      const bottomSurface = view.querySelector(':scope > .bottom-tabs') || view.querySelector(':scope > .chat-composer, :scope > .message-selection-toolbar') || view.querySelector('.feature-page') || view.querySelector(':scope > .content');
      // A wallpaper's fallback paint is not the image. Keep it visible below leaf content.
      bottom = leaf && hasWallpaper ? 'transparent' : background(bottomSurface, hasWallpaper ? 'transparent' : top);
    }
    // Nested dialogs retain their parent editor. Extend its real surface
    // colors into the reserved top/bottom space; the overlay dims it itself.
    const editors = [...overlay.querySelectorAll('.page-editor')];
    if (hasWallpaper) {
      for (const item of editors) {
        item.style.backgroundColor = '';
        item.style.setProperty('--frame-editor-bottom-bg', 'transparent');
      }
    } else {
      const editor = editors.at(-1);
      if (editor) {
        editor.style.backgroundColor = background(editor.querySelector('.modal-header'));
        editor.style.setProperty('--frame-editor-bottom-bg', background(editor.querySelector('.modal-body')));
      }
    }
    const theme = JSON.stringify([top, bottom]);
    if (theme !== lastTheme) {
      view.style.setProperty('--frame-top-bg', top);
      view.style.setProperty('--frame-bottom-bg', bottom);
      lastTheme = theme;
    }
  }
  function schedule() {
    if (!scheduled) { scheduled = true; requestAnimationFrame(refresh); }
  }
  // Route changes replace the page edges. Only the header's scroll threshold
  // changes their colors afterward; message and list subtrees are unobserved.
  const headerObserver = new MutationObserver(schedule);
  const viewObserver = new MutationObserver(() => pageChanged());
  function pageChanged() {
    const view = activeView();
    if (view !== observedView) {
      viewObserver.disconnect();
      viewObserver.observe(view, { childList:true, attributes:true, attributeFilter:['data-route'] });
      observedView = view;
    }
    headerObserver.disconnect();
    const header = view.querySelector(':scope > .topbar, .status-picker-surface, .status-editor-surface');
    if (header) headerObserver.observe(header, {attributes:true, attributeFilter:['class']});
    const stack = window.PipiViewStack?.active?.();
    if (view !== lastView) {
      // Apply leaf safe-area class immediately on new page layers so 240ms slide-in never jumps at end.
      const leaf = !view.querySelector(leafExclusion);
      view.classList.toggle('phone-frame-leaf', leaf);
      if (leaf && ['waterdrop', 'moon'].includes(document.documentElement?.dataset?.skin) && !view.style.getPropertyValue?.('--frame-bottom-bg')) {
        view.style.setProperty('--frame-bottom-bg', 'transparent');
      }
    }
    if (stack?.isTransitioning?.()) {
      stack.onSettled(schedule);
    } else {
      schedule();
    }
  }
  window.addEventListener('pipi:route-change', pageChanged);
  viewObserver.observe(initialView, { childList:true, attributes:true, attributeFilter:['data-route'] });
  observedView = initialView;
  new MutationObserver(schedule).observe(overlay, { childList:true, attributes:true, attributeFilter:['class'] });
  new MutationObserver(schedule).observe(document.documentElement, { attributes: true, attributeFilter: ['data-skin', 'data-pipi-keyboard-open', 'data-pipi-soft-keyboard'] });
  window.addEventListener('pipi:android-insets', schedule);
  if (window.ResizeObserver) new ResizeObserver(schedule).observe(probe, { box: 'border-box' });
  window.addEventListener('resize', schedule);
  window.addEventListener('orientationchange', schedule);
  window.addEventListener('pageshow', schedule);
  document.addEventListener('visibilitychange', () => { if (!document.hidden) schedule(); });
  document.addEventListener('focusin', schedule);
  document.addEventListener('focusout', schedule);
  desktopPointer?.addEventListener?.('change', schedule);
  window.visualViewport?.addEventListener('resize', schedule);
  window.visualViewport?.addEventListener('scroll', schedule);
  window.PipiPhoneFrame = Object.freeze({ refresh });
  refresh();
})();
