// SPDX-License-Identifier: AGPL-3.0-only
(() => {
  'use strict';
  // One browser contract for Android, a future WKWebView host and ordinary web.
  // A missing capability always returns false, leaving the browser flow intact.
  const capabilityNames = ['haptics', 'keyboardInsets', 'edgeSwipe', 'voiceCapture', 'audioRoute', 'mediaCompress', 'notifications'];
  const injected = window.PipiNativeHost;
  if (injected?.version === 1 && ['android', 'ios'].includes(injected.platform) && capabilityNames.every(name => typeof injected.capabilities?.[name] === 'boolean')) return;
  const android = /\bPipiPhoneAndroid\/1(?:\.|\b)/.test(navigator.userAgent);
  let session = null, available = null, sequence = 0, recordingLevel = 0;
  let sentStatusBar, sentNavigationBar, sentCanBack;
  const listeners = new Map();
  const replies = new Map();
  const token = () => document.querySelector('meta[name="pipi-recording"]')?.content;
  const verified = () => android && Boolean(token()) && document.querySelector('meta[name="pipi-client-compat"]')?.content === '1';
  function emit(type, value) {
    for (const listener of listeners.get(type) || []) listener(value);
  }
  function command(capability, action, payload) {
    if (!host.capabilities[capability]) return false;
    return session ? session({action, ...payload}) : false;
  }
  function request(capability, action, payload) {
    if (!session || !host.capabilities[capability]) return Promise.resolve(false);
    const requestId = 'n' + (++sequence);
    return new Promise(resolve => {
      const timer = setTimeout(() => { replies.delete(requestId); resolve(false); }, 2000);
      const finish = value => { clearTimeout(timer); replies.delete(requestId); resolve(value); };
      replies.set(requestId, finish);
      if (!session({action, requestId, ...payload})) finish(false);
    });
  }
  function syncSkin() {
    if (available && session) session({action:'skin', skin:document.documentElement.dataset.skin});
  }
  function applyInsets(value) {
    const root = document.documentElement;
    root.dataset.pipiKeyboardOpen = String(value.open === true);
    const ime = Math.max(0, Number(value.ime) || 0);
    root.dataset.pipiImeHeight = String(Math.round(ime));
    root.style.setProperty('--pipi-keyboard-open', value.open ? '1' : '0');
    root.style.setProperty('--pipi-ime-height', ime + 'px');
    for (const side of ['top','right','bottom','left']) root.style.setProperty('--pipi-system-' + side, value[side] + 'px');
    window.dispatchEvent(new Event('pipi:android-insets'));
  }
  function handleBack(value) {
    const handled = window.PipiAndroidPage?.back(value.stage, value.progress, value.edge);
    if (value.stage === 'commit') session({action:'back-result', id:value.id, handled:handled === true});
  }
  const host = {
    version: 1,
    get platform() { return android ? 'android' : 'web'; },
    get capabilities() {
      return Object.freeze({haptics:available?.haptics === true, keyboardInsets:available?.keyboardInsets === true,
        edgeSwipe:verified(), voiceCapture:verified(), audioRoute:available?.audioRoute === true,
        mediaCompress:available?.mediaCompress === true, notifications:verified() && window.__pipiKeepalive === true,
        statusBar:available?.statusBar === true, canBack:available?.canBack === true});
    },
    get recordingLevel() { return recordingLevel; },
    on(type, listener) {
      if (!listeners.has(type)) listeners.set(type, new Set());
      listeners.get(type).add(listener);
      return () => listeners.get(type).delete(listener);
    },
    // Only the existing token-bound session handshake installs this adapter.
    connectAndroidSession(send) {
      if (!verified()) return false;
      session = send;
      session({action:'native-info'});
      emit('ready', {platform:'android'});
      window.dispatchEvent(new CustomEvent('pipi:native-resume'));
      return true;
    },
    disconnectAndroidSession() {
      session = available = null;
      sentStatusBar = sentNavigationBar = sentCanBack = undefined;
      recordingLevel = 0;
      for (const finish of replies.values()) finish(false);
    },
    receiveAndroidEvent(value) {
      if (!session || !verified()) return false;
      if (value.requestId) {
        const finish = replies.get(value.requestId);
        if (!finish) return false;
        finish(value.result === 'ok');
      } else if (value.event === 'host-capabilities') {
        available = value;
        syncSkin();
        emit('capabilities', host.capabilities);
      } else if (value.event === 'resume') window.dispatchEvent(new CustomEvent('pipi:native-resume'));
      else if (value.event === 'network-change') window.dispatchEvent(new CustomEvent('pipi:native-resume', {detail:{reason:'network-change'}}));
      else if (value.event === 'back') { handleBack(value); emit('back', value); }
      else if (value.event === 'insets') applyInsets(value);
      else if (value.event === 'recording-level') recordingLevel = value.level;
      else if (['voice-playback','media-cache','media-compressed'].includes(value.event)) emit(value.event, value);
      else if (value.event === 'recording-interrupted') window.dispatchEvent(new CustomEvent('pipi-recording-interrupted'));
      else return false;
      return true;
    },
    haptic: style => command('haptics', 'haptic', {style}),
    setStatusBar(lightIcons, lightNavigationIcons = false) {
      if (sentStatusBar === lightIcons && sentNavigationBar === lightNavigationIcons) return;
      const bars = lightNavigationIcons ? {lightIcons, lightNavigationIcons} : {lightIcons};
      if (command('statusBar', 'status-bar', bars)) {
        sentStatusBar = lightIcons;
        sentNavigationBar = lightNavigationIcons;
      }
    },
    setCanBack(canBack) {
      if (sentCanBack !== canBack && command('canBack', 'can-back', {canBack})) sentCanBack = canBack;
    },
    setAudioRoute: route => request('audioRoute', 'audioRoute', {route}),
    playVoice: (path,id) => request('audioRoute', 'voice-play', {path,id}),
    pauseVoice: id => request('audioRoute', 'voice-pause', {id}),
    resumeVoice: id => request('audioRoute', 'voice-resume', {id}),
    stopVoice: id => request('audioRoute', 'voice-stop', {id}),
    requestMediaCache: () => command('mediaCompress', 'media-cache-info'),
    clearMediaCache: () => command('mediaCompress', 'media-cache-clear'),
    compressMedia: value => command('mediaCompress', 'mediaCompress', value),
    voiceCapture(action) {
      if (!host.capabilities.voiceCapture) return false;
      if (!['start', 'finish', 'cancel'].includes(action)) throw new TypeError('Unknown voice capture action');
      return window.prompt('pipi-recording:' + token(), action);
    }
  };
  window.PipiNativeHost = Object.freeze(host);
  if (android) window.addEventListener('pipi:skin-change', syncSkin);
})();
