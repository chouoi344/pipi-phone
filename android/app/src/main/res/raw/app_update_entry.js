// SPDX-License-Identifier: AGPL-3.0-only
// Loaded by the Android shell even when the connected server has an older About page.
(() => {
  const initial = document.getElementById('view');
  const shell = initial && initial.parentElement;
  if (!shell || !/\bPipiPhoneUpdater\/3\b/.test(navigator.userAgent) || shell.dataset.pipiUpdateObserver) return;
  shell.dataset.pipiUpdateObserver = '1';
  let view;

  function addEntry() {
    if (view.dataset.route !== 'about' || view.querySelector('[data-android-app-update]')) return;
    const webEntry = view.querySelector('details[data-update-entry]') || view.querySelector('[data-software-update]');
    const anchor = webEntry || view.querySelector('.about-intro') || view.querySelector('.about-logo');
    if (!anchor) return;
    // Keep older servers' own form and its click handlers.
    const webTitle = webEntry && webEntry.querySelector('summary .cell-title, #software-update-title');
    if (webTitle && webTitle.textContent !== '网页程序更新') webTitle.textContent = '网页程序更新';
    const section = document.createElement('section');
    section.className = 'section';
    section.dataset.androidAppUpdate = '';
    section.innerHTML = '<a class="cell plain-cell" href="/__android/update"><span class="cell-body"><span class="cell-title">安卓 App 更新</span></span><span class="icon mask-icon chevron" aria-hidden="true"></span></a>';
    const link = section.firstElementChild;
    link.querySelector('.chevron').style.setProperty('--icon-url', "url('/icons/ui/arrow-outlined.svg?v=0.16.0')");
    const group = view.querySelector('.about-updates');
    if (!webEntry && group) group.prepend(section);
    else anchor.after(section);
  }

  // Navigation swaps the active #view. Only watch direct children, not
  // every message or input mutation inside the WebView.
  const pageObserver = new MutationObserver(addEntry);
  function followPage() {
    const current = document.getElementById('view');
    if (!current || current === view) return;
    pageObserver.disconnect();
    view = current;
    pageObserver.observe(view, {childList: true, attributes: true, attributeFilter: ['data-route']});
    addEntry();
  }
  followPage();
  new MutationObserver(followPage).observe(shell, {childList: true});
})();
