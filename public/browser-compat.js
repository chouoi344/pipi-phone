// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
// Keep the bundled UI usable on Android System WebView 74. Native implementations
// are left intact on current browsers; this file must load before the UI scripts.
(() => {
  // Android 10's original File and Blob implementations only support FileReader.
  if (typeof Blob === 'function' && typeof FileReader === 'function') {
    for (const [name, method] of [['arrayBuffer', 'readAsArrayBuffer'], ['text', 'readAsText']]) {
      if (!Blob.prototype[name]) Object.defineProperty(Blob.prototype, name, {
        configurable: true, writable: true, value: function () {
          return new Promise((resolve, reject) => {
            const reader = new FileReader();
            reader.onload = () => resolve(reader.result);
            reader.onabort = reader.onerror = () => reject(reader.error || new Error('文件读取中断'));
            reader[method](this);
          });
        }
      });
    }
  }
  // Use a real submit button to retain validation, submit handlers and cancellation.
  if (typeof HTMLFormElement === 'function' && !HTMLFormElement.prototype.requestSubmit) {
    Object.defineProperty(HTMLFormElement.prototype, 'requestSubmit', {
      configurable: true, writable: true, value: function (submitter) {
        if (submitter != null) {
          if (!['submit', 'image'].includes(submitter.type)) throw new TypeError('需要提交按钮');
          if (submitter.form !== this) throw new DOMException('按钮不属于当前表单', 'NotFoundError');
          submitter.click();
          return;
        }
        const button = document.createElement('button');
        button.type = 'submit';
        button.hidden = true;
        this.appendChild(button);
        try { button.click(); } finally { button.remove(); }
      }
    });
  }
  if (!Array.prototype.at) Object.defineProperty(Array.prototype, 'at', {
    configurable: true, writable: true, value: function at(index) {
      const offset = Math.trunc(Number(index)) || 0;
      const position = offset < 0 ? this.length + offset : offset;
      return position >= 0 && position < this.length ? this[position] : undefined;
    }
  });
  if (!Array.prototype.findLast) Object.defineProperty(Array.prototype, 'findLast', {
    configurable: true, writable: true, value: function findLast(predicate, thisArg) {
      if (typeof predicate !== 'function') throw new TypeError('predicate must be a function');
      for (let index = this.length - 1; index >= 0; index--) {
        const value = this[index];
        if (predicate.call(thisArg, value, index, this)) return value;
      }
    }
  });
  if (!Object.hasOwn) Object.defineProperty(Object, 'hasOwn', {
    configurable: true, writable: true,
    value: (object, key) => Object.prototype.hasOwnProperty.call(object, key)
  });
  if (!crypto.randomUUID) crypto.randomUUID = () => {
    const bytes = crypto.getRandomValues(new Uint8Array(16));
    bytes[6] = bytes[6] & 15 | 64;
    bytes[8] = bytes[8] & 63 | 128;
    const hex = Array.from(bytes, value => value.toString(16).padStart(2, '0')).join('');
    return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
  };
  if (!Element.prototype.replaceChildren) Object.defineProperty(Element.prototype, 'replaceChildren', {
    configurable: true, writable: true, value: function replaceChildren(...nodes) {
      // Move retained children first, matching replaceChildren when reordering.
      const fragment = document.createDocumentFragment();
      fragment.append(...nodes);
      this.textContent = '';
      this.append(fragment);
    }
  });
  if (!('inert' in HTMLElement.prototype)) {
    Object.defineProperty(HTMLElement.prototype, 'inert', {
      configurable: true,
      get() { return this.hasAttribute('inert'); },
      set(value) {
        this.toggleAttribute('inert', Boolean(value));
        if (value && this.contains(document.activeElement)) document.activeElement.blur();
      }
    });
    // Existing modal Tab handling already skips [inert]. Also reject a direct
    // focus attempt while a form is saving or a parent editor is underneath.
    document.addEventListener('focusin', event => {
      if (event.target.closest('[inert]')) event.target.blur();
    }, true);
  }

  // Safari before native dialog support has no top layer. Keep each child
  // beside its original form so cancellation, saving and history still work.
  if (typeof document.createElement('dialog').showModal !== 'function') {
    document.documentElement.dataset.pipiDialogFallback = 'true';
    const stack = [];
    const top = () => stack[stack.length - 1];
    const tabbable = dialog => Array.from(dialog.querySelectorAll('button,input:not([type="hidden"]),select,textarea,a[href],[tabindex]'))
      .filter(node => node.tabIndex >= 0 && !node.disabled && node.getClientRects().length);
    function focusInside(dialog) {
      const target = dialog.querySelector('[autofocus]') || tabbable(dialog)[0] || dialog;
      target.focus({preventScroll:true});
    }
    function cancel(dialog) {
      if (dialog.dispatchEvent(new Event('cancel', {cancelable:true}))) dialog.close();
    }
    document.addEventListener('keydown', event => {
      const dialog = top();
      if (!dialog || document.querySelector('#portrait-notice[open]')) return;
      if (event.key === 'Escape') {
        event.preventDefault(); event.stopImmediatePropagation();
        cancel(dialog);
      } else if (event.key === 'Tab') {
        const items = tabbable(dialog), index = items.indexOf(document.activeElement);
        if (index < 0 || (event.shiftKey ? index === 0 : index === items.length - 1)) {
          event.preventDefault();
          (items[event.shiftKey ? items.length - 1 : 0] || dialog).focus();
        }
      }
    }, true);
    document.addEventListener('focusin', event => {
      const dialog = top();
      if (dialog && !dialog.contains(event.target) && !document.querySelector('#portrait-notice[open]')) focusInside(dialog);
    }, true);
    const removal = new MutationObserver(() => {
      for (const dialog of stack.slice().reverse()) if (!dialog.isConnected) dialog.close();
    });
    globalThis.PipiPrepareDialog = dialog => {
      if (dialog.showModal) return;
      let shade, previous;
      Object.defineProperty(dialog, 'open', {get: () => dialog.hasAttribute('open')});
      dialog.setAttribute('role','dialog');
      dialog.setAttribute('aria-modal','true');
      dialog.tabIndex = -1;
      dialog.showModal = () => {
        if (dialog.open) return;
        previous = document.activeElement;
        const level = 1000 + stack.length * 2;
        if (!dialog.matches('.first-notice')) {
          shade = document.createElement('div');
          shade.className = 'dialog-fallback-shade';
          shade.setAttribute('aria-hidden','true');
          shade.style.zIndex = String(level);
          let outside = false;
          shade.onpointerdown = () => { outside = true; };
          shade.onpointercancel = () => { outside = false; };
          shade.onclick = event => {
            event.stopPropagation();
            if (outside && top() === dialog && !dialog.querySelector('[type="submit"]:disabled')) cancel(dialog);
            outside = false;
          };
          dialog.before(shade);
        }
        dialog.style.zIndex = String(level + 1);
        dialog.setAttribute('open','');
        if (!stack.length) removal.observe(document.body,{childList:true,subtree:true});
        stack.push(dialog);
        focusInside(dialog);
      };
      dialog.close = () => {
        const index = stack.indexOf(dialog);
        if (index < 0) return;
        stack.splice(index,1);
        if (!stack.length) removal.disconnect();
        shade?.remove();
        dialog.removeAttribute('open');
        if (previous?.isConnected && (!top() || top().contains(previous))) previous.focus({preventScroll:true});
        previous = null;
        dialog.dispatchEvent(new Event('close'));
      };
    };
  }

  // Track keyboard vs touch/pointer input modality so focus outlines never flash on finger taps.
  const rootEl = document.documentElement;
  const clearKbd = () => { if (rootEl.dataset.pipiInput === 'keyboard') delete rootEl.dataset.pipiInput; };
  document.addEventListener('keydown', event => {
    if (event.metaKey || event.ctrlKey || event.altKey) return;
    if (event.key === 'Tab' || event.key === 'ArrowUp' || event.key === 'ArrowDown' || event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
      if (event.key !== 'Tab' && event.target && event.target.matches && event.target.matches('input, textarea, select, [contenteditable="true"]')) return;
      rootEl.dataset.pipiInput = 'keyboard';
    }
  }, true);
  for (const type of ['pointerdown', 'touchstart', 'mousedown']) {
    document.addEventListener(type, clearKbd, {capture: true, passive: true});
  }

  // WebView 83 accepts options.signal without removing the listener on abort.
  const add = EventTarget.prototype.addEventListener;
  const remove = EventTarget.prototype.removeEventListener;
  const probe = new EventTarget(), controller = new AbortController();
  let signalSupported = true;
  add.call(probe, 'pipi-probe', () => { signalSupported = false; }, {signal: controller.signal});
  controller.abort();
  probe.dispatchEvent(new Event('pipi-probe'));
  if (signalSupported) return;

  const registrations = new WeakMap();
  EventTarget.prototype.addEventListener = function(type, listener, options) {
    if (!listener) return add.call(this, type, listener, options);
    const capture = typeof options === 'boolean' ? options : !!options?.capture;
    const signal = typeof options === 'object' && options?.signal;
    if (signal?.aborted) return;
    let entries = registrations.get(this);
    if (!entries) { entries = new Set(); registrations.set(this, entries); }
    for (const entry of entries) if (entry.type === type && entry.listener === listener && entry.capture === capture) return;
    const target = this;
    const entry = {type, listener, capture, wrapped, cleanup};
    function cleanup() {
      remove.call(target, type, wrapped, capture);
      if (signal) remove.call(signal, 'abort', cleanup);
      entries.delete(entry);
    }
    function wrapped(event) {
      if (options?.once) cleanup();
      if (typeof listener === 'function') listener.call(this, event);
      else listener.handleEvent(event);
    }
    add.call(this, type, wrapped, options);
    entries.add(entry);
    if (signal) add.call(signal, 'abort', cleanup, {once: true});
  };
  EventTarget.prototype.removeEventListener = function(type, listener, options) {
    const capture = typeof options === 'boolean' ? options : !!options?.capture;
    const entries = registrations.get(this);
    if (entries) for (const entry of entries) {
      if (entry.type === type && entry.listener === listener && entry.capture === capture) { entry.cleanup(); return; }
    }
    remove.call(this, type, listener, options);
  };
})();
