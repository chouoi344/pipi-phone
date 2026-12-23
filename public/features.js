// SPDX-License-Identifier: GPL-3.0-only
(function () {
  'use strict';

  const ui = { month: '', category: 'all', flow: 'all', momentRole: 'all', albumTab: 'photos', albumStatusTimer: null, favoriteQuery: '', favoriteKind: 'all', favoriteSelection: null, favoriteScroll: 0 };
  function todayMonth() { const date = new Date(); return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}`; }
  const categories = ['餐饮', '购物', '交通', '居家', '娱乐', '医疗', '学习', '工资', '其他'];
  const paymentDrafts=new Map(),paymentDraftLifetime=10*60000;
  const P = () => window.Pipi;
  const state = () => P().getState() || {};
  const transactionById=id=>window.PipiStateSync?.index?window.PipiStateSync.index(state()).transactionsById.get(id):state().wallet?.transactions?.find(item=>item.id===id);
  const esc = value => P().esc(value == null ? '' : String(value));
  const icon = name => (P().icons && P().icons[name]) || '';
  // Original pencil mark for the custom ledger's writing action.
  const ledgerWriteIcon = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m14.8 4.2 5 5M4 20l1.5-5.8L16.6 3.1a1.8 1.8 0 0 1 2.5 0l1.8 1.8a1.8 1.8 0 0 1 0 2.5L9.8 18.5 4 20Z"/></svg>';
  const momentPrivatePublishIcon = '<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path fill-rule="evenodd" d="M7 9V6a5 5 0 0 1 10 0v3h1a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2v-9a2 2 0 0 1 2-2h1Zm3 0h4V6a2 2 0 0 0-4 0v3Zm2 4a2 2 0 0 0-1 3.73V19h2v-2.27A2 2 0 0 0 12 13Z"/></svg>';
  // Feature page icons use Lucide (ISC/MIT) in /icons/ui.
  const nativeIcon = name => `<span class="fw-feature-icon" aria-hidden="true" style="--fw-icon:url('/icons/ui/${name}.svg?v=0.16.4')"></span>`;
  const money = cents => (Number(cents || 0) / 100).toLocaleString('zh-CN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const today = () => { const date = new Date(); return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`; };
  const roles = () => state().roles || [];
  const person = id => id === 'me' ? { ...state().profile, name: state().profile?.name || '我' } : roles().find(r => r.id === id) || { name: '已删除的角色' };
  const label = id => person(id).remark || person(id).name || '未命名';
  const avatar = (id, size) => P().avatar(person(id), size || 40);
  const dateText = raw => { const date = new Date(raw); return Number.isNaN(date.getTime()) ? '' : date.toLocaleString('zh-CN', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' }); };
  const empty = (emoji, title, sub) => `<div class="feature-empty ui-empty"><strong>${esc(title)}</strong>${sub ? `<p>${esc(sub)}</p>` : ''}</div>`;
  const field = (name, title, input) => `<label class="feature-field"><span>${esc(title)}</span>${input}</label>`;
  const requestId = () => globalThis.crypto?.randomUUID?.() || `${Date.now()}-${Math.random().toString(36).slice(2)}`;
  const safeImage = value => (/^data:image\/(png|jpeg|jpg|webp|gif);base64,[a-z\d+/=\r\n]+$/i.test(String(value || '').trim()) || /^\/api\/media\/[a-f\d]{32,64}\.(png|jpg|jpeg|webp|gif)$/i.test(String(value || '').trim())) ? String(value).trim() : '';
  const safeAudio = value => { const s = String(value || '').trim(); return /^\/api\/media\/[a-f\d]{32,64}\.(webm|ogg|mp3|m4a|mp4|wav|aac|flac)$/i.test(s) ? s : /^data:audio\/(mpeg|mp3|wav|x-wav|ogg|webm|mp4|m4a|x-m4a|aac|flac|x-flac)(?:\s*;\s*codecs=[^;]+)?;base64,[a-z\d+/=\s]+$/i.test(s) ? s : ''; };
  const page = (title, html, submit, action) => P().openPage(title, html, submit, action);
  const closePage = notify => P().closePage(notify);
  // Navigation is declared by the page API, never patched into a Cancel button.
  function detailPage(title, html, back, ...classes) {
    let options;
    if (classes.length && typeof classes[classes.length - 1] === 'object') options = classes.pop();
    const open = options?.nested && document.querySelector('#overlay > .page-editor') ? P().openNestedPage : P().openPage;
    open(title, html, null, undefined, back, options?.animate === false ? { animate: false } : undefined);
    if (classes.length) document.querySelector('#overlay > .page-editor').classList.add(...classes);
  }
  function detailHeaderAction(selector) {
    const editor = document.querySelector('#overlay > .page-editor');
    const button = editor?.querySelector(selector), header = editor?.querySelector('.modal-header');
    if (!button || !header) return;
    const wrapper = button.parentElement;
    button.classList.add('feature-header-action');
    header.lastElementChild.replaceWith(button);
    if (wrapper.classList.contains('favorite-detail-toolbar')) wrapper.remove();
  }
  const unavailable = text => P().toast(text || '此功能暂未开放', true);
  function momentTime(raw) {
    const elapsed = Date.now() - new Date(raw).getTime();
    if (elapsed >= 0 && elapsed < 60000) return '刚刚';
    if (elapsed >= 0 && elapsed < 3600000) return `${Math.floor(elapsed / 60000)}分钟前`;
    if (elapsed >= 0 && elapsed < 86400000) return `${Math.floor(elapsed / 3600000)}小时前`;
    return dateText(raw);
  }
  function centsFromInput(value) {
    const text = String(value || '').trim();
    if (!/^\d{1,9}(?:\.\d{1,2})?$/.test(text)) throw new Error('请输入正确金额，最多保留两位小数');
    const [whole, decimal = ''] = text.split('.');
    const cents = Number(whole) * 100 + Number(decimal.padEnd(2, '0'));
    if (!Number.isSafeInteger(cents) || cents <= 0) throw new Error('金额必须大于 0');
    return cents;
  }
  function on(selector, event, callback, root = document) {
    root.querySelectorAll(selector).forEach(el => el.addEventListener(event, callback));
  }
  async function run(task) {
    try { return await task(); } catch (error) { P().toast(error.message || '操作失败，请稍后重试'); }
  }
  async function mutation(type, payload) {
    await P().act(type, payload);
    P().refresh();
  }
  function confirmDelete(title, description, action, options = {}) {
    if (P().confirmDialog) return P().confirmDialog(title, description, action, '删除', options);
    P().openModal(title, `<p class="feature-modal-copy">${esc(description)}</p>`, async () => { await action(); P().closeModal(); }, '确认删除');
  }
  async function fileData(file){return P().uploadImage(file);}

  // Layout measured from CoderMikeHe/WeChat (MIT), MHConstant.m,
  // MHMomentProfileView.m and MHMomentCommentToolView.m, master 52e0aad5.
  // Reference photographs, avatars and fonts are not bundled.
  const momentImages = item => (item.images || (item.image ? [item.image] : [])).filter(safeImage);
  const thumbnail=(source,size)=>P().imageThumbnail?.(source,size)||source;
  function momentNotices() {
    const notices = state().momentNotifications || [];
    if (!notices.length) return [];
    const posts = new Map((state().moments || []).map(post => [post.id, post]));
    return notices.filter(item => {
      const permissions = person(item.actorId).permissions || {}, post = posts.get(item.momentId);
      return !permissions.blocked && !permissions.onlyChat && !permissions.hideTheirMoments && (!post || visibleMoment(post));
    });
  }
  function visibleMoment(item, viewer = 'me') {
    if (viewer === 'me') {
      if (item.authorId === 'me') return true;
      const permissions = person(item.authorId).permissions || {};
      return !permissions.blocked && !permissions.onlyChat && !permissions.hideTheirMoments && window.PipiMomentVisibility.allows(item.visibility, 'me');
    }
    return window.PipiMomentVisibility.forRole(item, person(viewer));
  }
  const albumBatchSize = 72;
  function ownAlbumPhotos() {
    return (state().moments || []).filter(item => item.authorId === 'me')
      .sort((a,b) => new Date(b.createdAt) - new Date(a.createdAt))
      .flatMap(item => momentImages(item).map((image,index) => ({ item, image, index })));
  }
  function albumPhotoButtons(photos) {
    return photos.map(({ item, image, index }) => `<button type="button" data-album-photo="${esc(item.id)}" data-album-index="${index}" aria-label="查看${esc(dateText(item.createdAt))}的第${index + 1}张照片"><img src="${esc(thumbnail(image))}" data-image-original="${esc(image)}" alt="我的朋友圈照片" loading="lazy" decoding="async"></button>`).join('');
  }
  function renderMomentAlbum() {
    if (ui.albumTab === 'status') {
      const saved = state().profile?.status, current = saved?.expiresAt > Date.now() ? saved : null, history = state().statusHistory || [];
      return `<div class="feature-page moment-media-album moment-status-album">${current ? `<button class="moment-status-current" id="moment-current-status" data-action="open-status"><strong>当前状态</strong><span>${esc(current.description || '查看我的状态')}</span>${icon('chevron')}</button>` : ''}${history.length ? `<button class="moment-status-current" id="moment-status-history" data-action="status-history"><strong>历史状态</strong><span>${history.length}条</span>${icon('chevron')}</button>` : !current ? `<div class="moment-album-empty"><p>暂无状态</p><button type="button" id="moment-set-status" data-action="open-status">设个状态 ${icon('chevron')}</button></div>` : ''}</div>`;
    }
    const photos = ownAlbumPhotos();
    const timeline = `<button type="button" class="moment-album-link" id="moment-album-timeline">前往朋友圈 ${icon('chevron')}</button>`;
    if (!photos.length) return '<div class="feature-page moment-media-album"><div class="moment-album-empty"><p>暂无视频和图片</p>' + timeline + '</div></div>';
    // Keep the scrollable depth on an in-place refresh, but start fresh on a new visit.
    const limit = Math.max(albumBatchSize, globalThis.document?.querySelector?.('#view .moment-media-grid')?.childElementCount || 0);
    const more = photos.length > limit ? '<button type="button" class="moment-album-link" data-album-more>加载更多照片</button>' : '';
    return '<div class="feature-page moment-media-album"><div class="moment-media-grid">' + albumPhotoButtons(photos.slice(0,limit)) + '</div>' + more + timeline + '</div>';
  }
  function bindAlbumPhotos(grid) {
    grid.addEventListener('click',event => {
      const tile = event.target.closest('[data-album-photo]');
      if (!tile || !grid.contains(tile)) return;
      const item = state().moments.find(entry => entry.id === tile.dataset.albumPhoto);
      if (!item) return;
      const images = momentImages(item), index = Number(tile.dataset.albumIndex);
      if (images[index]) P().openPhoto(images[index], '我的朋友圈照片', { images, index });
    });
    const more = grid.parentElement.querySelector('[data-album-more]');
    if (!more) return;
    const content = grid.closest('.feature-content');
    let photos;
    function append() {
      const view = grid.closest('#view');
      if (!view || !more.isConnected) return;
      if (photos == null) photos = ownAlbumPhotos();
      const start = grid.childElementCount;
      const page = document.createElement('template');
      page.innerHTML = albumPhotoButtons(photos.slice(start,start+albumBatchSize));
      P().bindImageThumbnails?.(page.content);
      grid.append(page.content);
      P().optimizeListRows?.(view);
      if (grid.childElementCount >= photos.length) {
        content?.removeEventListener('scroll',nearBottom);
        more.remove();
      }
    }
    function nearBottom() {
      if (content.scrollHeight-content.clientHeight-content.scrollTop < content.clientHeight) append();
    }
    more.addEventListener('click',append);
    content?.addEventListener('scroll',nearBottom,{passive:true});
  }
  function bindMomentAlbum() {
    const title = document.querySelector('.topbar h2');
    title.innerHTML = `<span class="moment-album-tabs" role="tablist" aria-label="我的朋友圈"><button type="button" role="tab" data-album-tab="photos" aria-selected="${ui.albumTab === 'photos'}">朋友圈相册</button><button type="button" role="tab" data-album-tab="status" aria-selected="${ui.albumTab === 'status'}">状态</button></span>`;
    title.classList.add('moment-album-title');
    on('[data-album-tab]', 'click', event => { ui.albumTab = event.currentTarget.dataset.albumTab; P().refresh({resetScroll:true}); });
    on('#moment-album-timeline', 'click', () => P().replaceView('moments', { roleId: 'me' }));
    const grid = document.querySelector('#view .moment-media-grid');
    if (grid) bindAlbumPhotos(grid);
    const current = state().profile?.status;
    if (ui.albumTab === 'status' && current?.expiresAt > Date.now()) ui.albumStatusTimer = setTimeout(() => run(async () => {
      const album = document.querySelector('.moment-status-album'), result = await P().api('/api/state');
      P().setState(result.state || result); if (album?.isConnected) P().refresh();
    }), current.expiresAt - Date.now() + 30);
  }
  function renderOwnTimeline(list, append = false) {
    const groups = new Map(), todayKey = today();
    if (!append) groups.set(todayKey, []);
    list.forEach(item => { const date = new Date(item.createdAt), key = `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`; if (!groups.has(key)) groups.set(key, []); groups.get(key).push(item); });
    return `<div class="moment-own-timeline">${[...groups].map(([key, items]) => `<section class="moment-timeline-day" data-moment-day="${key}"><time>${key === todayKey ? '<strong>今天</strong>' : `<strong>${Number(key.slice(8))}</strong><span>${Number(key.slice(5, 7))}月${key.slice(0, 4) === todayKey.slice(0, 4) ? '' : ` ${key.slice(0, 4)}`}</span>`}</time><div class="moment-timeline-items">${key === todayKey && !append ? `<div class="moment-publish-tiles"><button type="button" id="moment-publish-public">${nativeIcon('camera-filled')}<span>发表</span></button><button type="button" id="moment-publish-private">${momentPrivatePublishIcon}<span>私密发表</span></button></div>${list.length ? '' : '<p class="moment-timeline-empty">发一条朋友圈<br>开始记录你的生活</p>'}` : ''}${items.map(item => { const images = momentImages(item); return `<button type="button" class="moment-timeline-entry" data-album-moment="${esc(item.id)}">${images.length ? `<span class="moment-timeline-photo"><img src="${esc(thumbnail(images[0]))}" data-image-original="${esc(images[0])}" alt="朋友圈照片" loading="lazy" decoding="async">${images.length > 1 ? `<small>共${images.length}张</small>` : ''}</span>` : ''}<span>${esc(item.content || '[图片]')}${Array.isArray(item.visibility) && !item.visibility.length ? `<small class="moment-timeline-private">${momentPrivacyIcon('self')}私密</small>` : ''}</span></button>`; }).join('')}</div></section>`).join('')}</div>`;
  }
  function searchOwnMoments() {
    const own = (state().moments || []).filter(item => item.authorId === 'me').sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt));
    detailPage('搜索朋友圈', `<div class="moment-own-search"><label class="moment-picker-search">${nativeIcon('search-outlined')}<input id="moment-own-query" type="search" placeholder="搜索我的朋友圈" aria-label="搜索我的朋友圈"></label><div id="moment-own-results"></div></div>`);
    const form = document.querySelector('#overlay > .page-editor .modal-form'), results = form.querySelector('#moment-own-results');
    const content = results.closest('.modal-body');
    let matches = [], shown = 0;
    function append() {
      if (shown >= matches.length) return;
      const page = matches.slice(shown,shown+40);
      shown += page.length;
      results.querySelector('[data-own-more]')?.remove();
      const rows = page.map(item => `<button type="button" class="moment-search-result" data-own-result="${esc(item.id)}"><span>${esc(item.content || '[图片]')}</span><small>${esc(dateText(item.createdAt))}</small></button>`).join('');
      const more = shown < matches.length ? '<button type="button" class="moment-album-link" data-own-more>加载更多动态</button>' : '';
      results.insertAdjacentHTML('beforeend',rows+more);
    }
    const draw = query => {
      const term = query.trim().toLocaleLowerCase();
      matches = term ? own.filter(item => `${item.content} ${item.location || ''}`.toLocaleLowerCase().includes(term)) : own;
      shown = 0;
      results.innerHTML = matches.length ? '' : '<p class="moment-selection-empty">没有符合条件的朋友圈</p>';
      if (content) content.scrollTop = 0;
      append();
    };
    results.addEventListener('click',event => {
      const button = event.target.closest('button');
      if (button?.dataset.ownResult) momentDetail(button.dataset.ownResult);
      else if (button?.hasAttribute('data-own-more')) append();
    });
    content?.addEventListener('scroll',() => {
      if (content.scrollHeight-content.clientHeight-content.scrollTop < 320) append();
    },{passive:true});
    on('#moment-own-query', 'input', event => draw(event.currentTarget.value), form); draw('');
  }
  const syncMomentRole=()=>{if(ui.momentRole!=='all'&&!roles().some(role=>role.id===ui.momentRole))ui.momentRole='all';};
  function momentList(arg){
    const friend=arg?.roleId&&roles().find(role=>role.id===arg.roleId),ownAlbum=arg?.roleId==='me';
    return [...(state().moments||[])].sort((a,b)=>new Date(b.createdAt)-new Date(a.createdAt)).filter(item=>visibleMoment(item,friend||ownAlbum||ui.momentRole==='all'?'me':ui.momentRole)).filter(item=>ownAlbum?item.authorId==='me':friend?item.authorId===friend.id:true);
  }
  const momentCardFrames=new WeakMap();
  const momentPages=new Map(),momentLikeDrafts=new Map();
  const momentPageKey=arg=>JSON.stringify([arg?.roleId||'',ui.momentRole]);
  const momentPageLimit=(arg,list)=>list.length>150?Math.min(list.length,momentPages.get(momentPageKey(arg))||150):list.length;
  const momentLikes=item=>momentLikeDrafts.has(item.id)?(momentLikeDrafts.get(item.id)?[...(item.likes||[]).filter(id=>id!=='me'),'me']:(item.likes||[]).filter(id=>id!=='me')):(item.likes||[]);
  const momentCardFrame=item=>{const author=person(item.authorId);return JSON.stringify([item.id,item.authorId,item.content,item.images,item.image,item.location,item.mentions,item.visibility,item.createdAt,author.name,author.remark,author.avatar]);};
  const momentPageFrame=(arg,list)=>JSON.stringify([arg?.roleId,ui.momentRole,state().profile.name,state().profile.avatar,state().profile.cover,roles().map(role=>[role.id,role.name,role.remark,role.avatar,role.cover,role.permissions]),list.map(momentCardFrame)]);
  // The old feed used a fake-world layout adaptation (see THIRD_PARTY_NOTICES.md).
  // Rebuild each surface from the local album, visibility and notification APIs.
  function unreadBanner(notices) {
    if (!notices.length) return '';
    const actor = notices[0].actorId;
    const contents = [avatar(actor, 28), '<span>' + notices.length + ' 条新消息</span>', icon('chevron')];
    return `<div class="moment-unread-wrap" data-actor="${esc(actor)}" data-count="${notices.length}"><button type="button" id="moment-unread-pill" class="moment-unread-pill">${contents.join('')}</button></div>`;
  }
  function momentCover(friend) {
    const profile = friend || state().profile || {};
    const owner = friend ? friend.id : 'me';
    const title = friend ? label(owner) : profile.name || '我';
    const src = safeImage(profile.cover);
    const photo = src ? `<img src="${esc(src)}" alt="${esc(friend ? title : '我')}的朋友圈封面">` : '';
    return [
      `<div class="moments-cover${src ? ' has-photo' : ''}">`,
      `<button type="button" id="moment-cover" data-cover-owner="${esc(owner)}" class="moments-cover-photo" aria-label="查看朋友圈封面">${photo}</button>`,
      `<div class="moments-profile"><strong>${esc(title)}</strong>${P().avatar(profile, 72)}</div>`,
      '</div>'
    ].join('');
  }
  function renderMoments(arg) {
    syncMomentRole();
    ui.momentArg = arg;
    const posts = momentList(arg);
    ui.momentFrame = momentPageFrame(arg, posts);
    const limit = momentPageLimit(arg, posts);
    const page = posts.slice(0, limit);
    const owner = arg?.roleId;
    const friend = owner && roles().find(entry => entry.id === owner);
    const own = owner === 'me';
    const kind = own ? ' own-album-page' : friend ? ' friend-moments-page' : '';
    const stream = [];
    if (!owner) stream.push(unreadBanner(momentNotices().filter(n => !n.read)));
    if (own) {
      stream.push(renderOwnTimeline(page));
    } else {
      const placeholder = friend ? '朋友还没有发表动态' : '暂无动态';
      stream.push('<div class="moment-list">', page.length ? page.map(renderMomentCard).join('') : empty('', placeholder, ''), '</div>');
    }
    if (limit < posts.length) stream.push('<button type="button" data-moment-more class="moment-album-link">加载更多动态</button>');
    return `<div data-moment-limit="${limit}" class="feature-page moments-page${kind}">${momentCover(friend)}<div class="moments-sheet">${stream.join('')}</div></div>`;
  }
  function postVisibilityBadge(scope) {
    let mode;
    if (Array.isArray(scope)) mode = scope.length ? 'some' : 'self';
    else if (scope?.exclude) mode = 'exclude';
    else return '';
    const text = {self:'私密', exclude:'不给谁看', some:'部分角色可见'}[mode];
    const mark = mode === 'some' ? nativeIcon('people-outlined') : momentPrivacyIcon(mode);
    return `<span class="moment-privacy" title="${text}" aria-label="${text}">${mark}</span>`;
  }
  function postGallery(post, key) {
    const images = momentImages(post);
    if (!images.length) return '';
    const variant = {1:' single-photo', 4:' four-photos'}[images.length] || '';
    const tiles = images.map((source, index) => {
      const preview = thumbnail(source);
      const responsive = preview === source ? '' : ` srcset="${esc(preview)} 1x,${esc(thumbnail(source, 640))} 2x"`;
      const image = `<img class="moment-photo" alt="朋友圈配图${index + 1}" data-image-original="${esc(source)}" loading="lazy" decoding="async" src="${esc(preview)}"${responsive}>`;
      return `<button type="button" data-photo="${key}" data-photo-index="${index}" class="moment-photo-btn" aria-label="查看朋友圈第${index + 1}张图片">${image}</button>`;
    });
    return `<div class="moment-photo-grid${variant}">${tiles.join('')}</div>`;
  }
  function postControls(key, liked) {
    const like = `<button type="button" data-like="${key}" aria-label="${liked ? '取消赞' : '赞'}" aria-pressed="${liked}">${nativeIcon('like-outlined')}<span>${liked ? '取消' : '赞'}</span></button>`;
    const comment = `<button type="button" data-comment="${key}" aria-label="评论">${nativeIcon('comment-outlined')}<span>评论</span></button>`;
    return `<details class="moment-actions"><summary aria-label="赞或评论">${nativeIcon('more-filled')}</summary><div class="moment-action-menu">${like}${comment}</div></details>`;
  }
  function renderMomentCard(post) {
    const key = esc(post.id);
    const mine = post.authorId === 'me';
    const collapsed = String(post.content || '').length > 180;
    const likes = momentLikes(post);
    const sections = [
      `<strong class="moment-author">${esc(label(post.authorId))}</strong>`,
      `<p class="moment-content${collapsed ? ' is-collapsed' : ''}">${esc(post.content)}</p>`
    ];
    if (collapsed) sections.push('<button type="button" class="moment-expand" aria-expanded="false">全文</button>');
    sections.push(postGallery(post, key));
    if (post.location) sections.push(`<p class="moment-location-label">${esc(post.location)}</p>`);
    if (mine && post.mentions?.length) sections.push(`<p class="moment-mentions-label">提醒了 ${esc(post.mentions.map(label).join('、'))}</p>`);
    const badge = mine ? postVisibilityBadge(post.visibility) : '';
    sections.push('<div class="moment-meta">', `<span class="moment-time">${esc(momentTime(post.createdAt))}${badge}</span>`);
    if (mine) sections.push(`<button type="button" data-delete-moment="${key}" class="moment-delete" aria-label="删除动态">删除</button>`);
    sections.push(postControls(key, likes.includes('me')), '</div>', renderMomentReactions(post, likes));
    return `<article data-moment-id="${key}" class="moment-card">${avatar(post.authorId, 44)}<div class="moment-main">${sections.join('')}</div></article>`;
  }
  const momentCommentIndex = moment => new Map((moment.comments || []).map(comment => [comment.id, comment]));
  function momentCommentNames(authorId, target) {
    const name = id => `<strong class="moment-comment-name">${esc(label(id))}</strong>`;
    return name(authorId) + (target ? `<span class="moment-reply-verb">回复</span>${name(target.authorId)}` : '');
  }
  function renderMomentReactions(post, likes) {
    const groups = [];
    if (likes.length) {
      const names = esc(likes.map(label).join('、'));
      groups.push(`<div class="moment-likes">${nativeIcon('like-outlined')}<span>${names}</span></div>`);
    }
    if (post.comments?.length) {
      // Only resolve a reply against this post's visible comments.
      const index = momentCommentIndex(post);
      const key = esc(post.id);
      groups.push('<div class="moment-comments">');
      for (const {id, authorId, replyTo, content} of post.comments) {
        const heading = momentCommentNames(authorId, index.get(replyTo));
        const action = `data-comment="${key}" data-comment-author="${esc(authorId)}" data-reply-to="${esc(id)}"`;
        groups.push(`<button type="button" class="moment-comment" ${action} aria-label="回复${esc(label(authorId))}">${heading}：${esc(content)}</button>`);
      }
      groups.push('</div>');
    }
    return groups.length ? '<div class="moment-reactions">' + groups.join('') + '</div>' : '';
  }
  function patchMomentReactions(card,item){
    const likes=momentLikes(item);
    const existing=card.querySelector('.moment-reactions'),html=renderMomentReactions(item,likes);
    if(existing?.outerHTML!==html){
      if(!html)existing?.remove();
      else{const template=document.createElement('template');template.innerHTML=html;const fresh=template.content.firstElementChild;if(existing)existing.replaceWith(fresh);else card.querySelector('.moment-main').append(fresh);bindMomentComments(fresh);}
    }
    const button=card.querySelector('[data-like]'),liked=likes.includes('me');
    if(button.getAttribute('aria-pressed')!==String(liked)){button.setAttribute('aria-pressed',String(liked));button.setAttribute('aria-label',liked?'取消赞':'赞');button.querySelector('span:last-child').textContent=liked?'取消':'赞';}
    const time=card.querySelector('.moment-time').firstChild,label=momentTime(item.createdAt);if(time.nodeValue!==label)time.nodeValue=label;
  }
  function patchMoments(root,arg){
    if(!root||arg?.roleId==='me')return false;
    syncMomentRole();const list=momentList(arg);if(ui.momentFrame!==momentPageFrame(arg,list))return false;
    const byId=new Map(list.map(item=>[item.id,item]));for(const card of root.querySelectorAll('[data-moment-id]'))patchMomentReactions(card,byId.get(card.dataset.momentId));
    const notices=!arg?.roleId?momentNotices().filter(item=>!item.read):[],old=root.querySelector('.moment-unread-wrap');
    if(!notices.length)old?.remove();
    else if(!old || old.dataset.count!==String(notices.length) || old.dataset.actor!==notices[0].actorId){
      const template=document.createElement('template');
      template.innerHTML=unreadBanner(notices);
      const fresh=template.content.firstElementChild;if(old)old.replaceWith(fresh);else root.querySelector('.moment-list').before(fresh);fresh.querySelector('button').onclick=momentNotifications;
    }
    return true;
  }

  function openMomentCamera() {
    P().actionSheet('', [
      { label: '拍摄', pickFile: () => chooseMomentPhoto(true) },
      { label: '从手机相册中选择', pickFile: () => chooseMomentPhoto(false) }
    ]);
  }
  function chooseMomentPhoto(camera) {
    P().pickFiles({ id: 'moment-camera-file', accept: 'image/*', multiple: !camera, capture: camera ? 'environment' : null }, (files, current) => run(async () => {
      if (!files.length) return;
      if (files.length > 9) throw new Error('每条朋友圈最多 9 张照片');
      const images = await Promise.all(files.map(file => fileData(file)));
      if (current() && document.querySelector('#view .moments-page')) composeMoment({ images });
    }));
  }
  const momentPrivacyOptions = [
    ['all', '公开', '所有朋友可见'], ['self', '私密', '仅自己可见'],
    ['some', '部分可见', '选中的朋友可见'], ['exclude', '不给谁看', '选中的朋友不可见']
  ];
  const momentFriends = () => roles().filter(role => !role.permissions?.blocked && !role.permissions?.onlyChat && !role.permissions?.hideMyMoments);
  // Original line icons for the audience controls; no native WeChat assets used.
  function momentPrivacyIcon(mode) {
    const paths = {
      all: '<circle cx="12" cy="12" r="8.4"/><ellipse cx="12" cy="12" rx="3.7" ry="8.4"/><path d="M3.6 12h16.8M5.2 7.2h13.6M5.2 16.8h13.6"/>',
      self: '<rect x="5.5" y="10" width="13" height="10" rx="1.3"/><path d="M8.1 10V6.8a3.9 3.9 0 0 1 7.8 0V10M12 14v2.8"/>',
      some: '<circle cx="9" cy="7.2" r="3.1"/><path d="M2.9 19v-2.4a6.1 6.1 0 0 1 12.2 0V19M16 4.4a3 3 0 0 1 0 5.8M17.5 12.2a5.3 5.3 0 0 1 3.6 5V19"/>',
      exclude: '<circle cx="9" cy="7.2" r="3.1"/><path d="M2.9 19v-2.4a6.1 6.1 0 0 1 12.2 0V19M16 4.4a3 3 0 0 1 0 5.8M17 15h5"/>'
    };
    return `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${paths[mode]}</svg>`;
  }
  function momentVisibility(privacy, friends = momentFriends()) {
    if (privacy.mode === 'all') return 'all';
    if (privacy.mode === 'self') return [];
    const ids = privacy[privacy.mode].filter(id => friends.some(friend => friend.id === id));
    if (!ids.length) throw new Error(privacy.mode === 'some' ? '请选择至少一位可见的朋友' : '请选择不给谁看的朋友');
    if (ids.length > 200) throw new Error('一次最多选择 200 位朋友');
    return privacy.mode === 'some' ? ids : {exclude:ids};
  }
  function momentSelectionPage(title, html, submit, cancel = false) {
    P().openNestedPage(title, `<div class="moment-selection">${html}</div>`, submit, '完成');
    const section = document.querySelector('#overlay > .page-editor');
    section.classList.add('moment-selection-page');
    if (cancel) {
      section.dataset.navigation = 'cancel';
      const button = section.querySelector('.modal-close');
      button.classList.remove('modal-back'); button.textContent = '取消'; button.setAttribute('aria-label', '取消');
    }
    return section.querySelector('.modal-form');
  }
  function momentTagGroups(friends) {
    const groups = new Map();
    friends.forEach(friend => (friend.tags || []).forEach(tag => {
      if (!groups.has(tag)) groups.set(tag, []);
      groups.get(tag).push(friend.id);
    }));
    return [...groups].sort((a, b) => a[0].localeCompare(b[0], 'zh-CN'));
  }
  function pickMomentTags(friends, initial, done) {
    const chosen = new Set(initial), groups = momentTagGroups(friends);
    const form = momentSelectionPage('选择标签', `<div class="moment-tag-list">${groups.map(([tag, ids], index) => `<label class="moment-picker-row"><span class="moment-tag-symbol" aria-hidden="true">${icon('tag') || nativeIcon('people-outlined')}</span><span><strong>${esc(tag)}</strong><small>${ids.length}位朋友</small></span><input type="checkbox" data-moment-tag="${index}" aria-label="${esc(tag)}"></label>`).join('') || '<p class="moment-selection-empty">暂无标签，可在通讯录的朋友资料中添加标签</p>'}</div>`, () => { done([...chosen]); closePage(); });
    const sync = () => {
      form.querySelectorAll('[data-moment-tag]').forEach(input => {
        const ids = groups[Number(input.dataset.momentTag)][1], count = ids.filter(id => chosen.has(id)).length;
        input.checked = count === ids.length; input.indeterminate = count > 0 && count < ids.length;
      });
      form.querySelector('.modal-submit').textContent = chosen.size ? `完成(${chosen.size})` : '完成';
    };
    on('[data-moment-tag]', 'change', event => {
      const input = event.currentTarget, ids = groups[Number(input.dataset.momentTag)][1];
      const next = new Set(chosen);
      ids.forEach(id => input.checked ? next.add(id) : next.delete(id));
      if (next.size > 200) { P().toast('每次最多选择 200 位朋友'); sync(); return; }
      chosen.clear(); next.forEach(id => chosen.add(id)); sync();
    }, form);
    sync();
  }
  function pickMomentFriends(title, friends, initial, done, cancel = true) {
    const chosen = new Set(initial.filter(id => friends.some(friend => friend.id === id)));
    const form = momentSelectionPage(title, `<label class="moment-picker-search">${nativeIcon('search-outlined')}<input type="search" id="moment-picker-query" placeholder="搜索" aria-label="搜索朋友"></label><button type="button" class="moment-picker-tag-entry" id="moment-picker-tags"><span>按标签选择</span>${icon('chevron')}</button><div class="moment-friend-list">${friends.map(friend => `<label class="moment-picker-row" data-moment-friend="${esc(friend.id)}">${P().avatar(friend, 36)}<span>${esc(friend.remark || friend.name)}</span><input type="checkbox" data-moment-choice="${esc(friend.id)}" aria-label="选择${esc(friend.remark || friend.name)}"></label>`).join('') || '<p class="moment-selection-empty">暂无可选择的朋友</p>'}</div>`, () => { done([...chosen]); closePage(); }, cancel);
    const sync = () => {
      form.querySelectorAll('[data-moment-choice]').forEach(input => { input.checked = chosen.has(input.dataset.momentChoice); });
      form.querySelector('.modal-submit').textContent = chosen.size ? `完成(${chosen.size})` : '完成';
    };
    on('[data-moment-choice]', 'change', event => {
      const input = event.currentTarget;
      if (input.checked && chosen.size === 200) { input.checked = false; P().toast('每次最多选择 200 位朋友'); return; }
      if (input.checked) chosen.add(input.dataset.momentChoice); else chosen.delete(input.dataset.momentChoice);
      sync();
    }, form);
    on('#moment-picker-query', 'input', event => {
      const query = event.currentTarget.value.trim().toLocaleLowerCase();
      form.querySelectorAll('[data-moment-friend]').forEach(row => {
        const friend = friends.find(entry => entry.id === row.dataset.momentFriend);
        row.hidden = ![friend.name, friend.remark, ...(friend.tags || [])].filter(Boolean).join(' ').toLocaleLowerCase().includes(query);
      });
    }, form);
    on('#moment-picker-tags', 'click', () => pickMomentTags(friends, [...chosen], ids => { chosen.clear(); ids.forEach(id => chosen.add(id)); sync(); }), form);
    sync();
  }
  function pickMomentPrivacy(current, done) {
    const draft = { mode: current.mode, some: [...current.some], exclude: [...current.exclude] };
    const form = momentSelectionPage('谁可以看', `<div class="moment-privacy-options" role="radiogroup" aria-label="谁可以看">${momentPrivacyOptions.map(([mode, title, note]) => `<button type="button" class="moment-privacy-option" data-moment-privacy="${mode}" role="radio" aria-checked="${mode === draft.mode}">${momentPrivacyIcon(mode)}<span><strong>${title}</strong><small>${note}</small></span><span class="moment-privacy-check" aria-hidden="true">${window.Pipi.uiIcon('check')}</span></button>`).join('')}</div><div class="moment-privacy-people" id="moment-privacy-people" hidden><button type="button" id="moment-privacy-contacts"><span>从通讯录选择</span>${icon('chevron')}</button><button type="button" id="moment-privacy-tags"><span>选择标签</span>${icon('chevron')}</button><p id="moment-privacy-summary"></p></div>`, () => { momentVisibility(draft); done(draft); closePage(); }, true);
    const sync = () => {
      form.querySelectorAll('[data-moment-privacy]').forEach(button => { button.setAttribute('aria-checked', String(button.dataset.momentPrivacy === draft.mode)); });
      const custom = draft.mode === 'some' || draft.mode === 'exclude';
      form.querySelector('#moment-privacy-people').hidden = !custom;
      form.querySelector('#moment-privacy-summary').textContent = custom && draft[draft.mode].length ? `已选择：${draft[draft.mode].map(label).join('、')}` : '尚未选择朋友';
    };
    const select = ids => { draft[draft.mode] = ids; sync(); };
    on('[data-moment-privacy]', 'click', event => { draft.mode = event.currentTarget.dataset.momentPrivacy; sync(); }, form);
    on('#moment-privacy-contacts', 'click', () => pickMomentFriends(draft.mode === 'some' ? '部分可见' : '不给谁看', momentFriends(), draft[draft.mode], select, false), form);
    on('#moment-privacy-tags', 'click', () => pickMomentTags(momentFriends(), draft[draft.mode], select), form);
    sync();
  }
  // Old WebViews ignore field-sizing. Measure only for these clients, including
  // when an existing note opens or the available text width changes.
  function fitWritingArea(input) {
    if (window.CSS?.supports?.('field-sizing: content')) return;
    let width;
    const fit = () => {
      if (!input.clientWidth) return;
      width = input.clientWidth;
      const top = input.scrollTop;
      input.style.height = 'auto';
      input.style.height = (input.scrollHeight + input.offsetHeight - input.clientHeight) + 'px';
      input.scrollTop = top;
    };
    fit();
    input.addEventListener('input', fit);
    if (window.ResizeObserver) {
      const observer = new ResizeObserver(() => { if (width !== input.clientWidth) fit(); });
      observer.observe(input);
    }
  }
  function submission(draft,payload){
    const signature=JSON.stringify(payload);
    if(draft.signature!==signature||!draft.requestId){
      draft.signature=signature;draft.requestId=requestId();
    }
    return {...payload,requestId:draft.requestId};
  }
  function composeMoment(options = {}) {
    const submissionDraft={};
    const images = [...(options.images || (options.image ? [options.image] : []))];
    let imagesLoading = false;
    let privacy = { mode: options.visibility === 'self' ? 'self' : 'all', some: [], exclude: [] }, mentions = [];
    const privatePost = options.visibility === 'self';
    const emptyPost = '写点什么，或添加照片';
    P().openModal(privatePost ? '私密发表' : '发表朋友圈', `<div class="moment-compose"><textarea name="content" class="moment-compose-text" rows="3" maxlength="3000" placeholder="这一刻的想法…" aria-label="动态内容"></textarea><div class="moment-compose-photos"${options.textOnly ? ' hidden' : ''}><div id="moment-photo-items" class="compose-photo-grid"></div><label class="moment-add-photo" aria-label="添加照片"><span aria-hidden="true">${window.Pipi.uiIcon('plus')}</span><input id="moment-image-input" type="file" accept="image/*" multiple></label></div><div class="moment-compose-cells"><label class="moment-compose-cell">${icon('location')}<span>所在位置</span><input name="location" id="moment-location" maxlength="120" placeholder="不显示" aria-label="所在位置文字标签"></label><button type="button" class="moment-compose-cell" id="moment-visibility" aria-haspopup="dialog">${momentPrivacyIcon(privacy.mode)}<span>谁可以看</span><small>${privacy.mode === 'all' ? '公开' : '私密'}</small>${icon('chevron')}</button><button type="button" id="moment-mention" class="moment-compose-cell" aria-haspopup="dialog"><span class="moment-mention-mark" aria-hidden="true">@</span><span>提醒谁看</span><small>未选择</small>${icon('chevron')}</button></div></div>`, async form => {
      if (imagesLoading) throw new Error('图片正在处理，请稍候再发表');
      const data = new FormData(form), content = String(data.get('content') || '').trim();
      if (!content && !images.length) throw new Error(emptyPost);
      const visibility = momentVisibility(privacy);
      const available = momentFriends().map(friend => friend.id);
      mentions = mentions.filter(id => available.includes(id));
      const {allows} = window.PipiMomentVisibility;
      if (mentions.some(id => !allows(visibility, id))) throw new Error('提醒的朋友需要在可见范围内');
      const storedScope = visibility.exclude && P().supportsMomentExclusions?.() === false ? momentFriends().filter(friend => allows(visibility, friend.id)).map(friend => friend.id) : visibility;
      await mutation('moment.create', submission(submissionDraft,{ content, images, visibility:storedScope, location: String(data.get('location') || '').trim(), mentions }));
      if (form.isConnected) closePage();
    }, privatePost ? '私密发表' : '发表');
    const form = document.querySelector('#overlay > .page-editor .modal-form');
    form.parentElement.classList.add('moment-compose-page');
    const postText = form.querySelector('.moment-compose-text');
    fitWritingArea(postText);
    const clearResolvedError = () => {
      const error = form.querySelector('.modal-error');
      if (error.textContent === emptyPost && (postText.value.trim() || images.length)) error.textContent = '';
    };
    postText.addEventListener('input', clearResolvedError);
    const drawImages = () => {
      form.querySelector('#moment-photo-items').innerHTML = images.map((image, index) => `<div class="compose-photo-item"><button type="button" data-preview-image="${index}" aria-label="预览第${index + 1}张照片"><img src="${esc(image)}" alt="待发布照片${index + 1}"></button><button type="button" data-remove-image="${index}" class="compose-photo-remove" aria-label="移除第${index + 1}张照片">${icon('close')}</button><div class="compose-photo-order"><button type="button" data-move-image="${index}" data-step="-1"${index ? '' : ' disabled'} aria-label="第${index + 1}张照片前移">${icon('back')}</button><span>${index + 1}</span><button type="button" data-move-image="${index}" data-step="1"${index === images.length - 1 ? ' disabled' : ''} aria-label="第${index + 1}张照片后移">${icon('chevron')}</button></div></div>`).join('');
      form.querySelector('.moment-add-photo').hidden = images.length === 9;
      clearResolvedError();
      on('[data-preview-image]', 'click', e => { const index = Number(e.currentTarget.dataset.previewImage); P().openPhoto(images[index], '待发布照片', { images, index }); }, form);
      on('[data-remove-image]', 'click', e => { images.splice(Number(e.currentTarget.dataset.removeImage), 1); drawImages(); }, form);
      on('[data-move-image]', 'click', e => { const index = Number(e.currentTarget.dataset.moveImage), next = index + Number(e.currentTarget.dataset.step); [images[index], images[next]] = [images[next], images[index]]; drawImages(); }, form);
    };
    drawImages();
    on('#moment-image-input', 'change', e => run(async () => {
      const input = e.target, files = [...input.files];
      if (!files.length || imagesLoading) return;
      if (images.length + files.length > 9) { input.value = ''; throw new Error('每条朋友圈最多 9 张照片'); }
      const submit = form.querySelector('.modal-submit');
      imagesLoading = input.disabled = submit.disabled = true;
      try {
        const additions = await Promise.all(files.map(file => fileData(file)));
        if (form.isConnected) { images.push(...additions); drawImages(); }
      } finally {
        input.value = '';
        imagesLoading = input.disabled = submit.disabled = false;
      }
    }), form);
    const updateMentions = () => {
      form.querySelector('#moment-mention').hidden = privacy.mode === 'self';
      form.querySelector('#moment-mention small').textContent = mentions.length ? mentions.map(label).join('、') : '未选择';
    };
    updateMentions();
    on('#moment-visibility', 'click', () => pickMomentPrivacy(privacy, next => {
      privacy = next;
      const visibility = momentVisibility(privacy), previous = mentions.length;
      mentions = mentions.filter(id => window.PipiMomentVisibility.allows(visibility, id));
      const option = momentPrivacyOptions.find(([mode]) => mode === privacy.mode);
      form.querySelector('#moment-visibility').innerHTML = `${momentPrivacyIcon(privacy.mode)}<span>谁可以看</span><small>${option[1]}</small>${icon('chevron')}`;
      if (privatePost) {
        form.querySelector('.modal-header h3').textContent = privacy.mode === 'self' ? '私密发表' : '发表朋友圈';
        form.querySelector('.modal-submit').textContent = privacy.mode === 'self' ? '私密发表' : '发表';
      }
      updateMentions();
      if (mentions.length < previous) P().toast('已移除不在可见范围内的提醒朋友');
    }), form);
    on('#moment-mention', 'click', () => {
      const visibility = momentVisibility(privacy), friends = momentFriends().filter(friend => window.PipiMomentVisibility.allows(visibility, friend.id));
      pickMomentFriends('提醒谁看', friends, mentions, ids => { mentions = ids; updateMentions(); });
    }, form);
  }
  function generateMoment() {
    if (!roles().length) return P().toast('请先在“通讯录 → 新的朋友”添加朋友');
    const draft = {};
    P().openModal('邀请角色发动态', `<div class="moment-invite">${window.PipiPicker.select(roles().map(role=>[role.id,role.remark||role.name]),roles()[0].id,{name:'roleId',label:'选择角色'})}<div class="feature-callout">将真实调用当前配置的聊天模型，可能产生模型用量。未配置模型时无法生成。</div><p class="feature-note">使用该角色的人设和独立会话上下文，不读取现实账本。</p></div>`, async form => {
      const result = await P().api('/api/moments/generate', submission(draft, { roleId: new FormData(form).get('roleId') }));
      if (result.state) P().setState(result.state);
      if (form.isConnected) P().closeModal(); P().refresh();
      P().toast('已邀请，生成后会出现在朋友圈');
    }, '生成', manageMoments);
    document.querySelector('.page-editor .modal-submit')?.setAttribute('aria-label', '调用模型并生成角色动态');
  }
  function manageMoments() {
    syncMomentRole();
    detailPage('朋友圈管理', `<div class="moment-management">${window.PipiPicker.select([['all','我的朋友圈'],...roles().map(role=>[role.id,(role.remark||role.name)+'的可见动态'])],ui.momentRole,{id:'moment-role-filter',label:'查看动态'})}<button type="button" class="moment-management-cell cell" id="moment-generate"><span class="cell-body cell-title">邀请角色发动态</span>${icon('chevron')}</button></div>`, undefined, 'moment-management-modal');
    on('#moment-role-filter', 'change', e => {
      const origin = history.state?.route;
      ui.momentRole = e.target.value;
      closePage();
      if (origin?.name === 'moments' && !origin.arg?.roleId) P().refresh({ resetScroll: true });
      else P().showView('moments');
    });
    on('#moment-generate', 'click', generateMoment);
  }
  const savingMomentCovers = new Set();
  function chooseOwnCover() {
    if (savingMomentCovers.has('me')) return P().toast('正在保存朋友圈封面，请稍候');
    P().pickFiles({ accept: 'image/*' }, ([file]) => run(() => {
      if (document.querySelector('#view .moments-page') && ui.momentArg?.roleId === 'me') previewCover('me', file);
    }));
  }
  function previewCover(ownerId = 'me', selectedFile) {
    detailPage('朋友圈封面', '<div class="moment-cover-detail"><div class="moment-cover-display"></div><button type="button" id="moment-cover-change">更换相册封面</button><input type="file" id="moment-cover-file" accept="image/*" hidden></div>');
    const detail = document.querySelector('.moment-cover-detail');
    const display = detail.querySelector('.moment-cover-display');
    const change = detail.querySelector('#moment-cover-change');
    const input = detail.querySelector('#moment-cover-file');
    let selection = 0;
    function updatePreview() {
      const cover = safeImage(person(ownerId).cover);
      display.innerHTML = cover ? `<button type="button" id="moment-cover-full"><img class="feature-full-image" src="${esc(cover)}" alt="朋友圈封面"></button>` : '<div class="moment-cover-empty">尚未设置封面</div>';
      on('#moment-cover-full', 'click', () => P().openPhoto(cover, '朋友圈封面'), display);
    }
    updatePreview();
    const applyFile = file => run(async () => {
      const current = ++selection;
      const isCurrent = () => detail.isConnected && !detail.closest('[inert]') && current === selection;
      if (!file || !isCurrent()) return;
      const cropped = await window.PipiLifeCrop.pick(file, 'cover', {isCurrent, parent:detail, cardGuide:false});
      if(!cropped||!isCurrent())return;
      const cover=await P().uploadImageData(cropped);
      if (!isCurrent() || savingMomentCovers.has(ownerId)) return;
      savingMomentCovers.add(ownerId);
      change.disabled = true;
      try {
        await mutation(ownerId === 'me' ? 'profile.save' : 'role.save', ownerId === 'me' ? { cover } : { id: ownerId, cover });
        if (isCurrent()) updatePreview();
        P().toast('朋友圈封面已更换');
      } finally {
        savingMomentCovers.delete(ownerId);
        change.disabled = false;
      }
    });
    change.onclick = () => {
      if (savingMomentCovers.has(ownerId)) return P().toast('正在保存朋友圈封面，请稍候');
      input.value = '';
      input.click();
    };
    input.onchange = () => {
      const file = input.files[0];
      input.value = '';
      applyFile(file);
    };
    if (selectedFile) applyFile(selectedFile);
  }
  function momentDetail(id, commentId, fresh) {
    const item = fresh || state().moments.find(entry => entry.id === id);
    if (!item || !visibleMoment(item)) return P().toast('这条朋友圈已无法查看');
    const open = document.querySelector('.page-editor') ? P().openNestedPage : P().openPage;
    open('详情', `<div class="moment-detail" data-detail-moment="${esc(id)}">${renderMomentCard(item)}</div>`, null, undefined, () => closeComment());
    const detail = document.querySelector('.moment-detail');
    bindMomentCards(detail);
    watchDetail(detail,()=>{
      const current=state().moments.find(m=>m.id===id);
      return JSON.stringify(current&&visibleMoment(current)?current:current?'hidden':null);
    },()=>refreshMomentDetail(id));
    if (commentId) requestAnimationFrame(() => {
      const row = detail.querySelector(`[data-reply-to="${CSS.escape(commentId)}"]`);
      if (!row?.isConnected) return;
      row.scrollIntoView({block:'center', behavior:'instant'});
      row.classList.add('is-notification-target');
      setTimeout(() => row.classList.remove('is-notification-target'), 2400);
    });
  }
  function refreshMomentDetail(id) {
    const detail = document.querySelector('.moment-detail');
    if (!detail || detail.dataset.detailMoment !== id) return;
    const item = state().moments.find(entry => entry.id === id);
    if (item && !visibleMoment(item)) {
      detail.innerHTML = '<p class="feature-empty">这条朋友圈已无法查看</p>';
      return;
    }
    const card=detail.querySelector('.moment-card');if(item&&card&&momentCardFrames.get(card)===momentCardFrame(item)){patchMomentReactions(card,item);return;}
    const expanded = captureMomentExpansion(detail);
    detail.innerHTML = item ? renderMomentCard(item) : '<p class="feature-empty">这条朋友圈已删除</p>';
    restoreMomentExpansion(detail, expanded);
    bindMomentCards(detail);
  }
  function momentNotifications() {
    const notifications = [...momentNotices()].sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt));
    const moments = new Map(state().moments.map(moment => [moment.id,moment])), indexes = new Map();
    const rows = notifications.map(item => {
      const moment = moments.get(item.momentId), photos = moment && momentImages(moment);
      let target, commentId;
      // Notification IDs carry the exact comment ID, even for repeated messages by one friend.
      if (moment && item.type === 'comment') {
        const prefix = `comment:${moment.id}:`;
        if (!indexes.has(moment.id)) indexes.set(moment.id, momentCommentIndex(moment));
        const comments = indexes.get(moment.id);
        const comment = item.id.startsWith(prefix) && comments.get(item.id.slice(prefix.length));
        if (comment && comment.authorId === item.actorId) {
          commentId = comment.id;
          target = comments.get(comment.replyTo);
        }
      }
      const text = item.type === 'like' ? '赞了这条朋友圈' : item.type === 'mention' ? '提醒你看朋友圈' : item.content || '评论了朋友圈';
      const location = commentId ? ` data-notification-comment="${esc(commentId)}"` : '';
      return `<button type="button" class="moment-notification${item.read ? '' : ' is-unread'}" data-notification-moment="${esc(item.momentId)}"${location}>${avatar(item.actorId, 40)}<span><span class="moment-notification-names">${momentCommentNames(item.actorId, target)}</span><span>${esc(text)}</span><small>${esc(dateText(item.createdAt))}</small></span>${photos?.length ? `<img src="${esc(photos[0])}" alt="朋友圈照片">` : `<span class="notification-content">${esc(moment?.content || '朋友圈已删除')}</span>`}</button>`;
    });
    detailPage('消息', `<div class="moment-notifications">${rows.join('') || empty('', '暂无消息', '真实发生的赞、评论和提醒会保存在这里')}</div>`);
    on('[data-notification-moment]', 'click', e => momentDetail(e.currentTarget.dataset.notificationMoment, e.currentTarget.dataset.notificationComment));
    const ids = notifications.filter(item => !item.read).map(item => item.id);
    if (ids.length) run(async () => { for (let index = 0; index < ids.length; index += 100) await P().act('moment.notifications.read', { ids: ids.slice(index, index + 100) }); P().refresh(); });
  }
  // Drafts live only for this signed-in session. One submission owns one
  // editor, so its late response can't dismiss another moment's reply.
  const commentDrafts = new Map();
  // Only this tab may recover these drafts. Never persist image bytes, quote
  // snapshots, DOM nodes or complete requests. Offline startup must first
  // confirm the same login with the server before showing anything.
  const recoveryKeys={failed:'pipi.tab.failed',comments:'pipi.tab.comments'};
  let recoveryScope='',failedDrafts,commentWriteWarning='';
  const draftId=value=>typeof value==='string'&&/^[a-zA-Z0-9_-]{1,128}$/.test(value);
  function safeFailedDraft(item){
    if(!item||!draftId(item.roleId)||!draftId(item.requestId)||typeof item.text!=='string'||item.text.length>16000)return;
    const {roleId,requestId,text,image='',quote='',stickerId='',imageMeta}=item;
    if((quote&&!draftId(quote))||(stickerId&&!draftId(stickerId))||(!text&&!image))return;
    const {thumb,modelImage}=imageMeta||{};
    for(const url of [image,thumb,modelImage]){
      if(url!==undefined&&url!==''&&(typeof url!=='string'||!/^\/api\/media\/[a-f0-9]{32,64}\.(?:png|jpe?g|webp|gif)$/i.test(url)))return;
    }
    return {roleId,requestId,text,image,quote,stickerId,imageMeta:image?{thumb,modelImage}:null};
  }
  function readDrafts(key){
    let raw;
    try{raw=sessionStorage.getItem(key);}catch{return;}
    if(raw===null||raw===undefined)return;
    try{
      const data=JSON.parse(raw);
      if(data?.scope===recoveryScope&&Array.isArray(data.rows))return data.rows;
    }catch{}
    // Corrupt or foreign records must never be displayed in this session.
    try{sessionStorage.removeItem(key);}catch{}
  }
  function saveDrafts(kind){
    if(!recoveryScope)return;
    const key=recoveryKeys[kind];
    const rows=kind==='failed'
      ?[...failedDrafts.values()].slice(-50).map(safeFailedDraft).filter(Boolean)
      :[...commentDrafts].slice(-50).filter(([,d])=>d.text).map(([id,d])=>d.requestId?[id,d.text,d.requestId,d.signature]:[id,d.text]);
    try{
      if(rows.length)sessionStorage.setItem(key,JSON.stringify({scope:recoveryScope,rows}));
      else sessionStorage.removeItem(key);
      if(kind==='comments')commentWriteWarning='';
    }catch(error){
      // A failed setItem is atomic. Keep the last good snapshot unless it
      // still contains a receipt, a discarded message or a cleared comment.
      const saved=readDrafts(key);
      if(saved){
        const keep=saved.filter(row=>kind==='failed'?failedDrafts.has(row?.requestId):commentDrafts.get(row?.[0])?.text);
        if(keep.length!==saved.length){
          try{
            if(keep.length)sessionStorage.setItem(key,JSON.stringify({scope:recoveryScope,rows:keep}));
            else sessionStorage.removeItem(key);
          }catch{try{sessionStorage.removeItem(key);}catch{}}
        }
      }
      const reason=error.name==='QuotaExceededError'?'浏览器存储空间不足':'浏览器无法保存草稿';
      const warning=reason+'，'+(kind==='failed'?'未送达消息':'评论草稿')+'的最新内容可能在刷新后丢失。';
      if(kind==='comments'&&commentWriteWarning!==warning){
        commentWriteWarning=warning;
        window.Pipi?.toast?.(warning);
      }
      return warning;
    }
  }
  function restoreDrafts(scope,failed){
    if(scope===recoveryScope)return;
    if(typeof scope!=='string'||!/^[a-f0-9]{64}$/.test(scope)){
      if(recoveryScope)resetDrafts();
      return;
    }
    if(recoveryScope){failedDrafts.clear();commentDrafts.clear();}
    recoveryScope=scope;failedDrafts=failed;commentWriteWarning='';
    for(const [kind,key] of Object.entries(recoveryKeys)){
      for(const row of readDrafts(key)?.slice(-50)||[]){
        if(kind==='failed'){
          const item=safeFailedDraft(row);
          if(item&&!window.PipiLocalCache?.outbox)failed.set(item.requestId,item);
        }else if(Array.isArray(row)&&typeof row[1]==='string'&&row[1].length<=1000){
          let pair;
          try{pair=JSON.parse(row[0]);}catch{continue;}
          if(!Array.isArray(pair)||pair.length!==2)continue;
          const [id,reply]=pair;
          if(draftId(id)&&(reply===''||draftId(reply)))commentDrafts.set(JSON.stringify([id,reply]),{text:row[1],sending:false,requestId:row[2],signature:row[3]});
        }
      }
    }
  }
  function resetDrafts(){
    failedDrafts?.clear();
    recoveryScope='';failedDrafts=null;commentWriteWarning='';commentDrafts.clear();
    for(const key of Object.values(recoveryKeys))try{sessionStorage.removeItem(key);}catch{}
  }
  let closeComment = () => {};
  function commentMoment(id, replyTo) {
    const moment = (state().moments || []).find(item => item.id === id);
    if (!moment) return;
    const reply = replyTo && (moment.comments || []).find(item => item.id === replyTo);
    if (replyTo && !reply) return P().toast('这条评论已删除，无法回复', true);
    closeComment();
    const area = document.querySelector('#overlay > .page-editor .moment-detail') || document.querySelector('#view .moments-page');
    const scrollArea = area?.closest('.modal-body, .content');
    const target = [...(area?.querySelectorAll('[data-moment-id]') || [])].find(el => el.dataset.momentId === id);
    // A late acknowledgement can replace the reactions while this reply is open.
    const source = () => reply ? target?.querySelector(`[data-reply-to="${CSS.escape(reply.id)}"]`) : target?.querySelector('.moment-actions summary');
    const shell = document.querySelector('.phone-shell');
    const bar = document.createElement('form');
    bar.className = 'moment-comment-bar';
    if (shell) bar.classList.add('in-phone-shell');
    const recipient = reply && label(reply.authorId);
    bar.setAttribute('aria-label', reply ? `回复${recipient}` : '评论');
    bar.classList.toggle('is-reply', Boolean(reply));
    const context = reply ? `<div class="moment-reply-target">回复<strong class="moment-comment-name">${esc(recipient)}</strong><span>${esc(reply.content)}</span></div>` : '';
    bar.innerHTML = `${context}<textarea name="content" rows="1" maxlength="1000" enterkeyhint="send" placeholder="${reply ? '写下回复' : '评论'}" aria-label="${reply ? '回复'+esc(recipient) : '评论内容'}" required></textarea><button type="submit" disabled>发送</button>`;
    (shell || document.body).appendChild(bar);
    area?.classList.add('has-comment-bar');
    const input = bar.querySelector('textarea'), send = bar.querySelector('button');
    const draftKey = JSON.stringify([id,reply?.id || '']);
    const draft = commentDrafts.get(draftKey) || { text:'', sending:false };
    commentDrafts.set(draftKey,draft);
    const setPending = busy => {
      input.readOnly = busy;
      send.disabled = busy || !input.value.trim();
      send.textContent = busy ? '发送中' : '发送';
    };
    draft.editor = {bar,setPending};
    input.value = draft.text;
    setPending(draft.sending);
    const controller = new AbortController(), signal = controller.signal;
    let positionFrame = 0;
    const reveal = () => {
      positionFrame = 0;
      if (!bar.isConnected || !target?.isConnected || !scrollArea) return;
      const gap = 12;
      area.style.setProperty('--moment-comment-space', `${bar.offsetHeight + gap}px`);
      const box = scrollArea.getBoundingClientRect();
      const scale = box.height && scrollArea.offsetHeight ? box.height / scrollArea.offsetHeight : 1;
      const header = scrollArea.parentElement.querySelector('.moments-topbar');
      const top = Math.max(box.top, header?.getBoundingClientRect().bottom || 0);
      const bottom = bar.getBoundingClientRect().top - gap * scale;
      // A thread can be taller than the viewport. Keep the selected reply in
      // sight instead of jumping to the very last comment in the thread.
      let rect = target.getBoundingClientRect();
      if (reply || rect.height > bottom - top) {
        const anchor = source();
        if (!anchor) return;
        rect = anchor.getBoundingClientRect();
      }
      // Leave a long comment where the reader scrolled it while typing.
      if (rect.height > bottom - top && rect.top < bottom && rect.bottom > top) return;
      const delta = rect.bottom > bottom ? rect.bottom - bottom : Math.min(0, rect.top - top);
      if (Math.abs(delta) > 1) scrollArea.scrollTop += delta / scale;
    };
    const position = () => {
      if (!area?.isConnected) return closeComment();
      const viewport = window.visualViewport;
      const rootEl = document.documentElement;
      const shellEl = document.querySelector('.phone-shell'), shellRect = shellEl?.getBoundingClientRect();
      const shellStyle = shellEl && getComputedStyle(shellEl);
      for (const name of ['--safe-bottom', '--safe-left', '--safe-right']) {
        const value = shellStyle?.getPropertyValue(name).trim();
        if (value) bar.style.setProperty(name, value);
      }
      const androidImeOpen = rootEl.dataset.pipiKeyboardOpen === 'true';
      const viewportReduced = Boolean(viewport && window.innerHeight - viewport.height * (viewport.scale || 1) > 120);
      if (!shellEl || bar.parentElement !== shellEl) {
        const rect = area.getBoundingClientRect();
        bar.style.left = `${Math.max(0, rect.left)}px`;
        bar.style.width = `${Math.min(rect.width, window.innerWidth)}px`;
        const maxBottom = Math.max(0, window.innerHeight - 120);
        const offset = Math.max(0, shellRect ? window.innerHeight - shellRect.bottom : 0, viewport ? window.innerHeight - (viewport.height + viewport.offsetTop) : 0);
        bar.style.bottom = `${Math.min(maxBottom, offset)}px`;
      }
      const keyboardOpen = androidImeOpen || viewportReduced || rootEl.dataset.pipiSoftKeyboard === 'true';
      bar.classList.toggle('keyboard-open', keyboardOpen);
      if (!positionFrame) positionFrame = requestAnimationFrame(reveal);
    };
    // The phone can finish resizing after visualViewport's last event.
    // Watch actual sizes only while this editor is mounted.
    const sizes = window.ResizeObserver && new ResizeObserver(position);
    if (scrollArea) sizes?.observe(scrollArea);
    sizes?.observe(bar, {box:'border-box'});
    closeComment = () => {
      if (draft.editor?.bar===bar) {
        draft.text=input.value;
        delete draft.editor;
        if (!draft.text&&!draft.sending) commentDrafts.delete(draftKey);
        saveDrafts('comments');
      }
      controller.abort();
      sizes?.disconnect();
      cancelAnimationFrame(positionFrame);
      area?.classList.remove('has-comment-bar');
      area?.style.removeProperty('--moment-comment-space');
      bar.remove();
      closeComment = () => {};
      Promise.resolve().then(()=>P().flushPendingRender?.());
    };
    window.visualViewport?.addEventListener('resize', position, { signal });
    window.visualViewport?.addEventListener('scroll', position, { signal });
    window.addEventListener('resize', position, { signal });
    window.addEventListener('pipi:phone-frame', position, { signal });
    window.addEventListener('pipi:android-insets', position, { signal });
    document.addEventListener('click', event => { if (!bar.contains(event.target) && !event.target.closest('[data-comment]')) closeComment(); }, { signal });
    input.addEventListener('input', () => { draft.text=input.value; saveDrafts('comments'); input.style.height = 'auto'; input.style.height = `${Math.min(100, input.scrollHeight)}px`; setPending(draft.sending); position(); }, { signal });
    bar.addEventListener('keydown', event => {
      if (event.key === 'Escape') {
        event.preventDefault();
        event.stopPropagation();
        closeComment();
        source()?.focus({preventScroll:true});
      } else if (event.key === 'Tab' && ((event.target === input && !event.shiftKey && !send.disabled) || (event.target === send && event.shiftKey))) {
        // The floating composer lives beside the modal. Let Tab move inside it.
        event.stopPropagation();
      } else if (event.target === input && event.key === 'Enter' && !event.shiftKey && !event.isComposing) {
        event.preventDefault(); if (!send.disabled) bar.requestSubmit();
      }
    }, { signal });
    bar.addEventListener('submit', event => {
      event.preventDefault();
      if (draft.sending || !input.value.trim()) return;
      draft.text=input.value;draft.sending=true;setPending(true);
      run(async () => {
        try {
          const payload=submission(draft,{id,content:draft.text.trim(),...(reply?{replyTo:reply.id}:{})});
          saveDrafts('comments');
          await P().act('moment.comment',payload);
          if(commentDrafts.get(draftKey)!==draft)return;
          commentDrafts.delete(draftKey);
          saveDrafts('comments');
          if(draft.editor?.bar.isConnected)closeComment();
          // Patch only the submitted post. A full refresh would also remove
          // the editor of another post or a newly opened chat.
          const item=state().moments.find(entry=>entry.id===id);
          if(item)for(const card of document.querySelectorAll('[data-moment-id]')){
            if(card.dataset.momentId===id)patchMomentReactions(card,item);
          }
        } finally {
          draft.sending=false;
          draft.editor?.setPending(false);
        }
      });
    }, { signal });
    if(input.value)input.style.height=`${Math.min(100,input.scrollHeight)}px`;
    position(); input.focus();
  }
  let momentHandlers;
  function bindMoments() {
    momentHandlers?.abort(); momentHandlers = new AbortController();
    const camera = document.querySelector('[data-action="compose-moment"]');
    if (camera) {
      let timer, origin, suppress = false;
      const stop = () => { clearTimeout(timer); timer = null; };
      camera.addEventListener('pointerdown', event => {
        if (event.button !== 0 || !event.isPrimary) return;
        stop(); suppress = false; origin = { x: event.clientX, y: event.clientY };
        timer = setTimeout(() => { timer = null; suppress = true; composeMoment({ textOnly: true }); }, 550);
      }, { signal: momentHandlers.signal });
      camera.addEventListener('pointermove', event => {
        if (timer && Math.hypot(event.clientX - origin.x, event.clientY - origin.y) > 10) { suppress = true; stop(); }
      }, { signal: momentHandlers.signal });
      camera.addEventListener('pointerup', stop, { signal: momentHandlers.signal });
      camera.addEventListener('pointercancel', () => { suppress = true; stop(); }, { signal: momentHandlers.signal });
      camera.addEventListener('pointerleave', () => { if (timer) { suppress = true; stop(); } }, { signal: momentHandlers.signal });
      camera.addEventListener('touchend', event => { if (suppress && event.cancelable) event.preventDefault(); }, { passive: false, signal: momentHandlers.signal });
      camera.addEventListener('contextmenu', event => event.preventDefault(), { signal: momentHandlers.signal });
      camera.addEventListener('click', event => { if (suppress && event.detail > 0) { event.preventDefault(); event.stopImmediatePropagation(); suppress = false; } }, { capture: true, signal: momentHandlers.signal });
      momentHandlers.signal.addEventListener('abort', stop, { once: true });
    }
    const content = document.querySelector('.moments-content'), topbar = document.querySelector('.moments-topbar');
    const updateHeader = () => {
      const scrolled=(content?.scrollTop || 0) > Math.max(80, (document.querySelector('.moments-cover')?.offsetHeight || 250) - (topbar?.offsetHeight || 88));
      if(topbar && topbar.classList.contains('is-scrolled')!==scrolled){
        topbar.classList.toggle('is-scrolled',scrolled);
        P().syncNativeChrome?.();
      }
    };
    content?.addEventListener('scroll', updateHeader, { passive: true, signal: momentHandlers.signal });
    updateHeader();
    if (ui.momentArg?.roleId === 'me') {
      topbar.classList.add('moment-own-topbar');
      document.querySelector('.topbar .header-actions').innerHTML = `<button type="button" class="icon-btn" id="moment-own-search" aria-label="搜索我的朋友圈">${icon('search')}</button><button type="button" class="icon-btn" id="moment-own-more" aria-label="更多">${icon('more')}</button>`;
      on('#moment-own-search', 'click', searchOwnMoments);
      on('#moment-own-more', 'click', () => P().actionSheet('', [
        { label: '更换朋友圈封面', pickFile: chooseOwnCover },
        { label: '消息', run: momentNotifications },
        { label: '朋友圈相册', run: () => { ui.albumTab = 'photos';const view=document.getElementById('view');if(view.dataset.route==='moments'&&ui.momentArg?.roleId==='me')P().replaceView('moment-album');else P().showView('moment-album'); } }
      ]));
      on('#moment-publish-public', 'click', () => composeMoment({ visibility: 'all' }));
      on('#moment-publish-private', 'click', () => composeMoment({ visibility: 'self' }));
    }
    content?.addEventListener('scroll', () => document.querySelectorAll('.moment-actions[open]').forEach(menu => { menu.open = false; }), { passive: true, signal: momentHandlers.signal });
    document.addEventListener('pointerdown', event => {
      document.querySelectorAll('.moment-actions[open]').forEach(menu => { if (!menu.contains(event.target)) menu.open = false; });
    }, { signal: momentHandlers.signal });
    on('#moment-cover', 'click', e => previewCover(e.currentTarget.dataset.coverOwner));
    on('#moment-unread-pill', 'click', momentNotifications);
    const profile = document.querySelector('.moments-profile > .avatar');
    if (profile) {
      profile.tabIndex = 0; profile.setAttribute('role', 'link'); profile.style.pointerEvents = 'auto';
      const owner = ui.momentArg?.roleId;
      profile.setAttribute('aria-label', owner && owner !== 'me' ? '查看' + label(owner) + '的资料' : '查看我的资料');
      const openProfile = () => { const id = ui.momentArg?.roleId; P().showView(id && id !== 'me' ? 'role' : 'profile', id && id !== 'me' ? id : undefined); };
      profile.addEventListener('click', openProfile);
      profile.addEventListener('keydown', event => { if (event.key === 'Enter') openProfile(); });
    }
    on('[data-album-moment]', 'click', e => momentDetail(e.currentTarget.dataset.albumMoment));
    bindMomentCards(document.querySelector('.moments-page'));
    bindMomentPaging(document.querySelector('.moments-page'),content);
  }
  function bindMomentPaging(root,content){
    const button=root.querySelector('[data-moment-more]');if(!button)return;
    const arg=ui.momentArg,key=momentPageKey(arg);
    function append(){
      if(!button.isConnected)return;
      const list=momentList(arg),start=Number(root.dataset.momentLimit),end=Math.min(start+50,list.length),template=document.createElement('template');
      const next=list.slice(start,end);
      if(arg?.roleId==='me'){
        template.innerHTML=renderOwnTimeline(next,true);
        on('[data-album-moment]','click',event=>momentDetail(event.currentTarget.dataset.albumMoment),template.content);
        const timeline=root.querySelector('.moment-own-timeline');
        for(const section of template.content.querySelectorAll('[data-moment-day]')){
          const day=timeline.querySelector(`[data-moment-day="${section.dataset.momentDay}"]`);
          if(day)day.querySelector('.moment-timeline-items').append(...section.querySelector('.moment-timeline-items').childNodes);else timeline.append(section);
        }
      }else{
        template.innerHTML=next.map(renderMomentCard).join('');bindMomentCards(template.content);
        root.querySelector('.moment-list').append(template.content);
      }
      root.dataset.momentLimit=String(end);momentPages.set(key,end);P().optimizeListRows?.(root);
      if(end===list.length)button.remove();
    }
    button.addEventListener('click',append,{signal:momentHandlers.signal});
    content?.addEventListener('scroll',()=>{if(content.scrollHeight-content.clientHeight-content.scrollTop<240)append();},{passive:true,signal:momentHandlers.signal});
  }
  function setMomentExpanded(button, expanded) {
    button.previousElementSibling.classList.toggle('is-collapsed', !expanded);
    button.textContent = expanded ? '收起' : '全文';
    button.setAttribute('aria-expanded', String(expanded));
  }
  function captureMomentExpansion(root) {
    return Array.from(root.querySelectorAll('.moment-expand[aria-expanded="true"]'), button => button.closest('.moment-card').dataset.momentId);
  }
  function restoreMomentExpansion(root, ids) {
    if (!ids.length) return;
    const expanded = new Set(ids);
    root.querySelectorAll('.moment-expand').forEach(button => {
      if (expanded.has(button.closest('.moment-card').dataset.momentId)) setMomentExpanded(button, true);
    });
  }
  function bindMomentCards(root) {
    P().bindImageThumbnails?.(root);P().optimizeListRows?.(root);
    root.querySelectorAll('.moment-card').forEach(card => {
      const item = state().moments.find(entry => entry.id === card.dataset.momentId);
      momentCardFrames.set(card,momentCardFrame(item));
      [card.querySelector(':scope > .avatar'), card.querySelector('.moment-author')].forEach(node => {
        node.tabIndex = 0; node.setAttribute('role', 'link'); node.setAttribute('aria-label', `查看${label(item.authorId)}的资料`);
        let timer, start, suppress = false;
        const stop = () => { clearTimeout(timer); timer = null; };
        const permissions = () => { suppress = true; if (item.authorId !== 'me') P().showView('contact-permissions', item.authorId); };
        node.addEventListener('pointerdown', event => { if (event.button !== 0 || !event.isPrimary) return; suppress = false; start = {x:event.clientX,y:event.clientY}; timer = setTimeout(permissions, 550); });
        node.addEventListener('pointermove', event => { if (timer && Math.hypot(event.clientX-start.x,event.clientY-start.y)>10) { suppress = true; stop(); } });
        for (const type of ['pointerup', 'pointercancel', 'pointerleave']) node.addEventListener(type, stop);
        node.addEventListener('contextmenu', event => { event.preventDefault(); stop(); permissions(); });
        node.addEventListener('click', event => { if (suppress && event.detail > 0) { suppress = false; return; } P().showView(item.authorId === 'me' ? 'profile' : 'role', item.authorId === 'me' ? undefined : item.authorId); });
        node.addEventListener('keydown', event => { if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); node.click(); } });
        momentHandlers?.signal.addEventListener('abort', stop, { once: true });
      });
    });
    on('.moment-expand', 'click', e => setMomentExpanded(e.currentTarget, e.currentTarget.getAttribute('aria-expanded') !== 'true'), root);
    on('.moment-actions', 'toggle', e => { if (e.currentTarget.open) document.querySelectorAll('.moment-actions[open]').forEach(menu => { if (menu !== e.currentTarget) menu.open = false; }); }, root);
    on('[data-like]', 'click', e => run(async () => {
      const button=e.currentTarget,id=button.dataset.like;if(momentLikeDrafts.has(id))return;
      const item=state().moments.find(entry=>entry.id===id),card=button.closest('.moment-card');
      button.disabled=true;button.closest('details').open=false;
      momentLikeDrafts.set(id,!momentLikes(item).includes('me'));patchMomentReactions(card,item);
      try{await mutation('moment.like',{id,liked:momentLikeDrafts.get(id)});}
      finally{momentLikeDrafts.delete(id);const current=state().moments.find(entry=>entry.id===id);if(current&&card.isConnected)patchMomentReactions(card,current);refreshMomentDetail(id);button.disabled=false;}
    }), root);
    bindMomentComments(root);
    on('[data-delete-moment]', 'click', e => { const id = e.currentTarget.dataset.deleteMoment; confirmDelete('删除朋友圈', '删除这条朋友圈？', () => mutation('moment.delete', { id })); }, root);
    on('[data-photo]', 'click', e => { const item = state().moments.find(m => m.id === e.currentTarget.dataset.photo), images = momentImages(item), index = Number(e.currentTarget.dataset.photoIndex); P().openPhoto(images[index], '朋友圈照片', { images, index }); }, root);
  }
  function bindMomentComments(root){
    on('[data-comment]', 'click', e => {
      const button = e.currentTarget; button.closest('details')?.removeAttribute('open');
      if (button.dataset.commentAuthor === 'me') return P().actionSheet('', [
        { label: '回复', run: () => commentMoment(button.dataset.comment, button.dataset.replyTo) },
        { label: '删除', danger: true, run: () => confirmDelete('删除评论', '删除这条评论？', async () => { await mutation('moment.comment.delete', { id: button.dataset.comment, commentId: button.dataset.replyTo });refreshMomentDetail(button.dataset.comment); },{keepParent:true}) }
      ]);
      commentMoment(button.dataset.comment, button.dataset.replyTo);
    }, root);
  }

  function ledgerRows(month) {
    return (state().ledger || []).filter(item => String(item.date || '').slice(0, 7) === month && (ui.category === 'all' || item.category === ui.category) && (ui.flow === 'all' || item.type === ui.flow)).sort((a, b) => String(b.date).localeCompare(String(a.date)));
  }
  function renderLedger() {
    const month = ui.month || todayMonth();
    const monthly = (state().ledger || []).filter(item => String(item.date || '').slice(0, 7) === month);
    const income = monthly.filter(e => e.type === 'income').reduce((sum, item) => sum + Number(item.amountCents), 0);
    const expense = monthly.filter(e => e.type === 'expense').reduce((sum, item) => sum + Number(item.amountCents), 0);
    const categoryOptions=[...new Set([...categories,...(state().ledger||[]).map(item=>item.category)])];
    if(ui.category!=='all'&&!categoryOptions.includes(ui.category))ui.category='all';
    const entries = ledgerRows(month);
    let previous = '';
    return `<div class="feature-page ledger-page"><div class="ledger-summary"><div class="month-picker">${window.PipiPicker.date('month',month,{id:'ledger-month',label:'账本月份',variant:'filter'})}</div><p>本月支出</p><div class="ledger-total"><small>¥</small>${money(expense)}</div><div class="ledger-subtotals"><span>收入 <strong>¥ ${money(income)}</strong></span><span>结余 <strong>¥ ${money(income - expense)}</strong></span></div></div><div class="ledger-quick-actions"><button id="ledger-add">${ledgerWriteIcon} 记一笔</button><button id="ledger-recognize">${icon('camera')} 拍照记账</button></div><div class="ledger-filter">${window.PipiPicker.select([['all','全部收支'],['expense','支出'],['income','收入']],ui.flow,{id:'ledger-flow',label:'收支筛选',variant:'filter'})}${window.PipiPicker.select([['all','全部分类'],...categoryOptions.map(category=>[category,category])],ui.category,{id:'ledger-category',label:'分类筛选',variant:'filter'})}<span>${entries.length} 笔</span></div><div class="ledger-entries">${entries.length ? entries.map(item => { const day = item.date !== previous ? `<div class="ledger-day">${esc(item.date)}</div>` : ''; previous = item.date; return `${day}<button class="ledger-entry" data-ledger="${esc(item.id)}"><span class="ledger-category-icon">${icon('book')}</span><span class="ledger-entry-text"><strong>${esc(item.merchant || item.category || '未分类')}</strong><small>${esc(item.category)}${item.note ? ` · ${esc(item.note)}` : ''}</small></span><strong class="ledger-entry-amount ${item.type === 'income' ? 'income' : ''}">${item.type === 'income' ? '+' : '−'}${money(item.amountCents)}</strong></button>`; }).join('') : empty('', '暂无账单', '')}</div><div class="feature-bottom-note">现实账本仅你可见 · 与虚拟钱包独立</div></div>`;
  }
  function ledgerFields(item = {}, suffix = '') {
    const category = item.category || '餐饮';
    return `<div class="ledger-edit-fields">${window.PipiPicker.select([['expense','支出'],['income','收入']],item.type||'expense',{name:'type'+suffix,label:'收支'})}${field('amount', '金额（元）', `<input name="amount${suffix}" type="text" inputmode="decimal" pattern="[0-9]+([.][0-9]{1,2})?" value="${item.amountCents ? esc((item.amountCents / 100).toFixed(2)) : ''}" placeholder="0.00" required maxlength="12">`)}${window.PipiPicker.select([...new Set([...categories,category])].map(value=>[value,value]),category,{name:'category'+suffix,label:'分类'})}${field('merchant', '商户 / 名称', `<input name="merchant${suffix}" value="${esc(item.merchant || '')}" placeholder="例如：街角早餐店" maxlength="100">`)}${window.PipiPicker.date('date',item.date||today(),{name:'date'+suffix,label:'日期'})}${field('note', '备注', `<input name="note${suffix}" value="${esc(item.note || '')}" placeholder="可选" maxlength="500">`)}</div>`;
  }
  function ledgerPayload(data, suffix = '') {
    const date = String(data.get(`date${suffix}`) || '');
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) throw new Error('请选择有效日期');
    return { amountCents: centsFromInput(data.get(`amount${suffix}`)), type: data.get(`type${suffix}`), category: data.get(`category${suffix}`), merchant: String(data.get(`merchant${suffix}`) || '').trim(), date, note: String(data.get(`note${suffix}`) || '').trim() };
  }
  function editLedger(id) {
    const item = (state().ledger || []).find(entry => entry.id === id) || {}, draftId = id ? null : requestId();
    P().openModal(id ? '编辑账目' : '记一笔', `${ledgerFields(item)}${id ? '<button type="button" id="ledger-delete" class="feature-delete">删除这笔账目</button>' : ''}`, async form => { const payload = ledgerPayload(new FormData(form)); if (id) payload.id = id; else payload.requestId = draftId; await mutation('ledger.save', payload); if (form.isConnected) P().closeModal(); }, '保存账目');
    on('#ledger-delete', 'click', () => confirmDelete('删除账目', '删除后，这笔记录将从月度汇总中移除。', () => mutation('ledger.delete', { id })));
  }
  function recognizeLedger() {
    let drafts = [];
    let saving = false;
    P().openModal('拍照记账', `<div id="receipt-upload-stage"><div class="receipt-upload-illustration">${icon('camera')}</div><p class="feature-modal-copy">上传小票、账单或支付截图</p><p class="feature-note">将把所选图片发送给当前视觉模型，可能产生模型用量。识别结果只生成草稿，确认后才会入账。</p><label class="receipt-file-label">选择一张图片<input id="receipt-file" type="file" accept="image/*"></label><div id="receipt-status" role="status"></div></div><div id="receipt-drafts"></div>`, async form => {
      if (saving) return;
      if (!drafts.length) throw new Error('请先选择图片并完成识别');
      const data = new FormData(form);
      const included = drafts.map((item, index) => ({ index, item })).filter(({ index, item }) => !item._saved && data.get(`include-${index}`));
      if (!included.length) throw new Error('请至少选择一条草稿');
      const payloads = included.map(({ index, item }) => ({ index, payload: { ...ledgerPayload(data, `-${index}`), requestId:item._requestId } }));
      saving = true;
      const fileInput = form.querySelector('#receipt-file');
      if (fileInput) fileInput.disabled = true;
      try {
        for (const { index, payload } of payloads) {
          if (!form.isConnected) break;
          if (drafts[index]._saved) continue;
          await P().act('ledger.save', payload);
          drafts[index]._saved = true;
          const card = form.querySelector(`[data-draft-index="${index}"]`);
          if (card) { card.querySelectorAll('input,button').forEach(el => { el.disabled = true; }); card.insertAdjacentHTML('beforeend', '<p class="receipt-saved">已入账</p>'); }
        }
        if (form.isConnected) P().closeModal(); P().refresh(); P().toast(`已确认 ${drafts.filter(item => item._saved).length} 笔账目`);
      } finally { saving = false; if (fileInput) fileInput.disabled = false; }
    }, '确认入账');
    document.querySelector('.page-editor .modal-submit')?.setAttribute('aria-label', '确认选中草稿并入账');
    on('#receipt-file', 'change', e => run(async () => {
      const input = e.target, form = input.closest('form'), status = form.querySelector('#receipt-status'), container = form.querySelector('#receipt-drafts');
      if (saving) return;
      if (!input.files[0]) return;
      drafts = []; container.innerHTML = '';
      input.disabled = true; status.textContent = '正在读取图片并调用视觉模型…';
      try {
        const image = await fileData(input.files[0]);
        if (!form.isConnected) return;
        const result = await P().api('/api/ledger/recognize', { image });
        if (!form.isConnected) return;
        if (Array.isArray(result.drafts) && result.drafts.length > 100) throw new Error('单次最多识别 100 笔，请分成多张图片。');
        drafts = Array.isArray(result.drafts) ? result.drafts.map(item=>({...item,_saved:false,_requestId:requestId()})) : [];
        status.textContent = drafts.length ? `共识别到 ${drafts.length} 笔，请逐笔核对金额、收支、日期和分类，再确认入账。` : '没有识别到账目。请换一张清晰图片，或手动记账。';
        container.innerHTML = drafts.map((item, index) => `<section class="receipt-draft" data-draft-index="${index}"><label class="receipt-draft-title"><input type="checkbox" name="include-${index}" checked> 第 ${index + 1} 笔草稿</label><fieldset>${ledgerFields(item, `-${index}`)}</fieldset></section>`).join('');
        container.querySelectorAll('[name^="include-"]').forEach(checkbox => checkbox.addEventListener('change', () => { checkbox.closest('.receipt-draft').querySelector('fieldset').disabled = !checkbox.checked; }));
      } catch (error) { if (form.isConnected) status.textContent = error.message || '识别失败，请检查视觉模型配置'; }
      finally { input.disabled = false; input.value = ''; }
    }));
  }
  // Keep the currency and cents together, even when several large entries add up.
  function fitLedgerTotal(total) {
    let width;
    const fit = () => {
      if (!total.clientWidth || width === total.clientWidth) return;
      width = total.clientWidth;
      total.style.fontSize = '';
      const natural = total.scrollWidth;
      if (natural > width) {
        const size = parseFloat(getComputedStyle(total).fontSize);
        total.style.fontSize = Math.floor(size * (width - 1) / natural) + 'px';
      }
    };
    fit();
    if (window.ResizeObserver) new ResizeObserver(fit).observe(total);
  }
  function refreshLedgerMonth() {
    const input = document.querySelector('#view #ledger-month');
    if (!document.hidden && !ui.month && input && input.value !== todayMonth()) P().refresh();
  }
  function bindLedger() {
    document.addEventListener('visibilitychange', refreshLedgerMonth);
    const total = document.querySelector('#view .ledger-total');
    if (total) fitLedgerTotal(total);
    on('#ledger-add', 'click', () => editLedger()); on('#ledger-recognize', 'click', recognizeLedger);
    on('[data-ledger]', 'click', e => editLedger(e.currentTarget.dataset.ledger));
    on('#ledger-month', 'change', e => { if (e.target.value) ui.month = e.target.value; P().refresh({resetScroll:true}); });
    on('#ledger-category', 'change', e => { ui.category = e.target.value; P().refresh({resetScroll:true}); });
    on('#ledger-flow', 'change', e => { ui.flow = e.target.value; P().refresh({resetScroll:true}); });
  }

  // The historic wallet listed configurable services. The local ledger has
  // one account, shared by the overview, detail view and live balance updates.
  const walletAmount = () => money(state().wallet?.balanceCents);
  function renderWallet() {
    const amount = esc(walletAmount());
    return [
      '<div class="feature-page wallet-index-page">',
      '<div class="wallet-index-group">',
      '<button type="button" id="wallet-balance" class="wallet-index-row">',
      nativeIcon('coin-outlined'), '<span>零钱</span>', `<small>¥${amount}</small>`, icon('chevron'),
      '</button></div>',
      '<div class="wallet-footer"><span>虚拟钱包 · 用于与好友互动，不涉及真实资金</span></div>',
      '</div>'
    ].join('');
  }
  // Wallet pages live in the overlay, which a newer state does not repaint; follow their own data.
  const walletWatches = new Map();
  function clearWalletWatches() { for (const stop of [...walletWatches.values()]) stop(); walletWatches.clear(); }
  function watchDetail(root, signature, repaint) {
    if (!root) return () => {};
    for (const [node, stop] of [...walletWatches.entries()]) if (!node.isConnected || node === root) stop();
    let last = signature();
    const update=()=>{
      if (!root.isConnected) return stop();
      if(root.closest('[inert]'))return;
      const next = signature();
      if (next !== last) { last = next; repaint(); }
    };
    const unsubscribe=P().onStateChange(update),observer=new MutationObserver(update);
    const stop=()=>{unsubscribe();observer.disconnect();if(walletWatches.get(root)===stop)walletWatches.delete(root);};
    walletWatches.set(root,stop);
    observer.observe(document.getElementById('overlay'),{childList:true,subtree:true,attributes:true,attributeFilter:['inert']});
    return stop;
  }
  const watchPayment = (id, back, options) => watchDetail(document.querySelector('#overlay > .page-editor .wallet-transaction-detail'), () => JSON.stringify(transactionById(id)), () => walletTransaction(id, back, options));
  function walletBalance(returning = false) {
    const amount = walletAmount();
    const operations = [['transfer', '转账'], ['redpacket', '发红包']];
    const body = [
      '<div class="wallet-page wallet-balance-page">',
      '<button id="wallet-details" type="button" class="wallet-detail-link">零钱明细</button>',
      '<div class="wallet-balance-card">',
      `<div class="wallet-coin">${nativeIcon('coin-filled')}</div><h2>我的零钱</h2>`,
      `<p class="wallet-balance${amount.length > 10 ? ' wallet-large-amount' : ''}"><span>¥</span>${esc(amount)}</p>`,
      '<p class="wallet-balance-caption">虚拟余额</p><div class="wallet-actions">',
      ...operations.map(([key, title]) => `<button id="wallet-${key}" type="button">${title}</button>`),
      '</div></div>',
      '<div class="wallet-footer"><span>用于与好友互动 · 不涉及真实资金</span></div></div>'
    ];
    detailPage('零钱', body.join(''), undefined, 'wallet-overlay-page', 'wallet-flush-body', 'wallet-balance-modal', {animate: !returning});
    detailHeaderAction('#wallet-details');
    on('#wallet-details', 'click', () => walletBills(undefined, { nested:true }));
    for (const [kind] of operations) {
      on('#wallet-' + kind, 'click', () => walletTransfer(kind, undefined, {returnTo:walletBalance}));
    }
    const display = document.querySelector('#overlay > .page-editor .wallet-balance');
    watchDetail(display, walletAmount, () => {
      const text = walletAmount();
      display.classList.toggle('wallet-large-amount', text.length > 10);
      display.lastChild.textContent = text;
    });
  }
  const walletRoleLabel = item => item.roleDeleted ? `已删除的好友（${item.roleName}）` : label(item.roleId);
  const walletReturnTime = item => item.returnedAt ?? item.updatedAt ?? item.createdAt;
  function walletBillRows() {
    const transactions = (state().wallet?.transactions || []).flatMap(item => {
      const original = {item, at:item.createdAt};
      return item.status === 'returned' && item.direction === 'out' ? [{item, at:walletReturnTime(item), refund:true},original] : [original];
    }).sort((a, b) => new Date(b.at) - new Date(a.at));
    let previous = '';
    return transactions.length ? transactions.map(({item,at,refund}) => {
      const date = new Date(at), month = Number.isNaN(date.getTime()) ? '未知日期' : `${date.getFullYear()}年${date.getMonth() + 1}月`;
      const heading = month !== previous ? `<div class="wallet-bill-month">${esc(month)}</div>` : ''; previous = month;
      const status = item.status || 'received', statusText = status === 'returned' ? '已退还' : status === 'pending' ? (item.direction === 'in' ? '待领取' : '待对方领取') : item.type === 'redpacket' ? '已领取' : item.direction === 'in' ? '已收款' : '已被接收';
      const title = refund ? '退款 - 来自 ' : (item.type === 'redpacket' ? '红包' : '转账')+(item.direction === 'in' ? ' - 来自' : ' - 给');
      const amount = (refund ? '+¥' : item.direction === 'in' ? (status==='received'?'+':'发起 ¥') : '−')+money(item.amountCents);
      const amountClass = refund || (item.direction === 'in' && status === 'received') ? 'wallet-bill-amount income' : (!refund && status !== 'received' ? 'wallet-bill-amount is-unsettled' : 'wallet-bill-amount');
      return `${heading}<button type="button" class="wallet-transaction" data-wallet-transaction="${esc(item.id)}" data-payment-status="${refund?'refund':esc(status)}"><span class="wallet-transaction-icon ${!refund&&item.type === 'redpacket' ? 'redpacket' : ''}">${!refund&&item.type === 'redpacket' ? icon('redpacket') : nativeIcon('transfer2-outlined')}</span><div><strong>${title}${esc(walletRoleLabel(item))}</strong><small><span>${esc(dateText(at))}</span><span class="wallet-bill-status">${refund?'已退回零钱':statusText}</span></small></div><strong class="${amountClass}">${amount}</strong></button>`;
    }).join('') : empty('', '暂无零钱明细', '');
  }
  async function walletBills(back, options = {}) {
    if(window.PipiStateSync?.needsMetadata?.()&&!P().isReadOnly?.()&&!await P().ensureMetadata())return;
    detailPage('零钱明细', `<div class="wallet-bills-page"><div class="wallet-transactions">${walletBillRows()}</div><div class="feature-bottom-note">仅记录虚拟钱包收支</div></div>`, back, 'wallet-overlay-page', 'wallet-flush-body', 'wallet-bills-modal', { nested: Boolean(options.nested) });
    const list = document.querySelector('#overlay > .page-editor .wallet-transactions'), bind = () => on('[data-wallet-transaction]', 'click', event => walletTransaction(event.currentTarget.dataset.walletTransaction, undefined, { nested: true }), list);
    bind();
    watchDetail(list, () => JSON.stringify(state().wallet?.transactions||[]), () => { list.innerHTML = walletBillRows(); bind(); });
  }
  function walletTransactionInnerHtml(item, options = {}) {
    const redpacket = item.type === 'redpacket', incoming = item.direction === 'in';
    const paymentStatus=item.status||'received',statusLabel=paymentStatus==='returned'?'已退还':paymentStatus==='pending'?(incoming?'待领取':'待对方领取'):redpacket?'已领取':incoming?'已收款':'已被接收';
    const actions=incoming&&paymentStatus==='pending'?'<div class="payment-handle-actions"><button type="button" class="primary-btn weui-btn weui-btn_primary" data-payment-handle="receive">领取</button><button type="button" class="secondary-btn" data-payment-handle="return">退还</button></div>':'';
    if (options.fromChat) {
      const amount = money(item.amountCents), sender = incoming ? item.roleId : 'me';
      const summary = redpacket
        ? `<div class="payment-detail-cover" aria-hidden="true"></div><div class="wallet-detail-person">${avatar(sender, 22)}<span>${esc(label(sender))}的红包</span></div><p class="wallet-detail-note">${esc(item.note || '恭喜发财，大吉大利')}</p>${item.stickerImage ? `<img class="redpacket-detail-sticker" src="${esc(item.stickerImage)}" alt="红包表情">` : ''}<p class="payment-detail-value"><span class="wallet-detail-amount${amount.length > 9 ? ' wallet-large-amount' : ''}">${amount}</span><span class="payment-detail-unit">元</span></p><p class="wallet-detail-status">${statusLabel}</p>`
        : `<div class="payment-detail-symbol" aria-hidden="true">${icon('transfer')}</div><p class="wallet-detail-status">${statusLabel}</p><p class="payment-detail-value"><span class="payment-detail-currency">¥</span><span class="wallet-detail-amount${amount.length > 9 ? ' wallet-large-amount' : ''}">${amount}</span></p>${item.note ? `<p class="wallet-detail-note">${esc(item.note)}</p>` : ''}<p class="payment-detail-recipient">${incoming ? '来自' : '转账给'}${esc(walletRoleLabel(item))}</p>`;
      return `<div class="payment-detail-summary">${summary}</div>${actions}<div class="payment-detail-record"><span>${incoming ? '收到时间' : '发送时间'}</span><time>${esc(new Date(item.createdAt).toLocaleString('zh-CN'))}</time></div><button type="button" class="payment-detail-bill" id="payment-detail-bill">查看零钱明细${icon('chevron')}</button><p class="feature-bottom-note">虚拟互动记录，不涉及真实支付</p>`;
    }
    const row = (title, value) => `<div class="wallet-detail-row"><span>${title}</span><strong>${esc(value)}</strong></div>`;
    const name = walletRoleLabel(item), settledAt = paymentStatus === 'returned' ? walletReturnTime(item) : item.updatedAt;
    return `<div class="wallet-detail-summary"><div class="wallet-detail-person">${avatar(item.roleId, 42)}<span>${esc(name)}</span></div><p class="wallet-detail-kind">${redpacket ? '红包' : '转账'}${incoming ? (paymentStatus==='received'?'收入':'发起金额') : '支出'}</p><p class="wallet-detail-amount${money(item.amountCents).length > 9 ? ' wallet-large-amount' : ''}">${incoming ? (paymentStatus==='received'?'+':'¥') : '−'}${money(item.amountCents)}</p><p class="wallet-detail-status">${statusLabel}</p>${item.note ? `<p class="wallet-detail-note">${esc(item.note)}</p>` : ''}${item.stickerImage ? `<img class="redpacket-detail-sticker" src="${esc(item.stickerImage)}" alt="红包表情">` : ''}</div>${actions}<div class="wallet-detail-fields">${row(incoming ? '付款方' : '收款方', name)}${row('交易时间', new Date(item.createdAt).toLocaleString('zh-CN'))}${settledAt!==undefined ? row(paymentStatus === 'returned' ? '退还时间' : '领取时间', new Date(settledAt).toLocaleString('zh-CN')) : ''}${incoming&&paymentStatus!=='received'?row('零钱变动','¥0.00'):row('支付方式', '虚拟零钱')}${row('交易单号', item.id)}</div><p class="feature-bottom-note">虚拟互动记录，不涉及真实支付</p>`;
  }
  function bindWalletTransaction(detail, id, back, options = {}) {
    if (!detail) return;
    const scope = typeof detail.querySelectorAll === 'function' ? detail : document;
    const item = transactionById(id), redpacket = item?.type === 'redpacket';
    on('#payment-detail-bill', 'click', () => walletBills(undefined, { nested: true }), scope);
    const handle=async(button,isCurrent=()=>true)=>{
      const chat=document.querySelector('#chat-messages');
      button.disabled=true;
      try{
        await P().act('wallet.handle',{id,action:button.dataset.paymentHandle});
        const stillOpen=button.isConnected&&isCurrent();
        if(stillOpen&&button.dataset.paymentHandle!=='return')walletTransaction(id,back,options);
        if(stillOpen||chat?.isConnected)P().preserveChatLayout(()=>P().refresh());
      }finally{if(button.isConnected)button.disabled=false;}
    };
    on('[data-payment-handle]','click',event=>{
      const button=event.currentTarget;
      if(button.dataset.paymentHandle==='return')P().confirmDialog(redpacket?'退还红包？':'退还转账？','金额将退回给好友。',isCurrent=>handle(button,isCurrent),'退还',{destructive:true,keepParent:true});
      else return run(()=>handle(button));
    },scope);
  }
  async function walletTransaction(id, back, options = {}) {
    let item=transactionById(id);
    if(!item&&window.PipiStateSync?.needsMetadata?.()&&!P().isReadOnly?.()){if(!await P().ensureMetadata())return;item=transactionById(id);}
    if(!item){if(!options.nested)P().closeModal();return P().toast('这笔交易记录不存在');}
    const redpacket = item.type === 'redpacket', paymentStatus = item.status || 'received';
    const existing = document.querySelector('#overlay > .page-editor .wallet-transaction-detail');
    if (existing?.dataset?.paymentId === id && existing.dataset.paymentFromChat === (options.fromChat ? '1' : '0')) {
      existing.dataset.paymentStatus = paymentStatus;
      existing.innerHTML = walletTransactionInnerHtml(item, options);
      bindWalletTransaction(existing, id, back, options);
      return;
    }
    const classes = options.fromChat
      ? ['wallet-overlay-page', 'wallet-flush-body', 'wallet-detail-modal', redpacket ? 'redpacket-detail-modal' : 'transfer-detail-modal', { nested: Boolean(options.nested) }]
      : ['wallet-overlay-page', 'wallet-flush-body', 'wallet-detail-modal', { nested: Boolean(options.nested) }];
    detailPage(redpacket ? '红包详情' : '转账详情', `<div class="wallet-transaction-detail${options.fromChat ? ' payment-message-detail' : ''} ${redpacket ? 'is-redpacket-detail' : 'is-transfer-detail'}" data-payment-id="${esc(id)}" data-payment-from-chat="${options.fromChat ? '1' : '0'}" data-payment-status="${esc(paymentStatus)}">${walletTransactionInnerHtml(item, options)}</div>`, back, ...classes);
    const detail = document.querySelector('#overlay > .page-editor .wallet-transaction-detail');
    bindWalletTransaction(detail, id, back, options);
    watchPayment(id, back, options);
  }
  function paymentNotice() {
    const data = state(), availability = data.paymentAvailability;
    const hours = availability?.refundHours ?? data.settings?.modules?.actions?.refundHours ?? 24;
    return `虚拟余额 · ${hours} 小时未领自动退回`;
  }
  function walletTransfer(type, initialRoleId, options = {}) {
    if (!roles().length) return P().toast('先去通讯录添加一个角色');
    const recipient = roles().find(role => role.id === initialRoleId);
    if (!recipient) {
      const returnBack = options.returnTo ? () => options.returnTo(true) : undefined;
      detailPage('选择朋友', `<div class="wallet-recipients">${roles().map(role => `<button type="button" class="wallet-recipient" data-wallet-person="${esc(role.id)}">${P().avatar(role, 44)}<span>${esc(role.remark || role.name)}</span>${icon('chevron')}</button>`).join('')}</div>`, returnBack, 'wallet-overlay-page', { animate: !options.returning });
      on('[data-wallet-person]', 'click', event => walletTransfer(type, event.currentTarget.dataset.walletPerson, { ...options, chooseRecipient: true, returning: false }));
      return;
    }
    const isRedpacket = type === 'redpacket', draftKey=type+':'+recipient.id;
    const saved=paymentDrafts.get(draftKey),draft=saved&&Date.now()-saved.at<paymentDraftLifetime?saved:null;
    if(saved&&!draft)paymentDrafts.delete(draftKey);
    // A notification can interrupt the form after a lost acknowledgement.
    // Reopening the same draft must not charge the virtual wallet twice.
    const id=draft?.requestId||requestId();
    const notice = `<p class="wallet-payment-notice" role="status">${esc(paymentNotice())}</p>`;
    let sending = false, stickerImage = '';
    const onClose = options.chooseRecipient ? () => walletTransfer(type, undefined, { ...options, chooseRecipient: false, returning: true }) : (options.returnTo ? () => options.returnTo(true) : undefined);
    const amount = `<span class="pay-amount-text" aria-live="polite"></span><i class="pay-caret" aria-hidden="true"></i><input type="hidden" name="amount" aria-label="${isRedpacket ? '红包金额' : '转账金额'}">`;
    const key = (value, label = value, cls = '') => `<button type="button" class="pay-key ${cls}" data-pay-key="${value}" aria-label="${label}">${value === 'back' ? '<svg viewBox="0 0 28 20" width="28" height="20" aria-hidden="true"><path d="M9.300 1h15.700a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H9.300a2 2 0 0 1-1.500-.700L1 10l6.800-8.300A2 2 0 0 1 9.300 1Z" fill="#1a1a1a"/><path d="m13.500 6.500 7 7m0-7-7 7" stroke="#fff" stroke-width="1.800" stroke-linecap="round"/></svg>' : value}</button>`;
    const keypad = `<div class="pay-keypad" role="group" aria-label="数字键盘">${key('1')}${key('2')}${key('3')}${key('back', '删除')}${key('4')}${key('5')}${key('6')}${isRedpacket ? '<button type="button" class="pay-key pay-key-action" data-pay-key="done">确定</button>' : '<button type="submit" class="pay-key pay-key-action wallet-pay-confirm" disabled>转账</button>'}${key('7')}${key('8')}${key('9')}${key('0', '0', 'pay-key-zero')}${key('.', '小数点')}</div>`;
    const transferNote = `<input type="hidden" name="note"><button type="button" class="wallet-pay-note" id="transfer-note-editor">添加转账说明</button><dialog class="transfer-note-dialog" aria-labelledby="transfer-note-title"><h3 id="transfer-note-title">添加转账说明</h3><input id="transfer-note-draft" maxlength="100" autocomplete="off" aria-label="转账说明" placeholder="转账说明"><div class="transfer-note-actions"><button type="button" data-note-cancel>取消</button><button type="button" id="transfer-note-save">确定</button></div></dialog>`;
    // Historical/secondary references, not an 8.0.80 screenshot match:
    // Youzan cover manual (2021), the accepted Android simulator and the public
    // 2025 transfer-note crop. See docs/PAYMENTS-VISUAL-REVIEW.md.
    const content = isRedpacket
      ? `<div class="wallet-pay-page is-redpacket" aria-label="发红包给${esc(label(recipient.id))}"><div class="redpacket-form"><div class="redpacket-amount-row" data-pay-focus role="button" tabindex="0" aria-label="输入红包金额"><span>金额</span><div class="pay-amount"><b>¥</b>${amount}</div></div><div class="redpacket-blessing"><input name="note" maxlength="100" placeholder="恭喜发财，大吉大利" aria-label="红包祝福语"><button type="button" id="redpacket-emoji" aria-label="选择红包表情">${nativeIcon('sticker-outlined')}</button><div class="redpacket-selected-sticker" hidden><img alt="红包表情"><button type="button" aria-label="移除红包表情">${icon('close')}</button></div></div><button type="button" class="redpacket-cover-row" id="redpacket-cover"><span>红包封面</span>${icon('chevron')}</button></div><div class="redpacket-total" aria-label="红包金额汇总"><span>¥</span><strong id="redpacket-total">0.00</strong></div>${notice}<button type="submit" class="wallet-pay-confirm" disabled>塞钱进红包</button>${keypad}<section class="redpacket-sticker-panel" aria-label="红包表情面板" hidden><div class="redpacket-sticker-tabs" role="tablist" aria-label="红包表情分类"><button type="button" role="tab" data-packet-tab="search" aria-selected="false" aria-label="搜索表情">${icon('search')}</button><button type="button" role="tab" data-packet-tab="favorites" aria-selected="true" aria-label="收藏表情">${icon('heart')}</button><button type="button" data-packet-collapse aria-label="收起表情面板">${icon('chevron')}</button></div><div class="redpacket-sticker-content"></div><input type="file" data-packet-upload multiple accept="image/*" hidden></section></div>`
      : `<div class="wallet-pay-page is-transfer"><div class="transfer-head"><div class="transfer-to"><strong>转账给 ${esc(label(recipient.id))}</strong><span>屁屁机号：${esc(recipient.wechatId || '未设置')}</span></div>${P().avatar(recipient, 44)}</div><div class="transfer-sheet"><span class="transfer-label">转账金额</span><div class="pay-amount"><b>¥</b>${amount}</div>${transferNote}${notice}</div>${keypad}</div>`;
    P().openPage(isRedpacket ? '发红包' : '转账', content, async form => {
      if (sending) return;
      const data = new FormData(form), amountCents = centsFromInput(data.get('amount'));
      if (amountCents > Number(state().wallet?.balanceCents || 0)) throw new Error('虚拟余额不足');
      const note = String(data.get('note') || '').trim() || (isRedpacket ? '恭喜发财，大吉大利' : '');
      sending = true;
      const button = form.querySelector('.wallet-pay-confirm');
      button.disabled = true; button.textContent = '发送中…';
      try {
        await P().act('wallet.transfer', { roleId: recipient.id, amountCents, type: isRedpacket ? 'redpacket' : 'transfer', requestId: id, note, ...(stickerImage ? { stickerImage:await P().uploadImageData(stickerImage) } : {}) });
        paymentDrafts.delete(draftKey);
        if (options.fromChat && form.isConnected) P().scrollChatToBottom?.(recipient.id,{closeTools:true});
        if (form.isConnected) {
          closePage(false);
          options.returnTo?.(true);
        }
        P().refresh();

      } finally {
        sending = false;
        if (button.isConnected) { button.disabled = false; button.textContent = isRedpacket ? '塞钱进红包' : '转账'; }
      }
    }, null, onClose);
    const form = document.querySelector('#overlay > .page-editor .modal-form');
    form.dataset.paymentForm = type;form.dataset.leavePolicy='discard';
    if (P().onStateChange) watchDetail(form, paymentNotice, () => {
      form.querySelector('.wallet-payment-notice').textContent = paymentNotice();
    });
    form.elements.amount.value=draft?.amount||'';form.elements.note.value=draft?.note||'';
    form.savePaymentDraft=()=>{if(!sending)paymentDrafts.set(draftKey,{at:Date.now(),requestId:id,amount:form.elements.amount.value,note:noteDialog?.open?noteDialog.querySelector('#transfer-note-draft').value:form.elements.note.value,stickerImage});};
    const noteDialog = form.querySelector('.transfer-note-dialog');
    if (noteDialog) {
      const draft = noteDialog.querySelector('#transfer-note-draft');
      const editor = form.querySelector('#transfer-note-editor');
      editor.textContent=form.elements.note.value||'添加转账说明';editor.classList.toggle('has-note',!!form.elements.note.value);
      on('#transfer-note-editor', 'click', () => {
        draft.value = form.elements.note.value;
        if(!P().openChildDialog(noteDialog))return;
        draft.focus(); draft.setSelectionRange(draft.value.length, draft.value.length);
      }, form);
      on('[data-note-cancel]', 'click', () => P().closeChildDialog(), noteDialog);
      on('#transfer-note-save', 'click', () => {
        form.elements.note.value = draft.value.trim();
        editor.textContent = form.elements.note.value || '添加转账说明';
        editor.classList.toggle('has-note', !!form.elements.note.value);
        P().closeChildDialog();
      }, noteDialog);
      // A note confirmation must not submit a transfer. Native dialog focus and
      // Escape stay in this layer, leaving the recipient and amount untouched.
      noteDialog.addEventListener('keydown', event => {
        if (event.key === 'Enter' && !event.isComposing) { event.preventDefault(); noteDialog.querySelector('#transfer-note-save').click(); }
        if (event.key === 'Escape' && !event.isComposing) { event.preventDefault(); P().closeChildDialog(); }
        event.stopPropagation();
      });
    }
    const updateAmount = () => {
      let cents = 0;
      try { cents = centsFromInput(form.elements.amount.value); } catch { /* incomplete amount */ }
      form.querySelector('.wallet-pay-confirm').disabled = sending || !cents;
      const total = form.querySelector('#redpacket-total'); if (total) total.textContent = money(cents);
      const value = form.elements.amount.value, shown = form.querySelector('.pay-amount-text');
      if (shown) {
        shown.textContent = isRedpacket && !value ? '0.00' : value;
        shown.classList.toggle('pay-amount-long', value.length >= 7);
        shown.classList.toggle('pay-amount-xlong', value.length >= 9);
      }
      const amountRow=form.querySelector('.pay-amount');
      amountRow?.classList.toggle('is-empty', !value);
      if(!isRedpacket&&amountRow)amountRow.scrollLeft=amountRow.scrollWidth;
    };
    form?.elements.amount.addEventListener('input', updateAmount);
    const pad = form.querySelector('.pay-keypad');
    const stickerPanel = form.querySelector('.redpacket-sticker-panel');
    const setInputMode = mode => {
      if (isRedpacket && mode !== 'note') form.elements.note.blur();
      pad.hidden = mode !== 'amount';
      form.classList.toggle('keypad-open', mode === 'amount');
      if (stickerPanel) stickerPanel.hidden = mode !== 'stickers';
      form.dataset.payInput = mode;
    };
    pad.addEventListener('click', event => {
      const button = event.target.closest('[data-pay-key]'); if (!button) return;
      const input = form.elements.amount, value = input.value, k = button.dataset.payKey;
      if (k === 'done') { setInputMode('none'); return; }
      let next = value;
      if (k === 'back') next = value.slice(0, -1);
      else if (k === '.') next = value.includes('.') ? value : (value || '0') + '.';
      else if (value === '0') next = k;
      else next = value + k;
      if (!/^\d{0,7}(\.\d{0,2})?$/.test(next)) return;
      input.value = next; input.dispatchEvent(new Event('input', { bubbles: true }));
    });
    setInputMode(isRedpacket ? 'none' : 'amount');
    on('[data-pay-focus]', 'click', () => setInputMode('amount'), form);
    updateAmount();
    on('#redpacket-cover', 'click', () => unavailable('当前使用默认红包封面，自定义封面暂未开放'));
    form.addEventListener('keydown', event => {
      if (isRedpacket && event.target === form.elements.note && event.key === 'Enter' && !event.isComposing) { event.preventDefault(); setInputMode('none'); }
      if (event.target.matches('[data-pay-focus]') && ['Enter', ' '].includes(event.key)) { event.preventDefault(); setInputMode('amount'); }
      if (form.dataset.payInput === 'amount' && (/^[0-9.]$/.test(event.key) || event.key === 'Backspace')) { event.preventDefault(); pad.querySelector(`[data-pay-key="${event.key === 'Backspace' ? 'back' : event.key}"]`).click(); }
    });
    if (!isRedpacket) return;
    form.elements.note.addEventListener('focus', () => setInputMode('note'));
    form.querySelector('.wallet-pay-page').addEventListener('click', event => {
      if (!event.target.closest('button,input,[data-pay-focus],.redpacket-sticker-panel')) setInputMode('none');
    });
    const preview = form.querySelector('.redpacket-selected-sticker');
    const selectSticker = value => {
      stickerImage = value; preview.hidden = !value;
      form.querySelector('.is-redpacket').classList.toggle('has-selected-sticker',Boolean(value));
      if (value) preview.querySelector('img').src = value;
      setInputMode('none');
    };
    if(draft?.stickerImage)selectSticker(draft.stickerImage);
    preview.querySelector('button').addEventListener('click', () => selectSticker(''));
    const contentBox = stickerPanel.querySelector('.redpacket-sticker-content');
    let stickerTab = 'favorites';
    const drawStickers = () => {
      stickerPanel.querySelectorAll('[data-packet-tab]').forEach(button => button.setAttribute('aria-selected', String(button.dataset.packetTab === stickerTab)));
      if (stickerTab === 'favorites') contentBox.innerHTML = `<div class="redpacket-panel-handle" aria-hidden="true"></div><h3>表情库</h3><div class="sticker-grid"><button type="button" class="add-sticker" data-packet-add aria-label="添加收藏表情"><span aria-hidden="true">${window.Pipi.uiIcon('plus')}</span></button>${(state().stickers || []).map(sticker => `<button type="button" data-packet-sticker="${esc(sticker.id)}" aria-label="选择收藏表情"><img src="${esc(sticker.image)}" alt="收藏表情"></button>`).join('')}</div>`;
      if (stickerTab === 'selfie') contentBox.innerHTML = `<div class="emoji-unavailable">${icon('camera')}<p>自拍表情暂未开放</p></div>`;
      if (stickerTab === 'search') {
        contentBox.innerHTML = '<label class="redpacket-emoji-search"><input type="search" placeholder="搜索表情" aria-label="搜索红包表情"></label><div class="emoji-grid"></div>';
        const drawResults = query => {
          const matches = (window.PipiEmoji || []).filter(emoji => emoji.label.includes(query) || emoji.token.includes(query));
          contentBox.querySelector('.emoji-grid').innerHTML = matches.map(emoji => `<button type="button" data-packet-emoji="${esc(emoji.token)}" aria-label="${esc(emoji.label)}"><span class="wechat-emoji" style="background-position:${emoji.x}px ${emoji.y}px" aria-hidden="true"></span></button>`).join('') || '<p>没有找到表情</p>';
        };
        contentBox.querySelector('input').addEventListener('input', event => drawResults(event.target.value.trim())); drawResults('');
      }
    };
    on('#redpacket-emoji', 'click', () => run(async()=>{if(window.PipiStateSync?.needsMetadata?.()&&!P().isReadOnly?.()&&!await P().ensureMetadata())return;if(!form.isConnected)return;drawStickers();setInputMode('stickers');}), form);
    stickerPanel.addEventListener('click', event => {
      const button = event.target.closest('button'); if (!button) return;
      if (button.hasAttribute('data-packet-collapse')) { setInputMode('none'); return; }
      if (button.dataset.packetTab) { stickerTab = button.dataset.packetTab; drawStickers(); return; }
      if (button.hasAttribute('data-packet-add')) { stickerPanel.querySelector('[data-packet-upload]').click(); return; }
      if (button.dataset.packetSticker) selectSticker(state().stickers.find(sticker => sticker.id === button.dataset.packetSticker).image);
      if (button.dataset.packetEmoji) {
        const input = form.elements.note, next = input.value + button.dataset.packetEmoji;
        if (next.length > input.maxLength) { P().toast('祝福语最多100字'); return; }
        input.value = next; setInputMode('none');
      }
    });
    on('[data-packet-upload]', 'change', event => run(async () => {
      const fileInput = event.currentTarget, files = [...fileInput.files]; fileInput.value = ''; if (!files.length) return;
      const images=[];
      for(const file of files)images.push(await P().uploadImage(file,true));
      await P().act('sticker.add', { images, names:files.map(file=>file.name.replace(/\.[^.]+$/,'').slice(0,100)) });
      if (form.isConnected) { stickerTab = 'favorites'; drawStickers(); }
    }), stickerPanel);
  }
  function bindWallet(arg) {
    on('#wallet-balance', 'click', walletBalance);
    if (arg?.mode && arg?.roleId) walletTransfer(arg.mode, arg.roleId, { fromChat: true });
  }

  function favoriteBody(item) {
    const image = item.type === 'image' && safeImage(item.content), voice = item.type === 'voice',attached=item.type!=='note'&&safeImage(item.meta?.image);
    const audio = voice && safeAudio(item.meta?.audio), images = (item.meta?.images || []).filter(safeImage);
    const seconds = Math.max(0, Math.round(item.meta?.durationMs ? Number(item.meta.durationMs) / 1000 : Number(item.meta?.duration || 0)));
    if (image) return `<button class="favorite-image-button" aria-label="查看收藏图片"><img class="favorite-image" src="${esc(thumbnail(image))}" data-image-original="${esc(image)}" alt="收藏的图片" loading="lazy" decoding="async"></button>`;
    if (voice) return `<div class="favorite-voice-content">${audio ? `<button class="favorite-voice" data-favorite-audio aria-label="播放收藏语音" aria-pressed="false">${nativeIcon('voice-outlined')}<span>语音</span><small>${seconds ? `${seconds}″` : ''}</small></button><audio class="favorite-audio" preload="none" src="${esc(audio)}"></audio>` : '<p class="favorite-voice-unavailable">语音不可用</p>'}${item.meta?.transcript ? `<p class="favorite-transcript">${esc(item.meta.transcript)}</p>${item.meta.transcriptSource === 'demo' ? '<small class="transcript-demo">演示预设文字，非真实识别结果</small>' : ''}` : ''}</div>`;
    return `<p class="favorite-content">${esc(item.content)}</p>${attached?`<button class="favorite-image-button" aria-label="查看收藏图片"><img class="favorite-image" src="${esc(thumbnail(attached))}" data-image-original="${esc(attached)}" alt="收藏的图片" loading="lazy" decoding="async"></button>`:''}${item.type === 'note' ? `<div class="favorite-note-images">${images.map((image, index) => `<button class="favorite-image-button" data-note-photo-index="${index}" aria-label="查看笔记第${index + 1}张图片"><img class="favorite-image" src="${esc(thumbnail(image))}" data-image-original="${esc(image)}" alt="笔记图片" loading="lazy" decoding="async"></button>`).join('')}</div><ul class="favorite-todos">${(item.meta?.todos || []).map(todo => `<li class="${todo.done ? 'is-done' : ''}"><span aria-hidden="true">${todo.done ? '☑' : '☐'}</span><span>${esc(todo.text)}</span></li>`).join('')}</ul>` : ''}`;
  }

  const favoriteBatchSize = 20;
  function favoriteRows() {
    const snapshot = state();
    const items = [...(snapshot.favorites || [])].sort((a,b) => new Date(b.updatedAt || b.createdAt) - new Date(a.updatedAt || a.createdAt));
    let messages;
    const source = item => {
      if (item.roleId || !item.messageId) return item.roleId;
      if (!messages) messages = window.PipiStateSync?.index?.(snapshot)?.messagesById || new Map((snapshot.messages || []).map(m => [m.id,m]));
      return messages.get(item.messageId)?.roleId;
    };
    const parts = new Map();
    const dates = new Intl.DateTimeFormat('zh-CN', { month:'numeric', day:'numeric', hour:'2-digit', minute:'2-digit' });
    const filter = () => {
      const query = ui.favoriteQuery.trim().toLocaleLowerCase();
      return items.filter(item => {
        if (ui.favoriteKind !== 'all' && item.type !== ui.favoriteKind) return false;
        if (!query) return true;
        if (!parts.has(item)) {
          const from = source(item);
          const text = item.type === 'image' ? '' : item.type === 'voice' ? '语音 ' + (item.meta?.transcript || '') : item.content;
          const who = from ? label(from) : item.type === 'note' ? '我的笔记' : '我的收藏';
          const when = new Date(item.updatedAt || item.createdAt);
          parts.set(item,[text,who,Number.isNaN(+when) ? '' : dates.format(when),...(item.meta?.todos || []).map(todo=>todo.text)].join(' ').toLocaleLowerCase());
        }
        return parts.get(item).includes(query);
      });
    };
    const html = item => {
      const sourceRoleId = source(item);
      const description = item.type === 'image' ? '图片' : item.type === 'voice' ? '语音' : (item.content || '笔记').slice(0,48);
      const selectionAttrs = ui.favoriteSelection
        ? `role="checkbox" aria-checked="${ui.favoriteSelection.has(item.id)}" aria-label="选择收藏，${esc(description)}"`
        : 'role="button" aria-label="查看收藏详情"';
      return `<article class="favorite-card${ui.favoriteSelection?.has(item.id) ? ' is-selected' : ''}" data-favorite-id="${esc(item.id)}" data-favorite-type="${esc(item.type)}" tabindex="0" ${selectionAttrs}>${ui.favoriteSelection ? `<input class="favorite-check" type="checkbox" tabindex="-1" aria-hidden="true"${ui.favoriteSelection.has(item.id) ? ' checked' : ''}>` : ''}<div class="favorite-card-body"${ui.favoriteSelection ? ' inert' : ''}>${favoriteBody(item)}<div class="favorite-source">${sourceRoleId ? avatar(sourceRoleId, 22) : `<span class="favorite-star">${nativeIcon('favorites')}</span>`}<span>${sourceRoleId ? esc(label(sourceRoleId)) : item.type === 'note' ? '我的笔记' : '我的收藏'}</span><small>${esc(dateText(item.updatedAt || item.createdAt))}</small></div></div></article>`;
    };
    return { items, html, filter };
  }
  const favoriteKinds = [['all', '全部'], ['text', '文字'], ['image', '图片'], ['voice', '语音'], ['note', '笔记']];
  function favoriteHeading(total) {
    const title = ui.favoriteQuery.trim() ? '搜索结果' : ui.favoriteKind === 'all' ? '全部收藏' : favoriteKinds.find(([kind]) => kind === ui.favoriteKind)?.[1] || '收藏';
    return title + ' · ' + total + ' 条';
  }
  function renderFavorites() {
    const {items, filter, html} = favoriteRows();
    const visible = filter();
    const count = ui.favoriteScroll > 0 ? ui.favoriteShown || favoriteBatchSize : favoriteBatchSize;
    return `<div class="feature-page favorites-page${ui.favoriteSelection ? ' is-selecting' : ''}"><div class="favorites-search"><label>${nativeIcon('search-outlined')}<input id="favorite-search" type="search" placeholder="搜索" value="${esc(ui.favoriteQuery)}" aria-label="搜索收藏"></label></div><div class="favorites-tabs" role="group" aria-label="收藏类型">${favoriteKinds.map(([kind, title]) => `<button data-favorite-kind="${kind}" aria-pressed="${ui.favoriteKind === kind}">${title}</button>`).join('')}</div><div class="favorites-heading"><span aria-live="polite">${favoriteHeading(visible.length)}</span>${items.length && !ui.favoriteSelection ? '<button id="favorite-select" type="button">多选</button>' : ''}</div>${items.length ? `<div class="favorite-list">${visible.slice(0,count).map(html).join('')}</div><div id="favorite-no-results" class="feature-empty" hidden>没有找到相关收藏</div>` : empty('', '暂无收藏', '')}${ui.favoriteSelection ? `<div class="favorite-selection-bar"><button type="button" id="favorite-select-all">全选</button><span id="favorite-selected-count">已选 ${ui.favoriteSelection.size} 条</span><button type="button" id="favorite-delete-selected"${ui.favoriteSelection.size ? '' : ' disabled'}>删除</button></div>` : ''}</div>`;
  }

  let favoritePlayback;
  function stopFavoriteAudio(root = document) {
    if (!favoritePlayback || root !== document && !root.contains(favoritePlayback.audio)) return;
    const {audio, controller, src, url} = favoritePlayback;
    favoritePlayback = null;
    controller.abort();
    audio.pause();
    audio.currentTime = 0;
    if (url) {
      audio.src = src;
      URL.revokeObjectURL(url);
    }
  }
  function bindFavoriteMedia(root = document) {
    on('[data-favorite-audio]', 'click', event => run(async () => {
      const button = event.currentTarget, audio = button.nextElementSibling;
      const stopping = favoritePlayback?.audio === audio;
      stopFavoriteAudio();
      if (stopping || !audio.isConnected) return;
      const src = audio.getAttribute('src') || '', controller = new AbortController();
      const playback = favoritePlayback = {audio, controller, src};
      const current = () => favoritePlayback === playback && audio.isConnected;
      try { await audio.play(); }
      catch {
        if (!current()) return;
        if (src.startsWith('/api/media/')) try {
          const res = await fetch(src, { credentials: 'same-origin', signal: controller.signal });
          if (!current()) return;
          if (res.ok) {
            const blob = await res.blob();
            if (!current()) return;
            playback.url = URL.createObjectURL(blob);
            audio.src = playback.url;
            await audio.play();
            return;
          }
        } catch { /* Report only failures of the still-current selection. */ }
        if (!current()) return;
        stopFavoriteAudio();
        throw new Error('语音暂时无法播放，请检查音频格式或稍后重试');
      }
    }), root);
    root.querySelectorAll('.favorite-audio').forEach(audio => {
      const button = audio.previousElementSibling;
      const playing = value => { const unavailable=Boolean(audio.error);button.disabled=unavailable;button.setAttribute('aria-pressed', String(value)); button.setAttribute('aria-label', unavailable?'收藏语音不可用':value ? '停止播放收藏语音' : '播放收藏语音'); button.querySelector('span:not(.fw-feature-icon)').textContent = unavailable?'语音不可用':value ? '正在播放' : '语音'; };
      playing(!audio.paused);
      audio.addEventListener('play', () => playing(true));
      audio.addEventListener('pause', () => playing(false));
      audio.addEventListener('ended', () => {
        if (favoritePlayback?.audio === audio) stopFavoriteAudio();
        playing(false);
      });
      audio.addEventListener('error', () => playing(false));
    });
    P().bindImageThumbnails?.(root);
    on('.favorite-image-button', 'click', e => { const button = e.currentTarget, container = button.closest('.favorite-card, .favorite-detail'), buttons = [...container.querySelectorAll('.favorite-image-button')], images = buttons.map(item => {const image=item.querySelector('img');return image.dataset.imageOriginal||image.getAttribute('src');}), index = buttons.indexOf(button); P().openPhoto(images[index], '收藏的图片', { images, index }); }, root);
  }
  function favoriteDetail(id, fresh) {
    const item = fresh || state().favorites.find(entry => entry.id === id);
    if (!item) return P().toast('这条收藏已删除');
    stopFavoriteAudio();
    const open = document.querySelector('.page-editor') ? P().openNestedPage : P().openPage;
    let detail;
    open('收藏详情', `<div class="favorite-detail" data-favorite-detail="${esc(id)}"></div>`, null, undefined, () => { if (detail) stopFavoriteAudio(detail); });
    detail = paintFavoriteDetail(id,fresh);
  }
  function paintFavoriteDetail(id,fresh) {
    const detail = document.querySelector(`[data-favorite-detail="${id}"]`), item = fresh || state().favorites.find(entry => entry.id === id);
    if (!detail || !item) return;
    stopFavoriteAudio(detail);
    const message = state().messages.find(entry => entry.id === item.messageId),sourceRoleId=item.roleId||message?.roleId;
    detail.innerHTML = `${favoriteBody(item)}<div class="favorite-source"><span>${esc(item.type === 'note' ? '我的笔记' : sourceRoleId ? label(sourceRoleId) : '我的收藏')}</span><small>${esc(dateText(item.updatedAt || item.createdAt))}</small></div>`;
    const header = detail.closest('.page-editor').querySelector('.modal-header');
    const button = document.createElement('button'); button.type = 'button'; button.id = 'favorite-more'; button.className = 'feature-header-action'; button.setAttribute('aria-label', '更多'); button.innerHTML = nativeIcon('more-filled');
    header.lastElementChild.replaceWith(button);
    bindFavoriteMedia(detail);
    button.onclick = () => {
      stopFavoriteAudio(detail);
      P().actionSheet('', [
      ...(item.type === 'note' ? [{ label: '编辑笔记', run: () => editFavorite(id) }] : [{ label: '查看来源', run: async () => { if (!sourceRoleId||!item.messageId) return P().toast('原消息已删除，收藏内容仍然保留');closePage(false);await P().afterOverlayBack();P().openChatMessage(sourceRoleId,item.messageId); } }]),
      { label: '删除', danger: true, run: () => confirmDelete('删除收藏', '只删除这条收藏，原始聊天消息会保留。', () => mutation('favorite.delete', { id })) }
      ]);
    };
    return detail;
  }
  function noteTodoFields(todo = {}) {
    return `<label class="note-todo-check"><input type="checkbox" aria-label="已完成"${todo.done ? ' checked' : ''}></label><input type="text" placeholder="待办事项" value="${esc(todo.text || '')}" maxlength="500" aria-label="待办内容"><button type="button" data-remove-todo aria-label="移除待办">${icon('close')}</button>`;
  }
  function editFavorite(id) {
    const submissionDraft={};
    const item = id ? state().favorites.find(entry => entry.id === id) : null;
    const images = [...(item?.meta?.images || [])];
    const emptyNote = '请添加文字、图片或待办', emptyTodo = '请填写待办内容，或移除空待办';
    let imagesLoading = false;
    const open = document.querySelector('.page-editor') ? P().openNestedPage : P().openModal;
    open(id ? '编辑笔记' : '新建笔记', `<div class="favorite-note-editor"><textarea name="content" maxlength="10000" rows="2" placeholder="记录此刻的想法" aria-label="笔记正文">${esc(item?.content || '')}</textarea><div id="note-images" class="note-image-editor"></div><div class="note-todo-editor" id="note-todos">${(item?.meta?.todos || []).map(todo => `<div data-note-todo="${esc(todo.id)}">${noteTodoFields(todo)}</div>`).join('')}</div><div class="note-editor-tools"><label>添加图片<input id="note-image-input" type="file" accept="image/*" multiple></label><button type="button" id="note-add-todo">添加待办</button></div></div>`, async form => {
      if (imagesLoading) throw new Error('图片正在处理，请稍候再保存');
      const content = String(new FormData(form).get('content') || '').trim();
      const todos = [...form.querySelectorAll('[data-note-todo]')].map(row => ({ id: row.dataset.noteTodo, text: row.querySelector('input[type=text]').value.trim(), done: row.querySelector('input[type=checkbox]').checked }));
      if (todos.some(todo => !todo.text)) throw new Error(emptyTodo);
      if (!content && !images.length && !todos.length) throw new Error(emptyNote);
      await mutation('favorite.save', id?{id,content,images,todos}:submission(submissionDraft,{content,images,todos}));
      if (form.isConnected) { closePage(); if (id) paintFavoriteDetail(id); }
    }, '保存');
    const form = document.querySelector('#overlay > .page-editor .modal-form');
    const noteText = form.querySelector('.favorite-note-editor textarea');
    fitWritingArea(noteText);
    const clearResolvedError = () => {
      const error = form.querySelector('.modal-error');
      if (error.textContent !== emptyNote && error.textContent !== emptyTodo) return;
      const tasks = [...form.querySelectorAll('[data-note-todo] input[type=text]')];
      if (error.textContent === emptyTodo) {
        if (tasks.every(task => task.value.trim())) error.textContent = '';
      } else if (noteText.value.trim() || images.length || tasks.some(task => task.value.trim())) error.textContent = '';
    };
    form.addEventListener('input', clearResolvedError);
    const drawImages = () => {
      form.querySelector('#note-images').innerHTML = images.map((image, index) => `<div class="note-image-item"><button type="button" data-note-preview="${index}" aria-label="预览笔记图片${index + 1}"><img src="${esc(image)}" alt="笔记图片${index + 1}"></button><button type="button" data-note-remove="${index}" aria-label="移除笔记图片${index + 1}">${icon('close')}</button></div>`).join('');
      on('[data-note-preview]', 'click', e => { const index = Number(e.currentTarget.dataset.notePreview); P().openPhoto(images[index], '笔记图片', { images, index }); }, form);
      on('[data-note-remove]', 'click', e => { images.splice(Number(e.currentTarget.dataset.noteRemove), 1); drawImages(); }, form);
      form.querySelector('.note-editor-tools > label').hidden = images.length === 9;
      clearResolvedError();
    };
    drawImages();
    on('#note-image-input', 'change', e => run(async () => {
      const input = e.target, files = [...input.files];
      if (!files.length || imagesLoading) return;
      if (images.length + files.length > 9) { input.value = ''; throw new Error('每篇笔记最多 9 张图片'); }
      const submit = form.querySelector('.modal-submit');
      imagesLoading = input.disabled = submit.disabled = true;
      try {
        const additions = await Promise.all(files.map(file => fileData(file)));
        if (form.isConnected) { images.push(...additions); drawImages(); }
      } finally {
        input.value = '';
        imagesLoading = input.disabled = submit.disabled = false;
      }
    }), form);
    on('#note-add-todo', 'click', () => { const row = document.createElement('div'); row.dataset.noteTodo = requestId(); row.innerHTML = noteTodoFields(); form.querySelector('#note-todos').append(row); row.querySelector('input[type=text]').focus(); }, form);
    form.querySelector('#note-todos').addEventListener('click', event => { if (event.target.closest('[data-remove-todo]')) { event.target.closest('[data-note-todo]').remove(); clearResolvedError(); } });
  }
  function selectFavorites(initialId) {
    ui.favoriteScroll = document.querySelector('.feature-content').scrollTop;
    ui.favoriteSelection = new Set(initialId ? [initialId] : []);
    history.pushState({ ...history.state, featureSelection: 'favorites' }, '');
    P().refresh();
  }
  function favoriteSelectionBack(source) {
    if (ui.favoriteSelectionFinished) {
      if (source === 'history' && history.state?.featureSelection === 'favorites') { history.back(); return true; }
      ui.favoriteSelectionFinished = false; ui.favoriteSelection = null; P().refresh(); return true;
    }
    if (!ui.favoriteSelection) return false;
    if (source === 'button') { history.back(); return true; }
    if (history.state?.featureSelection === 'favorites') return false;
    ui.favoriteSelection = null; P().refresh(); return true;
  }
  let favoriteHandlers;
  function bindFavorites() {
    favoriteHandlers?.abort(); favoriteHandlers = new AbortController();
    const content = document.querySelector('.feature-content');
    content.scrollTop = ui.favoriteScroll;
    const list = content.querySelector('.favorite-list'), rows = favoriteRows();
    let filtered = rows.filter();
    ui.favoriteShown = list?.childElementCount || 0;
    const header = document.querySelector('.topbar'), selecting = Boolean(ui.favoriteSelection);
    if (selecting) {
      const back = header.querySelector('.back-btn'); back.textContent = '取消'; back.setAttribute('aria-label', '取消选择');
      const bar = document.querySelector('.favorite-selection-bar'); document.querySelector('.phone-shell').append(bar);
    } else {
      const add = document.createElement('button'); add.id = 'favorite-new'; add.className = 'nav-text'; add.innerHTML = window.Pipi.uiIcon('plus'); add.setAttribute('aria-label', '新建笔记'); header.querySelector('.header-actions').append(add); add.onclick = () => editFavorite();
    }
    const updateSelectAll = () => {
      const button = document.querySelector('#favorite-select-all');
      if (!button || !ui.favoriteSelection) return;
      button.disabled = !filtered.length;
      button.textContent = filtered.length && filtered.every(item => ui.favoriteSelection.has(item.id)) ? '取消全选' : '全选';
    };
    const updateSelected = () => {
      if (!ui.favoriteSelection) return;
      updateSelectAll();
      const count = ui.favoriteSelection.size; header.querySelector('h2').textContent = count ? `已选择 ${count} 项` : '选择收藏';
      document.querySelector('#favorite-selected-count').textContent = `已选 ${count} 条`; document.querySelector('#favorite-delete-selected').disabled = !count;
      content.querySelectorAll('.favorite-card').forEach(card => {
        const checked = ui.favoriteSelection.has(card.dataset.favoriteId);
        card.setAttribute('aria-checked', String(checked));
        card.querySelector('.favorite-check').checked = checked;
        card.classList.toggle('is-selected', checked);
      });
    };
    const toggle = id => { if (ui.favoriteSelection.has(id)) ui.favoriteSelection.delete(id); else { if (ui.favoriteSelection.size >= 100) return P().toast('每次最多选择 100 条'); ui.favoriteSelection.add(id); } updateSelected(); };
    on('#favorite-select', 'click', () => selectFavorites());
    on('#favorite-select-all', 'click', () => {
      const ids = filtered.map(item => item.id), selected = ui.favoriteSelection;
      const all = ids.every(id => selected.has(id));
      if (!all && new Set([...selected,...ids]).size > 100) return P().toast('每次最多选择 100 条，请缩小筛选范围');
      ids.forEach(id => all ? selected.delete(id) : selected.add(id)); updateSelected();
    });
    on('#favorite-delete-selected', 'click', () => { const ids = [...ui.favoriteSelection]; confirmDelete('删除收藏', `删除选中的 ${ids.length} 条收藏？原始聊天消息会保留。`, async () => { await P().act('favorite.deleteMany', { ids }); ui.favoriteSelection = null; ui.favoriteSelectionFinished = true; }); });
    let cancelPress;
    favoriteHandlers.signal.addEventListener('abort', () => cancelPress?.(), { once:true });
    const bindCards = root => {
      if (!selecting) bindFavoriteMedia(root);
      root.querySelectorAll('.favorite-card').forEach(card => {
        const id = card.dataset.favoriteId;
        card.addEventListener('keydown', event => {
          if (event.target === card && (event.key === 'Enter' || event.key === ' ')) {
            event.preventDefault(); selecting ? toggle(id) : favoriteDetail(id);
          }
        });
        if (selecting) { card.addEventListener('click', event => { event.preventDefault(); event.stopImmediatePropagation(); toggle(id); }, true); return; }
        let timer, origin, suppress = false;
        const stop = () => { clearTimeout(timer); timer = null; if (cancelPress === stop) cancelPress = null; };
        const menu = () => { stop(); const favorite=state().favorites.find(item=>item.id===id);if(!favorite)return;suppress = true; P().actionSheet('', [
          ...(favorite.type === 'note' ? [{ label: '编辑笔记', run: () => editFavorite(id) }] : []),
          { label: '多选', run: () => selectFavorites(id) },
          { label: '删除', danger: true, run: () => confirmDelete('删除收藏', '只删除这条收藏，原始聊天消息会保留。', () => mutation('favorite.delete', { id })) }
        ]); };
        card.addEventListener('pointerdown', event => { if (event.button !== 0 || !event.isPrimary) return; cancelPress?.(); cancelPress = stop; suppress = false; origin = { x: event.clientX, y: event.clientY }; timer = setTimeout(menu, 550); });
        card.addEventListener('pointermove', event => { if (timer && Math.hypot(event.clientX - origin.x, event.clientY - origin.y) > 10) { suppress = true; stop(); } });
        card.addEventListener('pointerup', stop);
        card.addEventListener('pointercancel', () => { suppress = true; stop(); });
        card.addEventListener('pointerleave', () => { if (timer) { suppress = true; stop(); } });
        // A touch release can generate a click on the sheet that just opened.
        card.addEventListener('touchend', event => { if (suppress && event.cancelable) event.preventDefault(); }, { passive: false });
        card.addEventListener('contextmenu', event => { event.preventDefault(); menu(); });
        card.addEventListener('click', event => { if (suppress && event.detail > 0) { event.preventDefault(); event.stopImmediatePropagation(); suppress = false; } }, true);
        card.addEventListener('click', event => { if (!event.target.closest('button,audio')) favoriteDetail(id); });
      });
    };
    const appendBatch = () => {
      if (!list || ui.favoriteShown >= filtered.length) return;
      const batch = filtered.slice(ui.favoriteShown, ui.favoriteShown + favoriteBatchSize);
      const template = document.createElement('template');
      template.innerHTML = batch.map(rows.html).join('');
      bindCards(template.content);
      list.append(template.content);
      ui.favoriteShown += batch.length;
    };
    if (list) bindCards(list);
    content.addEventListener('scroll', () => {
      ui.favoriteScroll = content.scrollTop;
      if (content.scrollHeight - content.clientHeight - content.scrollTop < 480) appendBatch();
    }, { passive:true, signal:favoriteHandlers.signal });
    const filter = () => {
      if (list) {
        cancelPress?.();
        stopFavoriteAudio(list);
        list.replaceChildren();
        filtered = rows.filter();
        updateSelectAll();
        ui.favoriteScroll = content.scrollTop = ui.favoriteShown = 0;
        appendBatch();
        content.querySelector('#favorite-no-results').hidden = filtered.length > 0;
      }
      content.querySelector('.favorites-heading > span').textContent = favoriteHeading(filtered.length);
      content.querySelectorAll('[data-favorite-kind]').forEach(button => button.setAttribute('aria-pressed', String(button.dataset.favoriteKind === ui.favoriteKind)));
    };
    on('#favorite-search', 'input', e => { ui.favoriteQuery = e.target.value; filter(); });
    on('[data-favorite-kind]', 'click', e => { ui.favoriteKind = e.currentTarget.dataset.favoriteKind; filter(); });
    if (list) content.querySelector('#favorite-no-results').hidden = filtered.length > 0;
    updateSelected();
  }
  function renderServices() {
    const wallet = state().wallet || {};
    return `<div class="feature-page services-page"><div class="services-wallet"><button data-feature-view="wallet"><span class="services-pay-icon">${nativeIcon('wallet-outlined')}</span><strong>钱包</strong><small>¥ ${money(wallet.balanceCents)}</small></button><button data-feature-view="ledger"><span class="services-pay-icon">${icon('book')}</span><strong>记账本</strong></button></div><p class="feature-bottom-note">钱包内为虚拟余额 · 记账本独立记录收支</p></div>`;
  }

  function bindCommon() {
    on('[data-feature-view]', 'click', e => P().showView(e.currentTarget.dataset.featureView));
    on('[data-coming]', 'click', e => unavailable(e.currentTarget.dataset.coming));
  }
  window.PipiFeatures = {
    restoreDrafts,
    saveFailedDrafts:()=>window.PipiLocalCache?.outbox?undefined:saveDrafts('failed'),
    legacySends:scope=>scope===recoveryScope?(readDrafts(recoveryKeys.failed)||[]).map(safeFailedDraft).filter(Boolean):[],
    migratedSends:scope=>{if(scope===recoveryScope)try{sessionStorage.removeItem(recoveryKeys.failed);}catch{}},
    visibleMoment,momentDetail,favoriteDetail,
    render(name, arg) {
      clearTimeout(ui.albumStatusTimer); ui.albumStatusTimer = null;
      if (name !== 'favorites') { ui.favoriteSelection = null; ui.favoriteSelectionFinished = false; }
      closeComment();
      momentHandlers?.abort();
      favoriteHandlers?.abort();
      const views = { moments: renderMoments, 'moment-album': renderMomentAlbum, ledger: renderLedger, wallet: renderWallet, favorites: renderFavorites, services: renderServices };
      return views[name] ? views[name](arg) : empty('🌱', '即将相遇', '这个功能暂未开放。');
    },
    bind(name, arg) {
      bindCommon();
      ({ moments: bindMoments, 'moment-album': bindMomentAlbum, ledger: bindLedger, wallet: bindWallet, favorites: bindFavorites })[name]?.(arg);
    },
    patchMoments,
    transfer: walletTransfer,
    walletTransaction,
    walletBills,
    cleanup() { closeComment(); clearTimeout(ui.albumStatusTimer); ui.albumStatusTimer = null; momentHandlers?.abort(); favoriteHandlers?.abort(); document.removeEventListener?.('visibilitychange', refreshLedgerMonth); document.querySelector('.favorite-selection-bar')?.remove(); stopFavoriteAudio(); },
    reset() { resetDrafts();paymentDrafts.clear();momentPages.clear();momentLikeDrafts.clear();clearWalletWatches();this.cleanup(); ui.month='';ui.category='all';ui.flow='all';ui.momentRole='all';ui.albumTab='photos';ui.favoriteQuery='';ui.favoriteKind='all';ui.favoriteSelection=null;ui.favoriteSelectionFinished=false;ui.favoriteScroll=0;ui.favoriteShown=0;savingMomentCovers.clear(); },
    closeCommentBar() { if (!document.querySelector('.moment-comment-bar')) return false; closeComment(); return true; },
    handleBack(source) { if (document.querySelector('.moment-comment-bar')) { closeComment(); return true; } return favoriteSelectionBack(source); },
    captureMomentExpansion,
    restoreMomentExpansion,
    composeMoment,
    openMomentCamera,
    manageMoments
  };
})();
