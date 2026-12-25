// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
(() => {
  const phases = {
    queued: '已排队，等待服务器处理',
    checking: '正在核对发布版本',
    downloading: '正在下载程序',
    'backing-up': '正在备份资料',
    installing: '正在安装并重启',
    verifying: '正在检查新版是否可用',
    'rolling-back': '正在恢复旧版',
    succeeded: '更新完成',
    'rolled-back': '更新失败，已恢复旧版',
    failed: '这次更新未完成'
  };
  const terminal = new Set(['succeeded', 'rolled-back', 'failed']);
  // The 0.1.2 shell owns the whole update panel. Newer shells own only the APK action.
  const legacyUnifiedUpdater = /\bPipiPhoneUpdater\/2\b/.test(navigator.userAgent);
  let recentCheck = null;
  let verification = null;
  let checkedAt = 0;
  const isActive = job => job?.phase && !terminal.has(job.phase);
  const api = (...args) => window.Pipi.api(...args);

  async function check(force = false) {
    if (!force && recentCheck && Date.now() - checkedAt < 30000) return recentCheck;
    recentCheck = await api('/api/updates/check' + (force ? '?refresh=1' : ''));
    checkedAt = Date.now();
    return recentCheck;
  }

  function bindSettings(container) {
    if (window.Pipi.isLocalMode?.()||legacyUnifiedUpdater) return;
    const row = container.querySelector('[data-action="about"]');
    if (!row) return;
    check().then(result => {
      if (!row.isConnected) return;
      const label = isActive(result.job) ? '更新中' : result.state === 'available' ? '有新版本' : '';
      if (!label) return;
      const value = document.createElement('span');
      value.className = 'cell-value update-badge';
      value.textContent = label;
      row.querySelector('.cell-body').after(value);
    }).catch(() => {});
  }

  function markup() {
    if (legacyUnifiedUpdater || window.Pipi.isLocalMode?.()) return '';
    const expanded = document.querySelector('#view details[data-update-entry][open]');
    return `<details class="section" data-update-entry${expanded ? ' open' : ''}>
      <summary class="cell plain-cell"><span class="cell-body"><span class="cell-title">网页程序更新</span></span>${window.Pipi.icons.chevron}</summary>
      <div class="software-update" data-software-update>
      <p class="software-update-status" role="status">正在检查更新…</p>
      <p class="software-update-detail" hidden></p>
      <div class="software-update-download" hidden>
        <progress aria-label="程序下载进度"></progress>
        <span></span>
      </div>
      <pre class="software-update-notes" aria-label="更新说明" tabindex="0" hidden></pre>
      <div class="software-update-actions">
        <button class="secondary-btn" type="button" data-update-check>检查更新</button>
        <button class="primary-btn" type="button" data-update-install hidden>立即更新</button>
        <button class="secondary-btn" type="button" data-update-reload hidden>刷新页面</button>
      </div>
      </div>
    </details>`;
  }

  function bindAbout(container) {
    const panel = container.querySelector('[data-software-update]');
    if (!panel) return;
    if(window.Pipi.isLocalMode?.()){
      const summary=panel.closest('details')?.querySelector('summary');
      summary?.addEventListener('click',event=>window.Pipi.blockServerOnly(event));
      return;
    }
    const status = panel.querySelector('.software-update-status');
    const detail = panel.querySelector('.software-update-detail');
    const download = panel.querySelector('.software-update-download');
    const progress = download.querySelector('progress');
    const progressText = download.querySelector('span');
    const notes = panel.querySelector('.software-update-notes');
    const checkButton = panel.querySelector('[data-update-check]');
    const installButton = panel.querySelector('[data-update-install]');
    const reloadButton = panel.querySelector('[data-update-reload]');
    let data;
    let timer;

    function render(result) {
      if (!panel.isConnected) return;
      data = result;
      const job = result.job;
      const active = isActive(job);
      const latest = result.state === 'available' ? result.release : null;
      const checkFailed = result.state === 'offline' || result.state === 'disabled';
      const showJob = active || !checkFailed && job && terminal.has(job.phase) && (!latest || latest.version === job.version);
      const line = showJob ? phases[job.phase] : latest ? '发现新版本 v' + latest.version :
        result.state === 'disabled' ? '未配置版本发布来源' :
        result.state === 'offline' ? '暂时无法检查更新' :
        result.release ? '当前已是最新版本' : '暂无正式发布版本';
      status.textContent = line;
      const workVersion = showJob && job?.version && job.phase !== 'succeeded' ? '目标版本 v' + job.version : '';
      detail.textContent = [workVersion, showJob && job.message, result.reason].filter(Boolean).join(' · ');
      detail.hidden = !detail.textContent;
      download.hidden = job?.phase !== 'downloading';
      if (!download.hidden) {
        const measured = job.downloadProgress;
        const labels = [];
        if (measured?.totalLayers) {
          labels.push('已完成 ' + measured.completedLayers + ' / ' + measured.totalLayers + ' 层');
          progress.max = measured.totalLayers;
          progress.value = measured.completedLayers;
        } else {
          if (measured?.completedLayers !== undefined) labels.push('已完成 ' + measured.completedLayers + ' 层');
          if (measured?.layerTotalBytes) {
            progress.max = measured.layerTotalBytes;
            progress.value = measured.layerBytes;
          } else {
            progress.removeAttribute('value');
          }
        }
        if (measured?.layerTotalBytes) {
          const mb = bytes => (bytes / 1000000).toLocaleString('zh-CN', {maximumFractionDigits: 1});
          labels.push('当前层 ' + mb(measured.layerBytes) + ' / ' + mb(measured.layerTotalBytes) + ' MB');
        }
        const label = labels.join(' · ');
        progressText.textContent = label;
        progress.setAttribute('aria-label', measured?.layerTotalBytes && !measured.totalLayers ? '当前层下载进度' : '程序下载进度');
        if (label) progress.setAttribute('aria-valuetext', label);
        else progress.removeAttribute('aria-valuetext');
      }
      notes.textContent = latest ? 'v' + latest.version + (latest.notes ? '\n' + latest.notes : '') : '';
      notes.hidden = !notes.textContent;
      const versionDisplay = container.querySelector('.about-logo p');
      if (versionDisplay && result.currentVersion) versionDisplay.textContent = 'v' + result.currentVersion;
      checkButton.disabled = Boolean(active);
      installButton.hidden = !latest || !result.canUpdate || Boolean(active);
      reloadButton.hidden = !showJob || job.phase !== 'succeeded' && job.phase !== 'rolled-back';
      clearTimeout(timer);
      if (active) timer = setTimeout(poll, 2000);
    }

    function verifySubmission() {
      if (!panel.isConnected || !verification) return;
      clearTimeout(timer);
      checkButton.disabled = true;
      installButton.hidden = reloadButton.hidden = detail.hidden = download.hidden = true;
      status.textContent = '正在核实更新任务…';
      void poll();
    }

    function retryVerification() {
      if (Date.now() < verification.until && --verification.attempts > 0) {
        timer = setTimeout(poll, 2000);
        return;
      }
      verification = null;
      status.textContent = '未确认更新任务，请重新检查更新';
      checkButton.disabled = false;
    }

    async function poll() {
      if (!panel.isConnected) return;
      const pending = verification;
      try {
        const next = await api('/api/updates/status');
        if (!panel.isConnected || pending !== verification) return;
        if (pending) {
          // Status may still show the previous attempt, even for this version.
          if (next.job?.version !== pending.version || next.job.id === pending.previousId) return retryVerification();
          data = pending.selection;
          verification = null;
        }
        const result = {...data, ...next, state: next.job?.phase === 'succeeded' ? 'ok' : data?.state};
        if (next.job?.phase === 'succeeded') result.release = {version: next.currentVersion};
        recentCheck = result;
        checkedAt = Date.now();
        render(result);
        // Trigger only on the live completion transition. Reopening a page
        // with an old successful job must never start a refresh loop.
        if (next.job?.phase === 'succeeded' && next.currentVersion && next.job.version === next.currentVersion)
          void window.Pipi.reloadAfterUpdate?.(panel).catch(() => { reloadButton.hidden = false; });
      } catch (error) {
        if (!panel.isConnected || pending !== verification) return;
        download.hidden = true;
        detail.hidden = true;
        if (error.status === 401) {
          verification = null;
          status.textContent = '请重新登录后查看更新进度';
          return;
        }
        if (pending) return retryVerification();
        status.textContent = '等待屁屁机重新连接…';
        timer = setTimeout(poll, 2000);
      }
    }

    async function refresh(force) {
      if (verification) return verifySubmission();
      checkButton.disabled = true;
      status.textContent = '正在检查更新…';
      try {
        render(await check(force));
      } catch (error) {
        if (!panel.isConnected) return;
        status.textContent = error.message;
        checkButton.disabled = false;
      }
    }

    checkButton.onclick = () => refresh(true);
    reloadButton.onclick = () => window.location.reload();
    installButton.onclick = () => {
      const version = data?.release?.version;
      if (!version || !data.canUpdate) return;
      window.Pipi.confirmDialog('更新到 v' + version + '？',
        '服务器会先备份数据，再安装并重启屁屁机。更新期间服务会暂时中断，请先保存手上的内容。',
        async () => {
          const started = Date.now();
          let queued;
          try {
            queued = await api('/api/updates/install', {version});
          } catch (error) {
            const lostReply = !error.code && ([502,503,504].includes(error.status) || error.status >= 200 && error.status < 300);
            if (error.stale || !lostReply && !['NETWORK_TIMEOUT','NETWORK_ERROR'].includes(error.code)) throw error;
            recentCheck = null;
            verification = {version, previousId:data.job?.id, selection:data,
              until:Math.max(started+42000, Date.now()+10000), attempts:22};
            verifySubmission();
            return;
          }
          recentCheck = queued;
          checkedAt = Date.now();
          render(queued);
        }, '立即更新', {destructive:false,refreshAfter:false});
    };
    const entry = panel.closest('details');
    entry.ontoggle = () => { if (entry.open) void refresh(false); };
    if (entry.open) void refresh(false);
  }

  window.PipiUpdates = {markup, bindAbout, bindSettings};
})();
