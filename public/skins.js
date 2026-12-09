(() => {
  'use strict';

  // Add installed skins here. Scope their styles to html[data-skin] and
  // their picker samples to [data-preview-skin] so all samples can coexist.
  const installed = [
    { id: 'classic', name: '微信经典版' },
    { id: 'waterdrop', name: '原图纯净水滴', wallpaper: '晴空樱花' }
  ];
  const key = 'pipi.appearance.skin';
  const root = document.documentElement;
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
    if (id === 'waterdrop' && !cached && configured && !appearance?.waterdropActivated) id = 'classic';
    const next = installed.find(skin => skin.id === id) || installed[0];
    const changed = root.dataset.skin !== next.id;
    active = next;
    root.dataset.skin = next.id;
    const isWaterdrop = next.id === 'waterdrop';
    if (root.style) root.style.backgroundColor = isWaterdrop ? '#eef0f6' : '#ededed';
    const themeMeta = typeof document.querySelector === 'function' ? document.querySelector('meta[name="theme-color"]') : null;
    if (themeMeta) themeMeta.content = isWaterdrop ? '#e1e6f4' : '#ededed';
    for (const name of document.querySelectorAll('[data-skin-wallpaper-name]')) {
      name.textContent = active.wallpaper || '经典浅灰';
    }
    for (const radio of document.querySelectorAll('#view input[name="appearance-skin"]')) {
      radio.checked = radio.value === root.dataset.skin;
    }
    if (changed) window.dispatchEvent(new Event('pipi:skin-change'));
  }

  function restore() {
    try {
      apply(localStorage.getItem(key));
    } catch (error) {
      if (error.name !== 'SecurityError') throw error;
      apply('classic');
    }
  }

  function configure(next) {
    const first = !configured;
    const activationChanged = Boolean(appearance?.waterdropActivated) !== Boolean(next?.waterdropActivated);
    const preferred = selectedId || cachedVisual?.id;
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
    if(configured||selectedId||!value||!installed.some(skin=>skin.id===value.id)||value.id==='waterdrop'&&value.waterdropActivated!==true)return;
    cachedVisual={id:value.id,waterdropActivated:value.waterdropActivated===true};
    return apply(value.id,true);
  }
  function checkpoint(){return configured&&appearance?{id:root.dataset.skin,waterdropActivated:appearance.waterdropActivated===true}:cachedVisual;}

  function select(id) {
    if (id === 'waterdrop' && !appearance?.waterdropActivated) return;
    selectedId = id;
    apply(id);
    try { localStorage.setItem(key, id); } catch {}
  }

  restore();
  restoreGlass();
  window.addEventListener('storage', event => {
    if (event.key === glassKey || event.key === null) restoreGlass();
    if (event.key === key || event.key === null) { selectedId = ''; restore(); }
  });
  window.PipiSkins = {
    installed, configure, select, restoreCached, checkpoint, glassChoices, selectGlass,
    get glassChoice() { return glassChoice; },
    get appearance() { return appearance; },
    get wallpaperName() { return active.wallpaper || '经典浅灰'; }
  };
})();
