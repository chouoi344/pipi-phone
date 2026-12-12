'use strict';
(() => {
  const P = () => window.Pipi;
  const getState = () => P().getState();
  const esc = value => P().esc(value);
  const ACCENTS = ['#16A38A', '#7670E0', '#3A96E8', '#E5973B', '#E46358', '#565C9C'];
  const patterns = window.PipiWorldbookPatterns;
  const DEFAULT_SETTINGS = { enabled: true, tokenBudget: 1500, scanDepth: 4, recursive: false, affectMoments: false };

  let searchTerm = '';
  let entryFilter = 'all';
  let testInput = '';
  let testRoleId = '';
  const pendingToggles = new Set();

  const books = () => (getState()?.worldbooks || []);
  const roles = () => (getState()?.roles || []);
  const roleName = role => role.remark || role.name;
  const wbSettings = () => Object.assign({}, DEFAULT_SETTINGS, getState()?.settings?.worldbook || {});

  const bookEmblemSvg = '<svg class="wb-emblem-svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 19.5v-15A2.5 2.5 0 0 1 6.5 2H20v20H6.5a2.5 2.5 0 0 1 0-5H20"/></svg>';
  const settingsSvg = '<svg class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9c.26.6.85 1 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1Z"/></svg>';
  const importSvg = '<svg class="wb-btn-ico" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><path d="m7 10 5 5 5-5"/><path d="M12 15V3"/></svg>';
  const plusSvg = '<svg class="wb-btn-ico" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 5v14M5 12h14"/></svg>';

  const heading = (title, right) => `<header class="topbar"><div class="header-leading"><button class="back-btn" data-action="back" aria-label="返回">${P().icons.back}</button></div><h2 class="title-centered">${esc(title)}</h2><div class="header-actions">${right || ''}</div></header>`;

  function estimateTokens(text) {
    return patterns.estimateTokens(text);
  }

  function previewMacroVars() {
    const st = getState();
    const role = testRoleId ? (st?.roles || []).find(r => r.id === testRoleId) : null;
    const persona = role && role.personaId ? (st?.personas || []).find(p => p.id === role.personaId) : null;
    return {
      char: role ? role.name : '',
      user: (persona && persona.name) || (st && st.profile && st.profile.name) || '',
    };
  }

  function parseKeywordsInput(raw, maxCount, caseSensitive) {
    const parts = String(raw || '').split(/[,，\n]/);
    const seen = new Set();
    const out = [];
    for (let i = 0; i < parts.length; i++) {
      const item = parts[i].trim();
      if (!item) continue;
      const key = caseSensitive ? item : item.toLowerCase();
      if (seen.has(key)) continue;
      seen.add(key);
      out.push(item.slice(0, 40));
      if (out.length >= maxCount) break;
    }
    return out;
  }

  function parseRegexInput(raw, maxCount, caseSensitive) {
    const list = [...new Set(raw.split('\n').map(line => line.trim()).filter(Boolean))];
    if (list.length > maxCount) throw new Error('最多填写 ' + maxCount + ' 条正则表达式');
    for (const key of list) patterns.compile(patterns.expandMacros(key, { char: 'char', user: 'user' }, true), Boolean(caseSensitive));
    return list;
  }

  function evaluatePreview(text, scopeBooks) {
    const settings = wbSettings();
    const plan = patterns.planEntries(scopeBooks, settings, previewMacroVars(), () => text);
    return {...plan(settings.tokenBudget), paused: !settings.enabled};
  }

  function scopeLabel(book) {
    if (book.scope !== 'roles') return '所有朋友通用';
    const list = roles();
    const names = (book.roleIds || []).map(id => {
      const found = list.find(r => r.id === id);
      return found ? roleName(found) : '';
    }).filter(Boolean);
    if (!names.length) return '暂未指定朋友';
    if (names.length <= 2) return '已绑定：' + names.join('、');
    return '已绑定：' + names.slice(0, 2).join('、') + ' 等 ' + names.length + ' 人';
  }

  function posLabel(pos) {
    if (pos === 'before_char') return '角色设定前';
    if (pos === 'before_recent') return '最近对话前';
    return '角色设定后';
  }

  function countActiveBooksForRole(roleId) {
    const settings = wbSettings();
    if (!settings.enabled) return 0;
    return books().filter(b => b.enabled !== false && (b.scope === 'global' || (b.scope === 'roles' && (b.roleIds || []).indexOf(roleId) >= 0))).length;
  }

  function testerResult(res) {
    if (res.paused) return '<span class="wb-tester-empty">世界书全局开关已关闭</span>';
    if (!res.selected.length) {
      const hint = res.skipped ? `有 ${res.skipped} 条超出预算未注入`
        : testInput.trim() ? '未命中词条（可输入词条关键词试试）' : '输入一句模拟聊天，实时预览唤醒哪些词条';
      return `<span class="wb-tester-empty">${hint}</span>`;
    }
    const chips = res.selected.map(item => {
      const tag = item.entry.constant ? '常驻' : item.reason === 'recursive' ? '联动' : '命中';
      return `<span class="wb-hit-chip ${item.entry.constant ? 'is-const' : ''}">${tag} · ${esc(item.entry.title)}</span>`;
    });
    return '<span class="wb-tester-label">将唤醒：</span>' + chips.join('')
      + (res.skipped ? `<span class="wb-tester-empty">（另有 ${res.skipped} 条超出预算未注入）</span>` : '');
  }

  function renderTesterBox(scopeBooks, showRolePicker) {
    const res = evaluatePreview(testInput, scopeBooks);
    const friendList = roles();
    const rolePickerHtml = showRolePicker && friendList.length
      ? window.PipiPicker.select([['','全部通用世界书'],...friendList.map(r=>[r.id,'与 '+roleName(r)+' 聊天'])],testRoleId,{label:'按朋友模拟',variant:'plain',attrs:{'data-wb-test-role':''}})
      : '';
    const chipsHtml = testerResult(res);
    return `<section class="wb-tester" aria-label="试聊触发预览">
      <div class="wb-tester-head"><strong>试聊触发预览</strong><span class="wb-tester-tok" data-wb-tok>约 ${res.usedTokens} / ${res.budget}T</span></div>
      ${rolePickerHtml ? `<div class="wb-tester-scope">${rolePickerHtml}</div>` : ''}
      <input type="text" class="wb-tester-input" data-wb-test-input value="${esc(testInput)}" placeholder="输入一句模拟聊天，如：今晚去咖啡馆吗？" aria-label="输入模拟聊天内容">
      <div class="wb-tester-out" data-wb-test-out>${chipsHtml}</div>
    </section>`;
  }

  function renderShelf() {
    const list = books();
    const settings = wbSettings();
    const rightAction = `<button type="button" class="icon-btn" data-wb-action="settings" aria-label="世界书设置">${settingsSvg}</button>`;
    const fileInput = '<input type="file" id="wb-import-file" accept=".json,application/json" hidden>';

    if (!list.length) {
      return heading('世界书', rightAction) + `<div class="content page-content wb-page">
        ${fileInput}
        <div class="wb-quick-bar">
          <button type="button" class="wb-quick-btn" data-wb-action="create-book">${plusSvg}<span>新建世界书</span></button>
          <button type="button" class="wb-quick-btn" data-wb-action="import-json">${importSvg}<span>导入 JSON</span></button>
        </div>
        <div class="wb-empty">
          <div class="wb-empty-emblem">${bookEmblemSvg}</div>
          <h3>书架还是空的</h3>
          <p>你可以从零编写自己的世界设定，或直接导入酒馆（SillyTavern）世界书 JSON 文件。</p>
          <p>比如写下「街角咖啡馆里有一只叫团子的橘猫」，聊到咖啡馆时 TA 就能记起这个背景。</p>
          <button type="button" class="primary-btn wb-empty-cta" data-wb-action="create-book">创建第一本世界书</button>
        </div>
      </div>`;
    }

    const q = searchTerm.trim().toLowerCase();
    const visible = list.filter(book => {
      if (!q) return true;
      if ((book.name || '').toLowerCase().indexOf(q) >= 0) return true;
      if ((book.description || '').toLowerCase().indexOf(q) >= 0) return true;
      return (book.entries || []).some(e =>
        (e.title || '').toLowerCase().indexOf(q) >= 0 ||
        (e.content || '').toLowerCase().indexOf(q) >= 0 ||
        (e.keys || []).some(k => k.toLowerCase().indexOf(q) >= 0)
      );
    });

    const cardsHtml = visible.map(book => {
      const entries = book.entries || [];
      const activeEntries = entries.filter(e => e.enabled !== false);
      const previewSlice = activeEntries.slice(0, 3);
      const extraCount = activeEntries.length - previewSlice.length;
      const chips = previewSlice.map(e => `<span class="wb-tag ${e.constant ? 'wb-tag-const' : 'wb-tag-kw'}">${e.constant ? '常驻 · ' : ''}${esc(e.title)}</span>`).join('')
        + (extraCount > 0 ? `<span class="wb-tag wb-tag-muted">+${extraCount}</span>` : '')
        + (!entries.length ? '<span class="wb-tag wb-tag-muted">暂无词条</span>' : !activeEntries.length ? '<span class="wb-tag wb-tag-muted">词条均已关闭</span>' : '');
      const on = book.enabled !== false;
      return `<article class="wb-card${on ? '' : ' is-disabled'}" style="--wb-spine:${esc(book.accent || ACCENTS[0])}">
        <div class="wb-card-top">
          <button type="button" class="wb-card-main" data-wb-action="open-book" data-id="${esc(book.id)}">
            <h3 class="wb-card-title">${esc(book.name)}</h3>
            ${book.description ? `<p class="wb-card-desc">${esc(book.description)}</p>` : ''}
          </button>
          <button type="button" class="wb-switch-btn" role="switch" aria-checked="${on}" aria-label="启停${esc(book.name)}" data-wb-action="toggle-book" data-id="${esc(book.id)}"><span class="native-switch ${on ? 'on' : ''}"></span></button>
        </div>
        <button type="button" class="wb-card-tags" data-wb-action="open-book" data-id="${esc(book.id)}">${chips}</button>
        <div class="wb-card-foot">
          <span class="wb-card-scope">${esc(scopeLabel(book))} · ${entries.length} 条${on ? '' : ' · 已停用'}</span>
          <div class="wb-card-actions">
            <button type="button" class="wb-card-link" data-wb-action="open-book" data-id="${esc(book.id)}">管理词条</button>
            <button type="button" class="wb-card-more" data-wb-action="book-menu" data-id="${esc(book.id)}" aria-label="${esc(book.name)}更多操作">${P().icons.more}</button>
          </div>
        </div>
      </article>`;
    }).join('');

    const testerBooks = testRoleId
      ? list.filter(b => b.enabled !== false && (b.scope === 'global' || (b.scope === 'roles' && (b.roleIds || []).indexOf(testRoleId) >= 0)))
      : list.filter(b => b.enabled !== false && b.scope === 'global');

    const pausedBanner = !settings.enabled
      ? '<div class="wb-paused-banner"><span>世界书已全局暂停，聊天暂不会注入词条</span><button type="button" data-wb-action="resume-global">恢复开启</button></div>'
      : '';

    return heading('世界书', rightAction) + `<div class="content page-content wb-page">
      ${fileInput}
      <div class="wb-search-bar"><label class="search-input-wrap">${P().icons.search}<input type="search" id="wb-search" value="${esc(searchTerm)}" placeholder="搜索书名、词条或关键词" aria-label="搜索世界书">${searchTerm ? '<button type="button" class="search-clear" data-wb-action="clear-search" aria-label="清除搜索">' + P().icons.close + '</button>' : ''}</label></div>
      <div class="wb-quick-bar">
        <button type="button" class="wb-quick-btn" data-wb-action="create-book">${plusSvg}<span>新建世界书</span></button>
        <button type="button" class="wb-quick-btn" data-wb-action="import-json">${importSvg}<span>导入酒馆 JSON</span></button>
      </div>
      ${pausedBanner}
      ${visible.length ? `<div class="wb-cards">${cardsHtml}</div>` : '<div class="wb-search-empty">没有找到匹配的世界书或词条</div>'}
      ${renderTesterBox(testerBooks, true)}
    </div>`;
  }

  function renderBookDetail(bookId) {
    const book = books().find(b => b.id === bookId);
    if (!book) return heading('世界书') + '<div class="content page-content"><div class="empty ui-empty"><h3>这本世界书已删除</h3></div></div>';
    const rightAction = `<button type="button" class="icon-btn" data-wb-action="create-entry" data-book="${esc(book.id)}" aria-label="添加词条">${document.documentElement.dataset.skin==='waterdrop'?P().uiIcon('add-outlined'):P().icons.add}</button><button type="button" class="icon-btn" data-wb-action="book-menu" data-id="${esc(book.id)}" aria-label="世界书操作">${P().icons.more}</button>`;
    const allEntries = book.entries || [];
    const constCount = allEntries.filter(e => e.constant).length;
    const kwCount = allEntries.length - constCount;
    const filtered = allEntries.filter(e => {
      if (entryFilter === 'constant') return Boolean(e.constant);
      if (entryFilter === 'keyword') return !e.constant;
      return true;
    });
    const res = evaluatePreview(testInput, [book]);
    const matchedIds = new Set(res.selected.map(item => item.entry.id));

    const entriesHtml = filtered.map(entry => {
      const on = entry.enabled !== false;
      const tok = estimateTokens(entry.content);
      const matched = testInput && matchedIds.has(entry.id);
      const triggerText = entry.constant
        ? '每轮对话自动生效 · ' + posLabel(entry.position)
        : '触发词：' + ((entry.keys || []).slice(0, 6).join('、') || '未设关键词') + ((entry.keys || []).length > 6 ? '…' : '');
      const secTag = (entry.secondaryKeys || []).length
        ? (entry.secondaryMode === 'not_any' || entry.secondaryMode === 'not_all' ? '<span>含排除词</span>' : entry.secondaryMode === 'and_any' || entry.secondaryMode === 'and_all' ? '<span>含次级词</span>' : '')
        : '';
      return `<article class="wb-entry-card${on ? '' : ' is-disabled'}${matched ? ' is-matched' : ''}" data-wb-entry-id="${esc(entry.id)}">
        <div class="wb-entry-head">
          <button type="button" class="wb-entry-open" data-wb-action="edit-entry" data-book="${esc(book.id)}" data-id="${esc(entry.id)}">
            <div class="wb-entry-title-row">
              <h4>${esc(entry.title)}</h4>
              <span class="wb-tag ${entry.constant ? 'wb-tag-const' : 'wb-tag-kw'}">${entry.constant ? '常驻' : '关键词'}</span>
              ${entry.order !== 100 && entry.order != null ? `<span class="wb-tag wb-tag-muted">权重 ${entry.order}</span>` : ''}
            </div>
            <p class="wb-entry-trigger">${esc(triggerText)}</p>
            <p class="wb-entry-snippet">${esc(entry.content)}</p>
            <div class="wb-entry-meta"><span>约 ${tok} Tokens</span><span>${esc(posLabel(entry.position))}</span>${secTag}</div>
          </button>
          <div class="wb-entry-side">
            <button type="button" class="wb-switch-btn" role="switch" aria-checked="${on}" aria-label="启停${esc(entry.title)}" data-wb-action="toggle-entry" data-book="${esc(book.id)}" data-id="${esc(entry.id)}"><span class="native-switch ${on ? 'on' : ''}"></span></button>
            <button type="button" class="wb-entry-more" data-wb-action="entry-menu" data-book="${esc(book.id)}" data-id="${esc(entry.id)}" aria-label="${esc(entry.title)}操作">${P().icons.more}</button>
          </div>
        </div>
      </article>`;
    }).join('');

    return heading(book.name, rightAction) + `<div class="content page-content wb-page wb-detail-page" data-book-id="${esc(book.id)}">
      <section class="wb-detail-banner" style="--wb-spine:${esc(book.accent || ACCENTS[0])}">
        <div class="wb-detail-banner-top">
          <div class="wb-detail-info">
            ${book.description ? `<p class="wb-detail-desc">${esc(book.description)}</p>` : '<p class="wb-detail-desc is-muted">尚未填写世界书简介</p>'}
            <button type="button" class="wb-scope-pill" data-wb-action="edit-scope" data-id="${esc(book.id)}">${esc(scopeLabel(book))} · 修改范围</button>
          </div>
          <button type="button" class="wb-switch-btn" role="switch" aria-checked="${book.enabled !== false}" aria-label="总开关" data-wb-action="toggle-book" data-id="${esc(book.id)}"><span class="native-switch ${book.enabled !== false ? 'on' : ''}"></span></button>
        </div>
      </section>
      ${book.scope==='roles'&&!(book.roleIds||[]).length?'<p class="page-note" role="status">这本世界书还未绑定朋友，暂未生效。点「修改范围」选择朋友后才会使用。</p>':''}

      ${allEntries.length ? `<div class="wb-filter-row">
        <div class="wb-filter-pills" role="tablist" aria-label="词条筛选">
          <button type="button" class="wb-filter-pill${entryFilter === 'all' ? ' is-active' : ''}" role="tab" aria-selected="${entryFilter==='all'}" data-wb-action="filter-entry" data-filter="all">全部 ${allEntries.length}</button>
          <button type="button" class="wb-filter-pill${entryFilter === 'constant' ? ' is-active' : ''}" role="tab" aria-selected="${entryFilter==='constant'}" data-wb-action="filter-entry" data-filter="constant">常驻 ${constCount}</button>
          <button type="button" class="wb-filter-pill${entryFilter === 'keyword' ? ' is-active' : ''}" role="tab" aria-selected="${entryFilter==='keyword'}" data-wb-action="filter-entry" data-filter="keyword">关键词 ${kwCount}</button>
        </div>
        <button type="button" class="wb-inline-add" data-wb-action="create-entry" data-book="${esc(book.id)}">＋ 加词条</button>
      </div>` : ''}

      ${allEntries.length
        ? (filtered.length
          ? `<div class="wb-entries">${entriesHtml}</div>`
          : '<div class="wb-search-empty">当前分类下还没有词条</div>')
        : `<div class="wb-empty wb-empty-compact">
            <div class="wb-empty-emblem">${bookEmblemSvg}</div>
            <h3>还没有词条</h3>
            <p>添加地点、人物关系、世界规则或专属梗，聊到关键词时会自动唤醒。</p>
            <button type="button" class="primary-btn wb-empty-cta" data-wb-action="create-entry" data-book="${esc(book.id)}">添加第一条词条</button>
          </div>`}

      ${allEntries.length ? renderTesterBox([book], false) : ''}
    </div>`;
  }

  function render(name, arg) {
    if (name === 'worldbooks') return renderShelf();
    if (name === 'worldbook-detail') return renderBookDetail(arg);
    return null;
  }

  function updateLiveTester(view, bookId) {
    const list = books();
    let scopeBooks;
    if (bookId) {
      const b = list.find(item => item.id === bookId);
      scopeBooks = b ? [b] : [];
    } else {
      scopeBooks = testRoleId
        ? list.filter(b => b.enabled !== false && (b.scope === 'global' || (b.scope === 'roles' && (b.roleIds || []).indexOf(testRoleId) >= 0)))
        : list.filter(b => b.enabled !== false && b.scope === 'global');
    }
    const res = evaluatePreview(testInput, scopeBooks);
    const tokEl = view.querySelector('[data-wb-tok]');
    const outEl = view.querySelector('[data-wb-test-out]');
    if (tokEl) tokEl.textContent = '约 ' + res.usedTokens + ' / ' + res.budget + 'T';
    if (outEl) outEl.innerHTML = testerResult(res);
    if (bookId) {
      const hitIds = new Set(res.selected.map(item => item.entry.id));
      const activeQuery = Boolean(testInput);
      view.querySelectorAll('[data-wb-entry-id]').forEach(el => {
        el.classList.toggle('is-matched', activeQuery && hitIds.has(el.dataset.wbEntryId));
      });
    }
  }

  function openGlobalSettings() {
    const s = wbSettings();
    const html = `<div class="wb-form">
      <div class="wb-form-switch-row">
        <div><strong>启用世界书</strong><small>关闭后暂停注入世界书，保留原有数据</small></div>
        <label class="wb-check-toggle"><input type="checkbox" name="enabled" ${s.enabled ? 'checked' : ''}><span class="native-switch ${s.enabled ? 'on' : ''}"></span></label>
      </div>
      <div class="wb-form-block">
        <div class="wb-form-label is-stacked"><span>单轮上下文预算（Tokens）</span><small>范围 300 ~ 6000，防止挤爆历史聊天</small></div>
        <div class="wb-preset-row">
          <button type="button" class="wb-preset-btn${s.tokenBudget === 800 ? ' is-active' : ''}" data-wb-budget="800">精简 800</button>
          <button type="button" class="wb-preset-btn${s.tokenBudget === 1500 ? ' is-active' : ''}" data-wb-budget="1500">平衡 1500</button>
          <button type="button" class="wb-preset-btn${s.tokenBudget === 3000 ? ' is-active' : ''}" data-wb-budget="3000">丰富 3000</button>
        </div>
        <input type="number" name="tokenBudget" min="300" max="6000" step="100" value="${s.tokenBudget}" required>
      </div>
      <div class="wb-form-block">
        <div class="wb-form-label is-stacked"><span>默认扫描最近消息数</span><small>检查最近几条消息触发关键词（推荐 4 条）</small></div>
        <input type="number" name="scanDepth" min="1" max="12" step="1" value="${s.scanDepth}" required>
      </div>
      <div class="wb-form-switch-row">
        <div><strong>词条联动触发（递归）</strong><small>词条相互提及时自动联动，最多 2 层</small></div>
        <label class="wb-check-toggle"><input type="checkbox" name="recursive" ${s.recursive ? 'checked' : ''}><span class="native-switch ${s.recursive ? 'on' : ''}"></span></label>
      </div>
      <div class="wb-form-switch-row">
        <div><strong>允许影响朋友圈</strong><small>朋友圈创作会使用这位好友适用的常驻词条原文</small></div>
        <label class="wb-check-toggle"><input type="checkbox" name="affectMoments" ${s.affectMoments ? 'checked' : ''}><span class="native-switch ${s.affectMoments ? 'on' : ''}"></span></label>
      </div>
    </div>`;
    P().openModal('世界书设置', html, async form => {
      const tokenBudget = parseInt(form.querySelector('[name=tokenBudget]').value, 10);
      const scanDepth = parseInt(form.querySelector('[name=scanDepth]').value, 10);
      if (!Number.isFinite(tokenBudget) || tokenBudget < 300 || tokenBudget > 6000) throw new Error('单轮预算须在 300 ~ 6000 之间');
      if (!Number.isFinite(scanDepth) || scanDepth < 1 || scanDepth > 12) throw new Error('扫描条数须在 1 ~ 12 之间');
      await P().act('worldbook.settings.save', {
        enabled: form.querySelector('[name=enabled]').checked,
        tokenBudget,
        scanDepth,
        recursive: form.querySelector('[name=recursive]').checked,
        affectMoments: form.querySelector('[name=affectMoments]').checked,
      });
      if (form.isConnected) { P().closeModal(false); P().refresh(); }
      P().toast('世界书设置已保存');
    }, '保存',undefined,'cancel',{lockWhileSaving:true});
    const form = document.querySelector('#overlay .modal-form');
    if (form) {
      form.querySelectorAll('.wb-check-toggle input').forEach(inp => {
        inp.onchange = () => { inp.nextElementSibling.classList.toggle('on', inp.checked); };
      });
      const budgetInput = form.querySelector('[name=tokenBudget]');
      const syncPresetActive = () => {
        const cur = String(budgetInput.value || '').trim();
        form.querySelectorAll('[data-wb-budget]').forEach(el => el.classList.toggle('is-active', el.dataset.wbBudget === cur));
      };
      form.querySelectorAll('[data-wb-budget]').forEach(btn => {
        btn.onclick = () => { budgetInput.value = btn.dataset.wbBudget; syncPresetActive(); };
      });
      budgetInput.oninput = syncPresetActive;
    }
  }

  function openBookModal(bookId) {
    const existing = bookId ? books().find(b => b.id === bookId) : null;
    const friendList = roles();
    const initialAccent = existing ? (existing.accent || ACCENTS[0]) : ACCENTS[books().length % ACCENTS.length];
    const initialScope = existing ? (existing.scope || 'global') : 'global';
    const selectedRoleSet = new Set(existing ? (existing.roleIds || []) : []);

    const swatchesHtml = ACCENTS.map(color => `<button type="button" class="wb-swatch${color === initialAccent ? ' is-active' : ''}" data-wb-accent="${color}" style="--wb-swatch:${color}" aria-label="书脊颜色"></button>`).join('');
    const friendsHtml = friendList.length
      ? friendList.map(r => `<label class="rp-friend"><input type="checkbox" name="roleIds" value="${esc(r.id)}" ${selectedRoleSet.has(r.id) ? 'checked' : ''}>${P().avatar(r, 36)}<span>${esc(roleName(r))}</span></label>`).join('')
      : '<p class="wb-form-tip">通讯录还没有好友，可先保存并稍后绑定。</p>';

    const html = `<div class="wb-form">
      <div class="wb-form-block">
        <div class="wb-form-label"><span>世界书名称</span><small>最多 40 字</small></div>
        <input type="text" name="name" maxlength="40" value="${esc(existing ? existing.name : '')}" placeholder="例如：星海市生活背景、魔法学院" required>
      </div>
      <div class="wb-form-block">
        <div class="wb-form-label"><span>简介备注（选填）</span><small>仅自己查看，不占 Token</small></div>
        <input type="text" name="description" maxlength="120" value="${esc(existing ? (existing.description || '') : '')}" placeholder="简单备注这本世界书的用途">
      </div>
      <div class="wb-form-block">
        <div class="wb-form-label"><span>书脊色标</span></div>
        <div class="wb-swatches">${swatchesHtml}</div>
        <input type="hidden" name="accent" value="${esc(initialAccent)}">
      </div>
      <div class="wb-form-block">
        <div class="wb-form-label"><span>生效范围</span></div>
        <div class="wb-seg" data-wb-scope-seg>
          <button type="button" data-scope="global" class="${initialScope === 'global' ? 'is-active' : ''}">所有朋友通用</button>
          <button type="button" data-scope="roles" class="${initialScope === 'roles' ? 'is-active' : ''}">仅指定朋友生效</button>
        </div>
        <input type="hidden" name="scope" value="${esc(initialScope)}">
        <div class="wb-role-picker" data-wb-role-picker${initialScope === 'roles' ? '' : ' hidden'}>${friendsHtml}</div>
      </div>
    </div>`;

    P().openModal(existing ? '编辑世界书' : '新建世界书', html, async form => {
      const name = form.querySelector('[name=name]').value.trim();
      if (!name) throw new Error('请填写世界书名称');
      const scope = form.querySelector('[name=scope]').value;
      const roleIds = scope === 'roles' ? Array.from(form.querySelectorAll('[name=roleIds]:checked'), el => el.value) : [];
      const payload = {
        name,
        description: form.querySelector('[name=description]').value.trim(),
        accent: form.querySelector('[name=accent]').value,
        scope,
        roleIds,
      };
      if (existing) payload.id = existing.id;
      const prevIds = new Set(books().map(b => b.id));
      await P().act('worldbook.save', payload);
      if (form.isConnected) {
        P().closeModal(false);
        if (!existing) {
          const created = books().find(b => !prevIds.has(b.id));
          if (created) {
            entryFilter = 'all';
            P().refresh();
            P().showView('worldbook-detail', created.id);
            P().toast('世界书已创建，现在可以添加词条');
            return;
          }
        }
        P().refresh();
      }
      P().toast(existing ? '已保存修改' : '世界书已创建');
    }, '保存',undefined,'cancel',{lockWhileSaving:true});

    const form = document.querySelector('#overlay .modal-form');
    if (form) {
      form.querySelectorAll('[data-wb-accent]').forEach(btn => {
        btn.onclick = () => {
          form.querySelectorAll('[data-wb-accent]').forEach(el => el.classList.toggle('is-active', el === btn));
          form.querySelector('[name=accent]').value = btn.dataset.wbAccent;
        };
      });
      form.querySelectorAll('[data-wb-scope-seg] button').forEach(btn => {
        btn.onclick = () => {
          const next = btn.dataset.scope;
          form.querySelectorAll('[data-wb-scope-seg] button').forEach(el => el.classList.toggle('is-active', el === btn));
          form.querySelector('[name=scope]').value = next;
          form.querySelector('[data-wb-role-picker]').hidden = next !== 'roles';
        };
      });
    }
  }

  function openEntryModal(bookId, entryId) {
    const book = books().find(b => b.id === bookId);
    if (!book) return;
    const existing = entryId ? (book.entries || []).find(e => e.id === entryId) : null;
    const initialConstant = existing ? Boolean(existing.constant) : false;
    const initialKeys = existing ? (existing.keys || []).join(existing.matchMode === 'regex' ? '\n' : ', ') : '';
    const initialContent = existing ? (existing.content || '') : '';
    const initialPos = existing ? (existing.position || (initialConstant ? 'after_char' : 'before_recent')) : 'before_recent';
    const initialOrder = existing && existing.order != null ? existing.order : 100;
    const initialDepth = existing && existing.scanDepth != null ? String(existing.scanDepth) : '';
    const initialMatchMode = existing ? (existing.matchMode || 'contains') : 'contains';
    const initialCase = existing ? Boolean(existing.caseSensitive) : false;
    const initialSecMode = existing ? (existing.secondaryMode || 'none') : 'none';
    const initialSecKeys = existing ? (existing.secondaryKeys || []).join(initialMatchMode === 'regex' ? '\n' : ', ') : '';
    const initialAllowInbound = existing ? !existing.excludeRecursion : true;
    const initialAllowOutbound = existing ? !existing.preventRecursion : true;
    const initialTok = estimateTokens(initialContent);
    const showCacheTip = !initialConstant && initialPos !== 'before_recent';

    const html = `<div class="wb-form">
      <div class="wb-form-block">
        <div class="wb-form-label"><span>词条名称</span><small>仅方便自己检索，不发给 AI</small></div>
        <input type="text" name="title" maxlength="50" value="${esc(existing ? existing.title : '')}" placeholder="例如：星海咖啡馆、校园规则" required>
      </div>
      <div class="wb-form-block">
        <div class="wb-form-label"><span>何时生效</span></div>
        <div class="wb-seg" data-wb-mode-seg>
          <button type="button" data-mode="kw" class="${!initialConstant ? 'is-active' : ''}">聊到关键词生效</button>
          <button type="button" data-mode="const" class="${initialConstant ? 'is-active' : ''}">一直生效（常驻）</button>
        </div>
        <input type="hidden" name="constant" value="${initialConstant ? '1' : '0'}">
        <div class="wb-kw-area" data-wb-kw-area${initialConstant ? ' hidden' : ''}>
          <textarea class="wb-key-input" rows="2" name="keys" maxlength="2420" aria-label="触发条件" placeholder="多个关键词用逗号隔开，如：咖啡馆, 拿铁">${esc(initialKeys)}</textarea>
          <p class="wb-form-tip" data-wb-regex-tip${initialMatchMode === 'regex' ? '' : ' hidden'}>每行一条表达式，支持 /正则/i 或直接填表达式，例如 咖啡|拿铁。最多 120 字。</p>
          <div class="wb-kw-chips" data-wb-kw-chips></div>
        </div>
      </div>
      <div class="wb-form-block">
        <div class="wb-form-label"><span>设定内容</span><small data-wb-entry-count>${initialContent.length} 字 · 约 ${initialTok} Tokens</small></div>
        <textarea name="content" class="wb-textarea" maxlength="4000" placeholder="写清楚这个地点、规则或背景的设定细节（支持 {{char}} 与 {{user}}）…" required>${esc(initialContent)}</textarea>
      </div>
      <details class="wb-adv-details">
        <summary><span>高级选项（位置、优先级、排除词）</span></summary>
        <div class="wb-adv-body">
          <div class="wb-adv-row">
            <span>插入位置</span>
            ${window.PipiPicker.select([['before_recent','最近对话前'],['after_char','角色设定后'],['before_char','角色设定前']],initialPos,{name:'position',label:'插入位置',variant:'plain'})}
          </div>
          <p class="wb-form-tip" data-wb-cache-tip${showCacheTip ? '' : ' hidden'}>关键词词条放顶部会降低对话缓存命中，通常推荐「最近对话前」。</p>
          <div class="wb-adv-row">
            <span>优先级权重（0~999）</span>
            <input type="number" name="order" min="0" max="999" value="${initialOrder}">
          </div>
          <div class="wb-adv-row" data-wb-kw-adv${initialConstant ? ' hidden' : ''}>
            <span>单独扫描消息数</span>
            ${window.PipiPicker.select([['','跟随全局（'+wbSettings().scanDepth+' 条）'],...[1,2,3,4,6,8,10,12].map(n=>[String(n),'最近 '+n+' 条'])],initialDepth,{name:'scanDepth',label:'单独扫描消息数',variant:'plain'})}
          </div>
          <div class="wb-adv-row" data-wb-kw-adv${initialConstant ? ' hidden' : ''}>
            <span>匹配精度</span>
            ${window.PipiPicker.select([['contains','普通包含（推荐中文）'],['whole_word','全词匹配（英文缩写）'],['regex','正则匹配（进阶）']],initialMatchMode,{name:'matchMode',label:'匹配精度',variant:'plain'})}
          </div>
          <div class="wb-adv-row" data-wb-kw-adv${initialConstant ? ' hidden' : ''}>
            <span>区分英文大小写</span>
            <label class="wb-check-toggle"><input type="checkbox" name="caseSensitive" ${initialCase ? 'checked' : ''}><span class="native-switch ${initialCase ? 'on' : ''}"></span></label>
          </div>
          <div class="wb-adv-row" data-wb-kw-adv${initialConstant ? ' hidden' : ''}>
            <span>防误触条件</span>
            ${window.PipiPicker.select([['none','无'],['not_any','出现任意以下词时不触发（排除词）'],['not_all','同时出现全部以下词时不触发'],['and_any','需同时命中任意以下次级词'],['and_all','需同时命中全部以下次级词']],initialSecMode,{name:'secondaryMode',label:'防误触条件',variant:'plain',attrs:{'data-wb-sec-mode':''}})}
          </div>
          <div class="wb-adv-sec-keys" data-wb-sec-wrap${initialConstant || initialSecMode === 'none' ? ' hidden' : ''}>
            <textarea class="wb-key-input" rows="2" name="secondaryKeys" maxlength="1210" aria-label="辅助条件" placeholder="多个词用逗号隔开，如：速溶, 便利店">${esc(initialSecKeys)}</textarea>
          </div>
          <div class="wb-adv-row" data-wb-kw-adv${initialConstant ? ' hidden' : ''}>
            <span>允许被联动唤醒</span>
            <label class="wb-check-toggle"><input type="checkbox" name="allowInbound" ${initialAllowInbound ? 'checked' : ''}><span class="native-switch ${initialAllowInbound ? 'on' : ''}"></span></label>
          </div>
          <div class="wb-adv-row">
            <span>允许唤醒其他词条</span>
            <label class="wb-check-toggle"><input type="checkbox" name="allowOutbound" ${initialAllowOutbound ? 'checked' : ''}><span class="native-switch ${initialAllowOutbound ? 'on' : ''}"></span></label>
          </div>
        </div>
      </details>
    </div>`;

    P().openModal(existing ? '编辑词条' : '添加词条', html, async form => {
      const title = form.querySelector('[name=title]').value.trim();
      const content = form.querySelector('[name=content]').value;
      const constant = form.querySelector('[name=constant]').value === '1';
      const matchMode = form.querySelector('[name=matchMode]').value;
      const caseSensitive = form.querySelector('[name=caseSensitive]').checked;
      const parser = matchMode === 'regex' ? parseRegexInput : parseKeywordsInput;
      const parseKeys = (raw, max) => parser(raw, max, caseSensitive);
      const keys = constant ? [] : parseKeys(form.querySelector('[name=keys]').value, 20);
      if (!title) throw new Error('请填写词条名称');
      if (!content.trim()) throw new Error('请填写设定内容');
      if (!constant && !keys.length) throw new Error('关键词模式至少填写 1 个触发关键词');
      const orderVal = parseInt(form.querySelector('[name=order]').value, 10);
      const depthStr = form.querySelector('[name=scanDepth]').value;
      const secondaryMode = form.querySelector('[name=secondaryMode]').value;
      const secondaryKeys = constant || secondaryMode === 'none' ? [] : parseKeys(form.querySelector('[name=secondaryKeys]').value, 10);
      const payload = {
        bookId,
        title,
        content,
        constant,
        keys,
        position: form.querySelector('[name=position]').value,
        order: Number.isFinite(orderVal) ? Math.max(0, Math.min(999, orderVal)) : 100,
        scanDepth: depthStr ? parseInt(depthStr, 10) : null,
        matchMode,
        caseSensitive,
        secondaryMode: secondaryKeys.length ? secondaryMode : 'none',
        secondaryKeys,
        excludeRecursion: !form.querySelector('[name=allowInbound]').checked,
        preventRecursion: !form.querySelector('[name=allowOutbound]').checked,
      };
      if (existing) payload.id = existing.id;
      await P().act('worldbook.entry.save', payload);
      if (form.isConnected) { P().closeModal(false); P().refresh(); }
      P().toast(existing ? '词条已更新' : '词条已添加');
    }, '保存',undefined,'cancel',{lockWhileSaving:true});

    const form = document.querySelector('#overlay .modal-form');
    if (form) {
      const keysInput = form.querySelector('[name=keys]');
      const chipsWrap = form.querySelector('[data-wb-kw-chips]');
      const matchSelect = form.querySelector('[name=matchMode]');
      const regexTip = form.querySelector('[data-wb-regex-tip]');
      const secondaryInput = form.querySelector('[name=secondaryKeys]');
      const posInput = form.querySelector('[name=position]');
      const cacheTip = form.querySelector('[data-wb-cache-tip]');
      const secSel = form.querySelector('[data-wb-sec-mode]');
      const secWrap = form.querySelector('[data-wb-sec-wrap]');
      let posTouched = Boolean(existing);

      const syncCacheTip = () => {
        const isConst = form.querySelector('[name=constant]').value === '1';
        if (cacheTip) cacheTip.hidden = isConst || posInput.value === 'before_recent';
      };
      const paintChips = () => {
        const regex = matchSelect.value === 'regex';
        regexTip.hidden = !regex;
        keysInput.placeholder = regex ? '每行一条，如：咖啡|拿铁' : '多个关键词用逗号隔开，如：咖啡馆, 拿铁';
        secondaryInput.placeholder = regex ? '每行一条辅助正则' : '多个词用逗号隔开，如：速溶, 便利店';
        const list = regex ? [] : parseKeywordsInput(keysInput.value, 20, form.querySelector('[name=caseSensitive]').checked);
        chipsWrap.innerHTML = list.map(k => `<span class="wb-kw-chip">${esc(k)}</span>`).join('');
      };
      paintChips();
      keysInput.oninput = paintChips;
      form.querySelector('[name=caseSensitive]').addEventListener('change', paintChips);
      matchSelect.onchange = paintChips;
      posInput.onchange = () => { posTouched = true; syncCacheTip(); };

      const contentEl = form.querySelector('[name=content]');
      const countEl = form.querySelector('[data-wb-entry-count]');
      const updateCount = () => {
        const len = contentEl.value.length;
        const tok = estimateTokens(contentEl.value);
        countEl.textContent = len + ' 字 · 约 ' + tok + ' Tokens';
      };
      contentEl.oninput = updateCount;

      form.querySelectorAll('[data-wb-mode-seg] button').forEach(btn => {
        btn.onclick = () => {
          const isConst = btn.dataset.mode === 'const';
          form.querySelectorAll('[data-wb-mode-seg] button').forEach(el => el.classList.toggle('is-active', el === btn));
          form.querySelector('[name=constant]').value = isConst ? '1' : '0';
          form.querySelector('[data-wb-kw-area]').hidden = isConst;
          form.querySelectorAll('[data-wb-kw-adv]').forEach(el => { el.hidden = isConst; });
          secWrap.hidden = isConst || secSel.value === 'none';
          if (!posTouched && window.PipiPicker && window.PipiPicker.set) {
            window.PipiPicker.set(posInput, isConst ? 'after_char' : 'before_recent');
          }
          syncCacheTip();
        };
      });

      secSel.onchange = () => { secWrap.hidden = form.querySelector('[name=constant]').value === '1' || secSel.value === 'none'; };

      form.querySelectorAll('.wb-check-toggle input[type=checkbox]').forEach(inp => {
        inp.onchange = () => { inp.nextElementSibling.classList.toggle('on', inp.checked); };
      });
    }
  }

  function openBookMenu(bookId) {
    const book = books().find(b => b.id === bookId);
    if (!book) return;
    P().actionSheet(book.name, [
      { label: '编辑世界书信息', run: () => openBookModal(bookId) },
      { label: '导出为 JSON 文件', run: () => exportBookJson(book) },
      {
        label: '删除世界书',
        danger: true,
        run: () => P().confirmDialog('删除「' + book.name + '」？', '将同时删除里面的 ' + (book.entries || []).length + ' 条词条，删除后无法恢复。', async () => {
          await P().act('worldbook.delete', { id: bookId });
          if (document.querySelector('#view')?.dataset?.route === 'worldbook-detail') {
            P().closeModal(false);
            P().goBack();
          } else {
            P().refresh();
          }
          P().toast('世界书已删除');
        }, '删除'),
      },
    ]);
  }

  function openEntryMenu(bookId, entryId) {
    const book = books().find(b => b.id === bookId);
    const entry = book ? (book.entries || []).find(e => e.id === entryId) : null;
    if (!entry) return;
    P().actionSheet(entry.title, [
      { label: '编辑词条', run: () => openEntryModal(bookId, entryId) },
      {
        label: '删除词条',
        danger: true,
        run: () => P().confirmDialog('删除词条「' + entry.title + '」？', '删除后无法恢复。', async () => {
          await P().act('worldbook.entry.delete', { bookId, entryId });
          P().refresh();
          P().toast('词条已删除');
        }, '删除'),
      },
    ]);
  }

  function exportBookJson(book) {
    const payload = {
      format: 'pipi-worldbook',
      version: 1,
      exportedAt: Date.now(),
      book: {
        name: book.name,
        description: book.description || '',
        accent: book.accent || ACCENTS[0],
        entries: (book.entries || []).map(e => ({
          title: e.title,
          content: e.content,
          enabled: e.enabled !== false,
          constant: Boolean(e.constant),
          keys: (e.keys || []).slice(),
          secondaryKeys: (e.secondaryKeys || []).slice(),
          secondaryMode: e.secondaryMode || 'none',
          position: e.position || (e.constant ? 'after_char' : 'before_recent'),
          order: e.order != null ? e.order : 100,
          matchMode: e.matchMode || 'contains',
          caseSensitive: Boolean(e.caseSensitive),
          scanDepth: e.scanDepth != null ? e.scanDepth : null,
          depth: e.depth != null ? e.depth : null,
          preventRecursion: Boolean(e.preventRecursion),
          excludeRecursion: Boolean(e.excludeRecursion),
        })),
      },
    };
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = (book.name || 'worldbook').replace(/[\\/:*?"<>|]/g, '_') + '-世界书.json';
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 5000);
    P().toast('正在导出世界书 JSON');
  }

  async function handleImportFile(file) {
    if (!file) return;
    if (file.size > 4 * 1024 * 1024) { P().toast('JSON 文件不能超过 4 MB', true); return; }
    let text;
    try { text = await file.text(); } catch { P().toast('无法读取所选文件', true); return; }
    let parsed;
    try { parsed = JSON.parse(text); } catch { P().toast('JSON 格式有误，请检查文件内容', true); return; }
    const fallbackName = file.name.replace(/\.json$/i, '').slice(0, 40) || '导入的世界书';
    const isPipi = parsed && parsed.format === 'pipi-worldbook' && parsed.book;
    const bookRoot = isPipi ? parsed.book : (parsed && parsed.data && parsed.data.character_book) || (parsed && parsed.character_book) || parsed;
    const rawEntries = bookRoot && Array.isArray(bookRoot.entries) ? bookRoot.entries : (bookRoot && bookRoot.entries && typeof bookRoot.entries === 'object' ? Object.values(bookRoot.entries) : []);
    const validCount = rawEntries.filter(item => item && typeof item === 'object' && String(item.content != null ? item.content : (item.entry || '')).trim()).length;
    if (!validCount) { P().toast('文件中没有检测到有效词条', true); return; }
    const suggestedName = String((bookRoot && bookRoot.name) || (parsed && parsed.name) || fallbackName).trim().slice(0, 40) || fallbackName;
    const sourceLabel = isPipi ? '屁屁机世界书' : '酒馆（SillyTavern）世界书';

    const html = `<div class="wb-form">
      <p class="wb-form-tip">已识别为 <strong>${sourceLabel}</strong>，共检测到 <strong>${Math.min(validCount, 200)}</strong> 条有效词条${validCount > 200 ? '（将导入前 200 条）' : ''}。</p>
      <div class="wb-form-block">
        <div class="wb-form-label"><span>导入后的世界书名称</span></div>
        <input type="text" name="name" maxlength="40" value="${esc(suggestedName)}" required>
      </div>
      <div class="wb-form-block">
        <div class="wb-form-label"><span>生效范围</span></div>
        <div class="wb-seg" data-wb-import-scope>
          <button type="button" data-scope="global" class="is-active">所有朋友通用</button>
          <button type="button" data-scope="roles">稍后指定朋友</button>
        </div>
        <input type="hidden" name="scope" value="global">
      </div>
    </div>`;

    P().openModal('确认导入世界书', html, async form => {
      const name = form.querySelector('[name=name]').value.trim();
      if (!name) throw new Error('请填写世界书名称');
      const scope = form.querySelector('[name=scope]').value;
      const prevIds = new Set(books().map(b => b.id));
      await P().act('worldbook.import', { raw: text, name, fallbackName, scope });
      if (form.isConnected) {
        P().closeModal(false);
        const created = books().find(b => !prevIds.has(b.id));
        if (created) {
          entryFilter = 'all';
          P().showView('worldbook-detail', created.id);
        } else {
          P().refresh();
        }
      }
      P().toast('已成功导入 ' + Math.min(validCount, 200) + ' 条词条'+(scope==='roles'?'，请点「修改范围」绑定朋友后生效':''));
    }, '立即导入',undefined,'cancel',{lockWhileSaving:true});

    const form = document.querySelector('#overlay .modal-form');
    if (form) {
      form.querySelectorAll('[data-wb-import-scope] button').forEach(btn => {
        btn.onclick = () => {
          form.querySelectorAll('[data-wb-import-scope] button').forEach(el => el.classList.toggle('is-active', el === btn));
          form.querySelector('[name=scope]').value = btn.dataset.scope;
        };
      });
    }
  }

  function openRoleBinder(roleId) {
    const friend = roles().find(r => r.id === roleId);
    if (!friend) return;
    const all = books();
    const globalBooks = all.filter(b => b.scope === 'global');
    const customBooks = all.filter(b => b.scope === 'roles');
    const initialIds = new Set(customBooks.filter(b => (b.roleIds || []).includes(roleId)).map(b => b.id));

    let body = '';
    if (!all.length) {
      body = '<div class="wb-form"><p class="wb-form-tip">还没有创建世界书。前往「发现 → 世界书」创建或导入后，即可在这里快速绑定。</p><button type="button" class="primary-btn block-btn" data-wb-go-shelf>前往世界书</button></div>';
    } else {
      body = '<div class="wb-form">';
      if (globalBooks.length) {
        body += '<div class="wb-form-block"><div class="wb-form-label"><span>全局通用世界书</span><small>所有朋友自动生效</small></div>'
          + globalBooks.map(b => `<div class="wb-bind-global-row"><span>${esc(b.name)}</span><small>${b.enabled !== false ? (b.entries || []).length + ' 条 · 已启用' : '已暂停'}</small></div>`).join('')
          + '</div>';
      }
      if (customBooks.length) {
        body += '<div class="wb-form-block"><div class="wb-form-label"><span>指定朋友世界书</span><small>勾选即为 ' + esc(roleName(friend)) + ' 启用</small></div>'
          + customBooks.map(b => `<label class="rp-choice"><input type="checkbox" name="bookIds" value="${esc(b.id)}" ${initialIds.has(b.id) ? 'checked' : ''}><span>${esc(b.name)}<small class="wb-choice-sub">${(b.entries || []).length} 条${b.enabled === false ? ' · 总开关已关' : ''}</small></span></label>`).join('')
          + '</div>';
      } else {
        body += '<p class="wb-form-tip">当前世界书均为「所有朋友通用」，如需只给某位朋友单独生效，可在世界书内切换范围。</p>';
      }
      body += '<button type="button" class="secondary-btn block-btn" data-wb-go-shelf style="margin-top:12px">前往世界书管理</button></div>';
    }

    const onSave = customBooks.length ? async form => {
      const checked = new Set(Array.from(form.querySelectorAll('[name=bookIds]:checked'), el => el.value));
      const addBookIds = [...checked].filter(id => !initialIds.has(id));
      const removeBookIds = [...initialIds].filter(id => !checked.has(id));
      const changed = addBookIds.length || removeBookIds.length;
      if (changed) await P().act('worldbook.bindRole', { roleId, addBookIds, removeBookIds });
      if (form.isConnected) { P().closeModal(false); P().refresh(); }
      if (changed) P().toast('已更新关联世界书');
    } : undefined;

    P().openModal('关联世界书', body, onSave, '保存',undefined,'cancel',{lockWhileSaving:true});
    const goBtn = document.querySelector('#overlay [data-wb-go-shelf]');
    if (goBtn) {
      goBtn.onclick = async () => {
        P().closeModal(false);
        if (P().afterOverlayBack) await P().afterOverlayBack();
        P().showView('worldbooks');
      };
    }
  }

  function bind(name, arg) {
    if (name !== 'worldbooks' && name !== 'worldbook-detail') return;
    const view = document.querySelector('#view');
    if (!view) return;

    view.querySelectorAll('[data-wb-action]').forEach(el => {
      el.onclick = async event => {
        const action = el.dataset.wbAction;
        const id = el.dataset.id;
        const bookId = el.dataset.book;
        const toggle=action==='toggle-book'||action==='toggle-entry',toggleKey=action+':'+(bookId||'')+':'+id;
        const refreshToggle = enabled => {
          // A push can paint the saved switch before the HTTP response. A second
          // full render here would detach a tester the user has already focused.
          if (!el.isConnected) {
            const live = [...document.querySelectorAll('#view [data-wb-action="' + action + '"]')]
              .find(button => button.dataset.id === id && button.dataset.book === bookId);
            if (live?.getAttribute('aria-checked') === String(enabled)) return;
          }
          P().refresh();
        };
        if(toggle&&pendingToggles.has(toggleKey))return;
        if(toggle){pendingToggles.add(toggleKey);el.disabled=true;}
        if (action === 'toggle-book' || action === 'toggle-entry' || action === 'book-menu' || action === 'entry-menu') {
          event.stopPropagation();
        }
        try {
          switch (action) {
            case 'settings': openGlobalSettings(); break;
            case 'create-book': openBookModal(''); break;
            case 'import-json': {
              const inp = view.querySelector('#wb-import-file');
              if (inp) { inp.value = ''; inp.click(); }
              break;
            }
            case 'open-book': entryFilter = 'all'; P().showView('worldbook-detail', id); break;
            case 'book-menu': openBookMenu(id); break;
            case 'edit-scope': openBookModal(id); break;
            case 'toggle-book': {
              const current = books().find(b => b.id === id);
              if (!current) break;
              const next = current.enabled === false;
              await P().act('worldbook.toggle', { id, enabled: next });
              refreshToggle(next);
              break;
            }
            case 'resume-global': {
              await P().act('worldbook.settings.save', { enabled: true });
              P().refresh();
              P().toast('世界书已恢复开启');
              break;
            }
            case 'clear-search': searchTerm = ''; P().refresh(); break;
            case 'filter-entry': entryFilter = el.dataset.filter || 'all'; P().refresh(); break;
            case 'create-entry': openEntryModal(bookId, ''); break;
            case 'edit-entry': openEntryModal(bookId, id); break;
            case 'entry-menu': openEntryMenu(bookId, id); break;
            case 'toggle-entry': {
              const b = books().find(item => item.id === bookId);
              const e = b ? (b.entries || []).find(item => item.id === id) : null;
              if (!e) break;
              const next = e.enabled === false;
              await P().act('worldbook.entry.toggle', { bookId, entryId: id, enabled: next });
              refreshToggle(next);
              break;
            }
          }
        } catch (err) {
          P().toast(err && err.message ? err.message : '操作失败', true);
        } finally {
          if(toggle){pendingToggles.delete(toggleKey);if(el.isConnected)el.disabled=false;}
        }
      };
    });

    const searchInput = view.querySelector('#wb-search');
    if (searchInput) {
      const updateSearch = () => {
        searchTerm = searchInput.value;
        const start = searchInput.selectionStart, end = searchInput.selectionEnd;
        P().refresh();
        const next = document.querySelector('#wb-search');
        if (next) {
          next.focus({ preventScroll: true });
          if (typeof start === 'number' && typeof end === 'number') next.setSelectionRange(start, end);
        }
      };
      searchInput.oninput = ev => { if (!ev.isComposing) updateSearch(); };
      searchInput.oncompositionend = updateSearch;
    }

    const importFile = view.querySelector('#wb-import-file');
    if (importFile) {
      importFile.onchange = () => {
        const selected = importFile.files && importFile.files[0];
        importFile.value = '';
        if (selected) handleImportFile(selected);
      };
    }

    const testInp = view.querySelector('[data-wb-test-input]');
    if (testInp) {
      testInp.oninput = () => {
        testInput = testInp.value;
        updateLiveTester(view, name === 'worldbook-detail' ? arg : '');
      };
    }

    const roleSel = view.querySelector('[data-wb-test-role]');
    if (roleSel) {
      roleSel.oninput = roleSel.onchange = () => {
        if (testRoleId === roleSel.value) return;
        testRoleId = roleSel.value;
        updateLiveTester(view, '');
      };
    }
  }

  function reset() {
    searchTerm = '';
    entryFilter = 'all';
    testInput = '';
    testRoleId = '';
  }

  window.PipiWorldbooks = {
    render,
    bind,
    reset,
    openRoleBinder,
    countActiveBooksForRole,
  };
})();
