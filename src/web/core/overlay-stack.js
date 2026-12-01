/* SPDX-License-Identifier: AGPL-3.0-only */
(() => {
  'use strict';
  // Layers share the application's one browser history. Their close callbacks
  // retain each existing save/recording/unsaved-change contract.
  function create(layers) {
    return Object.freeze({
      back() { for (const layer of layers) if (layer.close()) return true; return false; },
      prepareNavigation() {
        const active = document.activeElement;
        if (active?.matches('input,textarea,[contenteditable="true"]')) active.blur();
        window.PipiFeatures?.closeCommentBar?.();
      }
    });
  }
  window.PipiOverlayStack = Object.freeze({create});
})();
