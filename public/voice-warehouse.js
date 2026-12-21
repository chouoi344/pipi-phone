// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
(function () {
  var P = function () { return window.Pipi; };
  var state = function () { return P().getState(); };
  var esc = function (value) { return P().esc(value); };

  var playSvg = '<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M8 5.5v13l11-6.5-11-6.5Z"/></svg>';
  var stopSvg = '<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><rect x="6.5" y="6.5" width="11" height="11" rx="2"/></svg>';
  var loadingSvg = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="M12 3a9 9 0 0 1 9 9"/></svg>';
  var starSvg = function (filled) {
    return '<svg viewBox="0 0 24 24" fill="' + (filled ? 'currentColor' : 'none') + '" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round" aria-hidden="true"><path d="m12 3.4 2.65 5.37 5.93.86-4.29 4.18 1.01 5.91L12 16.93 6.7 19.72l1.01-5.91-4.29-4.18 5.93-.86L12 3.4Z"/></svg>';
  };
  var trashSvg = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 7h16M9.5 7V4.8a1 1 0 0 1 1-1h3a1 1 0 0 1 1 1V7M7 7l.8 12.2a1.5 1.5 0 0 0 1.5 1.4h5.4a1.5 1.5 0 0 0 1.5-1.4L17 7"/></svg>';

  function emptyData() {
    return {
      loaded: false,
      loading: false,
      error: '',
      voices: [],
      ttsSources: [],
      activeTts: { modelId: '', sourceId: '', sourceName: '', modelName: '', ready: false }
    };
  }

  var data = emptyData();
  var activeTab = 'all';
  var activeSourceId = '';
  var search = '';
  var loadToken = 0;
  var playToken = 0;
  var playing = { id: '', status: 'idle', progress: 0, audio: null };
  var busyIds = Object.create(null);

  function stopAudio() {
    playToken += 1;
    if (playing.audio) {
      try {
        playing.audio.pause();
        playing.audio.src = '';
      } catch (e) {}
    }
    playing = { id: '', status: 'idle', progress: 0, audio: null };
  }

  function syncStateWarehouse(voices) {
    var st = state();
    if (!st || !Array.isArray(voices)) return;
    st.voiceWarehouse = voices.map(function (v) {
      return {
        id: v.id,
        sourceId: v.sourceId,
        sourceName: v.sourceName,
        voiceId: v.voiceId,
        name: v.name,
        favorite: Boolean(v.favorite),
        createdAt: v.createdAt,
        updatedAt: v.updatedAt
      };
    });
  }

  function isOnRoute() {
    var view = document.querySelector('#view');
    return Boolean(view && view.dataset && view.dataset.route === 'voice-warehouse');
  }

  function channelOptions() {
    var list = [];
    var seen = Object.create(null);
    var i, item;
    for (i = 0; i < data.ttsSources.length; i += 1) {
      item = data.ttsSources[i];
      if (!item || !item.id || seen[item.id]) continue;
      seen[item.id] = true;
      list.push({ id: item.id, name: item.name || item.id });
    }
    for (i = 0; i < data.voices.length; i += 1) {
      item = data.voices[i];
      if (!item || !item.sourceId || seen[item.sourceId]) continue;
      seen[item.sourceId] = true;
      list.push({ id: item.sourceId, name: item.sourceName || item.sourceId });
    }
    return list;
  }

  function boundLabel(names) {
    if (!Array.isArray(names) || !names.length) return '';
    if (names.length === 1) return names[0] + '使用中';
    return names[0] + '等' + names.length + '人使用';
  }

  function renderPillsHtml() {
    var channels = channelOptions();
    if (!channels.length) return '';
    if (activeSourceId && !channels.some(function (c) { return c.id === activeSourceId; })) {
      activeSourceId = '';
    }
    var html = '<button type="button" class="vw-pill' + (!activeSourceId ? ' is-active' : '') + '" data-vw-source="">全部渠道</button>';
    for (var i = 0; i < channels.length; i += 1) {
      var ch = channels[i];
      html += '<button type="button" class="vw-pill' + (activeSourceId === ch.id ? ' is-active' : '') + '" data-vw-source="' + esc(ch.id) + '">' + esc(ch.name) + '</button>';
    }
    return html;
  }

  function renderListBodyHtml() {
    if (data.loading && !data.loaded) {
      return '<div class="vw-card"><div class="vw-empty-card"><p role="status">正在加载音色仓库…</p></div></div>';
    }
    if (data.error && !data.loaded) {
      return '<div class="vw-card"><div class="vw-empty-card"><h3>加载失败</h3><p>' + esc(data.error) + '</p><div class="vw-empty-actions"><button type="button" class="primary-btn" data-vw-action="retry">重新加载</button></div></div></div>';
    }
    if (!data.voices.length) {
      return '<div class="vw-card"><div class="vw-empty-card"><h3>还没有保存音色</h3><p>去对应语音平台挑好声音，点右上角「+ 添加」填入音色 ID 即可</p><div class="vw-empty-actions"><button type="button" class="primary-btn" data-vw-action="open-add">添加音色</button></div></div></div>';
    }
    var term = search.trim().toLowerCase();
    var filtered = data.voices.filter(function (v) {
      if (activeTab === 'fav' && !v.favorite) return false;
      if (activeSourceId && v.sourceId !== activeSourceId) return false;
      if (term) {
        var hay = [v.name, v.sourceName, v.voiceId].join('\n').toLowerCase();
        if (hay.indexOf(term) < 0) return false;
      }
      return true;
    });
    if (!filtered.length) {
      return '<div class="vw-card"><div class="vw-empty-card"><h3>没有匹配的音色</h3><p>试试更换关键词、取消收藏筛选或切换渠道</p></div></div>';
    }
    var groupOrder = [];
    var groups = Object.create(null);
    var i, v, gKey;
    var activeId = data.activeTts && data.activeTts.sourceId ? data.activeTts.sourceId : '';
    var sourceRank = Object.create(null);
    for (i = 0; i < data.ttsSources.length; i += 1) {
      if (data.ttsSources[i] && data.ttsSources[i].id) {
        sourceRank[data.ttsSources[i].id] = i + 1;
      }
    }
    for (i = 0; i < filtered.length; i += 1) {
      v = filtered[i];
      gKey = v.sourceId || v.sourceName || 'other';
      if (!groups[gKey]) {
        groups[gKey] = {
          id: gKey,
          name: v.sourceName || v.sourceId || '未命名渠道',
          items: []
        };
        groupOrder.push(gKey);
      }
      groups[gKey].items.push(v);
    }
    groupOrder.sort(function (a, b) {
      if (a === activeId && b !== activeId) return -1;
      if (b === activeId && a !== activeId) return 1;
      var ra = sourceRank[a] || 9999;
      var rb = sourceRank[b] || 9999;
      return ra - rb;
    });
    var out = '';
    for (i = 0; i < groupOrder.length; i += 1) {
      var group = groups[groupOrder[i]];
      out += '<div class="vw-group">';
      out += '<div class="vw-group-label"><span>' + esc(group.name) + ' · ' + group.items.length + '</span></div>';
      out += '<section class="vw-card">';
      for (var j = 0; j < group.items.length; j += 1) {
        v = group.items[j];
        var isCurrent = playing.id === v.id;
        var isLoading = isCurrent && playing.status === 'loading';
        var isPlaying = isCurrent && playing.status === 'playing';
        var usedText = boundLabel(v.boundPersonaNames);
        var playBtnClass = 'vw-icon-btn ' + (isPlaying ? 'is-playing' : 'is-play') + (isLoading ? ' is-loading' : '');
        var playIcon = isLoading ? loadingSvg : (isPlaying ? stopSvg : playSvg);
        var playAria = (isPlaying || isLoading ? '停止试听 ' : '试听 ') + v.name;
        out += '<div class="vw-row' + (isPlaying ? ' is-playing' : '') + '" data-vid="' + esc(v.id) + '">';
        out += '<div class="vw-row-top">';
        out += '<button type="button" class="vw-row-main" data-vw-action="edit" data-id="' + esc(v.id) + '">';
        out += '<div class="vw-row-title-line"><span class="vw-row-name">' + esc(v.name) + '</span>';
        if (v.sourceExists === false) out += '<span class="vw-badge is-muted">渠道已删</span>';
        if (usedText) out += '<span class="vw-badge">' + esc(usedText) + '</span>';
        out += '</div>';
        out += '<div class="vw-row-sub">ID：' + esc(v.voiceId) + '</div>';
        out += '</button>';
        out += '<div class="vw-row-actions">';
        out += '<button type="button" class="' + playBtnClass + '" data-vw-action="preview" data-id="' + esc(v.id) + '" aria-label="' + esc(playAria) + '">' + playIcon + '</button>';
        out += '<button type="button" class="vw-icon-btn' + (v.favorite ? ' is-faved' : '') + '" data-vw-action="favorite" data-id="' + esc(v.id) + '" aria-label="' + esc((v.favorite ? '取消收藏 ' : '收藏 ') + v.name) + '" aria-pressed="' + (v.favorite ? 'true' : 'false') + '"' + (busyIds[v.id] ? ' disabled' : '') + '>' + starSvg(v.favorite) + '</button>';
        out += '<button type="button" class="vw-icon-btn is-del" data-vw-action="delete" data-id="' + esc(v.id) + '" aria-label="' + esc('删除 ' + v.name) + '"' + (busyIds[v.id] ? ' disabled' : '') + '>' + trashSvg + '</button>';
        out += '</div></div>';
        out += '<div class="vw-progress-row"><span class="vw-progress-text">试听：“你好，很高兴认识你。”</span><div class="vw-progress-track"><div class="vw-progress-fill" style="width:' + (isPlaying ? playing.progress : 0) + '%"></div></div></div>';
        out += '</div>';
      }
      out += '</section></div>';
    }
    return out;
  }

  function render(name) {
    if (name !== 'voice-warehouse') return null;
    var favCount = data.voices.filter(function (v) { return v.favorite; }).length;
    var pillsHtml = renderPillsHtml();
    return '<header class="topbar">'
      + '<div class="header-leading"><button class="back-btn" data-action="back" aria-label="返回">' + P().icons.back + '</button></div>'
      + '<h2 class="title-centered">音色仓库</h2>'
      + '<div class="header-actions"><button type="button" class="rp-save vw-add-btn" data-vw-action="open-add">+ 添加</button></div>'
      + '</header>'
      + '<div class="content page-content pt-config-content vw-content">'
      + '<div class="rp-segment vw-segment" role="tablist" aria-label="音色筛选">'
      + '<button type="button" role="tab" data-vw-tab="all" aria-selected="' + (activeTab === 'all' ? 'true' : 'false') + '">全部 (' + data.voices.length + ')</button>'
      + '<button type="button" role="tab" data-vw-tab="fav" aria-selected="' + (activeTab === 'fav' ? 'true' : 'false') + '">收藏 (' + favCount + ')</button>'
      + '</div>'
      + '<div class="vw-search-row"><input type="search" id="vw-search" class="vw-search-input" aria-label="搜索音色" placeholder="搜索音色名、渠道或 ID" value="' + esc(search) + '"></div>'
      + '<div class="vw-filter-pills" id="vw-pills"' + (pillsHtml ? '' : ' hidden') + '>' + pillsHtml + '</div>'
      + '<div class="vw-groups" id="vw-groups">' + renderListBodyHtml() + '</div>'
      + '</div>';
  }

  function updateViewParts() {
    if (!isOnRoute()) return;
    var view = document.querySelector('#view');
    var allBtn = view.querySelector('[data-vw-tab="all"]');
    var favBtn = view.querySelector('[data-vw-tab="fav"]');
    var favCount = data.voices.filter(function (v) { return v.favorite; }).length;
    if (allBtn) {
      allBtn.textContent = '全部 (' + data.voices.length + ')';
      allBtn.setAttribute('aria-selected', activeTab === 'all' ? 'true' : 'false');
    }
    if (favBtn) {
      favBtn.textContent = '收藏 (' + favCount + ')';
      favBtn.setAttribute('aria-selected', activeTab === 'fav' ? 'true' : 'false');
    }
    var pills = view.querySelector('#vw-pills');
    if (pills) {
      var pillsHtml = renderPillsHtml();
      pills.innerHTML = pillsHtml;
      pills.hidden = !pillsHtml;
      wirePills(pills);
    }
    var groups = view.querySelector('#vw-groups');
    if (groups) {
      groups.innerHTML = renderListBodyHtml();
      wireList(groups);
    }
  }

  async function loadWarehouse(silent) {
    var token = ++loadToken;
    if (!silent) {
      data.loading = true;
      data.error = '';
      if (!data.loaded) updateViewParts();
    }
    try {
      var res = await P().api('/api/engine/voice-warehouse');
      if (token !== loadToken) return;
      data.loaded = true;
      data.loading = false;
      data.error = '';
      data.voices = Array.isArray(res && res.voices) ? res.voices : [];
      data.ttsSources = Array.isArray(res && res.ttsSources) ? res.ttsSources : [];
      data.activeTts = (res && res.activeTts) || { modelId: '', sourceId: '', sourceName: '', modelName: '', ready: false };
      syncStateWarehouse(data.voices);
      updateViewParts();
    } catch (err) {
      if (token !== loadToken) return;
      data.loading = false;
      data.error = (err && err.message) || '读取音色仓库失败';
      updateViewParts();
      if (silent) P().toast(data.error, true);
    }
  }

  async function togglePreview(id) {
    if (playing.id === id && playing.status !== 'idle') {
      stopAudio();
      updateViewParts();
      return;
    }
    stopAudio();
    var token = ++playToken;
    playing = { id: id, status: 'loading', progress: 0, audio: null };
    updateViewParts();
    try {
      var res = await P().api('/api/engine/voices', { preview: true, warehouseVoiceId: id }, 'POST');
      if (token !== playToken || !isOnRoute()) return;
      var src = res && res.audio;
      if (!src) throw new Error('未返回试听音频');
      var audio = new Audio(src);
      playing = { id: id, status: 'playing', progress: 12, audio: audio };
      updateViewParts();
      audio.addEventListener('timeupdate', function () {
        if (token !== playToken) return;
        var pct = audio.duration && isFinite(audio.duration) && audio.duration > 0
          ? Math.max(10, Math.min(100, Math.round((audio.currentTime / audio.duration) * 100)))
          : 55;
        playing.progress = pct;
        var fill = document.querySelector('#view .vw-row[data-vid="' + id + '"] .vw-progress-fill');
        if (fill) fill.style.width = pct + '%';
      });
      audio.addEventListener('ended', function () {
        if (token !== playToken) return;
        playing = { id: '', status: 'idle', progress: 0, audio: null };
        updateViewParts();
      });
      audio.addEventListener('error', function () {
        if (token !== playToken) return;
        playing = { id: '', status: 'idle', progress: 0, audio: null };
        updateViewParts();
        P().toast('试听音频播放失败', true);
      });
      var playPromise = audio.play();
      if (playPromise && typeof playPromise.catch === 'function') {
        playPromise.catch(function () {
          if (token !== playToken) return;
          playing = { id: '', status: 'idle', progress: 0, audio: null };
          updateViewParts();
          P().toast('浏览器未能播放音频，请再点一次试听', true);
        });
      }
    } catch (err) {
      if (token !== playToken) return;
      playing = { id: '', status: 'idle', progress: 0, audio: null };
      updateViewParts();
      P().toast((err && err.message) || '试听失败', true);
    }
  }

  async function toggleFavorite(id) {
    if (busyIds[id]) return;
    var item = data.voices.find(function (v) { return v.id === id; });
    if (!item) return;
    busyIds[id] = true;
    updateViewParts();
    try {
      var nextFav = !item.favorite;
      var res = await P().api('/api/engine/voice-warehouse/' + encodeURIComponent(id), { favorite: nextFav }, 'PATCH');
      if (Array.isArray(res && res.voices)) {
        data.voices = res.voices;
        syncStateWarehouse(data.voices);
      }
      P().toast(nextFav ? '已收藏「' + item.name + '」' : '已取消收藏');
    } catch (err) {
      if (err && err.status === 404) await loadWarehouse(true);
      P().toast((err && err.message) || '操作失败', true);
    } finally {
      delete busyIds[id];
      updateViewParts();
    }
  }

  function confirmDelete(id) {
    var item = data.voices.find(function (v) { return v.id === id; });
    if (!item || busyIds[id]) return;
    P().confirmDialog(
      '删除音色「' + item.name + '」？',
      '仅从音色仓库移除，已绑定人设和好友的当前设定不会受影响。',
      async function () {
        busyIds[id] = true;
        try {
          if (playing.id === id) stopAudio();
          var res = await P().api('/api/engine/voice-warehouse/' + encodeURIComponent(id), undefined, 'DELETE');
          if (Array.isArray(res && res.voices)) {
            data.voices = res.voices;
            syncStateWarehouse(data.voices);
          }
          P().toast('已删除「' + item.name + '」');
        } catch (err) {
          if (err && err.status === 404) await loadWarehouse(true);
          throw err;
        } finally {
          delete busyIds[id];
          updateViewParts();
        }
      },
      '删除',
      { destructive: true, refreshAfter: false }
    );
  }

  function openAddSheet() {
    stopAudio();
    var sources = data.ttsSources || [];
    var sheetAudio = null;
    var sheetPlayToken = 0;
    function stopSheetAudio() {
      sheetPlayToken += 1;
      if (sheetAudio) {
        try {
          sheetAudio.pause();
          sheetAudio.src = '';
        } catch (e) {}
        sheetAudio = null;
      }
    }

    if (!sources.length) {
      var emptyHtml = '<div class="vw-sheet-card vw-sheet-empty">'
        + '<h4>还没有发语音渠道</h4>'
        + '<p>请先在「发现 → 模型仓库 → 发语音」添加发语音渠道并启用至少一个语音模型，再回来添加音色。</p>'
        + '<button type="button" class="vw-btn-primary" style="width:100%" data-vw-go-providers>去模型仓库配置</button>'
        + '</div>';
      P().openModal('添加音色', emptyHtml, undefined, null, stopSheetAudio, 'cancel');
      var emptySheet = document.querySelector('#overlay > .page-editor');
      if (emptySheet) emptySheet.classList.add('model-sheet', 'repo-sheet', 'vw-sheet');
      var goBtn = emptySheet && emptySheet.querySelector('[data-vw-go-providers]');
      if (goBtn) {
        goBtn.onclick = function () {
          P().closeModal(false);
          if (window.PipiModels && window.PipiModels.openProviders) {
            window.PipiModels.openProviders('tts');
          } else {
            P().showView('providers');
          }
        };
      }
      return;
    }

    var defaultSourceId = sources[0].id;
    if (data.activeTts && data.activeTts.sourceId && sources.some(function (s) { return s.id === data.activeTts.sourceId; })) {
      defaultSourceId = data.activeTts.sourceId;
    }
    var selectedSourceId = defaultSourceId;

    var pillsMarkup = sources.map(function (s) {
      return '<button type="button" class="vw-pill' + (s.id === selectedSourceId ? ' is-active' : '') + '" data-vw-add-source="' + esc(s.id) + '">' + esc(s.name || s.id) + '</button>';
    }).join('');

    var html = '<div class="vw-sheet-card">'
      + '<div class="vw-field-group"><span class="vw-field-label">1. 所属发语音渠道</span><div class="vw-filter-pills" id="vw-add-sources">' + pillsMarkup + '</div></div>'
      + '<div class="vw-field-group"><label for="vw-add-voice-id">2. 音色 ID（必填）</label><input id="vw-add-voice-id" name="voiceId" class="vw-inline-input" type="text" maxlength="200" autocomplete="off" placeholder="粘贴你在语音平台复制的音色 ID" required></div>'
      + '<div class="vw-field-group"><label for="vw-add-voice-name">3. 备注名称（选填）</label><input id="vw-add-voice-name" name="name" class="vw-inline-input" type="text" maxlength="80" autocomplete="off" placeholder="如：温柔少女（留空则显示音色 ID）"></div>'
      + '<div class="vw-sheet-error" id="vw-add-error" role="alert"></div>'
      + '<div class="vw-sheet-actions">'
      + '<button type="button" class="vw-btn-secondary" data-vw-add-preview>试听确认</button>'
      + '<button type="button" class="vw-btn-primary" data-vw-add-save>存入音色仓库</button>'
      + '</div>'
      + '</div>'
      + '<p class="vw-sheet-tip">去对应语音平台挑好喜欢的声音，复制音色 ID 粘贴到上面即可；可先点「试听确认」，再存进仓库。</p>';

    P().openModal('添加音色', html, undefined, null, stopSheetAudio, 'cancel');
    var root = document.querySelector('#overlay > .page-editor');
    if (!root) return;
    root.classList.add('model-sheet', 'repo-sheet', 'vw-sheet');

    var idInput = root.querySelector('#vw-add-voice-id');
    var nameInput = root.querySelector('#vw-add-voice-name');
    var errorEl = root.querySelector('#vw-add-error');
    var previewBtn = root.querySelector('[data-vw-add-preview]');
    var saveBtn = root.querySelector('[data-vw-add-save]');
    var submitting = false;
    var previewState = 'idle';

    function setError(msg) {
      if (errorEl) errorEl.textContent = msg || '';
    }

    function setPreviewState(next) {
      previewState = next;
      if (!previewBtn) return;
      previewBtn.textContent = next === 'loading' ? '合成中…' : (next === 'playing' ? '停止试听' : '试听确认');
    }

    root.querySelectorAll('[data-vw-add-source]').forEach(function (btn) {
      btn.onclick = function () {
        selectedSourceId = btn.dataset.vwAddSource;
        root.querySelectorAll('[data-vw-add-source]').forEach(function (other) {
          other.classList.toggle('is-active', other.dataset.vwAddSource === selectedSourceId);
        });
        setError('');
      };
    });

    previewBtn.onclick = async function () {
      if (previewState !== 'idle') {
        stopSheetAudio();
        setPreviewState('idle');
        return;
      }
      var voiceId = idInput.value.trim();
      if (!voiceId) {
        setError('请先填写音色 ID');
        idInput.focus();
        return;
      }
      setError('');
      stopSheetAudio();
      var token = ++sheetPlayToken;
      setPreviewState('loading');
      try {
        var res = await P().api('/api/engine/voices', {
          preview: true,
          sourceId: selectedSourceId,
          voiceId: voiceId
        }, 'POST');
        if (token !== sheetPlayToken || !root.isConnected) return;
        var src = res && res.audio;
        if (!src) throw new Error('未返回试听音频');
        var audio = new Audio(src);
        sheetAudio = audio;
        setPreviewState('playing');
        audio.addEventListener('ended', function () {
          if (token !== sheetPlayToken) return;
          sheetAudio = null;
          setPreviewState('idle');
        });
        audio.addEventListener('error', function () {
          if (token !== sheetPlayToken) return;
          sheetAudio = null;
          setPreviewState('idle');
          setError('试听音频播放失败');
        });
        var playPromise = audio.play();
        if (playPromise && typeof playPromise.catch === 'function') {
          playPromise.catch(function () {
            if (token !== sheetPlayToken) return;
            sheetAudio = null;
            setPreviewState('idle');
            setError('浏览器未能播放音频，请再点一次试听');
          });
        }
      } catch (err) {
        if (token !== sheetPlayToken || !root.isConnected) return;
        setPreviewState('idle');
        setError((err && err.message) || '试听失败');
      }
    };

    saveBtn.onclick = async function () {
      if (submitting) return;
      var voiceId = idInput.value.trim();
      var name = nameInput.value.trim();
      if (!voiceId) {
        setError('音色 ID 不能为空');
        idInput.focus();
        return;
      }
      if (voiceId.length > 200) {
        setError('音色 ID 不能超过 200 个字符');
        return;
      }
      if (name.length > 80) {
        setError('音色备注不能超过 80 个字符');
        return;
      }
      setError('');
      submitting = true;
      saveBtn.disabled = true;
      saveBtn.textContent = '保存中…';
      try {
        var res = await P().api('/api/engine/voice-warehouse', {
          sourceId: selectedSourceId,
          voiceId: voiceId,
          name: name
        }, 'POST');
        stopSheetAudio();
        if (Array.isArray(res && res.voices)) {
          data.voices = res.voices;
          syncStateWarehouse(data.voices);
        }
        if (root.isConnected) P().closeModal(false);
        updateViewParts();
        P().toast('已存入音色仓库', false, 'success');
      } catch (err) {
        if (root.isConnected) setError((err && err.message) || '保存失败');
        else P().toast((err && err.message) || '保存失败', true);
      } finally {
        submitting = false;
        if (saveBtn.isConnected) {
          saveBtn.disabled = false;
          saveBtn.textContent = '存入音色仓库';
        }
      }
    };
  }

  function openEditSheet(id) {
    var item = data.voices.find(function (v) { return v.id === id; });
    if (!item) return;
    stopAudio();
    var selectedSourceId = item.sourceId;
    var sources = (data.ttsSources || []).slice();
    var hasCurrent = sources.some(function (s) { return s.id === item.sourceId; });
    if (!hasCurrent) {
      sources.unshift({ id: item.sourceId, name: (item.sourceName || item.sourceId) + '（已删）', orphan: true });
    }
    var pillsMarkup = sources.map(function (s) {
      return '<button type="button" class="vw-pill' + (s.id === selectedSourceId ? ' is-active' : '') + '" data-vw-edit-source="' + esc(s.id) + '">' + esc(s.name || s.id) + '</button>';
    }).join('');
    var html = '<div class="vw-sheet-card">'
      + '<div class="vw-field-group"><span class="vw-field-label">所属发语音渠道</span><div class="vw-filter-pills">' + pillsMarkup + '</div></div>'
      + '<div class="vw-field-group"><label for="vw-edit-voice-id">音色 ID（必填）</label><input id="vw-edit-voice-id" name="voiceId" class="vw-inline-input" type="text" maxlength="200" autocomplete="off" value="' + esc(item.voiceId) + '" required></div>'
      + '<div class="vw-field-group"><label for="vw-edit-voice-name">备注名称（选填）</label><input id="vw-edit-voice-name" name="name" class="vw-inline-input" type="text" maxlength="80" autocomplete="off" value="' + esc(item.name) + '" placeholder="如：温柔少女（留空则显示音色 ID）"></div>'
      + '</div>';
    P().openModal('编辑音色', html, async function (form) {
      var voiceId = form.elements.voiceId.value.trim();
      var name = form.elements.name.value.trim();
      if (!voiceId) throw new Error('音色 ID 不能为空');
      var payload = { name: name };
      if (selectedSourceId !== item.sourceId) payload.sourceId = selectedSourceId;
      if (voiceId !== item.voiceId) payload.voiceId = voiceId;
      var res = await P().api('/api/engine/voice-warehouse/' + encodeURIComponent(id), payload, 'PATCH');
      if (Array.isArray(res && res.voices)) {
        data.voices = res.voices;
        syncStateWarehouse(data.voices);
      }
      if (form.isConnected) P().closeModal(false);
      updateViewParts();
      P().toast('已保存修改', false, 'success');
    }, '保存', undefined, 'cancel', { lockWhileSaving: true });
    var root = document.querySelector('#overlay > .page-editor');
    if (!root) return;
    root.classList.add('model-sheet', 'repo-sheet', 'vw-sheet');
    root.querySelectorAll('[data-vw-edit-source]').forEach(function (btn) {
      btn.onclick = function () {
        selectedSourceId = btn.dataset.vwEditSource;
        root.querySelectorAll('[data-vw-edit-source]').forEach(function (other) {
          other.classList.toggle('is-active', other.dataset.vwEditSource === selectedSourceId);
        });
      };
    });
  }

  function wirePills(container) {
    container.querySelectorAll('[data-vw-source]').forEach(function (btn) {
      btn.onclick = function () {
        activeSourceId = btn.dataset.vwSource || '';
        updateViewParts();
      };
    });
  }

  function wireList(container) {
    container.querySelectorAll('[data-vw-action]').forEach(function (el) {
      el.onclick = function () {
        var action = el.dataset.vwAction;
        var id = el.dataset.id;
        if (action === 'open-add') openAddSheet();
        else if (action === 'retry') loadWarehouse(false);
        else if (action === 'preview' && id) togglePreview(id);
        else if (action === 'favorite' && id) toggleFavorite(id);
        else if (action === 'delete' && id) confirmDelete(id);
        else if (action === 'edit' && id) openEditSheet(id);
      };
    });
  }

  function bind(name) {
    if (name !== 'voice-warehouse') return;
    var view = document.querySelector('#view');
    if (!view) return;
    var addBtn = view.querySelector('[data-vw-action="open-add"]');
    if (addBtn) addBtn.onclick = openAddSheet;
    view.querySelectorAll('[data-vw-tab]').forEach(function (btn) {
      btn.onclick = function () {
        activeTab = btn.dataset.vwTab === 'fav' ? 'fav' : 'all';
        updateViewParts();
      };
    });
    var searchInput = view.querySelector('#vw-search');
    if (searchInput) {
      var composing = false;
      searchInput.addEventListener('compositionstart', function () { composing = true; });
      searchInput.addEventListener('compositionend', function () {
        composing = false;
        search = searchInput.value;
        updateViewParts();
      });
      searchInput.oninput = function (event) {
        if (event && event.isComposing) return;
        search = searchInput.value;
        if (!composing) updateViewParts();
      };
    }
    var pills = view.querySelector('#vw-pills');
    if (pills) wirePills(pills);
    var groups = view.querySelector('#vw-groups');
    if (groups) wireList(groups);
    loadWarehouse(data.loaded);
  }

  function leave() {
    stopAudio();
  }

  function reset() {
    stopAudio();
    loadToken += 1;
    data = emptyData();
    activeTab = 'all';
    activeSourceId = '';
    search = '';
    busyIds = Object.create(null);
  }

  window.PipiVoiceWarehouse = {
    render: render,
    bind: bind,
    leave: leave,
    reset: reset,
    syncStateWarehouse: syncStateWarehouse,
    icons: {
      play: playSvg,
      stop: stopSvg,
      loading: loadingSvg
    }
  };
})();
