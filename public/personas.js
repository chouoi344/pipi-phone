// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
(() => {
  const P=()=>window.Pipi, state=()=>P().getState(), esc=value=>P().esc(value);
  let retainedDraft=null;
  let search='';
  let activeTab='mine';
  let marketCategory='全部';
  let marketLoadToken=0;
  const emptyMarket=()=>({loaded:false,loading:false,configured:false,installationId:'',builtins:[],items:[],categories:[],activatedIds:[],error:''});
  let market=emptyMarket(),preview=null,importing=null;
  const personas=()=>state().rolePersonas||[], folders=()=>state().personaFolders||[];
  const friends=id=>state().roles.filter(role=>role.rolePersonaId===id);
  const roleName=role=>role.remark||role.name;
  const heading=(title,right='')=>`<header class="topbar"><div class="header-leading"><button class="back-btn" data-action="back" aria-label="返回">${P().icons.back}</button></div><h2 class="title-centered">${esc(title)}</h2><div class="header-actions">${right}</div></header>`;
  const button=(label,action,attrs='')=>`<button type="button" data-rp-action="${action}" ${attrs}>${label}</button>`;
  const note=text=>`<p class="page-note">${esc(text)}</p>`;
  const refreshSvg='<svg class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M21 12a9 9 0 1 1-2.64-6.36"/><path d="M21 3v6h-6"/></svg>';
  const checkSvg='<svg class="rp-check-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 13l4 4L19 7"/></svg>';
  const marketEmptySvg='<svg class="rp-market-empty-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 9l1.4-4.2A1.5 1.5 0 0 1 6.82 3.8h10.36a1.5 1.5 0 0 1 1.42 1L20 9"/><path d="M3.5 9h17v1.5a2.5 2.5 0 0 1-5 0 2.5 2.5 0 0 1-5 0 2.5 2.5 0 0 1-5 0V9Z"/><path d="M5.5 13v6.5a1 1 0 0 0 1 1h11a1 1 0 0 0 1-1V13"/></svg>';

  function renderTabs(){
    const count=personas().length;
    return `<div class="rp-tabs-wrap"><div class="rp-tabs" role="tablist" aria-label="设定仓库视图">${button(`我的设定${count?` <span class="rp-tab-count">${count}</span>`:''}`,'tab-mine',`role="tab" aria-selected="${activeTab==='mine'}" class="rp-tab${activeTab==='mine'?' is-active':''}"`)}${button('设定市场','tab-market',`role="tab" aria-selected="${activeTab==='market'}" class="rp-tab${activeTab==='market'?' is-active':''}"`)}</div></div>`;
  }

  function renderMarketBody(){
    if(market.loading&&!market.loaded){
      return '<div class="rp-market-empty"><p class="rp-market-status" role="status">正在加载设定市场…</p></div>';
    }
    if(market.error&&!market.builtins.length){
      return `<div class="rp-market-empty">${marketEmptySvg}<h3>加载失败</h3><p>${esc(market.error)}</p><div class="rp-market-empty-actions">${button('重新加载','market-refresh','class="primary-btn"')}</div></div>`;
    }
    const allItems=[...market.builtins,...market.items];
    if(!allItems.length){
      return `<div class="rp-market-empty">${marketEmptySvg}<h3>${market.configured?'设定市场暂未上架内容':'还没有连接设定市场'}</h3><p>${market.configured?'当前清单暂无可激活设定，稍后可点右上角刷新查看。':'服务器还没有设置市场地址。已导入的设定仍可在设定仓库中使用。'}</p><div class="rp-market-empty-actions">${button('刷新','market-refresh','class="secondary-btn"')}</div></div>`;
    }
    const categories=market.items.length?[...new Set(['全部',...market.categories])]:['全部'];
    const currentCat=categories.includes(marketCategory)?marketCategory:'全部';
    const visible=currentCat==='全部'?allItems:allItems.filter(item=>item.category===currentCat);
    const catsHtml=categories.length>1?`<div class="rp-market-cats" role="tablist" aria-label="设定分类">${categories.map(cat=>button(esc(cat),'market-cat',`data-cat="${esc(cat)}" role="tab" aria-selected="${currentCat===cat}" class="rp-market-cat${currentCat===cat?' is-active':''}"`)).join('')}</div>`:'';
    const cardsHtml=visible.map(item=>{
      if(item.builtin)return builtinCard(item);
      const initial=esc((item.name||'设').slice(0,1));
      const accentStyle=item.accent?` style="--rp-accent:${esc(item.accent)}"`:'';
      const tagsHtml=(item.tags||[]).length?`<div class="rp-market-tags">${item.tags.map(tag=>`<span class="rp-market-tag">#${esc(tag)}</span>`).join('')}</div>`:'';
      const actionHtml=item.activated
        ?`<span class="rp-market-unlocked">${checkSvg}<span>已激活</span></span>`
        :button('激活','market-activate',`data-id="${esc(item.id)}" class="rp-market-activate-btn" aria-label="激活${esc(item.name)}"`);
      return `<article class="rp-market-card"${accentStyle}><div class="rp-market-badge-avatar" aria-hidden="true">${initial}</div><div class="rp-market-card-body"><div class="rp-market-card-head"><div class="rp-market-card-title"><h3>${esc(item.name)}</h3>${item.badge?`<span class="rp-market-pill">${esc(item.badge)}</span>`:''}</div>${actionHtml}</div>${item.tagline?`<p class="rp-market-tagline">${esc(item.tagline)}</p>`:''}${tagsHtml}</div></article>`;
    }).join('');
    return `${catsHtml}<div class="rp-market-list">${cardsHtml||'<div class="rp-market-empty"><p class="rp-market-status">该分类下暂无设定</p></div>'}</div>`;
  }

  const savedId=item=>item.personaId&&personas().some(p=>p.id===item.personaId)?item.personaId:'';
  function builtinImage(src,label){
    if(!/^\/api\/preset-market\/builtin\/[\w-]+\/[\w-]+\.(?:jpg|png)\?v=[a-f0-9]{16}$/.test(src))return '';
    return `<img src="${esc(src)}" alt="${esc(label)}" decoding="async">`;
  }
  function builtinCard(item){
    const saved=savedId(item),id=`data-id="${esc(item.id)}"`;
    const faces=item.faceReferences.map((src,i)=>builtinImage(src,galleries.faceReferences.slots[i])).join('');
    const title=`<span class="rp-card-top"><span class="rp-mini-avatar">${builtinImage(item.avatar,item.name)}</span>
      <span class="rp-card-intro"><span class="rp-builtin-title">${esc(item.name)}<span class="rp-builtin-badge">内置</span></span>
      <span class="rp-meta">${esc(item.city)} · 免激活码</span></span></span>`;
    const bottom=`<span class="rp-card-bottom"><span class="rp-builtin-faces">${faces}</span><span>形象参考 ${referenceCount(item)} 张</span>
      <span class="rp-builtin-more">${saved?'打开设定':'看详情'}${P().icons.chevron||''}</span></span>`;
    return `<article class="rp-market-card rp-builtin">
      ${button(title+`<p class="rp-snippet">${esc(item.snippet)}</p>`+bottom,'builtin-view',`${id} class="rp-card-open" aria-label="${saved?'打开设定':'查看详情'}：${esc(item.name)}"`)}
      ${button(saved?checkSvg+'<span>已导入</span>':'导入','builtin-import',`${id} class="rp-builtin-import${saved?' is-saved':''}" ${importing?'disabled':''}`)}
    </article>`;
  }
  function builtinDetail(id){
    const head=heading('设定详情','<span class="rp-builtin-badge">内置设定</span>');
    if(preview?.id!==id||!preview.item){
      const retry=preview?.id===id&&preview.error;
      return head+`<div class="content page-content rp-archive rp-preview">${retry?button('重新加载','builtin-retry','class="secondary-btn"'):'<p class="rp-market-status" role="status">正在加载…</p>'}</div>`;
    }
    const p=preview.item;
    const gallery=p.faceReferences.map((src,i)=>`<span class="rp-tile">${builtinImage(src,galleries.faceReferences.slots[i])}${i?'':'<span class="rp-tag">主图</span>'}</span>`).join('');
    return head+`<div class="content page-content rp-archive rp-preview">
      <section class="rp-hero"><span class="rp-portrait">${builtinImage(p.avatar,p.name)}</span>
        <div class="rp-identity"><div class="rp-name">${esc(p.name)}</div><span class="rp-meta">${esc(subtitle(p))} · 默认模型</span></div></section>
      <h3 class="rp-group-label">核心人设</h3>
      <section class="rp-group"><div class="rp-preview-prompt" tabindex="0" role="region" aria-label="核心人设">${esc(p.prompt)}</div>
        <div class="rp-preview-city"><span>地区</span><span>${esc(p.city)}</span></div></section>
      <h3 class="rp-group-label">脸部参考图<span class="rp-ref-count">${p.faceReferences.length} / 3</span></h3>
      <section class="rp-group"><div class="rp-gallery">${gallery}</div></section>
      </div><footer class="rp-footer rp-preview-footer">
        ${button(savedId(p)?'打开设定':'一键导入到「我的设定」','builtin-import',`class="primary-btn" data-id="${esc(id)}" ${importing?'disabled':''}`)}
      </footer>`;
  }
  async function loadPreview(id){
    const request=preview={id};
    try{
      request.item=await P().api('/api/preset-market/builtin/'+encodeURIComponent(id));
    }catch(error){
      if(preview!==request)return;
      request.error=true;
      P().toast(error.message,true);
    }
    if(preview===request&&document.querySelector('#view')?.dataset?.route==='role-persona-detail')P().refresh();
  }
  async function importBuiltin(id,fromDetail){
    if(importing)return;
    const item=fromDetail?preview?.item:market.builtins.find(p=>p.id===id);
    if(!item||item.id!==id)return;
    const saved=savedId(item);
    if(saved&&item.linked)return openEditor(saved);
    const request=importing={};
    const origin=document.querySelector('#view'),pageKey=origin.dataset?.pageKey;
    origin.querySelectorAll('[data-rp-action="builtin-import"]').forEach(el=>{el.disabled=true;});
    try{
      const result=await P().api('/api/preset-market/builtin/import',{presetId:id});
      if(importing!==request)return;
      if(result.state)P().receiveState(result.state);
      const local=result.personaId;
      if(!local||!personas().some(p=>p.id===local))throw new Error('请刷新设定仓库确认导入结果');
      for(const entry of [...market.builtins,preview?.item]){
        if(entry?.id===id){entry.personaId=local;entry.linked=true;}
      }
      search='';
      importing=null;
      // The view stack may still hold the old page while the new one is visible.
      if(document.querySelector('#view')?.dataset?.pageKey!==pageKey||
         (fromDetail?preview?.item!==item:activeTab!=='market')){P().refresh();return;}
      if(!result.created)return openEditor(local);
      if(fromDetail)P().goBack();
      else P().refresh();
      P().toast(`已导入「${item.name}」到「我的设定」`,false,'success');
    }catch(error){
      if(importing===request)P().toast(error.message,true);
    }finally{
      if(importing===request){importing=null;P().refresh();}
    }
  }


  let editor=null,creating=false;
  const pendingFriends=new Map();
  const galleries={
    faceReferences:{title:'脸部参考图',slots:['主脸（正脸）','侧脸 / 角度 2','侧脸 / 角度 3'],
      hint:'第 1 张为主脸锚点（权重最高），发自拍与朋友圈人像照时自动锁脸。'},
    bodyReferences:{title:'全身身材图（选填）',slots:['全身正面','全身侧面','全身背面'],
      hint:'仅参考身高、肩宽与腿部比例，拍全身照或今日穿搭时自动启用。'}
  };
  function references(item){
    const {faceReferences,bodyReferences,triViews}=item;
    if(!faceReferences&&!bodyReferences&&Array.isArray(triViews)){
      return {faceReferences:triViews.slice(0,2).filter(Boolean),bodyReferences:triViews.slice(2,3).filter(Boolean)};
    }
    const result={};
    for(const key of Object.keys(galleries))if(Array.isArray(item[key]))result[key]=item[key].filter(Boolean).slice(0,3);
    return result;
  }
  const referenceCount=item=>Object.values(references(item)).reduce((sum,list)=>sum+list.length,0);
  const chatModels=()=>state().settings?.ai?.models?.filter(m=>m.kind==='chat'&&m.enabled!==false)||[];
  const modelName=item=>chatModels().find(m=>m.id===item.modelId)?.model;
  const voiceName=item=>item.voiceId?item.voiceName||item.voiceId:'默认音色';
  const subtitle=item=>[item.city||'未设地区',voiceName(item)].join(' · ');
  const compact=value=>String(value||'').trim().replace(/\s+/g,' ').slice(0,180);
  const imageUrl=value=>/^\/api\/media\/[\da-f]{32,64}\.(?:png|jpe?g|webp|gif)$/i.test(value)?value:'';
  const portrait=item=>imageUrl(item.avatar)?`<img src="${esc(item.avatar)}" alt="" loading="lazy">`:esc(Array.from(item.name?.trim()||'角')[0]);
  const pencil='<svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.8"><path d="M4 20l4-1L20 7l-3-3L5 16zM14 7l3 3"/></svg>';
  const camera='<svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.8"><path d="M3 7h4l2-3h6l2 3h4v13H3z"/><circle cx="12" cy="13" r="4"/></svg>';
  function fields(item){
    const {id,createdAt,triViews,...value}=item;
    return {...value,userIdentity:item.userIdentity||'',...references(item),worldbookIds:item.worldbookIds?.slice()};
  }
  function personaEdit(id,draft,initial){
    if(!id)return {...draft};
    const payload={id,expectedFields:{}};
    const voiceKeys=['voiceId','voiceName','voiceSourceId'];
    if(voiceKeys.some(key=>draft[key]!==initial[key])){
      for(const key of voiceKeys){
        payload[key]=draft[key]??'';
        payload.expectedFields[key]=initial[key]??null;
      }
    }
    for(const [key,value] of Object.entries(draft)){
      if(voiceKeys.includes(key)||JSON.stringify(value)===JSON.stringify(initial[key]))continue;
      payload[key]=value;
      payload.expectedFields[key]=initial[key]??null;
    }
    return payload;
  }
  function startEditor(item,folderId=''){
    const draft=item?fields(item):{name:'',prompt:'',userIdentity:'',folderId};
    editor={id:item?.id||'',saved:JSON.stringify(draft),draft,tab:'setting',busy:false};
    return editor;
  }
  function dirty(){return Boolean(editor&&JSON.stringify(editor.draft)!==editor.saved);}
  function discardDraft(){editor=null;if(preview?.error)preview=null;}
  function openEditor(id,folderId='',imported){
    const item=id&&personas().find(p=>p.id===id);
    if(id&&!item)return P().toast('这份人设已删除');
    const session=startEditor(item,folderId);
    if(imported)Object.assign(session.draft,imported);
    P().showView('role-persona-detail',id||'');
  }
  function renderDetail(id){
    const item=id&&personas().find(p=>p.id===id);
    if(id&&!item)return heading('人设档案')+note('这份设定已删除。');
    if(!editor||editor.id!==id||item&&!dirty()&&!editor.busy&&editor.saved!==JSON.stringify(fields(item))){
      const tab=editor?.id===id&&editor.tab;
      startEditor(item);
      if(tab)editor.tab=tab;
    }
    const {draft:p,tab,busy}=editor;
    const bound=id?friends(id):[];
    editor.boundLabel=bound.map(roleName).join('、');
    editor.modelLabel=modelName(p);
    const save=button('保存','save',`class="rp-save" ${busy||id&&!dirty()?'disabled':''}`);
    const hero=`<section class="rp-hero">
      ${button(portrait(p)+`<span class="rp-camera">${camera}</span>`,'avatar','class="rp-portrait" aria-label="更换头像"')}
      <div class="rp-identity">
        ${button(`<span>${esc(p.name||'点击填写名字')}</span>${pencil}`,'name','class="rp-name" aria-label="编辑名字"')}
        <div class="rp-meta">${esc(subtitle(p))}</div>
        ${bound.length?`<div class="rp-badge">已绑定好友：${esc(bound.map(roleName).join('、'))}</div>`:''}
        ${item?`<span class="rp-created" hidden>创建时间 ${esc(new Date(item.createdAt).toLocaleString())}</span>`:''}
      </div>
    </section>`;
    const tabs=`<div class="rp-segment" role="tablist" aria-label="人设档案">${[['setting','设定'],['visual','形象参考'],['voice','声音与模型']].map(([key,label])=>
      button(label,'switch',`role="tab" data-tab="${key}" aria-selected="${tab===key}"`)).join('')}</div>`;
    const group=(title,html)=>`<h3 class="rp-group-label">${title}</h3><section class="rp-group">${html}</section>`;
    const row=(label,action,value,empty,stacked=false)=>button(
      `<span class="rp-label">${label}</span><span class="rp-value${value?'':' is-empty'}">${esc(compact(value)||empty)}</span>${P().icons.chevron||''}`,
      action,`class="rp-row${stacked?' rp-stacked':''}"`);
    let pane;
    if(tab==='setting'){
      pane=group('人设内容',row('核心人设','write',p.prompt,'点击编写性格、背景或导入 TXT',true)+
        row('我的身份','identity',p.userIdentity,'选填，留空则不发给对方',true)+
        row('关联世界书','books',p.worldbookIds?.length?'已选 '+p.worldbookIds.length+' 本':'','未关联'))+
        group('基础信息',row('地区','city',p.city,'未设置'));
    }else if(tab==='visual'){
      pane=Object.entries(galleries).map(([key,{title,slots,hint}])=>{
        const list=p[key]||[];
        const tiles=slots.map((label,index)=>{
          const src=imageUrl(list[index]);
          const content=src?`<img src="${esc(src)}" alt="${label}">${index===0?'<span class="rp-tag">主图</span>':''}`:
            `<span class="rp-empty-slot"><b>＋</b>${label}</span>`;
          return button(content,'picture',`data-group="${key}" data-index="${index}" class="rp-tile" aria-label="${src?'查看':'上传'}${label}"`);
        }).join('');
        return group(title+`<span class="rp-ref-count">${list.length} / 3</span>`,`<div class="rp-gallery">${tiles}</div>`)+
          `<p class="rp-ref-note">${hint}</p>`;
      }).join('');
    }else{
      pane=group('声音与模型',row('音色','voice',voiceName(p),'默认音色')+
        row('使用模型','model',modelName(p)||'跟随全局','跟随全局'));
    }
    return heading('人设档案',save)+`<div class="content page-content rp-archive" aria-busy="${busy}">${hero}${tabs}<div class="rp-pane" role="tabpanel">${pane}</div></div>
      <footer class="rp-footer">${button('用此人设创建好友','make-friend',`class="primary-btn" ${busy?'disabled':''}`)}
      ${button('绑定到已有好友','link-friend',`class="rp-link" ${busy?'disabled':''}`)}</footer>`;
  }

  function editField(key,title,max,placeholder='',hint=''){
    const session=editor,value=session.draft[key]||'';
    const input=key==='name'?`<input name="value" maxlength="${max}" value="${esc(value)}" placeholder="填写名字" required>`:
      `<textarea name="value" rows="5" maxlength="${max}" placeholder="${esc(placeholder)}">${esc(value)}</textarea>`;
    const root=sheet(title,`<div class="rp-field">${input}${hint?`<p class="rp-field-note">${esc(hint)}</p>`:''}</div>`,form=>{
      const text=form.elements.value.value;
      if(key==='name'&&!text.trim())throw new Error('请填写名字');
      if(editor===session)session.draft[key]=key==='name'?text.trim():key==='userIdentity'?(text.trim()?text:''):text;
    });
    root.querySelector('[name=value]').value=value;
  }
  function sheet(title,html,submit){
    P().openModal(title,html,submit?async form=>{
      await submit(form);
      if(form.isConnected){P().closeModal(false);P().refresh();}
    }:undefined,'完成',undefined,'cancel',{lockWhileSaving:true});
    const root=document.querySelector('#overlay > .page-editor');
    root.classList.add('model-sheet','repo-sheet','rp-sheet');
    return root;
  }
  function pickBooks(){
    const session=editor,ids=session.draft.worldbookIds||[],books=(state().worldbooks||[]).filter(book=>book.scope!=='global');
    const choices=books.map(book=>`<label class="assignment-option rp-option">
      <span>${esc(book.name)}${book.enabled===false?'<small>已停用</small>':''}</span>
      <input type="checkbox" name="book" value="${esc(book.id)}" ${ids.includes(book.id)?'checked':''}></label>`).join('');
    sheet('关联世界书',choices||note('还没有可关联的世界书。全局世界书自动生效。'),books.length?form=>{
      session.draft.worldbookIds=Array.from(form.querySelectorAll('[name=book]:checked'),el=>el.value);
    }:undefined);
  }
  // Group by province or country. Initials are local search keys, never sent to the server.
  function cityDirectory(){
    return `中国直辖市 北京bj 上海sh 天津tj 重庆cq
广东 广州gz 深圳sz 珠海zh 汕头st 佛山fs 韶关sg 湛江zj 肇庆zq 江门jm 茂名mm 惠州hz 梅州mz 汕尾sw 河源hy 阳江yj 清远qy 东莞dg 中山zs 潮州cz 揭阳jy 云浮yf
浙江 杭州hz 宁波nb 温州wz 嘉兴jx 湖州hz 绍兴sx 金华jh 衢州qz 舟山zs 台州tz 丽水ls 义乌yw 乌镇wz
江苏 南京nj 苏州sz 无锡wx 徐州xz 常州cz 南通nt 连云港lyg 淮安ha 盐城yc 扬州yz 镇江zj 泰州tz 宿迁sq 昆山ks
四川 成都cd 绵阳my 乐山ls 德阳dy 自贡zg 攀枝花pzh 泸州lz 广元gy 遂宁sn 内江nj 南充nc 眉山ms 宜宾yb 广安ga 达州dz 雅安ya 巴中bz 资阳zy 阿坝ab 甘孜gz 凉山ls 西昌xc 九寨沟jzg 稻城dc
湖北 武汉wh 宜昌yc 襄阳xy 黄石hs 十堰sy 荆州jz 荆门jm 鄂州ez 孝感xg 黄冈hg 咸宁xn 随州sz 恩施es 仙桃xt 潜江qj 天门tm 神农架snj
湖南 长沙cs 株洲zz 湘潭xt 衡阳hy 邵阳sy 岳阳yy 常德cd 张家界zjj 益阳yy 郴州cz 永州yz 怀化hh 娄底ld 湘西xx 凤凰fh
福建 福州fz 厦门xm 莆田pt 三明sm 泉州qz 漳州zz 南平np 龙岩ly 宁德nd 武夷山wys 平潭pt
山东 济南jn 青岛qd 淄博zb 枣庄zz 东营dy 烟台yt 潍坊wf 济宁jn 泰安ta 威海wh 日照rz 临沂ly 德州dz 聊城lc 滨州bz 菏泽hz 曲阜qf
河南 郑州zz 开封kf 洛阳ly 平顶山pds 安阳ay 鹤壁hb 新乡xx 焦作jz 濮阳py 许昌xc 漯河lh 三门峡smx 南阳ny 商丘sq 信阳xy 周口zk 驻马店zmd 济源jy
河北 石家庄sjz 唐山ts 秦皇岛qhd 邯郸hd 邢台xt 保定bd 张家口zjk 承德cd 沧州cz 廊坊lf 衡水hs 北戴河bdh
山西 太原ty 大同dt 阳泉yq 长治cz 晋城jc 朔州sz 晋中jz 运城yc 忻州xz 临汾lf 吕梁ll 平遥py
陕西 西安xa 铜川tc 宝鸡bj 咸阳xy 渭南wn 延安ya 汉中hz 榆林yl 安康ak 商洛sl
安徽 合肥hf 芜湖wh 蚌埠bb 淮南hn 马鞍山mas 淮北hb 铜陵tl 安庆aq 黄山hs 滁州cz 阜阳fy 宿州sz 六安la 亳州bz 池州cz 宣城xc 宏村hc
江西 南昌nc 景德镇jdz 萍乡px 九江jj 新余xy 鹰潭yt 赣州gz 吉安ja 宜春yc 抚州fz 上饶sr 婺源wy 庐山ls
辽宁 沈阳sy 大连dl 鞍山as 抚顺fs 本溪bx 丹东dd 锦州jz 营口yk 阜新fx 辽阳ly 盘锦pj 铁岭tl 朝阳cy 葫芦岛hld
吉林 长春cc 吉林jl 四平sp 辽源ly 通化th 白山bs 松原sy 白城bc 延边yb 延吉yj
黑龙江 哈尔滨heb 齐齐哈尔qqhe 鸡西jx 鹤岗hg 双鸭山sys 大庆dq 伊春yc 佳木斯jms 七台河qth 牡丹江mdj 黑河hh 绥化sh 大兴安岭dxal 漠河mh
内蒙古 呼和浩特hhht 包头bt 乌海wh 赤峰cf 通辽tl 鄂尔多斯eeds 呼伦贝尔hlbe 巴彦淖尔byne 乌兰察布wlcb 兴安盟xam 锡林郭勒xlgl 阿拉善als 满洲里mzl
广西 南宁nn 柳州lz 桂林gl 梧州wz 北海bh 防城港fcg 钦州qz 贵港gg 玉林yl 百色bs 贺州hz 河池hc 来宾lb 崇左cz 阳朔ys
海南 海口hk 三亚sy 三沙ss 儋州dz 琼海qh 文昌wc 万宁wn 陵水ls
贵州 贵阳gy 六盘水lps 遵义zy 安顺as 毕节bj 铜仁tr 黔西南qxn 黔东南qdn 黔南qn 凯里kl
云南 昆明km 大理dl 丽江lj 曲靖qj 玉溪yx 保山bs 昭通zt 普洱pe 临沧lc 楚雄cx 红河hh 文山ws 西双版纳xsbn 德宏dh 怒江nj 迪庆dq 香格里拉xgll 腾冲tc 景洪jh
西藏 拉萨ls 日喀则rkz 昌都cd 林芝lz 山南sn 那曲nq 阿里al
甘肃 兰州lz 嘉峪关jyg 金昌jc 白银by 天水ts 武威ww 张掖zy 平凉pl 酒泉jq 庆阳qy 定西dx 陇南ln 临夏lx 甘南gn 敦煌dh
青海 西宁xn 海东hd 海北hb 黄南hn 海南州hnz 果洛gl 玉树ys 海西hx 格尔木gem
宁夏 银川yc 石嘴山szs 吴忠wz 固原gy 中卫zw
新疆 乌鲁木齐wlmq 克拉玛依klmy 吐鲁番tlf 哈密hm 昌吉cj 博尔塔拉betl 巴音郭楞bygl 阿克苏aks 克孜勒苏kzls 喀什ks 和田ht 伊犁yl 塔城tc 阿勒泰alt 伊宁yn 库尔勒kel 石河子shz
中国特别行政区 香港xg 澳门am
中国台湾 台北tb 新北xb 桃园ty 台中tz 台南tn 高雄gx 基隆jl 新竹xz 花莲hl 宜兰yl 台东td
日本 东京dj 大阪db 京都jd 横滨hb 名古屋mgw 札幌zh 福冈fg 奈良nl 神户sh 冲绳cs
韩国 首尔se 釜山fs 济州岛jzd 仁川rc
新加坡 新加坡xjp
泰国 曼谷mg 清迈qm 普吉岛pjd 芭提雅bty
马来西亚 吉隆坡jlp 槟城bc
印度尼西亚 雅加达yjd 巴厘岛bld
越南 河内hn 胡志明市hzms 岘港xg
菲律宾 马尼拉mnl
印度 新德里xdl 孟买mm
阿联酋 迪拜db 阿布扎比abzb
英国 伦敦ld 曼彻斯特mcst 爱丁堡adb 剑桥jq 牛津nj 利物浦lwp
法国 巴黎bl 里昂la 马赛ms 尼斯ns
德国 柏林bl 慕尼黑mnh 法兰克福flkf 汉堡hb
意大利 罗马lm 米兰ml 威尼斯wns 佛罗伦萨flls
西班牙 马德里mdl 巴塞罗那bsln
葡萄牙 里斯本lsb
荷兰 阿姆斯特丹amstd
瑞士 苏黎世sls 日内瓦rnw
奥地利 维也纳wyn
比利时 布鲁塞尔blse
爱尔兰 都柏林dbl
瑞典 斯德哥尔摩sdgem
挪威 奥斯陆asl
丹麦 哥本哈根gbhg
芬兰 赫尔辛基hexj
冰岛 雷克雅未克lkywk
俄罗斯 莫斯科msk 圣彼得堡sbdb
捷克 布拉格blg
匈牙利 布达佩斯bdps
希腊 雅典yd
土耳其 伊斯坦布尔ystbe
美国 纽约ny 洛杉矶lsj 旧金山jjs 西雅图xyt 芝加哥zjg 波士顿bsd 华盛顿hsd 休斯敦xsd 迈阿密mam 拉斯维加斯lswjs 圣地亚哥sdyg 圣何塞shs 费城fc 奥兰多ald
加拿大 多伦多dld 温哥华wgh 蒙特利尔mtle 渥太华wth 卡尔加里kejl
澳大利亚 悉尼xn 墨尔本meb 布里斯班blsb 珀斯ps 堪培拉kpl 阿德莱德adld
新西兰 奥克兰akl 惠灵顿hld 皇后镇hhz
巴西 里约热内卢lyrnl 圣保罗sbl
阿根廷 布宜诺斯艾利斯bynsals
墨西哥 墨西哥城mxgc
埃及 开罗kl
南非 开普敦kpd 约翰内斯堡yhnsb`.split('\n').flatMap(line=>{
      const [region,...entries]=line.split(' ');
      return entries.map(entry=>{
        const initials=entry.match(/[a-z]+$/)[0];
        return {name:entry.slice(0,-initials.length),region,initials};
      });
    });
  }
  function chooseCity(){
    const cities=cityDirectory();
    const session=editor,current=session.draft.city||'';
    const domestic=['北京','上海','广州','深圳','杭州','成都','重庆','武汉','南京'];
    const overseas=['香港','台北','东京','首尔','纽约','伦敦'];
    const root=sheet('选择地区',`<div class="rp-city-search">
      <input name="city" aria-label="搜索或输入地区" maxlength="30" autocomplete="off" enterkeyhint="done" placeholder="搜国内外城市，或输入虚拟地名（如临空市）">
      <button type="button" aria-label="清空搜索" hidden>×</button></div><div class="rp-city-results"></div>`);
    root.classList.add('rp-city-sheet');
    const body=root.querySelector('.modal-body'),results=root.querySelector('.rp-city-results');
    const search=root.querySelector('.rp-city-search'),field=search.querySelector('input'),clear=search.querySelector('button');
    body.before(search);
    const pick=value=>{
      if(editor!==session||!root.isConnected)return;
      session.draft.city=value;
      P().closeModal();P().refresh();
    };
    const option=(value,label,detail='')=>`<button type="button" name="region" value="${esc(value)}" aria-pressed="${current===value}" class="rp-city-row">
      <span>${esc(label)}${detail?`<small>${esc(detail)}</small>`:''}</span>${current===value?'<b aria-hidden="true">✓</b>':''}</button>`;
    const grid=(title,items)=>`<h4>${title}</h4><div class="rp-city-grid">${items.map(city=>
      `<button type="button" name="region" value="${city}" aria-pressed="${current===city}">${city}</button>`).join('')}</div>`;
    function draw(){
      const query=field.value.trim(),key=query.toLowerCase();
      clear.hidden=!field.value;
      body.scrollTop=0;
      if(!query){
        const extra=current&&!domestic.includes(current)&&!overseas.includes(current);
        results.innerHTML=`<div class="rp-city-card">${option('','暂不设置','跟随全局默认设置')}${extra?option(current,'当前已选：'+current):''}</div>`+
          grid('国内热门',domestic)+grid('港澳台与海外',overseas)+
          '<p>其他省市县、海外城市，或「临空市」等虚拟地点，直接在顶部搜索框输入即可设置。</p>';
        return;
      }
      const hits=cities.filter(c=>c.name.includes(query)||c.region.includes(query)||c.initials.startsWith(key));
      const custom=hits.some(c=>c.name===query)?'':
        `<button type="button" name="region" value="${esc(query)}" class="rp-city-row rp-city-custom">
          <span>使用自定义地区：「${esc(query)}」<small>真实小城自动查天气；架空/虚拟地名按设定推演</small></span><strong>设为地区</strong></button>`;
      results.innerHTML=custom+(hits.length?`<h4>匹配城市 · ${hits.length}</h4><div class="rp-city-card">${hits.map(c=>option(c.name,c.name,c.region)).join('')}</div>`:'');
    }
    results.onclick=event=>{
      const target=event.target.closest('button[name=region]');
      if(target)pick(target.value);
    };
    field.oninput=draw;
    field.onkeydown=event=>{
      if(event.key!=='Enter'||event.isComposing||event.keyCode===229)return;
      event.preventDefault();
      if(field.value.trim())pick(field.value.trim());
    };
    clear.onclick=()=>{field.value='';draw();field.focus();};
    draw();
  }
  function chooseModel(){
    const p=editor.draft,ai=state().settings?.ai;
    const choices=chatModels().map(m=>({value:m.id,label:m.model,detail:ai.sources?.find(s=>s.id===m.sourceId)?.name||''}));
    window.PipiModels.singleChoiceSheet('使用模型',[{value:'',label:'跟随全局'},...choices],p.modelId||'',value=>{
      p.modelId=value;P().refresh();
    },{name:'persona-model',selectImmediately:true});
  }

  function chooseVoice(){
    var session=editor;
    var pickerAudio=null,pickerPlayToken=0,playingKey='',playingStatus='idle';
    var activeFilter='all';
    var warehouseVoices=[],activeTts={modelId:'',sourceId:'',sourceName:'',modelName:'',ready:false};
    var playSvg=(window.PipiVoiceWarehouse&&window.PipiVoiceWarehouse.icons&&window.PipiVoiceWarehouse.icons.play)||'<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M8 5.5v13l11-6.5-11-6.5Z"/></svg>';
    var stopSvg=(window.PipiVoiceWarehouse&&window.PipiVoiceWarehouse.icons&&window.PipiVoiceWarehouse.icons.stop)||'<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><rect x="6.5" y="6.5" width="11" height="11" rx="2"/></svg>';
    var loadingSvg=(window.PipiVoiceWarehouse&&window.PipiVoiceWarehouse.icons&&window.PipiVoiceWarehouse.icons.loading)||'<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="M12 3a9 9 0 0 1 9 9"/></svg>';
    function stopPickerAudio(){
      pickerPlayToken+=1;
      if(pickerAudio){try{pickerAudio.pause();pickerAudio.src='';}catch(e){}pickerAudio=null;}
      playingKey='';playingStatus='idle';
    }
    var bodyHtml='<div class="vw-filter-pills" id="rp-voice-filters" hidden></div>'
      +'<div class="rp-voice-list" role="listbox" aria-label="可选音色"></div>'
      +'<p class="rp-voice-status" role="status"></p>'
      +'<details class="vw-manual-fold" id="rp-voice-manual">'
      +'<summary>手动填写音色 ID</summary>'
      +'<div class="vw-manual-body">'
      +'<input type="text" id="rp-manual-voice-id" class="vw-inline-input" maxlength="200" autocomplete="off" aria-label="手动填写音色 ID" placeholder="输入服务商音色 ID">'
      +'<input type="text" id="rp-manual-voice-name" class="vw-inline-input" maxlength="80" autocomplete="off" aria-label="手动音色备注名" placeholder="备注名（选填，留空显示 ID）">'
      +'<div class="vw-sheet-error" id="rp-manual-error" role="alert"></div>'
      +'<div class="vw-sheet-actions">'
      +'<button type="button" class="vw-btn-secondary" data-rp-manual-preview>试听</button>'
      +'<button type="button" class="vw-btn-primary" data-rp-manual-apply>应用此 ID</button>'
      +'</div></div></details>';
    P().openModal('选择音色',bodyHtml,undefined,null,stopPickerAudio,'cancel');
    var root=document.querySelector('#overlay > .page-editor');
    if(!root)return;
    root.classList.add('model-sheet','repo-sheet','rp-sheet','rp-voice-sheet');
    var headerRight=root.querySelector('.modal-header')&&root.querySelector('.modal-header').lastElementChild;
    if(headerRight){
      var manageBtn=document.createElement('button');
      manageBtn.type='button';
      manageBtn.className='rp-voice-manage';
      manageBtn.textContent='管理仓库';
      manageBtn.onclick=function(){
        stopPickerAudio();
        P().closeModal(false);
        P().showView('voice-warehouse');
      };
      headerRight.replaceWith(manageBtn);
    }
    var filtersEl=root.querySelector('#rp-voice-filters');
    var listEl=root.querySelector('.rp-voice-list');
    var statusEl=root.querySelector('.rp-voice-status');
    var manualIdInput=root.querySelector('#rp-manual-voice-id');
    var manualNameInput=root.querySelector('#rp-manual-voice-name');
    var manualErrorEl=root.querySelector('#rp-manual-error');
    var manualPreviewBtn=root.querySelector('[data-rp-manual-preview]');
    var manualApplyBtn=root.querySelector('[data-rp-manual-apply]');

    function selectVoiceValue(voiceId,voiceNameVal,voiceSourceIdVal){
      stopPickerAudio();
      if(editor!==session)return;
      session.draft.voiceId=voiceId;
      session.draft.voiceName=voiceNameVal;
      session.draft.voiceSourceId=voiceSourceIdVal;
      P().closeModal();
      P().refresh();
    }

    function updateManualPreviewBtn(){
      if(!manualPreviewBtn)return;
      if(playingKey==='__manual__'&&playingStatus==='loading')manualPreviewBtn.textContent='合成中…';
      else if(playingKey==='__manual__'&&playingStatus==='playing')manualPreviewBtn.textContent='停止试听';
      else manualPreviewBtn.textContent='试听';
    }

    function isItemSelected(v){
      var curId=(session.draft.voiceId||'').trim();
      if(!curId)return false;
      var curSrc=(session.draft.voiceSourceId||'').trim();
      return curId===v.voiceId&&(curSrc?curSrc===v.sourceId:false);
    }

    function hasMatchingWarehouse(){
      var curId=(session.draft.voiceId||'').trim();
      if(!curId)return true;
      return warehouseVoices.some(isItemSelected);
    }

    async function previewAudio(key,payload,onError){
      if(playingKey===key&&playingStatus!=='idle'){
        stopPickerAudio();
        draw();
        updateManualPreviewBtn();
        return;
      }
      stopPickerAudio();
      var token=++pickerPlayToken;
      playingKey=key;
      playingStatus='loading';
      draw();
      updateManualPreviewBtn();
      try{
        var res=await P().api('/api/engine/voices',payload,'POST');
        if(token!==pickerPlayToken||!root.isConnected)return;
        var src=res&&res.audio;
        if(!src)throw new Error('未返回试听音频');
        var audio=new Audio(src);
        pickerAudio=audio;
        playingStatus='playing';
        draw();
        updateManualPreviewBtn();
        audio.addEventListener('ended',function(){
          if(token!==pickerPlayToken)return;
          pickerAudio=null;playingKey='';playingStatus='idle';
          draw();updateManualPreviewBtn();
        });
        audio.addEventListener('error',function(){
          if(token!==pickerPlayToken)return;
          pickerAudio=null;playingKey='';playingStatus='idle';
          draw();updateManualPreviewBtn();
          onError('试听音频播放失败');
        });
        var playPromise=audio.play();
        if(playPromise&&typeof playPromise.catch==='function'){
          playPromise.catch(function(){
            if(token!==pickerPlayToken)return;
            pickerAudio=null;playingKey='';playingStatus='idle';
            draw();updateManualPreviewBtn();
            onError('浏览器未能播放音频，请再点一次试听');
          });
        }
      }catch(err){
        if(token!==pickerPlayToken||!root.isConnected)return;
        playingKey='';playingStatus='idle';
        draw();updateManualPreviewBtn();
        onError((err&&err.message)||'试听失败');
      }
    }

    function renderFilters(){
      if(!filtersEl)return;
      if(!warehouseVoices.length){filtersEl.hidden=true;filtersEl.innerHTML='';return;}
      var channels=[],seen=Object.create(null);
      var activeId=activeTts&&activeTts.sourceId?activeTts.sourceId:'';
      for(var i=0;i<warehouseVoices.length;i+=1){
        var v=warehouseVoices[i];
        if(!v.sourceId||seen[v.sourceId])continue;
        seen[v.sourceId]=true;
        channels.push({id:v.sourceId,name:v.sourceName||v.sourceId});
      }
      channels.sort(function(a,b){
        if(a.id===activeId&&b.id!==activeId)return -1;
        if(b.id===activeId&&a.id!==activeId)return 1;
        return 0;
      });
      if(activeFilter!=='all'&&activeFilter!=='fav'&&!seen[activeFilter])activeFilter='all';
      var html='<button type="button" class="vw-pill'+(activeFilter==='all'?' is-active':'')+'" data-rp-vf="all">全部</button>'
        +'<button type="button" class="vw-pill'+(activeFilter==='fav'?' is-active':'')+'" data-rp-vf="fav">收藏</button>';
      for(var j=0;j<channels.length;j+=1){
        var c=channels[j];
        html+='<button type="button" class="vw-pill'+(activeFilter===c.id?' is-active':'')+'" data-rp-vf="'+esc(c.id)+'">'+esc(c.name)+'</button>';
      }
      filtersEl.hidden=false;
      filtersEl.innerHTML=html;
      filtersEl.querySelectorAll('[data-rp-vf]').forEach(function(btn){
        btn.onclick=function(){
          activeFilter=btn.dataset.rpVf||'all';
          draw();
        };
      });
    }

    function draw(){
      renderFilters();
      var curId=(session.draft.voiceId||'').trim();
      var curName=(session.draft.voiceName||curId).trim();
      var curSrc=(session.draft.voiceSourceId||'').trim();
      var isDefault=!curId;
      var html='<div class="assignment-option rp-option rp-voice-row" role="option" aria-selected="'+(isDefault?'true':'false')+'" data-rp-pick-default>'
        +'<div class="rp-voice-copy"><strong>默认音色</strong><small>跟随当前发语音模型的默认设置</small></div>'
        +'<input type="radio" name="voice" value="" aria-label="选择默认音色"'+(isDefault?' checked':'')+'>'
        +'</div>';

      if(curId&&!hasMatchingWarehouse()){
        var sub=curSrc?'已不在仓库 · '+curId:'自定义 ID · '+curId;
        html+='<div class="assignment-option rp-option rp-voice-row" role="option" aria-selected="true" data-rp-pick-legacy>'
          +'<div class="rp-voice-copy"><div class="rp-voice-title"><strong>'+esc(curName)+'</strong><span class="vw-badge is-muted">当前已选</span></div><small>'+esc(sub)+'</small></div>'
          +'<input type="radio" name="voice" value="'+esc(curId)+'" aria-label="保持当前音色 '+esc(curName)+'" checked>'
          +'</div>';
      }

      var matching=[],others=[];
      for(var i=0;i<warehouseVoices.length;i+=1){
        var item=warehouseVoices[i];
        if(activeFilter==='fav'&&!item.favorite)continue;
        if(activeFilter!=='all'&&activeFilter!=='fav'&&item.sourceId!==activeFilter)continue;
        if(item.matchesActiveTts)matching.push(item);
        else others.push(item);
      }
      var ordered=matching.concat(others);
      for(var j=0;j<ordered.length;j+=1){
        var v=ordered[j];
        var sel=isItemSelected(v);
        var isCurPlay=playingKey===v.id;
        var isLoad=isCurPlay&&playingStatus==='loading';
        var isPlay=isCurPlay&&playingStatus==='playing';
        var btnCls='vw-icon-btn rp-voice-play '+(isPlay?'is-playing':'is-play')+(isLoad?' is-loading':'');
        var icon=isLoad?loadingSvg:(isPlay?stopSvg:playSvg);
        var srcName=v.sourceName||v.sourceId;
        var subLine=srcName+' · '+v.voiceId;
        html+='<div class="assignment-option rp-option rp-voice-row" role="option" aria-selected="'+(sel?'true':'false')+'" data-rp-pick-id="'+esc(v.id)+'">'
          +'<div class="rp-voice-copy"><div class="rp-voice-title"><strong>'+esc(v.name)+'</strong>'
          +(v.matchesActiveTts?'':'<span class="vw-badge is-muted">非当前发语音渠道</span>')
          +'</div><small>'+esc(subLine)+'</small></div>'
          +'<button type="button" class="'+btnCls+'" data-rp-preview-id="'+esc(v.id)+'" aria-label="'+esc((isPlay||isLoad?'停止试听 ':'试听 ')+v.name)+'">'+icon+'</button>'
          +'<input type="radio" name="voice" value="'+esc(v.voiceId)+'" aria-label="'+esc('选择 '+v.name)+'"'+(sel?' checked':'')+'>'
          +'</div>';
      }
      listEl.innerHTML=html;

      var defRow=listEl.querySelector('[data-rp-pick-default]');
      if(defRow){
        defRow.onclick=function(){selectVoiceValue('','','');};
      }
      var legacyRow=listEl.querySelector('[data-rp-pick-legacy]');
      if(legacyRow){
        legacyRow.onclick=function(){stopPickerAudio();P().closeModal();};
      }
      listEl.querySelectorAll('[data-rp-pick-id]').forEach(function(row){
        var id=row.dataset.rpPickId;
        var v=warehouseVoices.find(function(item){return item.id===id;});
        if(!v)return;
        row.onclick=function(event){
          if(event&&event.target&&event.target.closest&&event.target.closest('[data-rp-preview-id]'))return;
          selectVoiceValue(v.voiceId,(v.name||v.voiceId).slice(0,200),v.sourceId);
        };
      });
      listEl.querySelectorAll('[data-rp-preview-id]').forEach(function(btn){
        btn.onclick=function(event){
          if(event){event.preventDefault();event.stopPropagation();}
          var id=btn.dataset.rpPreviewId;
          previewAudio(id,{preview:true,warehouseVoiceId:id},function(msg){P().toast(msg,true);});
        };
      });
    }

    manualPreviewBtn.onclick=function(){
      if(manualErrorEl)manualErrorEl.textContent='';
      var voiceId=manualIdInput.value.trim();
      if(!voiceId){
        if(manualErrorEl)manualErrorEl.textContent='请先输入音色 ID';
        manualIdInput.focus();
        return;
      }
      if(!activeTts.sourceId){
        if(manualErrorEl)manualErrorEl.textContent='请先在「发现 → 模型配置」设置发语音模型后再试听';
        return;
      }
      previewAudio('__manual__',{preview:true,sourceId:activeTts.sourceId,voiceId:voiceId},function(msg){
        if(manualErrorEl)manualErrorEl.textContent=msg;
      });
    };

    manualApplyBtn.onclick=function(){
      if(manualErrorEl)manualErrorEl.textContent='';
      var voiceId=manualIdInput.value.trim();
      var manualName=manualNameInput.value.trim();
      if(!voiceId){
        if(manualErrorEl)manualErrorEl.textContent='请先输入音色 ID';
        manualIdInput.focus();
        return;
      }
      selectVoiceValue(voiceId,(manualName||voiceId).slice(0,200),'');
    };

    draw();
    statusEl.textContent='正在读取音色仓库…';
    P().api('/api/engine/voice-warehouse').then(function(res){
      if(!root.isConnected||editor!==session)return;
      warehouseVoices=Array.isArray(res&&res.voices)?res.voices:[];
      activeTts=(res&&res.activeTts)||{modelId:'',sourceId:'',sourceName:'',modelName:'',ready:false};
      if(window.PipiVoiceWarehouse&&window.PipiVoiceWarehouse.syncStateWarehouse){
        window.PipiVoiceWarehouse.syncStateWarehouse(warehouseVoices);
      }
      statusEl.textContent=warehouseVoices.length?'':'音色仓库暂无已存音色，可点右上角「管理仓库」添加，或在下方手动填写音色 ID。';
      draw();
    }).catch(function(err){
      if(!root.isConnected||editor!==session)return;
      statusEl.textContent=(err&&err.message)||'读取音色仓库失败';
      draw();
    });
  }
  function chooseFile(accept,read){
    P().pickFiles({accept},async ([file],current)=>{
      if(file)try{await read(file,current);}catch(error){if(current())P().toast(error.message,true);}
    });
  }
  function pickImage(index,key){
    const session=editor;
    chooseFile('image/png,image/jpeg,image/webp,image/gif',async (file,current)=>{
      if(editor!==session||session.busy)return;
      session.busy=true;
      P().refresh();
      try{
        const url=index===undefined?await P().uploadProfileImage(file,{requireUrl:true}):
          await P().uploadImageData(await P().uploadImage(file),{requireUrl:true});
        if(!current()||editor!==session)return;
        if(!imageUrl(url))throw new Error('图片上传未完成，请重新选择');
        if(index===undefined)session.draft.avatar=url;
        else{
          const list=session.draft[key]||(session.draft[key]=[]);
          list.splice(index,1,url);
        }
      }finally{session.busy=false;if(editor===session)P().refresh();}
    });
  }
  function avatarMenu(){
    const p=editor.draft;
    P().actionSheet('更换头像',[{label:'上传头像',pickFile:()=>pickImage()},
      ...(p.avatar?[{label:'移除头像',danger:true,run:()=>{p.avatar='';P().refresh();}}]:[])]);
  }
  function picture(key,index){
    const views=editor.draft[key],src=imageUrl(views?.[index]);
    if(!src)return pickImage(index,key);
    const label=galleries[key].slots[index];
    const promote=index?'<button type="button" data-primary>设为主图</button>':'';
    const root=sheet(label,`<div class="rp-lightbox-img"><img src="${esc(src)}" alt="${label}"></div>
      <div class="rp-lightbox-actions">${promote}<button type="button" data-change>更换</button><button type="button" data-remove>移除</button></div>`);
    root.classList.add('rp-lightbox');
    if(index)root.querySelector('[data-primary]').onclick=()=>{views.splice(index,1);views.unshift(src);P().closeModal();P().refresh();};
    root.querySelector('[data-change]').onclick=()=>{P().closeModal();pickImage(index,key);};
    root.querySelector('[data-remove]').onclick=()=>{views.splice(index,1);P().closeModal();P().refresh();};
  }
  async function readText(selected){
    if(!/\.txt$/i.test(selected.name))throw new Error('请选择 TXT 文件');
    if(selected.size>1024*1024)throw new Error('TXT 文件不能超过 1 MB');
    const text=decodeTXT(await selected.arrayBuffer());
    if(text.includes('\0'))throw new Error('TXT 包含无效的 NUL 字符');
    if(text.length>100000)throw new Error('正文不能超过 100000 字符');
    if(!text.trim())throw new Error('TXT 正文不能为空');
    return text;
  }
  function importPreset(folderId){
    const page=document.querySelector('#view');
    chooseFile('.txt,text/plain',async (selected,current)=>{
      const prompt=await readText(selected);
      if(current()&&page===document.querySelector('#view')&&page.querySelector('.rp-library')?.dataset.folder===folderId)openEditor('',folderId,{name:selected.name.replace(/\.txt$/i,'').slice(0,80),prompt});
    });
  }
  function writePrompt(){
    const session=editor,p=session.draft;
    let form,field,revision=0;
    P().openPage('核心人设',`<textarea name="prompt" maxlength="100000" aria-label="核心人设" placeholder="写下性格、经历和说话方式…"></textarea>
      <div class="rp-word-count"><span id="rp-length"></span> / 100000 字</div>`,undefined,null,()=>{
      if(editor===session){if(form.hasUnsavedDraft())p.prompt=field.value;P().refresh();}
    });
    const root=document.querySelector('#overlay > .page-editor');
    root.classList.add('rp-writer');
    form=root.querySelector('form');field=form.elements.prompt;
    field.value=p.prompt;
    const original=field.value;
    form.hasUnsavedDraft=()=>field.value!==original;
    const count=()=>{revision++;form.querySelector('#rp-length').textContent=field.value.length;};
    count();field.oninput=count;
    const upload=document.createElement('button');
    upload.type='button';upload.id='rp-upload';upload.textContent='导入 TXT';
    form.querySelector('.modal-header').lastElementChild.replaceWith(upload);
    upload.onclick=()=>chooseFile('.txt,text/plain',async (selected,current)=>{
      const token=++revision;
      const text=await readText(selected);
      if(!current()||editor!==session||!root.isConnected||revision!==token)return;
      const apply=()=>{
        if(token!==revision||editor!==session)return;
        field.value=text;count();
        if(!p.name.trim())p.name=selected.name.replace(/\.txt$/i,'').slice(0,80);
      };
      if(!field.value)return apply();
      P().confirmDialog('替换核心人设？','将用 TXT 内容替换当前正文。',apply,'替换',{cancelLabel:'保留原文',keepParent:true,refreshAfter:false});
    });
  }
  async function createFriend(id){
    if(creating)return;
    const item=personas().find(p=>p.id===id);
    if(!item)return P().toast('这份人设已删除');
    const session=editor;
    creating=true;
    try{
      if(!pendingFriends.has(id))pendingFriends.set(id,crypto.randomUUID());
      const result=await P().act('role.save',{name:item.name,rolePersonaId:id,proactive:false,requestId:pendingFriends.get(id)});
      pendingFriends.delete(id);
      const roleId=result.createdId;
      if(!roleId||editor!==session)return;
      creating=false;
      if(!session){
        if(document.querySelector('#view')?.dataset?.route!=='role-personas')return;
        P().refresh();
      }else if(history.state?.stack?.slice(-1)[0]?.name==='role-personas'){
        await new Promise(resolve=>{
          window.addEventListener('popstate',resolve,{once:true});
          P().goBack();
        });
      }else P().replaceView('role-personas',item.folderId||'');
      P().confirmDialog('已创建好友「'+item.name+'」','现在去和 TA 聊聊吗？',()=>P().showView('chat',{roleId,fromCreation:true}),'立即去聊天',
        {clampTitle:true,cancelLabel:'留在设定仓库',destructive:false,refreshAfter:false});
    }catch(error){P().toast(error.message,true);}
    finally{creating=false;}
  }
  function pickForFriend(current,select){
    const row=(id,body)=>`<button type="button" role="option" aria-selected="${current===id}" class="rp-quick-row" data-preset="${esc(id)}">${body}${current===id?checkSvg:''}</button>`;
    const body=personas().map(p=>row(p.id,`<span class="rp-mini-avatar">${portrait(p)}</span><span><strong>${esc(p.name)}</strong><small>${esc(subtitle(p))}</small></span>`)).join('');
    P().openPickerSheet('导入人设卡',`<div class="rp-quick-list" role="listbox" aria-label="人设卡">${row('','不使用人设卡')}${body||note('还没有人设，可在发现页的设定仓库中新建。')}</div>`,root=>{
      root.querySelectorAll('[data-preset]').forEach(el=>el.onclick=async()=>{
        const id=el.dataset.preset;
        root.closePicker();
        await P().afterOverlayBack();
        if(id===current)return;
        const item=id&&personas().find(p=>p.id===id);
        if(id&&!item)return P().toast('这份人设已删除');
        select?.(item,item&&modelName(item),item&&portrait(item));
      });
    });
  }
  // Skip deferred state/overlay repaints only. Explicit edits and tab changes still render.
  function keepDetail(id){
    if(!editor||editor.id!==(id||''))return false;
    if(editor.saving)return true;
    const item=id&&personas().find(p=>p.id===id);
    if(id&&!item)return false;
    return (!item||dirty()||JSON.stringify(fields(item))===editor.saved)
      &&(!id||editor.boundLabel===friends(id).map(roleName).join('、'))
      &&(editor.tab!=='voice'||editor.modelLabel===modelName(editor.draft));
  }
  function paintSave(session,busy){
    session.busy=session.saving=busy;
    if(editor!==session)return;
    const view=document.querySelector('#view');
    view?.querySelector('.rp-archive')?.setAttribute('aria-busy',String(busy));
    const save=view?.querySelector('.rp-save');
    if(save)save.disabled=busy||!!session.id&&!dirty();
    view?.querySelectorAll('.rp-footer button').forEach(button=>{button.disabled=busy;});
  }
  function saveEditor(after){
    const session=editor,p=session.draft;
    if(session.busy||creating)return;
    if(!p.name.trim())return P().toast('请先填写名字');
    if(!p.prompt.trim())return P().toast('请先填写核心人设');
    const save=async ()=>{
      if(session!==editor||session.busy)return;
      const isNew=!session.id;
      paintSave(session,true);
      try{
        const edit=personaEdit(session.id,p,JSON.parse(session.saved));
        const result=await P().act('rolePersona.save',edit);
        if(editor!==session)return;
        const id=session.id||result.createdId,item=personas().find(value=>value.id===id);
        if(!item)throw new Error('已提交，请刷新设定仓库确认');
        const committed=result.state?.rolePersonas?.find(value=>value.id===id)||item;
        session.id=id;session.draft=fields(committed);session.saved=JSON.stringify(session.draft);
        const merged=!isNew&&session.saved!==JSON.stringify(p);
        if(isNew)P().savedPersonaRoute?.(id);
        const badge=document.querySelector('#view .rp-badge');
        if(badge){
          session.boundLabel=friends(id).map(roleName).join('、');
          badge.textContent='已绑定好友：'+session.boundLabel;
        }
        paintSave(session,false);
        if(merged)P().refresh();
        else if(!keepDetail(id))P().scheduleRender?.();
        if(after)await after(id);
        else P().toast('人设已保存',false,'success');
      }catch(error){P().toast(error.message,true);}
      finally{if(session.saving)paintSave(session,false);}
    };
    if(session.id&&!dirty())return after?.(session.id);
    return save();
  }
  function render(name,arg) {
    if(name==='role-persona-detail'&&arg?.builtinPreset)return builtinDetail(arg.builtinPreset);
    if(name==='role-persona-detail')return renderDetail(arg||'');
    if(name!=='role-personas')return null;
    const folder=folders().find(item=>item.id===arg),folderId=folder?.id||'';
    const isMarket=!folderId&&activeTab==='market';
    const tabsHtml=folderId?'':renderTabs();
    if(isMarket){
      const rightAction=market.configured?button(refreshSvg,'market-refresh','aria-label="刷新设定市场" class="nav-text rp-market-refresh"'):'';
      return heading('设定仓库',rightAction)+`${tabsHtml}<div class="content page-content rp-library rp-market-view" data-folder="" data-rp-tab="market">${renderMarketBody()}</div>`;
    }
    const rightAction=button(P().icons.add,'create-menu','aria-label="新建人设或导入 TXT" class="nav-text"');
    return heading(folder?.name||'设定仓库',rightAction)+`${tabsHtml}<div class="content page-content rp-library" data-folder="${esc(folderId)}" data-rp-tab="mine"><label class="rp-search"><input type="text" inputmode="search" id="rp-search" placeholder="搜索设定" aria-label="搜索设定" value="${esc(search)}"></label><div class="rp-results">${renderResults(folder,folderId)}</div></div>`;
  }
  function renderResults(folder,folderId){
    const term=search.trim().toLocaleLowerCase();
    const items=personas().filter(item=>term?([item.name,item.prompt,subtitle(item),modelName(item)].join('\n')).toLocaleLowerCase().includes(term):(item.folderId||'')===folderId);
    const cards=items.map(item=>{
      const bound=friends(item.id), attrs=`data-id="${esc(item.id)}"`;
      const label=bound.length?'已绑定：'+bound.map(roleName).join('、'):state().roles.length?'应用给好友':'创建好友';
      return `<article class="rp-card">
        ${button(`<span class="rp-card-top"><span class="rp-mini-avatar">${portrait(item)}</span><span class="rp-card-intro"><h3>${esc(item.name)}</h3><span class="rp-meta">${esc(subtitle(item)+' · '+(modelName(item)||'默认模型'))}</span></span></span>${term?`<p class="rp-snippet rp-source">文件夹：${esc(folders().find(folder=>folder.id===item.folderId)?.name||'未分类')}</p>`:''}<p class="rp-snippet">${esc(compact(item.prompt))}</p>`,'detail',`${attrs} class="rp-card-open"`)}
        <div class="rp-card-bottom">${button(esc(label),state().roles.length?'bind':'create-friend',`${attrs} class="rp-bound" aria-haspopup="dialog"`)}<span>形象参考 ${referenceCount(item)}/6</span></div>
        ${button(P().icons.more,'menu',`${attrs} class="rp-card-menu" aria-label="${esc(item.name)}的操作"`)}
      </article>`;
    }).join('');
    return `${!term&&!folderId&&folders().length?`<div class="rp-folders">${folders().map(item=>`<div class="rp-folder">${button(`<span><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 5h7l2 3h9v12H3Z" fill="none" stroke="currentColor" stroke-width="1.5"/></svg>${esc(item.name)}</span><small>${personas().filter(p=>p.folderId===item.id).length}</small>`,'folder',`data-id="${esc(item.id)}" class="rp-folder-open"`)}${button(P().icons.more,'folder-menu',`data-id="${esc(item.id)}" class="rp-folder-menu" aria-label="${esc(item.name)}的文件夹操作"`)}</div>`).join('')}</div>`:''}<p class="rp-count">${term?'全部文件夹搜索结果':folder?esc(folder.name):folders().length?'未分类设定':'全部设定'} <span>${items.length} 份</span></p><div class="rp-cards">${cards}</div>${!items.length?`<div class="empty ui-empty"><h3>${term?'没有找到设定':personas().length||folder?'当前目录没有设定':'还没有设定'}</h3><p>${term?'试试其他关键词':'创建 AI 好友的性格、经历和说话方式。'}</p>${button('新建人设','create','class="primary-btn"')}</div>`:''}`;
  }

  async function loadMarket(forceRefresh=false){
    if(typeof P().api!=='function'||!forceRefresh&&(market.loading||market.until>Date.now()))return;
    if(forceRefresh||market.loaded&&!market.error){preview=null;market=emptyMarket();}
    const token=++marketLoadToken;
    market.loading=true;
    market.until=0;
    market.error='';
    if(!market.loaded&&document.querySelector('#view')?.dataset?.route==='role-personas')P().refresh();
    try{
      const local=await P().api('/api/preset-market?scope=builtin',undefined,'GET');
      if(token!==marketLoadToken)return;
      market.builtins=(local.builtins||[]).map(item=>({...item,builtin:true,category:'内置'}));
      market.configured=Boolean(local.configured);
      market.loaded=true;
      if(market.configured&&market.builtins.length&&document.querySelector('#view')?.dataset?.route==='role-personas'&&activeTab==='market')P().refresh();
      const url=forceRefresh?'/api/preset-market?refresh=1':'/api/preset-market';
      const data=market.configured?await P().api(url,undefined,'GET'):local;
      if(token!==marketLoadToken)return;
      market={
        loaded:true,
        loading:false,
        until:data?.error?0:Date.now()+60000,
        builtins:market.builtins,
        configured:Boolean(data?.configured),
        installationId:data?.installationId||market.installationId||'',
        items:Array.isArray(data?.items)?data.items:[],
        categories:Array.isArray(data?.categories)?data.categories:[],
        activatedIds:Array.isArray(data?.activatedIds)?data.activatedIds:[],
        error:data?.error||'',
      };
    }catch(error){
      if(token!==marketLoadToken)return;
      market.loading=false;
      market.loaded=true;
      market.error=error?.message||'设定市场暂时无法连接，请稍后重试';
    }
    if(document.querySelector('#view')?.dataset?.route==='role-personas'&&activeTab==='market')P().refresh();
  }

  async function ensureInstallationId(){
    if(market.installationId)return market.installationId;
    if(typeof P().api==='function'){
      try{
        const data=await P().api('/api/preset-market',undefined,'GET');
        if(data?.installationId){
          market.installationId=data.installationId;
          return market.installationId;
        }
      }catch{}
      try{
        const appearance=await P().api('/api/appearance',undefined,'GET');
        if(appearance?.installationId){
          market.installationId=appearance.installationId;
          return market.installationId;
        }
      }catch{}
    }
    return '';
  }

  async function openMarketActivation(presetId,trigger){
    const item=(market.items||[]).find(entry=>entry.id===presetId);
    if(!item)return;
    const installationId=await ensureInstallationId();
    if(!installationId){P().toast('暂时无法获取本机设备码，请重试',true);return;}
    if(trigger?.focus)trigger.focus({preventScroll:true});
    P().openModal(`激活「${item.name}」`,`<div class="skin-installation-label field-label">本机设备码</div>
      <div class="skin-installation-row"><span class="skin-installation-id">${esc(installationId)}</span><button type="button" class="skin-copy-btn" data-copy-installation aria-label="复制本机设备码">复制</button></div>
      <p class="skin-activation-note">发给设定提供者获取激活码。一枚码仅能激活当前屁屁机的该设定，激活后可自由查看与编辑。</p>
      <label class="form-field"><span class="field-label">激活码</span><input name="code" value="" placeholder="粘贴 PIPI-P1- 开头的激活码"></label>`,async form=>{
      const code=(form.querySelector('[name=code]')?.value||'').trim();
      if(!code)throw new Error('请输入激活码');
      const result=await P().api('/api/preset-market/activate',{presetId:item.id,code});
      if(!form.isConnected)return;
      if(result?.sync){
        const accepted=await window.PipiStateSync?.client?.accept(result);
        if(accepted?.state)P().receiveState(accepted.state);
      }else if(result?.state)P().receiveState(result.state);
      const nextIds=Array.isArray(result?.activatedIds)?result.activatedIds:[...new Set([...(market.activatedIds||[]),item.id])];
      market.activatedIds=nextIds;
      market.items=(market.items||[]).map(entry=>entry.id===item.id?{...entry,activated:true}:entry);
      P().closeModal(false);
      P().refresh();
      P().toast(`「${item.name}」已激活并加入设定仓库`);
    },'激活',undefined,'cancel',{lockWhileSaving:true});
    const sheet=document.querySelector('#overlay > .page-editor');
    if(sheet){
      sheet.classList.add('model-sheet','skin-activation-sheet');
      const copyBtn=sheet.querySelector('[data-copy-installation]');
      if(copyBtn)copyBtn.onclick=()=>P().copyText?P().copyText(installationId):P().toast('已复制');
      const codeInput=sheet.querySelector('[name=code]');
      if(codeInput){codeInput.autocapitalize='off';codeInput.spellcheck=false;codeInput.maxLength=256;}
    }
  }

  window.addEventListener?.('pipi:route-change',event=>{
    if(event.detail.name==='role-personas'&&!event.detail.arg&&activeTab==='market')loadMarket();
  });
  function bind(name,arg) {
    if(!['role-personas','role-persona-detail'].includes(name))return;
    const view=document.querySelector('#view'),folderId=view.querySelector('.rp-library')?.dataset.folder||'';
    if(name==='role-persona-detail'&&arg?.builtinPreset&&preview?.id!==arg.builtinPreset)loadPreview(arg.builtinPreset);
    if(name==='role-personas'&&!folderId&&activeTab==='market'&&!market.loaded&&!market.loading){
      loadMarket(false);
    }
    const wire=root=>root.querySelectorAll('[data-rp-action]').forEach(el=>el.onclick=()=>{
      if(editor?.busy||creating)return;
      const id=el.dataset.id;
      switch(el.dataset.rpAction){
        case 'switch':editor.tab=el.dataset.tab;P().refresh();break;
        case 'avatar':avatarMenu();break;
        case 'name':editField('name','修改名字',80);break;
        case 'write':writePrompt();break;
        case 'identity':editField('userIdentity','我的身份',100000,'例如：你的称呼、职业、与 TA 的关系和背景（选填）','仅对使用此人设卡的好友生效；留空则不会向对方发送你的身份信息。');break;
        case 'books':pickBooks();break;
        case 'city':chooseCity();break;
        case 'picture':picture(el.dataset.group,Number(el.dataset.index));break;
        case 'voice':chooseVoice();break;
        case 'model':chooseModel();break;
        case 'save':saveEditor();break;
        case 'make-friend':saveEditor(createFriend);break;
        case 'link-friend':saveEditor(bindFriends);break;
        case 'tab-mine':if(activeTab!=='mine'){activeTab='mine';P().refresh();}break;
        case 'tab-market':if(activeTab!=='market'){activeTab='market';P().refresh();loadMarket();}break;
        case 'market-cat':marketCategory=el.dataset.cat||'全部';P().refresh();break;
        case 'market-refresh':loadMarket(true);break;
        case 'market-activate':openMarketActivation(id,el);break;
        case 'builtin-view':{
          const item=market.builtins.find(entry=>entry.id===id);
          if(item&&savedId(item))importBuiltin(id,false);
          else P().showView('role-persona-detail',{builtinPreset:id});
          break;
        }
        case 'builtin-retry':loadPreview(arg.builtinPreset);break;
        case 'builtin-import':importBuiltin(id,name==='role-persona-detail');break;
        case 'folder':search='';P().showView('role-personas',id);break;
        case 'folder-menu':folderMenu(id);break;
        case 'detail':openEditor(id);break;
        case 'bind':bindFriends(id);break;
        case 'create-friend':createFriend(id);break;
        case 'menu':menu(id);break;
        case 'create':edit('',folderId);break;
        case 'create-menu':P().actionSheet('新建',[{label:'新建人设',run:()=>edit('',folderId)},{label:'导入 TXT 人设',pickFile:()=>importPreset(folderId)},...(!folderId?[{label:'新建文件夹',run:createFolder}]:[])]);break;
      }
    });
    wire(view);
    const input=view.querySelector('#rp-search');
    if(input){
      const update=()=>{
        if(search===input.value)return;
        search=input.value;
        const results=view.querySelector('.rp-results'),scroller=view.querySelector('.rp-library'),top=scroller.scrollTop;
        results.innerHTML=renderResults(folders().find(folder=>folder.id===folderId),folderId);
        wire(results);
        scroller.scrollTop=top;
      };
      input.oninput=event=>{if(!event.isComposing)update();};
      input.oncompositionend=update;
    }
  }
  function menu(id) {
    const item=personas().find(item=>item.id===id);
    P().actionSheet(item.name,[{label:'编辑人设档案',run:()=>edit(id)},{label:'移动到文件夹',run:()=>move(id)},{label:'删除设定',danger:true,run:()=>P().confirmDialog('删除这份设定？','已绑定朋友将解除绑定，沿用保留的原设定；原设定不会被删除。',async()=>{await P().act('rolePersona.delete',{id});if(document.querySelector('#view').dataset.route==='role-persona-detail'){P().closeModal(false);P().goBack();}},'删除')}]);
  }
  function edit(id='',folderId='') {
    // Older hosts without page and picker support retain the text-only editor.
    if(P().openPickerSheet&&P().replaceView)return openEditor(id,folderId);
    const key=id||'new:'+folderId,item=personas().find(item=>item.id===id),retained=retainedDraft?.key===key?retainedDraft:null;
    const initial=retained?.initial||{name:item?.name||'',prompt:item?.prompt||'',folderId:item?.folderId||folderId},draft=retained?.value||{...initial};
    retainedDraft=null;
    let reading=false;
    P().openModal(id?'编辑设定':'新建设定',`<div class="rp-editor"><label class="form-field"><span class="field-label">设定名称</span><input name="name" maxlength="80" value="${esc(draft.name)}" placeholder="给这份设定起个名字" required></label><div class="rp-editor-tools"><span class="field-label">设定正文</span><button type="button" id="rp-upload" class="secondary-btn">${P().icons.upload} 上传 TXT</button><input type="file" id="rp-file" accept=".txt,text/plain" hidden></div><textarea name="prompt" class="rp-textarea" maxlength="100000" placeholder="粘贴或输入角色的性格、经历、说话方式…" required>${esc(draft.prompt)}</textarea><p class="rp-editor-foot"><span id="rp-file-status" role="status">正文将保留原有空白和换行</span><span id="rp-length">${draft.prompt.length} / 100000</span></p><p class="rp-file-error" id="rp-file-error" role="alert"></p></div>`,async form=>{
      if(reading)throw new Error('正在读取 TXT，请稍候');
      if(!draft.name.trim()||!draft.prompt.trim())throw new Error('请填写设定名称和正文');
      await P().act('rolePersona.save',personaEdit(id,draft,initial));if(form.isConnected){P().closeModal(false);P().refresh();}P().toast('设定已保存');
    },'保存',()=>{if(JSON.stringify(draft)===JSON.stringify(initial))return;retainedDraft={key,value:draft,initial};edit(id,folderId);P().confirmDialog('放弃本次修改？','尚未保存的内容会丢失。',()=>{retainedDraft=null;P().closeModal(false);},'放弃');});
    const form=document.querySelector('#overlay .modal-form'),name=form.querySelector('[name=name]'),prompt=form.querySelector('[name=prompt]'),file=form.querySelector('#rp-file'),upload=form.querySelector('#rp-upload'),error=form.querySelector('#rp-file-error'),status=form.querySelector('#rp-file-status');
    prompt.value=draft.prompt;
    let generation=0,readSequence=0;
    name.oninput=()=>{draft.name=name.value;};
    prompt.oninput=()=>{generation++;draft.prompt=prompt.value;form.querySelector('#rp-length').textContent=draft.prompt.length+' / 100000';};
    upload.onclick=()=>file.click();
    file.onchange=async()=>{
      const selected=file.files[0];if(!selected)return;
      const token=++generation,readId=++readSequence;error.textContent='';reading=true;const submit=form.querySelector('[type=submit]');submit.disabled=true;status.textContent='正在读取 TXT…';
      try {
        const text=await readText(selected);
        if(!form.isConnected||token!==generation)return;
        const apply=()=>{if(!form.isConnected||token!==generation)return;draft.prompt=text;prompt.value=text;if(!draft.name.trim()){draft.name=selected.name.replace(/\.txt$/i,'').slice(0,80);name.value=draft.name;}form.querySelector('#rp-length').textContent=text.length+' / 100000';status.textContent=selected.name+' · 预览后点击保存';};
        if(prompt.value) {
          status.textContent=selected.name+' · 已读取，请确认是否替换正文';
          let replaced=false;
          const dialog=document.createElement('dialog');dialog.className='rp-replace-dialog';dialog.innerHTML='<h3>替换设定正文？</h3><p>上传的 TXT 将替换当前正文；保存后才会写入设定。</p><div><button type="button" data-cancel>取消</button><button type="button" data-replace>替换</button></div>';form.append(dialog);
          dialog.querySelector('[data-cancel]').onclick=()=>P().closeChildDialog();
          dialog.querySelector('[data-replace]').onclick=()=>{if(token===generation){apply();replaced=true;}P().closeChildDialog();};
          dialog.addEventListener('close',()=>{if(!replaced&&form.isConnected&&readId===readSequence)status.textContent=token===generation?'已取消导入，正文未修改':'正文已修改，未导入 TXT';dialog.remove();},{once:true});
          if(!P().openChildDialog(dialog))dialog.remove();
        } else apply();
      } catch(err) {if(form.isConnected&&token===generation){error.textContent=err.message;status.textContent='未导入，请检查文件';}}
      finally {file.value='';if(form.isConnected&&readId===readSequence){reading=false;submit.disabled=false;if(token!==generation)status.textContent='正文已修改，未导入 TXT';}}
    };
  }
  function decodeTXT(buffer) {
    const bytes=new Uint8Array(buffer);
    if(bytes[0]===0xff&&bytes[1]===0xfe)return new TextDecoder('utf-16le',{fatal:true}).decode(bytes.subarray(2));
    if(bytes[0]===0xfe&&bytes[1]===0xff)return new TextDecoder('utf-16be',{fatal:true}).decode(bytes.subarray(2));
    try{return new TextDecoder('utf-8',{fatal:true}).decode(bytes);}catch{return new TextDecoder('gb18030',{fatal:true}).decode(bytes);}
  }
  function createFolder() {
    sheet('新建文件夹','<label class="form-field"><span class="field-label">文件夹名称</span><input name="name" maxlength="40" required></label>',async form=>{await P().act('personaFolder.save',{name:form.querySelector('[name=name]').value});});
  }
  function folderMenu(id) {
    const folder=folders().find(item=>item.id===id);
    P().actionSheet(folder.name,[{label:'删除文件夹',danger:true,run:()=>P().confirmDialog('删除这个文件夹？','文件夹内的设定会移回首页，好友绑定保持不变。',async()=>{await P().act('personaFolder.delete',{id});P().refresh();},'删除')}]);
  }
  function move(id) {
    const item=personas().find(item=>item.id===id);
    sheet('移动设定',`<div class="rp-choice-list">${[{id:'',name:'全部设定'},...folders()].map(folder=>`<label class="rp-choice assignment-option"><span>${esc(folder.name)}</span><input type="radio" name="folderId" value="${esc(folder.id)}" ${(item.folderId||'')===folder.id?'checked':''}></label>`).join('')}</div>`,async form=>{await P().act('rolePersona.move',{id,folderId:form.querySelector('[name=folderId]:checked').value});});
  }

  function bindFriends(id) {
    const openedState=state(),roles=openedState.roles,bindings=new Map(roles.map(role=>[role.id,role.rolePersonaId||'']));
    const content=roles.length
      ?note('换绑会保留原来的聊天、共同记忆和生活档案。取消勾选可恢复手写人设。')
        +`<div class="rp-friend-list">${roles.map(role=>`<label class="rp-friend assignment-option"><input type="checkbox" name="roleIds" value="${esc(role.id)}" ${bindings.get(role.id)===id?'checked':''}>${P().avatar(role,40)}<span>${esc(roleName(role))}<small>${esc(personas().find(p=>p.id===role.rolePersonaId)?.name||'未绑定（沿用原设定）')}</small></span></label>`).join('')}</div>`
      :note('还没有好友，请先在通讯录添加。');
    const save=async form=>{
      const checked=new Set(Array.from(form.querySelectorAll('[name=roleIds]:checked'),input=>input.value));
      const changes=[];
      for(const [roleId,expectedPersonaId] of bindings){
        const selected=checked.has(roleId);
        if(selected!==(expectedPersonaId===id))changes.push({roleId,expectedPersonaId,selected});
      }
      if(changes.length){
        try{await P().act('rolePersona.bind',{id,changes});}
        catch(error){if(error.status===409)P().receiveState(await P().api('/api/state'));throw error;}
      }
      if(form.isConnected){P().closeModal(false);P().refresh();}
    };
    P().openModal('绑定好友',content,roles.length?save:undefined,'保存',()=>{if(state()!==openedState)P().refresh();},'cancel',{lockWhileSaving:true});
    document.querySelector('#overlay > .page-editor').classList.add('model-sheet','repo-sheet','rp-sheet');
  }
  function editRolePrompt(roleId) {
    const role=state().roles.find(role=>role.id===roleId);
    if(!role)return;
    const picker=window.PipiPicker.select([['','使用手写人设'],...personas().map(item=>[item.id,item.name])],role.rolePersonaId||'',{name:'rolePersonaId',label:'设定仓库'});
    P().openModal('角色人设',picker+note('在这里写下 TA 的性格和背景。选用仓库设定后，手写内容会保留。')+`<label class="form-field" data-manual-persona${role.rolePersonaId?' hidden':''}><span class="field-label">手写人设</span><textarea name="prompt" rows="8" maxlength="16000" placeholder="例如：你是街角书店的店员，性格温柔，喜欢聊书和旅行。">${esc(role.prompt||'')}</textarea></label>`,async form=>{
      await P().act('role.save',{id:roleId,rolePersonaId:form.elements.rolePersonaId.value,prompt:form.elements.prompt.value});
      if(form.isConnected){P().closeModal(false);P().refresh();}
      P().toast('角色人设已保存');
    },'保存',undefined,'cancel',{lockWhileSaving:true});
    const form=document.querySelector('#overlay .modal-form');
    form.classList.add('role-prompt-editor');
    form.dataset.confirmDiscard='角色人设还没有保存。';
    form.elements.rolePersonaId.onchange=()=>{form.querySelector('[data-manual-persona]').hidden=Boolean(form.elements.rolePersonaId.value);};
  }
  window.PipiPersonas={
    render,
    bind,
    editRolePrompt,pickForFriend,discardDraft,keepDetail,
    busy:()=>Boolean(editor?.busy||creating),
    hasUnsavedDraft:()=>Boolean(editor?.busy||creating||dirty()),
    reset(){
      discardDraft();
      pendingFriends.clear();
      retainedDraft=null;
      search='';
      activeTab='mine';
      marketCategory='全部';
      marketLoadToken++;
      market=emptyMarket();preview=null;importing=null;
    },
  };
})();
