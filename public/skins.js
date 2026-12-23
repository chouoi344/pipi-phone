(() => {
  'use strict';

  // Add installed skins here. Scope their styles to html[data-skin] and
  // their picker samples to [data-preview-skin] so all samples can coexist.
  const installed = [
    { id: 'classic', name: '经典版', subtitle: '默认内置 · 经典浅灰', free: true },
    { id: 'moon', name: '月白', subtitle: '雾橄榄 · 白鸢尾', wallpaper: '雾中舒展', theme: '#cbcbbf' },
    { id: 'waterdrop', name: '纯净水滴', subtitle: '雾玻璃白花 · 液态清透玻璃', wallpaper: '白花水雾', note: '内测股东专属美化，不售卖' }
  ];
  const key = 'pipi.appearance.skin';
  const root = document.documentElement;
  const native = typeof navigator !== 'undefined' && /\bPipiPhoneAndroid\/1(?:\.|\b)/.test(navigator.userAgent);
  let active = installed[0];
  let appearance = null;
  let configured = false;
  let cachedVisual = null;
  let selectedId = '';

  // Full glass is the only mode. The old automatic "lite" choice turned the
  // blur off on every iPhone (Safari always reports 4 cores), which left
  // the 30% white cards see-through. Saved choices from older versions are
  // ignored and cleared.
  const glassChoices = [{value:'full', label:'完整'}];
  const glassKey = 'pipi.appearance.glass';
  let glassChoice = 'full';
  function applyGlass() {
    glassChoice = 'full';
    root.dataset.glass = 'full';
  }
  function restoreGlass() {
    applyGlass();
    // Clearing the obsolete saved choice is best effort only.
    try { localStorage.removeItem(glassKey); } catch {}
  }
  function selectGlass() { restoreGlass(); }

  function apply(id, cached = false) {
    if (id === 'moon' && !cached && configured && !isUnlocked(id)) id = 'classic';
    if (id === 'waterdrop' && !cached && configured && !appearance?.waterdropActivated) id = 'classic';
    const next = installed.find(skin => skin.id === id) || installed[0];
    const changed = root.dataset.skin !== next.id;
    active = next;
    root.dataset.skin = next.id;
    const theme = next.theme || (next.id === 'waterdrop' ? '#a8b8b6' : '#ededed');
    if (root.style) root.style.backgroundColor = theme;
    const themeMeta = typeof document.querySelector === 'function' ? document.querySelector('meta[name="theme-color"]') : null;
    if (themeMeta) themeMeta.content = theme;
    for (const name of document.querySelectorAll('[data-skin-wallpaper-name]')) {
      name.textContent = active.wallpaper || '经典浅灰';
    }
    for (const radio of document.querySelectorAll('#view input[name="appearance-skin"]')) {
      radio.checked = radio.value === root.dataset.skin;
    }
    if (changed) window.dispatchEvent(new Event('pipi:skin-change'));
  }

  function savedPreference() {
    try {
      return localStorage.getItem(key) || '';
    } catch (error) {
      if (error.name !== 'SecurityError') throw error;
      return '';
    }
  }

  function restore() { apply(savedPreference()); }

  function configure(next) {
    const first = !configured;
    const activationChanged = Boolean(appearance?.moonActivated) !== Boolean(next?.moonActivated) || Boolean(appearance?.waterdropActivated) !== Boolean(next?.waterdropActivated);
    const saved = savedPreference();
    const preference = installed.some(skin => skin.id === saved) ? saved : '';
    // Native recovery can have a newer checkpoint than the WebView preference.
    const preferred = selectedId || (native ? cachedVisual?.id || preference : preference || cachedVisual?.id);
    appearance = next;
    cachedVisual = null;
    configured = true;
    if (first || activationChanged) {
      if (preferred) apply(preferred);
      else restore();
    }
    return activationChanged;
  }
  function restoreCached(value) {
    if (configured || selectedId || !value || !installed.some(skin => skin.id === value.id)) return;
    if (value.id === 'moon' && value.moonActivated !== true) return;
    if (value.id === 'waterdrop' && value.waterdropActivated !== true) return;
    cachedVisual={id:value.id,...(value.id==='moon'?{moonActivated:true}:{}),waterdropActivated:value.waterdropActivated===true};
    return apply(value.id,true);
  }
  function checkpoint(){return configured&&appearance?{id:root.dataset.skin,...(root.dataset.skin==='moon'?{moonActivated:appearance.moonActivated===true}:{}),waterdropActivated:appearance.waterdropActivated===true}:cachedVisual;}

  function select(id) {
    if (!isUnlocked(id)) return;
    selectedId = id;
    apply(id);
    try { localStorage.setItem(key, id); } catch {}
    // Android restores the last UI checkpoint before the WebView preference.
    // Applying a skin by button does not fire an input event or leave the page.
    if (root.dataset.skin === id) return window.PipiPageState?.flush?.();
  }

  restore();
  restoreGlass();
  window.addEventListener('storage', event => {
    if (event.key === glassKey || event.key === null) restoreGlass();
    if (event.key === key || event.key === null) { selectedId = ''; restore(); }
  });
  function isUnlocked(id) {
    const item = installed.find(skin => skin.id === id);
    if (!item) return false;
    if (item.free || item.id === 'classic') return true;
    if (item.id === 'moon') return appearance?.moonActivated === true;
    if (item.id === 'waterdrop') return Boolean(appearance?.waterdropActivated);
    return false;
  }

  window.PipiSkins = {
    installed, isUnlocked, configure, select, restoreCached, checkpoint, glassChoices, selectGlass,
    get glassChoice() { return glassChoice; },
    get appearance() { return appearance; },
    get wallpaperName() { return active.wallpaper || '经典浅灰'; }
  };
})();
