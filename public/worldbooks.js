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
  let previewTicket = 0, previewTimer, previewBudget;
  let importTicket = 0;
  const remotePreview = () => typeof P().api === 'function' && !P().isReadOnly?.();
  const pendingToggles = new Set();

  const books = () => (getState()?.worldbooks || []);
  const roles = () => (getState()?.roles || []);
  const roleName = role => role.remark || role.name;
  const wbSettings = () => Object.assign({}, DEFAULT_SETTINGS, getState()?.settings?.worldbook || {});

  const bookEmblemSvg = '<svg class="wb-emblem-svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 19.5v-15A2.5 2.5 0 0 1 6.5 2H20v20H6.5a2.5 2.5 0 0 1 0-5H20"/></svg>';
  const settingsSvg = '<svg class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9c.26.6.85 1 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1Z"/></svg>';
  const importSvg = '<svg class="wb-btn-ico" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><path d="m7 10 5 5 5-5"/><path d="M12 15V3"/></svg>';
  const plusSvg = '<svg class="wb-btn-ico" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 5v14M5 12h14"/></svg>';

  const heading = (title, right) => `<header class="topbar wb-header"><div class="header-leading"><button class="back-btn" data-action="back" aria-label="返回">${P().icons.back}</button></div><h2 class="title-centered">${esc(title)}</h2><div class="header-actions">${right || ''}</div></header>`;

  function estimateTokens(text) {
    return patterns.estimateTokens(text);
  }

  function previewMacroVars() {
    const st = getState();
    const role = testRoleId ? (st?.roles || []).find(r => r.id === testRoleId) : null;
    const card = role?.rolePersonaId && st.rolePersonas?.find(p => p.id === role.rolePersonaId);
    return {
      char: role ? role.name : '',
      user: (card?.userIdentity || '').trim().split('\n',1)[0].slice(0,80),
    };
  }

  function parseKeywordsInput(raw, maxCount, caseSensitive) {
    const parts = Array.isArray(raw) ? raw : String(raw || '').split(/[,，、\n]/);
    const seen = new Set();
    const out = [];
    for (let i = 0; i < parts.length; i++) {
      const item = parts[i].trim();
      if (!item) continue;
      const key = caseSensitive ? item : item.toLowerCase();
      if (seen.has(key)) continue;
      seen.add(key);
      out.push(item);
      if (Number.isFinite(maxCount) && item.length>40) throw new Error('单个关键词须在 40 字以内');
      if (out.length>maxCount) throw new Error('最多填写 '+maxCount+' 个关键词');
    }
    return out;
  }

  function parseRegexInput(raw, maxCount, caseSensitive) {
    const list = [...new Set(raw.split('\n').map(line => line.trim()).filter(Boolean))];
    if (list.length > maxCount) throw new Error('最多填写 ' + maxCount + ' 条正则表达式');
    for (const key of list) patterns.compile(patterns.expandMacros(key, { char: 'char', user: 'user' }, true), Boolean(caseSensitive));
    return list;
  }

  function localWindow() {
    const ai = getState()?.settings?.ai;
    const status = window.PipiChatReadiness?.status?.(ai);
    const model = status?.ready ? status.model : undefined;
    const maxContextTokens = model?.maxContextTokens || Math.min(model?.discovery?.maxContextTokens || model?.discovery?.maxInputTokens || 0, model?.discovery?.maxInputTokens || Infinity);
    return {model,maxContextTokens};
  }

  // In read-only mode only a local, single-message estimate is available.
  function localPreview(text) {
    const settings=wbSettings(),{model,maxContextTokens}=localWindow();
    const scopeBooks = books().filter(b => b.scope === 'global' || b.roleIds?.includes(testRoleId));
    const plan = patterns.planEntries(scopeBooks, settings, previewMacroVars(), () => text);
    return {...patterns.diagnostics(plan(patterns.tokenBudget(settings,maxContextTokens)),testRoleId,Infinity),
      paused:!settings.enabled,model:model?.model,maxContextTokens,local:true};
  }

  function scopeLabel(book) {
    if (book.scope !== 'roles') return '全局通用';
    const list = roles();
    const names = (book.roleIds || []).map(id => {
      const found = list.find(r => r.id === id);
      return found ? roleName(found) : '';
    }).filter(Boolean);
    if (!names.length) return '暂未指定朋友';
    if (names.length <= 2) return '已绑：' + names.join('、');
    return '已绑：' + names.slice(0, 2).join('、') + ' 等 ' + names.length + ' 人';
  }

  function posLabel(pos) {
    if (pos === 'before_char') return '角色设定前';
    if (pos === 'before_recent') return '最近对话前';
    return '角色设定后';
  }

  function diagnosticsHtml(res, preview=false) {
    if (res.paused) return '<span class="wb-tester-empty">世界书全局开关已关闭</span>';
    const names = new Map(books().map(book => [book.id,new Map((book.entries||[]).map(e=>[e.id,e.title]))]));
    const count = res.counts;
    const group = (key,label) => {
      const rows = res[key], skipped = key==='skipped';
      if (!count[key]) return `<span>${label} 0 条</span>`;
      const entries = rows.map(item=>{
        const title = names.get(item.bookId)?.get(item.id) || '已删除的词条';
        const reason = {constant:'常驻',keyword:'当前命中',recent:'近期命中',recursive:'联动'}[item.reason];
        const tag = reason ? reason+(skipped?'（已跳过） · ':' · ') : '';
        const cost = skipped ? '需约 '+item.tokens+' T' : item.tokens+' T';
        return `<div><span>${tag}${esc(title)}</span><small>${cost}</small></div>`;
      }).join('');
      const more = rows.length<count[key] ? `<small>仅展示前 ${rows.length} 条</small>` : '';
      const hint = skipped ? ` title="${count[key]} 条超出预算未注入"` : '';
      return `<details ${preview&&key==='selected'&&rows.length<=5?'open':''}><summary ${hint}>${label} ${count[key]} 条</summary><div class="wb-report-list">${entries}${more}</div></details>`;
    };
    const status = preview ? '预计带入' : '已带入';
    return `<div class="wb-report">${preview?'':`<span>世界书 · 约 ${res.usedTokens} / ${res.budget} T</span>`}${group('selected',status)}${group('skipped','空间不足跳过')}${group('unmatched','未匹配')}</div>`;
  }

  function recentHtml(rows) {
    if (!rows?.length) return '';
    const items = rows.map(({at,model,success,worldbook})=>{
      const role = roles().find(r=>r.id===worldbook.roleId);
      const stamp = new Date(at).toLocaleString('zh-CN',{month:'numeric',day:'numeric',hour:'2-digit',minute:'2-digit'});
      return `<details><summary>${esc(stamp)} · ${esc(role ? roleName(role) : '已删除的朋友')} · ${esc(model)}${success?'':'（调用失败）'}</summary>${diagnosticsHtml(worldbook)}</details>`;
    });
    return `<details class="wb-history"><summary>最近聊天记录 · 世界书用量</summary>${items.join('')}</details>`;
  }

  function renderTesterBox(book) {
    const restricted = book?.scope==='roles';
    const friendList = roles().filter(r=>!restricted||book.roleIds?.includes(r.id));
    if (!friendList.some(r=>r.id===testRoleId)) testRoleId = restricted ? friendList[0]?.id||'' : '';
    if (restricted&&!testRoleId) return '<p class="page-note">暂未指定朋友，请先在「修改范围」选择朋友。</p>';
    const choices = restricted ? [] : [['','全部通用世界书']];
    const rolePickerHtml = friendList.length&&window.PipiPicker?.select
      ? window.PipiPicker.select([...choices,...friendList.map(r=>[r.id,'与 '+roleName(r)+' 聊天'])],testRoleId,{label:'按朋友模拟',variant:'plain',attrs:{'data-wb-test-role':''}})
      : '';
    return `<section class="wb-tester" aria-label="试聊触发预览">
      <div class="wb-tester-head"><strong>${book?esc(book.name):'适用世界书'}</strong><span class="wb-tester-tok" data-wb-tok></span></div>
      ${rolePickerHtml ? `<div class="wb-tester-scope">${rolePickerHtml}</div>` : ''}
      <p class="wb-form-tip" data-wb-model></p>
      <input type="text" class="wb-tester-input" maxlength="8000" data-wb-test-input value="${esc(testInput)}" placeholder="输入一句模拟聊天" aria-label="输入模拟聊天内容">
      <div class="wb-tester-out" data-wb-test-out aria-live="polite">正在读取预算…</div>
      <div data-wb-recent></div>
    </section>`;
  }

  const testAction = '<button type="button" class="wb-test-btn" data-wb-action="tester" aria-haspopup="dialog">测触发</button>';
  const lamp = constant => `<i aria-hidden="true" class="wb-dot ${constant?'wb-blue':'wb-green'}"></i>`;
  function renderShelf() {
    const list = books();
    const settings = wbSettings();
    const rightAction = (list.length ? testAction : '')+`<button type="button" class="icon-btn" data-wb-action="settings" aria-label="世界书设置">${settingsSvg}</button>`;
    const fileInput = '<input type="file" id="wb-import-file" accept=".json,application/json" hidden>';
    const actions = `<div class="wb-quick-bar">
      <button type="button" class="wb-quick-btn wb-primary" data-wb-action="create-book">${plusSvg}<span>${list.length?'新建世界书':'新建'}</span></button>
      <button type="button" class="wb-quick-btn" data-wb-action="import-json">${importSvg}<span>导入 JSON</span></button>
    </div>`;
    if (!list.length) {
      return heading('世界书',rightAction)+`<div class="content page-content wb-page wb-blank">${fileInput}
        <div class="wb-empty">
          <div class="wb-empty-emblem">${bookEmblemSvg}</div>
          <h3>暂无世界书</h3>
          <p>新建一本世界书，或直接导入酒馆（SillyTavern）JSON 文件即可使用。</p>
          ${actions}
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
      const constant = entries.filter(e=>e.constant).length;
      const tokens = activeEntries.reduce((sum,e)=>sum+estimateTokens(e.content),0);
      const chips = entries.length ? `
        <span class="wb-tag wb-tag-const">${lamp(true)}常驻 ${constant}</span>
        <span class="wb-tag wb-tag-kw">${lamp(false)}关键词 ${entries.length-constant}</span>
        <span class="wb-tag wb-tag-muted">${activeEntries.length?'约 '+tokens+' T':'词条均已关闭'}</span>`
        : '<span class="wb-tag wb-tag-muted">暂无词条</span>';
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
          <span class="wb-card-scope">${esc(scopeLabel(book))}</span>
          <div class="wb-card-actions">
            <button type="button" class="wb-card-link" data-wb-action="open-book" data-id="${esc(book.id)}">进入词条 ›</button>
            <button type="button" class="wb-card-more" data-wb-action="book-menu" data-id="${esc(book.id)}" aria-label="${esc(book.name)}更多操作">${P().icons.more}</button>
          </div>
        </div>
      </article>`;
    }).join('');

    const pausedBanner = !settings.enabled
      ? '<div class="wb-paused-banner"><span>世界书已全局暂停，聊天暂不会注入词条</span><button type="button" data-wb-action="resume-global">恢复开启</button></div>'
      : '';

    return heading('世界书', rightAction) + `<div class="content page-content wb-page">
      ${fileInput}${actions}
      <div class="wb-search-bar"><label class="search-input-wrap">${P().icons.search}<input type="search" id="wb-search" value="${esc(searchTerm)}" placeholder="搜索书名、词条或触发词" aria-label="搜索世界书">${searchTerm ? '<button type="button" class="search-clear" data-wb-action="clear-search" aria-label="清除搜索">' + P().icons.close + '</button>' : ''}</label></div>
      ${pausedBanner}
      ${visible.length ? `<div class="wb-cards">${cardsHtml}</div>` : '<div class="wb-search-empty">没有找到匹配的世界书或词条</div>'}
    </div>`;
  }

  function renderBookDetail(bookId) {
    const book = books().find(b => b.id === bookId);
    if (!book) return heading('世界书') + '<div class="content page-content"><div class="empty ui-empty"><h3>这本世界书已删除</h3></div></div>';
    const allEntries = book.entries || [];
    const add = allEntries.length ? `<button type="button" class="icon-btn" data-wb-action="create-entry" data-book="${esc(book.id)}" aria-label="添加词条">${P().icons.add}</button>` : '';
    const rightAction = testAction+add+`<button type="button" class="icon-btn" data-wb-action="book-menu" data-id="${esc(book.id)}" aria-label="世界书操作">${P().icons.more}</button>`;
    const constCount = allEntries.filter(e => e.constant).length;
    const kwCount = allEntries.length - constCount;
    const filtered = allEntries.filter(e => {
      if (entryFilter === 'constant') return Boolean(e.constant);
      if (entryFilter === 'keyword') return !e.constant;
      return true;
    });
    const entriesHtml = filtered.map(entry => {
      const on = entry.enabled !== false;
      const tok = estimateTokens(entry.content);
      const keys = entry.keys||[];
      const weight = entry.order!=null&&entry.order!==100?' · 权重 '+entry.order:'';
      const secondary = entry.secondaryKeys?.length&&entry.secondaryMode!=='none'
        ? (entry.secondaryMode?.startsWith('not_')?'排除词':'次级词') : '';
      const tags = keys.slice(0,6).map(k=>`<span class="wb-tag wb-tag-kw">${esc(k)}</span>`).join('')+
        [keys.length>6?'+'+(keys.length-6):!keys.length?'未设关键词':'',entry.matchMode==='regex'?'正则':'',secondary]
          .filter(Boolean).map(t=>`<span class="wb-tag wb-tag-muted">${t}</span>`).join('');
      return `<article class="wb-entry-card${on ? '' : ' is-disabled'}" data-wb-entry-id="${esc(entry.id)}">
        <div class="wb-entry-head">
          <button type="button" class="wb-entry-open" data-wb-action="edit-entry" data-book="${esc(book.id)}" data-id="${esc(entry.id)}">
            <span class="wb-entry-title-row">${lamp(entry.constant)}<strong>${esc(entry.title)}</strong></span>
            ${entry.constant?`<span class="wb-entry-meta">每轮自动带入 · ${posLabel(entry.position)} · 约 ${tok} T${weight}</span>`:`<span class="wb-entry-keys">${tags}</span>`}
            <span class="wb-entry-snippet">${esc(entry.content)}</span>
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
            ${book.description ? `<p class="wb-detail-desc">${esc(book.description)}</p>` : ''}
            <button type="button" class="wb-scope-pill" data-wb-action="edit-scope" data-id="${esc(book.id)}">${esc(scopeLabel(book))} · 修改范围</button>
          </div>
          <button type="button" class="wb-switch-btn" role="switch" aria-checked="${book.enabled !== false}" aria-label="总开关" data-wb-action="toggle-book" data-id="${esc(book.id)}"><span class="native-switch ${book.enabled !== false ? 'on' : ''}"></span></button>
        </div>
      </section>
      ${book.scope==='roles'&&!(book.roleIds||[]).length?'<p class="page-note" role="status">这本世界书还未绑定朋友，暂未生效。点「修改范围」选择朋友后才会使用。</p>':''}

      ${allEntries.length ? `<div class="wb-filter-row">
        <div class="wb-filter-pills" role="tablist" aria-label="词条筛选">
          <button type="button" class="wb-filter-pill${entryFilter === 'all' ? ' is-active' : ''}" role="tab" aria-selected="${entryFilter==='all'}" data-wb-action="filter-entry" data-filter="all">全部 ${allEntries.length}</button>
          <button type="button" class="wb-filter-pill${entryFilter === 'constant' ? ' is-active' : ''}" role="tab" aria-selected="${entryFilter==='constant'}" data-wb-action="filter-entry" data-filter="constant">${lamp(true)}常驻 ${constCount}</button>
          <button type="button" class="wb-filter-pill${entryFilter === 'keyword' ? ' is-active' : ''}" role="tab" aria-selected="${entryFilter==='keyword'}" data-wb-action="filter-entry" data-filter="keyword">${lamp(false)}关键词 ${kwCount}</button>
        </div>
      </div>` : ''}

      ${allEntries.length
        ? (filtered.length
          ? `<div class="wb-entries">${entriesHtml}</div>`
          : '<div class="wb-search-empty">当前分类下还没有词条</div>')
        : `<div class="wb-empty wb-empty-compact">
            <div class="wb-empty-emblem">${bookEmblemSvg}</div>
            <h3>还没有词条</h3>
            <button type="button" class="primary-btn wb-empty-cta" data-wb-action="create-entry" data-book="${esc(book.id)}">＋ 添加词条</button>
          </div>`}

    </div>`;
  }

  function render(name, arg) {
    if (name === 'worldbooks') return renderShelf();
    if (name === 'worldbook-detail') return renderBookDetail(arg);
    return null;
  }

  function paintTester(view, bookId, res) {
    const tokEl = view.querySelector('[data-wb-tok]');
    const outEl = view.querySelector('[data-wb-test-out]');
    const modelEl = view.querySelector('[data-wb-model]');
    const recentEl = view.querySelector('[data-wb-recent]');
    previewBudget = res.budget;
    if (tokEl) tokEl.textContent = '约 ' + res.usedTokens + ' / ' + res.budget + 'T';
    // Keep the real combined budget and recursion decisions, but list this book's rows only.
    if (outEl) {
      const report={...res,counts:{...res.counts}};
      if (bookId) for (const key of ['selected','skipped','unmatched']) {
        report[key]=res[key].filter(item=>item.bookId===bookId);
        report.counts[key]=report[key].length;
      }
      outEl.innerHTML=diagnosticsHtml(report,true);
    }
    if (modelEl) {
      const scope = res.local ? '离线单句估算' : testRoleId ? '含近期聊天和全部适用词条' : '仅通用词条';
      const model = res.model ? res.model+' · '+res.maxContextTokens.toLocaleString('zh-CN')+' T'+(res.estimated?'（暂估）':'') : '未配置聊天模型，按设定预算预览';
      modelEl.textContent = model+' · '+scope+(bookId?' · 总预算，仅列本书':'');
    }
    if (recentEl && res.recent) {
      recentEl.innerHTML = recentHtml(res.recent);
      recentEl.dataset.loaded='1';
    }
  }

  function stopPreview() {
    previewTicket++;
    if (previewTimer) clearTimeout(previewTimer);
    previewTimer=undefined;
  }
  function openTester(bookId) {
    const book=bookId&&books().find(b=>b.id===bookId);
    P().openModal('试聊触发预览',renderTesterBox(book),undefined,null,stopPreview);
    const root=document.querySelector('#overlay > .page-editor');
    if (!root) return;
    root.classList?.add('model-sheet','wb-preview-sheet');
    bindTester(root,bookId);
  }

  function updateLiveTester(view,bookId,typing=false) {
    const ticket=++previewTicket, out=view.querySelector('[data-wb-test-out]');
    if (previewTimer) clearTimeout(previewTimer);
    if (!remotePreview()) return paintTester(view,bookId,localPreview(testInput));
    const recent=view.querySelector('[data-wb-recent]');
    if (!typing && recent) { recent.innerHTML=''; delete recent.dataset.loaded; }
    const current=()=>ticket===previewTicket && out?.isConnected!==false;
    const load=async()=>{
      if (!current()) return;
      try {
        const result=await P().api('/api/engine/worldbook/preview',{text:testInput,roleId:testRoleId,includeRecent:!recent?.dataset.loaded},'POST',false,{suppressFailure:true});
        if (current()) paintTester(view,bookId,result);
      } catch {
        if (current()) paintTester(view,bookId,localPreview(testInput));
      }
    };
    if (typing) previewTimer=setTimeout(()=>{previewTimer=undefined;void load();},300);
    else void load();
  }

  function openGlobalSettings() {
    const s = wbSettings();
    const isPresetVal = val => ['800', '1500', '3000'].includes(String(val));
    const initialCustom = !isPresetVal(s.tokenBudget);
    const html = `<div class="wb-form">
      <div class="wb-form-switch-row">
        <div><strong>启用世界书</strong><small>关闭后暂停注入世界书，保留原有数据</small></div>
        <label class="wb-check-toggle"><input type="checkbox" name="enabled" ${s.enabled ? 'checked' : ''}><span class="native-switch ${s.enabled ? 'on' : ''}"></span></label>
      </div>
      <div class="wb-form-block">
        <div class="wb-form-label is-stacked"><span>单轮上下文预算（Tokens）</span><small>范围 300 ~ 30000，防止挤爆历史聊天</small></div>
        <div class="wb-preset-row" role="group" aria-label="上下文预算档位">
          <button type="button" class="wb-preset-btn${s.tokenBudget === 800 ? ' is-active' : ''}" data-wb-budget="800" aria-pressed="${s.tokenBudget === 800}">精简 800</button>
          <button type="button" class="wb-preset-btn${s.tokenBudget === 1500 ? ' is-active' : ''}" data-wb-budget="1500" aria-pressed="${s.tokenBudget === 1500}">平衡 1500</button>
          <button type="button" class="wb-preset-btn${s.tokenBudget === 3000 ? ' is-active' : ''}" data-wb-budget="3000" aria-pressed="${s.tokenBudget === 3000}">丰富 3000</button>
          <button type="button" class="wb-preset-btn${initialCustom ? ' is-active' : ''}" data-wb-budget="custom" aria-pressed="${initialCustom}">自定义</button>
        </div>
        <div class="wb-budget-input-row">
          <input type="number" name="tokenBudget" min="300" max="30000" step="1" inputmode="numeric" value="${s.tokenBudget}" aria-label="单轮上下文预算 Tokens" required>
          <span class="wb-budget-unit" aria-hidden="true">Tokens</span>
        </div>
        <p class="wb-budget-han" data-wb-han aria-live="polite"></p>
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
      const tokenBudget = Number(form.querySelector('[name=tokenBudget]').value);
      const scanDepth = parseInt(form.querySelector('[name=scanDepth]').value, 10);
      if (!Number.isSafeInteger(tokenBudget) || tokenBudget < 300 || tokenBudget > 30000) throw new Error('单轮预算须在 300 ~ 30000 之间');
      if (!Number.isFinite(scanDepth) || scanDepth < 1 || scanDepth > 12) throw new Error('扫描条数须在 1 ~ 12 之间');
      await P().act('worldbook.settings.save', {
        enabled: form.querySelector('[name=enabled]').checked,
        tokenBudget,
        scanDepth,
        recursive: form.querySelector('[name=recursive]').checked,
        affectMoments: form.querySelector('[name=affectMoments]').checked,
      });
      previewBudget=undefined;
      if (form.isConnected) { P().closeModal(false); P().refresh(); }
      P().toast('世界书设置已保存');
    }, '保存',undefined,'cancel',{lockWhileSaving:true});
    const form = document.querySelector('#overlay .modal-form');
    if (form) {
      form.querySelectorAll('.wb-check-toggle input').forEach(inp => {
        inp.onchange = () => { inp.nextElementSibling.classList.toggle('on', inp.checked); };
      });
      const budgetInput = form.querySelector('[name=tokenBudget]');
      const hanEl = form.querySelector('[data-wb-han]');
      let customMode = initialCustom;
      const syncPresetActive = () => {
        const cur = String(budgetInput.value || '').trim();
        const num = cur ? Number(cur) : NaN;
        const valid = Number.isSafeInteger(num) && num >= 300 && num <= 30000;
        hanEl.textContent = valid ? '约 ' + Math.round(num / 0.6) + ' 汉字，实际以模型窗口为限' : '请输入 300 ~ 30000 之间的整数';
        hanEl.classList.toggle('is-error', !valid);
        const activeCustom = customMode || !isPresetVal(cur);
        form.querySelectorAll('[data-wb-budget]').forEach(el => {
          const hit = el.dataset.wbBudget === 'custom' ? activeCustom : !activeCustom && el.dataset.wbBudget === cur;
          el.classList.toggle('is-active', hit);
          el.setAttribute('aria-pressed', String(hit));
        });
      };
      form.querySelectorAll('[data-wb-budget]').forEach(btn => {
        btn.onclick = () => {
          if (btn.dataset.wbBudget === 'custom') {
            customMode = true;
            syncPresetActive();
            budgetInput.focus();
            budgetInput.select?.();
          } else {
            customMode = false;
            budgetInput.value = btn.dataset.wbBudget;
            syncPresetActive();
          }
        };
      });
      budgetInput.oninput = () => {
        customMode = !isPresetVal(String(budgetInput.value || '').trim());
        syncPresetActive();
      };
      syncPresetActive();
    }
  }

  function showCreatedBook(id) {
    // showView ignores requests while the modal's submit handler holds its save lock.
    entryFilter='all';
    searchTerm='';
    P().refresh();
    const show=()=>{
      if (document.querySelector('#view')?.dataset?.route==='worldbooks' && books().some(b=>b.id===id))
        P().showView('worldbook-detail',id);
    };
    if (P().afterOverlayBack) P().afterOverlayBack().then(show);
    else show();
  }

  function openBookModal(bookId) {
    importTicket++;
    const current = bookId ? books().find(b => b.id === bookId) : null;
    if (bookId && !current) return P().toast('这本世界书已删除');
    const existing = current && {...current,manualRoleIds:[...(current.manualRoleIds ?? current.roleIds ?? [])]};
    const requestId = existing ? undefined : crypto.randomUUID();
    const friendList = roles();
    const initialAccent = existing ? (existing.accent || ACCENTS[0]) : ACCENTS[books().length % ACCENTS.length];
    const initialScope = existing ? (existing.scope || 'global') : 'global';
    const selectedRoleSet = new Set(existing ? (existing.manualRoleIds ?? existing.roleIds ?? []) : []);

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
        manualRoleIds:roleIds,
      };
      if (existing) {
        const expectedFields = {};
        for (const key of ['name','description','accent']) {
          if (payload[key] === (existing[key] ?? '')) delete payload[key];
          else expectedFields[key] = existing[key] ?? null;
        }
        // Scope and manual readers are one choice. Checkbox order follows
        // the contacts list and may differ from the original binding order.
        if (scope === initialScope && roleIds.length === selectedRoleSet.size && roleIds.every(id => selectedRoleSet.has(id))) {
          delete payload.scope;
          delete payload.manualRoleIds;
        } else {
          expectedFields.scope = initialScope;
          expectedFields.manualRoleIds = existing.manualRoleIds;
        }
        payload.id = existing.id;
        payload.expectedFields = expectedFields;
      } else payload.requestId = requestId;
      const result = existing && !Object.keys(payload.expectedFields).length ? null : await P().act('worldbook.save', payload);
      if (form.isConnected) {
        P().closeModal(false);
        if (!existing && result?.createdId) {
          showCreatedBook(result.createdId);
          P().toast('世界书已创建，现在可以添加词条');
          return;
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

  function openWriter(content, updateCount) {
    const body=content.closest('.modal-body'), top=body.scrollTop;
    let field;
    P().openNestedPage('设定内容',`<textarea maxlength="20000" aria-label="设定内容" placeholder="写下词条设定…"></textarea>
      <div class="rp-word-count" data-wb-word-count></div>`,undefined,null,()=>{
      if (!content.isConnected) return;
      content.value=field.value;
      updateCount();
      body.scrollTop=top;
    });
    const root=document.querySelector('#overlay > .page-editor');
    root.classList.add('rp-writer','wb-writer');
    field=root.querySelector('textarea');
    field.value=content.value;
    field.oninput=()=>{root.querySelector('[data-wb-word-count]').textContent=contentStats(field.value).label;};
    field.oninput();
    field.focus({preventScroll:true});
  }

  function contentStats(value) {
    const tokens=estimateTokens(patterns.expandMacros(value,previewMacroVars(),false).trim());
    return {tokens,label:value.length+' / 20000 字 · 约 '+tokens+' T'};
  }

  function openEntryModal(bookId, entryId) {
    const book = books().find(b => b.id === bookId);
    if (!book) return;
    const entry = entryId ? (book.entries || []).find(e => e.id === entryId) : null;
    if (entryId && !entry) return P().toast('这条词条已删除');
    const existing = entry && {...entry,keys:entry.keys?.slice(),secondaryKeys:entry.secondaryKeys?.slice()};
    const requestId = existing ? undefined : crypto.randomUUID();
    const initialConstant = existing ? Boolean(existing.constant) : false;
    let chips = existing?.keys?.slice() || [];
    const initialContent = existing ? (existing.content || '') : '';
    const initialPos = existing ? (existing.position || (initialConstant ? 'after_char' : 'before_recent')) : 'before_recent';
    const initialOrder = existing && existing.order != null ? existing.order : 100;
    const initialDepth = existing && existing.scanDepth != null ? String(existing.scanDepth) : '';
    const initialMatchMode = existing ? (existing.matchMode || 'contains') : 'contains';
    const initialCase = existing ? Boolean(existing.caseSensitive) : false;
    const initialSecMode = existing ? (existing.secondaryMode || 'none') : 'none';
    const initialSecKeys = (existing?.secondaryKeys||[]).join('\n');
    const initialAllowInbound = existing ? !existing.excludeRecursion : true;
    const initialAllowOutbound = existing ? !existing.preventRecursion : true;
    const showCacheTip = !initialConstant && initialPos !== 'before_recent';

    const html = `<div class="wb-form wb-entry-form">
      <div class="wb-form-block">
        <div class="wb-form-label"><span>词条名称</span><small>仅自用检索</small></div>
        <input type="text" name="title" aria-label="词条名称" maxlength="50" value="${esc(existing?.title||'')}" placeholder="例如：校园规则" required>
      </div>
      <div class="wb-form-block">
        <div class="wb-form-label"><span>触发方式</span></div>
        <div class="wb-seg" data-wb-mode-seg>
          <button type="button" data-mode="const" aria-pressed="${initialConstant}" class="${initialConstant?'is-active':''}">${lamp(true)}蓝灯常驻</button>
          <button type="button" data-mode="kw" aria-pressed="${!initialConstant}" class="${!initialConstant?'is-active':''}">${lamp(false)}绿灯关键词</button>
        </div>
        <input type="hidden" name="constant" value="${initialConstant?'1':'0'}">
        <div class="wb-kw-area" data-wb-kw-area${initialConstant?' hidden':''}>
          <div class="wb-form-label"><span>触发关键词</span></div>
          <div class="wb-kw-chips" data-wb-kw-chips></div>
          <input type="hidden" name="keywordChips">
          <textarea class="wb-key-input" rows="1" name="keys" maxlength="2420" aria-label="触发关键词"></textarea>
          <p class="wb-form-tip" data-wb-regex-tip hidden>每行一条表达式，支持 /正则/i 或直接填表达式，例如 咖啡|拿铁。最多 120 字。</p>
        </div>
      </div>
      <div class="wb-form-block">
        <div class="wb-form-label wb-content-label"><span>设定内容</span><small data-wb-entry-count></small>
          <button type="button" data-wb-write>全屏写 ↗</button>
        </div>
        <textarea name="content" aria-label="设定内容" class="wb-textarea" maxlength="20000" placeholder="写下设定，支持 {{char}} 与 {{user}}…" required></textarea>
        <p class="wb-form-tip" data-wb-long-constant hidden>这条常驻设定会占用较多空间。可以写短些，或改成聊到关键词时生效。</p>
      </div>
      <details class="wb-adv-details">
        <summary>进阶规则（位置 · 权重 <span data-wb-order>${initialOrder}</span> · 排除词 · 正则）</summary>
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
            ${window.PipiPicker.select([['','跟随全局（'+wbSettings().scanDepth+' 条）'],...Array.from({length:12},(_,i)=>[String(i+1),'最近 '+(i+1)+' 条'])],initialDepth,{name:'scanDepth',label:'单独扫描消息数',variant:'plain'})}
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
            <textarea class="wb-key-input" rows="2" name="secondaryKeys" maxlength="1210" aria-label="辅助条件" placeholder="多个词用逗号、顿号或换行隔开，如：速溶、便利店">${esc(initialSecKeys)}</textarea>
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
      const raw = form.querySelector('[name=keys]').value;
      const keys = constant ? [] : parseKeys(matchMode==='regex'?raw:chips.concat(raw.split(/[,，、\n]/)),20);
      if (!title) throw new Error('请填写词条名称');
      if (!content.trim()) throw new Error('请填写设定内容');
      if (!constant && existing?.enabled!==false && !keys.length) throw new Error('关键词模式至少填写 1 个触发关键词');
      const orderVal = parseInt(form.querySelector('[name=order]').value, 10);
      const depthStr = form.querySelector('[name=scanDepth]').value;
      const secondaryMode = form.querySelector('[name=secondaryMode]').value;
      const secondaryRaw = form.querySelector('[name=secondaryKeys]').value;
      const secondaryKeys = constant||secondaryMode==='none'?[]:parseKeys(secondaryRaw===initialSecKeys&&matchMode!=='regex'
        ? existing?.secondaryKeys||[] : secondaryRaw,10);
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
      if (constant) {
        // Hidden trigger settings on imported constant entries must survive content-only edits.
        for (const key of ['keys','matchMode','caseSensitive','secondaryMode','secondaryKeys','scanDepth','excludeRecursion']) delete payload[key];
      }
      if (existing) {
        const expectedFields = {};
        for (const key of Object.keys(payload)) {
          if (key === 'bookId') continue;
          // The textarea displays both CRLF and CR as LF. A title edit must
          // leave the original bytes (or a newer version of them) alone.
          const initial = key === 'content' ? initialContent.replace(/\r\n?/g,'\n') : existing[key];
          if (JSON.stringify(payload[key]) === JSON.stringify(initial)) delete payload[key];
          else expectedFields[key] = existing[key] ?? null;
        }
        payload.id = existing.id;
        payload.expectedFields = expectedFields;
      } else payload.requestId = requestId;
      await P().act('worldbook.entry.save', payload);
      if (!existing) entryFilter='all';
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
      const isRegex=()=>matchSelect.value==='regex';
      const paintChips=()=>{
        form.querySelector('[name=keywordChips]').value=JSON.stringify(chips);
        chipsWrap.innerHTML=chips.map((key,i)=>`<span class="wb-kw-chip"><span>${esc(key)}</span><button type="button" data-wb-remove="${i}" aria-label="移除关键词${esc(key)}">×</button></span>`).join('');
      };
      const addKeys=()=>{
        if (isRegex()) return;
        const parts=keysInput.value.split(/[,，、\n]/);
        if (parts.length===1) return;
        keysInput.value=parts.pop();
        // Preserve distinct casing until the final match settings are known.
        chips=parseKeywordsInput(chips.concat(parts),Infinity,true);
        paintChips();
      };
      keysInput.oninput=event=>{if (!event.isComposing) addKeys();};
      keysInput.oncompositionend=addKeys;
      chipsWrap.onclick=event=>{
        const btn=event.target.closest('[data-wb-remove]');
        if (btn) {chips.splice(Number(btn.dataset.wbRemove),1);paintChips();}
      };
      let regex=initialMatchMode==='regex',lastRegexSecondary;
      if (regex) {keysInput.value=chips.join('\n');chips=[];}
      function syncMode(){
        if (isRegex()!==regex) {
          regex=isRegex();
          if (regex) {
            keysInput.value=chips.concat(keysInput.value.split(/[,，、\n]/)).map(s=>s.trim()).filter(Boolean).join('\n');
            chips=[];
            if (secondaryInput.value!==initialSecKeys && secondaryInput.value!==lastRegexSecondary)
              secondaryInput.value=secondaryInput.value.split(/[,，、\n]/).map(s=>s.trim()).filter(Boolean).join('\n');
          } else {
            // A comma inside a pattern (e.g. {2,3}) is not a delimiter.
            lastRegexSecondary=secondaryInput.value;
            chips=parseKeywordsInput(keysInput.value.split('\n'),Infinity,true);
            keysInput.value='';
          }
        }
        regexTip.hidden=!regex;
        keysInput.rows=regex?3:1;
        keysInput.placeholder=regex?'每行一条，如：咖啡|拿铁':'输入关键词，按回车、逗号或顿号添加';
        secondaryInput.placeholder=regex?'每行一条辅助正则':'多个词用逗号、顿号或换行隔开';
        paintChips();
      }
      syncMode();
      matchSelect.oninput=matchSelect.onchange=syncMode;
      const order=form.querySelector('[name=order]');
      order.oninput=()=>{form.querySelector('[data-wb-order]').textContent=order.value||'100';};
      posInput.onchange = () => { posTouched = true; syncCacheTip(); };

      const contentEl = form.querySelector('[name=content]');
      const countEl = form.querySelector('[data-wb-entry-count]');
      const applies=!testRoleId||book.scope!=='roles'||book.roleIds?.includes(testRoleId);
      const entryBudget=applies&&previewBudget!=null?previewBudget:patterns.tokenBudget(wbSettings(),localWindow().maxContextTokens);
      const updateCount = () => {
        const {tokens,label}=contentStats(contentEl.value);
        countEl.textContent=label;
        form.querySelector('[data-wb-long-constant]').hidden = form.querySelector('[name=constant]').value!=='1'
          || !patterns.longConstant(tokens,entryBudget);
      };
      contentEl.value=initialContent;
      form.querySelector('[data-wb-write]').onclick=()=>openWriter(contentEl,updateCount);
      contentEl.oninput = updateCount;
      updateCount();

      form.querySelectorAll('[data-wb-mode-seg] button').forEach(btn => {
        btn.onclick = () => {
          const isConst = btn.dataset.mode === 'const';
          form.querySelectorAll('[data-wb-mode-seg] button').forEach(el => {
            el.classList.toggle('is-active',el===btn);
            el.setAttribute('aria-pressed',String(el===btn));
          });
          form.querySelector('[name=constant]').value = isConst ? '1' : '0';
          updateCount();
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

  function importSkipNote(skipped) {
    const notes = [];
    if (skipped?.empty) notes.push('正文为空 ' + skipped.empty + ' 条');
    if (skipped?.invalid) notes.push('格式无效 ' + skipped.invalid + ' 条');
    if (skipped?.overLimit) notes.push('超出 200 条上限 ' + skipped.overLimit + ' 条');
    return notes.length ? '。跳过' + notes.join('、') : '';
  }

  async function handleImportFile(file, input) {
    const ticket = ++importTicket;
    const current = () => ticket === importTicket &&
      document.querySelector('#view[data-route="worldbooks"] #wb-import-file') === input &&
      !document.querySelector('#overlay > *');
    if (!file) return;
    if (file.size > 16 * 1024 * 1024) { P().toast('JSON 文件不能超过 16 MiB', true); return; }
    let text;
    try { text = await file.text(); } catch { if (current()) P().toast('无法读取所选文件', true); return; }
    if (!current()) return;
    let parsed;
    try { parsed = JSON.parse(text); } catch { P().toast('JSON 格式有误，请检查文件内容', true); return; }
    const fallbackName = file.name.replace(/\.json$/i, '').slice(0, 40) || '导入的世界书';
    let preview;
    try { preview = patterns.preflightImport(parsed, fallbackName); }
    catch (error) { P().toast(error.message, true); return; }
    const sourceLabel = preview.source === 'pipi' ? '屁屁机世界书' : '酒馆（SillyTavern）世界书';

    const html = `<div class="wb-form">
      <p class="wb-form-tip">已识别为 <strong>${sourceLabel}</strong>，将导入 <strong>${preview.entries.length}</strong> 条词条${importSkipNote(preview.skipped)}。</p>
      <div class="wb-form-block">
        <div class="wb-form-label"><span>导入后的世界书名称</span></div>
        <input type="text" name="name" maxlength="40" value="${esc(preview.name)}" required>
      </div>
      <div class="wb-form-block">
        <div class="wb-form-label"><span>生效范围</span></div>
        <div class="wb-seg" data-wb-import-scope>
          <button type="button" data-scope="global">所有朋友通用</button>
          <button type="button" data-scope="roles" class="is-active">稍后指定朋友</button>
        </div>
        <input type="hidden" name="scope" value="roles">
      </div>
    </div>`;

    const requestId = crypto.randomUUID();
    P().openModal('确认导入世界书', html, async form => {
      const name = form.querySelector('[name=name]').value.trim();
      if (!name) throw new Error('请填写世界书名称');
      const scope = form.querySelector('[name=scope]').value;
      const payload = { raw: text, name, fallbackName, scope, requestId };
      if (new TextEncoder().encode(JSON.stringify({type:'worldbook.import',payload})).length > 16 * 1024 * 1024)
        throw new Error('导入内容含包装超过 16 MiB，请精简后重试');
      const result = await P().act('worldbook.import', payload);
      if (form.isConnected) {
        P().closeModal(false);
        if (result?.createdId) showCreatedBook(result.createdId);
        else P().refresh();
      }
      if (!Number.isSafeInteger(result?.importedCount) || result.importedCount < 1) {
        return P().toast('服务器未返回导入条数，请在书架核对', true);
      }
      P().toast('已导入 ' + result.importedCount + ' 条词条' + importSkipNote(result.skipped) +
        (scope==='roles'?'。请点「修改范围」绑定朋友后生效':''));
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
            case 'tester': openTester(name==='worldbook-detail'?arg:''); break;
            case 'create-book': openBookModal(''); break;
            case 'import-json': {
              importTicket++;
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
        if (selected) handleImportFile(selected, importFile);
      };
    }

  }

  function bindTester(view,previewBook) {
    const testInp = view.querySelector('[data-wb-test-input]');
    if (testInp) {
      updateLiveTester(view,previewBook);
      testInp.oninput = () => {
        testInput = testInp.value;
        updateLiveTester(view,previewBook,true);
      };
    }

    const roleSel = view.querySelector('[data-wb-test-role]');
    if (roleSel) {
      roleSel.oninput = roleSel.onchange = () => {
        if (testRoleId === roleSel.value) return;
        testRoleId = roleSel.value;
        updateLiveTester(view,previewBook);
      };
    }
  }

  function reset() {
    importTicket++;
    stopPreview();
    previewBudget = undefined;
    searchTerm = '';
    entryFilter = 'all';
    testInput = '';
    testRoleId = '';
  }

  window.PipiWorldbooks = {
    diagnosticsHtml,
    render,
    bind,
    reset,
  };
})();
