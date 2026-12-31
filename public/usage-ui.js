// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
(() => {
  const P=()=>window.Pipi,esc=value=>P().esc(value),$=selector=>document.querySelector(selector);
  const ranges=[['all','总用量'],['1','今天'],['7','7天'],['15','15天'],['30','一个月']];
  const purposes={chat:'对话回复',background:'后台辅助',caption:'图片转述',compress:'上下文整理',stt:'语音转文字',voiceUnderstanding:'语音条理解',tts:'语音生成',image:'图片生成',embedding:'嵌入检索',rerank:'重排序',decision:'判断',test:'模型连接测试',memory:'记忆整理',profile:'生活档案生成',schedule:'日程生成',moment:'朋友圈',autonomy:'自主活动'};
  const glyphs={refresh:'<path d="M20 7v5h-5M4 17v-5h5M6.2 6.2a8 8 0 0 1 13 2L20 12M4 12l.8 3.8a8 8 0 0 0 13 2"/>',info:'<circle cx="12" cy="12" r="9"/><path d="M12 11v6m0-11v2"/>',down:'<path d="m5 8 7 7 7-7"/>',search:'<circle cx="10" cy="10" r="6.5"/><path d="m15 15 6 6"/>',success:'<path d="m5 12 4 4 10-10"/>',error:'<path d="m7 7 10 10M17 7 7 17"/>'};
  const icon=name=>`<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${glyphs[name]}</svg>`;
  // Export only exact names for known models, since aliases can contain private endpoints.
  const publicModels=new Set((
    'gpt-4 gpt-4-turbo gpt-4.1 gpt-4.1-mini gpt-4o gpt-4o-mini gpt-5 gpt-5-mini gpt-5-nano o1 o3 o3-mini o4-mini whisper-1 '+
    'gemini-2.5-pro gemini-2.5-flash gemini-3.8-flash-按次 gemini-4-hydrogen-按次 gemini-3.5-flash-按次 gemini-3.1-flash-按次 '+
    'claude-fable-5-2 claude-opus-5-5 claude-sonnet-5-5 claude-haiku-5-5 deepseek-chat deepseek-reasoner deepseek-flash deepseek-v4-pro '+
    'gpt-image-1 gpt-image-2.5-sunburst text-embedding-3-small text-embedding-3-large breeze-tts-2 mimo-v2.5-asr qwen3.8-omni-flash '+
    'jev-latest Qwen/Qwen3-VL-Embedding-8B Qwen/Qwen3-VL-Reranker-8B').split(' '));
  const fresh=()=>({tab:'usage',range:'all',data:null,logs:null,rounds:[],logTimezone:null,requests:new Map(),errors:new Map(),query:'',status:'all',purpose:'all',expanded:false,focus:null});
  let ui=fresh(),cache=new Map(),epoch=0;
  const activeRange=(page=ui)=>page.tab==='logs'?'logs':page.range;
  const busy=()=>ui.requests.has(activeRange());
  const failure=()=>ui.errors.get(activeRange())||'';
  const hasData=()=>ui.tab==='logs'?Boolean(ui.logs):Boolean(ui.data);
  const format=value=>value.toLocaleString('zh-CN');
  const compact=value=>value>=10000?`${(value/10000).toFixed(1)}万`:format(value);
  const purposeLabel=value=>purposes[value]||value||'模型调用';
  const duration=value=>value===null?'耗时未记录':value<1000?`${Math.round(value)} 毫秒`:`${(value/1000).toFixed(1)} 秒`;
  const dateText=(at,seconds=false)=>new Intl.DateTimeFormat('zh-CN',{timeZone:ui.logTimezone,month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',...(seconds&&{second:'2-digit'}),hourCycle:'h23'}).format(at);
  const resultLabel=r=>r.skipped?'已跳过':r.success?'完成':'失败';
  const statusMark=({success,skipped})=>skipped?'<span class="usage-status-mark">–</span>':`<span class="usage-status-mark ${success?'':'error'}">${icon(success?'success':'error')}</span>`;
  function load(page,range,notify=true){
    if(page.requests.has(range))return page.requests.get(range);
    const session=epoch;
    page.errors.delete(range);
    const request=P().api(range==='logs'?'/api/engine/usage?range=all&limit=500':`/api/engine/usage?range=${range}&limit=0`).then(data=>{
      if(session!==epoch||page!==ui)return;
      cache.set(range,data);
      if(page.range===range)page.data=data;
      if(range==='logs'){page.logs=data.logs;page.rounds=data.rounds||[];page.logTimezone=data.timezone;}
    }).catch(error=>{
      if(session!==epoch||page!==ui)return;
      page.errors.set(range,error.message);
      if(notify&&activeRange(page)===range&&$('#usage-page'))P().toast(error.message);
    }).finally(()=>{
      page.requests.delete(range);
      if(session===epoch&&page===ui&&$('#usage-page'))P().refresh();
    });
    page.requests.set(range,request);
    return request;
  }
  function open(){ui={...fresh(),data:cache.get('all')||null,logs:cache.get('logs')?.logs||null,rounds:cache.get('logs')?.rounds||[],logTimezone:cache.get('logs')?.timezone||null};P().showView('engine-usage');void reload();}
  function getView(){
    const {tab,range,query,status,purpose,expanded}=ui;
    return {tab,range,query,status,purpose,expanded};
  }
  async function restoreView(view){
    const page=ui={...fresh(),...view,data:cache.get(view?.range||'all')||null,logs:cache.get('logs')?.logs||null,rounds:cache.get('logs')?.rounds||[],logTimezone:cache.get('logs')?.timezone||null};
    await load(page,activeRange(page),false);
  }
  function reload(range=ui.range){
    const page=ui;
    if(page.tab==='usage'&&page.range!==range){page.range=range;page.data=cache.get(range)||null;}
    const request=load(page,activeRange(page));
    P().refresh();
    return request;
  }
  function chart(){
    const items=ui.data.trend,max=Math.max(...items.map(x=>x.totalTokens),1),bar=23;
    return `<svg class="usage-chart" viewBox="0 0 332 136" role="img" aria-label="最近一周每日输入和输出用量"><path class="grid-line" d="M12 12h308M12 59h308M12 106h308"/>${items.map((item,index)=>{const x=26+index*43,ih=item.inputTokens/max*84,oh=item.outputTokens/max*84;return `<rect x="${x}" y="${106-ih}" width="${bar}" height="${ih}" class="usage-bar-primary" rx="2"/><rect x="${x}" y="${106-ih-oh}" width="${bar}" height="${oh}" class="usage-bar-secondary" rx="2"/><text x="${x+bar/2}" y="128" text-anchor="middle">${esc(item.date.slice(5).replace('-','.'))}</text>`;}).join('')}</svg>`;
  }
  function modelRows(models){
    const max=Math.max(...ui.data.models.map(item=>item.totalTokens),1);
    return models.map(item=>{
      const name=item.legacy?'旧统计（明细不足，无法区分模型）':item.model||'未记录模型名称';
      return `<div class="usage-model-row"><div class="usage-model-top"><span>${esc(name)}</span><b>${compact(item.totalTokens)}</b></div><div class="usage-model-meta"><span>${format(item.count)} 次调用</span><span>Token</span></div><meter min="0" max="${max}" value="${item.totalTokens}" aria-label="${esc(name)} 用量"></meter></div>`;
    }).join('');
  }
  function usageToolbar(){
    return `<div class="usage-toolbar"><button class="usage-period" data-usage-action="period" ${busy()?'disabled':''}>${ranges.find(([value])=>value===ui.range)[1]}${icon('down')}</button><span>${busy()?'正在刷新…':ui.range==='all'?'累计已记录用量':ui.range==='1'?'今天':`最近 ${ui.range} 天`}</span></div>`;
  }
  function checkupText(environment,data,version,privateNames){
    const label=(choices,key)=>Object.prototype.hasOwnProperty.call(choices,key)?choices[key]:'未知';
    const seconds=ms=>Number.isFinite(ms)&&ms>=0?`${(ms/1000).toFixed(1)} 秒`:'未记录';
    const between=(end,start)=>Number.isFinite(end)&&Number.isFinite(start)?end-start:null;
    const modelName=value=>publicModels.has(value)&&!privateNames.includes(value.toLowerCase())?value:'未公开模型名称';
    const roundKinds={chat:'聊天',moment:'朋友圈',reminder:'提醒',outreach:'主动信息',job:'提醒'};
    const lines=['屁屁机体检单',
      '版本 '+(/^\d+\.\d+\.\d+$/.test(version)?version:'未知'),
      '设备 '+label({'Android App':'Android App','iOS Standalone':'iOS Standalone',Web:'Web'},environment.platform),
      '皮肤 '+label({classic:'经典版',waterdrop:'纯净水滴',moon:'月白'},environment.skin),
      '设备联网 '+(environment.online?'在线':'离线')+' · 服务器连接 '+label({online:'在线',offline:'离线',suspect:'不稳定',checking:'检查中'},environment.state),
      '实时通道 '+label({0:'连接中',1:'已连接',2:'已关闭'},environment.sseReadyState),
      `近 50 条连接记录 · 断联 ${environment.disconnected} 次 · 重连 ${environment.reconnected} 次 · 超时 ${environment.timedOut} 次`];
    if(!data)return [...lines,'','服务端记录暂不可用'].join('\n');
    const allRounds=data.rounds||[],recentRounds=allRounds.slice(-10);
    lines.push('','回复耗时'+(allRounds.length>recentRounds.length?`（最近 ${recentRounds.length} 轮，共 ${allRounds.length} 轮）`:''));
    for(const [index,round] of recentRounds.entries()){
      lines.push(`第 ${index+1} 轮 · ${label(roundKinds,round.kind)} · 服务端接收 → 模型完成 ${seconds(between(round.modelCompletedAt,round.acceptedAt))} / 模型完成 → 下发完成 ${seconds(between(round.deliveredAt,round.modelCompletedAt))}`);
    }
    const allLogs=(data.logs?.items||[]).filter(row=>!row.skipped),failedLogs=allLogs.filter(row=>row.success===false);
    const pickedLogs=[],seenLogs=new Set();
    for(const row of [...failedLogs.slice(0,10),...allLogs.slice(0,10)]){
      if(seenLogs.has(row)||pickedLogs.length>=15)continue;
      seenLogs.add(row);pickedLogs.push(row);
    }
    lines.push('','模型调用');
    const total=data.logs?.total??allLogs.length, truncated=total>allLogs.length;
    const failedTotal=data.logs?.failedTotal??(truncated?null:failedLogs.length);
    if(total){
      const failures=failedTotal===null?'失败总数未返回':`失败 ${failedTotal} 条`;
      const detail=truncated?`（以下为最近 ${allLogs.length} 条内的抽样明细）`:'';
      lines.push(`近 90 天共 ${total} 条记录，${failures}${detail}`);
    }
    // Custom error excerpts stay in the local log.
    for(const row of pickedLogs){
      lines.push([label(purposes,row.purpose),modelName(row.model),seconds(row.durationMs),row.error?.startsWith('中转站返回错误 · ')?'中转站返回错误':row.success?row.error:logReason(row)].filter(Boolean).join(' · '));
    }
    return lines.join('\n');
  }
  async function prepareCheckup(page,currentEpoch,environment,full){
    let data=null,version=environment.version;
    if(environment.online&&environment.state!=='offline'){
      try{
        if(full){
          const [usage,status]=await Promise.all([page.api('/api/engine/usage?range=all'),page.api('/api/status')]);
          data=usage;version=status.version;
        }else{
          if(!ui.logs)await load(ui,'logs',false);
          if(ui.logs)data={rounds:ui.rounds,logs:ui.logs};
        }
      }catch{/* Local connection counts are available without a server response. */}
    }
    if(currentEpoch!==epoch)return;
    const state=page.getState();
    const privateNames=[state?.profile?.name,...(state?.roles||[]).flatMap(role=>[role.name,role.remark])]
      .filter(Boolean).map(name=>name.trim().toLowerCase());
    return checkupText(environment,data,version,privateNames);
  }
  async function copyCheckup(full=false){
    const page=P(),currentEpoch=epoch,environment=page.checkupEnvironment(),message='体检单已复制（不含隐私与密钥）';
    const text=prepareCheckup(page,currentEpoch,environment,full);
    // WebKit needs write() in the tap handler. Only the text may wait for the server.
    if(typeof ClipboardItem==='function'&&navigator.clipboard?.write){
      const content=text.then(value=>{
        if(currentEpoch!==epoch||value===undefined)throw new Error('登录状态已变化');
        return new Blob([value],{type:'text/plain'});
      });
      content.catch(()=>{}); // The constructor may reject promised data before consuming it.
      try{
        await navigator.clipboard.write([new ClipboardItem({'text/plain':content})]);
        if(currentEpoch===epoch)page.toast(message);
        return;
      }catch{/* Fall back to the existing text-only clipboard path. */}
    }
    const value=await text;
    if(currentEpoch===epoch&&value!==undefined)await page.copyText(value,message);
  }
  function usageBody(){
    const {summary:s,models}=ui.data,rangeLabel=ranges.find(([value])=>value===ui.range)[1];
    return `${usageToolbar()}
      <section class="usage-card usage-total-card"><p class="usage-eyebrow">${ui.range==='all'?'总用量':rangeLabel+'用量'}<button data-usage-action="info" aria-label="统计说明">${icon('info')}</button></p><div class="usage-total">${format(s.totalTokens)}<span>Token</span></div><div class="usage-io"><div><span class="usage-metric-label"><i></i>输入</span><p>${format(s.inputTokens)}</p></div><div><span class="usage-metric-label"><i class="output"></i>输出</span><p>${format(s.outputTokens)}</p></div></div><div class="usage-summary"><div>调用次数<b>${format(s.count)}</b></div><div>成功率<b>${s.count?((s.count-s.failures)/s.count*100).toFixed(1)+'%':'—'}</b></div></div></section>
      <section class="usage-card"><div class="usage-card-header"><h3>用量趋势</h3><small>近一周</small></div><div class="usage-legend"><span><i></i>输入</span><span><i class="output"></i>输出</span></div>${chart()}</section>
      <section class="usage-card"><div class="usage-card-header"><h3>模型用量</h3><small>${models.length} ${models.some(item=>item.legacy)?'项（含旧统计）':'个模型'}</small></div>${models.length?`<div class="usage-model-rows">${modelRows(models.slice(0,3))}</div>${models.length>3?`<details class="usage-models-more"${ui.expanded?' open':''}><summary>查看全部模型</summary><div class="usage-model-rows">${modelRows(models.slice(3))}</div></details>`:''}`:'<p class="usage-empty">这个时间范围还没有调用记录</p>'}</section>
      <p class="usage-note">${s.estimatedCount?`${format(s.estimatedCount)} 次用量含估算 · `:''}用量不代表实际扣费</p>`;
  }
  function logReason(record){
    if(record.errorCode==='PROVIDER_THINKING_LIMIT')return '模型思考耗尽了最大回复长度';
    if(record.error==='记忆检索超时')return '记忆检索超时，已停止'+purposeLabel(record.purpose);
    return record.error||'这条历史记录未保存失败原因';
  }
  function filteredLogs(){
    const query=ui.query.trim().toLowerCase();
    return (ui.logs?.items||[]).map((record,index)=>({record,index})).filter(({record:r})=>(ui.status==='all'||!r.skipped&&r.success===(ui.status==='success'))&&(ui.purpose==='all'||r.purpose===ui.purpose)&&(!query||`${r.model} ${r.sourceName} ${purposeLabel(r.purpose)} ${r.error||''} ${r.success?'':logReason(r)}`.toLowerCase().includes(query)));
  }
  function logRows(){
    const logs=filteredLogs();
    return logs.length?`<div class="usage-log-list">${logs.map(({record:r,index})=>`<button class="usage-log-row" data-usage-record="${index}">${statusMark(r)}<span class="usage-log-copy"><span class="usage-log-title"><b>${esc(purposeLabel(r.purpose))}${resultLabel(r)}</b><time>${esc(dateText(r.at))}</time></span><span class="usage-log-model">${esc(r.model||'模型未记录')} · ${duration(r.durationMs)}</span>${!r.success?`<span class="${r.skipped?'usage-log-model':'usage-log-error'}">${esc(logReason(r))}</span>`:''}</span></button>`).join('')}</div>`:`<p class="usage-empty">${ui.logs?.items.length?'没有符合条件的记录':'还没有模型调用记录'}</p>`;
  }
  function logCount(){const count=filteredLogs().length;return `${format(count)} 条记录${ui.logs?.truncated?` · 显示最近 ${ui.logs.limit} 条`:''}`;}
  function logsBody(){return `<label class="usage-search">${icon('search')}<input id="usage-search" type="search" placeholder="搜索模型、用途或错误" aria-label="搜索日志" value="${esc(ui.query)}"></label><div class="usage-filters"><button data-usage-action="status">${{all:'全部状态',success:'成功',error:'失败'}[ui.status]}${icon('down')}</button><button data-usage-action="purpose">${ui.purpose==='all'?'全部用途':esc(purposeLabel(ui.purpose))}${icon('down')}</button></div><div class="usage-log-count"><span id="usage-log-count">${logCount()}</span><span>${busy()?'正在刷新…':'近 90 天 · 最多 2 万条'}</span></div><div id="usage-log-results">${logRows()}</div>`;}
  function render(){
    const search=$('#usage-search');ui.focus=search&&document.activeElement===search?{start:search.selectionStart,end:search.selectionEnd}:null;
    const page=ui;
    if(!hasData()&&!busy()&&!failure())queueMicrotask(()=>{if(page===ui&&$('#usage-page')&&!hasData()&&!busy()&&!failure())void reload();});
    return `<header class="topbar"><div class="header-leading"><button class="back-btn" data-action="back" aria-label="返回">${P().icons.back}</button></div><h2 class="title-centered">用量与日志</h2><div class="header-actions"><button class="icon-btn usage-refresh" data-usage-action="refresh" aria-label="刷新用量与日志" ${busy()?'disabled':''}>${icon('refresh')}</button></div></header><nav class="usage-tabs" aria-label="用量与日志" role="tablist"><button id="usage-summary-tab" role="tab" aria-controls="usage-page" aria-selected="${ui.tab==='usage'}" data-usage-tab="usage">用量</button><button id="usage-log-tab" role="tab" aria-controls="usage-page" aria-selected="${ui.tab==='logs'}" data-usage-tab="logs">日志</button></nav><div class="content page-content usage-content" id="usage-page" role="tabpanel" aria-labelledby="${ui.tab==='usage'?'usage-summary-tab':'usage-log-tab'}"><button type="button" class="secondary-btn" data-usage-action="copy-checkup">复制体检单</button>${hasData()&&failure()?`<p class="usage-empty" role="alert">更新失败：${esc(failure())}，当前显示上次成功结果。</p>`:''}${hasData()?(ui.tab==='usage'?usageBody():logsBody()):`${ui.tab==='usage'?usageToolbar():''}<p class="usage-empty">${esc(failure()||(ui.tab==='logs'?'正在读取日志…':'正在读取用量…'))}</p>`}</div>`;
  }
  function sheet(title,html){
    P().openModal(title,html,null);
    const dialog=$('#overlay > .page-editor');dialog.classList.add('usage-sheet');
    const close=dialog.querySelector('.modal-close');
    if(close){close.innerHTML=P().icons.close;close.setAttribute('aria-label','关闭');}
  }
  function info(){sheet('统计说明',`<div class="usage-info"><p>Token 是模型处理输入、生成回复时使用的计量单位，这里的用量不代表账单金额。</p><p>总用量从已有记录累计，之后持续累加。旧版已经清理的历史记录无法补回。</p><p>今天、7天、15天和一个月分别统计对应范围；一个月按近30天计算。趋势固定显示最近7天，按记录时设置的时区划分。</p><p>成功请求缺少用量时会标注估算。失败请求只计已返回的用量。缓存读写单独列出，不重复累加。明细保留近90天内最新2万条，日志页最多显示最近500条。清理明细不影响累计用量。</p></div>`);}
  function toolText({sent,requested,reason,retryAt}){
    if(reason==='rejected')return `请求带了 ${sent} 项，服务商拒收`;
    if(reason==='paused')return '服务商曾拒收，'+(retryAt?`暂停至 ${dateText(retryAt,true)}`:'暂不提供工具');
    if(reason==='capacity')return '对话容量不足，未带工具';
    if(reason==='disabled')return '当前模型未启用工具';
    if(reason==='finish')return '本次只需回复，不再提供工具';
    if(reason==='empty')return '本次没有可用工具';
    if(requested==null)return `请求带了 ${sent} 项`;
    return `提供 ${sent} 项，`+(requested?`AI 请求调用 ${requested} 次`:'AI 未选用');
  }
  function showRecord(index){
    const r=ui.logs.items[index],rows=[['时间',dateText(r.at)],['用途',purposeLabel(r.purpose)],['服务商',r.sourceName||'未记录'],['模型',r.model||'未记录'],['耗时',duration(r.durationMs)],['输入 / 输出',`${format(r.inputTokens)} / ${format(r.outputTokens)} Token${r.estimated?'（含估算）':''}`]];
    if(r.skipped)rows.push(['跳过原因',logReason(r)]);
    else if(r.usageMissing)rows[rows.length-1][1]='服务商未返回用量';
    else if(r.estimated&&typeof r.outputEstimated==='boolean'){
      const side=(v,estimated)=>(estimated?'约 ':'')+format(v);
      rows[rows.length-1][1]=side(r.inputTokens,r.inputEstimated)+' / '+side(r.outputTokens,r.outputEstimated)+' Token';
    }
    const phase={initial:'首次请求',correction:'参数修正',retry:'临时故障重试',fallback:'备用模型',continuation:'工具续调',background:'辅助请求'}[r.phase];
    if(phase)rows.push(['请求类型',(r.continuation&&r.phase!=='continuation'?'工具续调 · ':'')+phase]);
    if(r.toolOffer)rows.push(['工具',toolText(r.toolOffer)]);
    if(r.replyLimit!=null)rows.push(['本次回复上限',format(r.replyLimit)+' Token']);
    else if(r.replyDefault)rows.push(['本次回复上限','由服务商决定']);
    if(r.reasoningTokens!=null)rows.push(['思考用量',format(r.reasoningTokens)+' Token']);
    if(r.cacheReadTokens!=null)rows.push(['缓存读取',format(r.cacheReadTokens)+' Token']);
    if(r.cacheWriteTokens!=null)rows.push(['缓存写入',format(r.cacheWriteTokens)+' Token']);
    if(Number.isSafeInteger(r.imageWidth)&&r.imageWidth>0&&Number.isSafeInteger(r.imageHeight)&&r.imageHeight>0)rows.push(['实测图片尺寸',`${r.imageWidth} × ${r.imageHeight} 像素`]);
    const worldbook=r.worldbook&&window.PipiWorldbooks?.diagnosticsHtml?.(r.worldbook);
    sheet('调用详情',`<div class="usage-detail-status">${statusMark(r)}${esc(purposeLabel(r.purpose))}${resultLabel(r)}</div><div class="usage-detail-card">${rows.map(([label,value])=>`<div class="usage-detail-row"><span>${label}</span><span>${esc(value)}</span></div>`).join('')}</div>${worldbook||''}${r.success||r.skipped?'':`<div class="usage-detail-error"><b>失败原因</b>${esc(logReason(r))}</div>`}`);
  }
  function bindRecords(){document.querySelectorAll('[data-usage-record]').forEach(button=>button.onclick=()=>showRecord(Number(button.dataset.usageRecord)));}
  function updateLogs(){
    const pane=$('#usage-page'),top=pane.scrollTop;
    $('#usage-log-results').innerHTML=logRows();$('#usage-log-count').textContent=logCount();bindRecords();pane.scrollTop=top;
  }
  function pickStatus(){P().actionSheet('记录状态',[['all','全部状态'],['success','成功'],['error','失败']].map(([value,label])=>({label,selected:value===ui.status,run:()=>{ui.status=value;P().refresh();}})));}
  function pickPurpose(){P().actionSheet('调用用途',[['all','全部用途'],...[...new Set(ui.logs.items.map(r=>r.purpose))].map(value=>[value,purposeLabel(value)])].map(([value,label])=>({label,selected:value===ui.purpose,run:()=>{ui.purpose=value;P().refresh();}})));}
  function bind(){
    document.querySelectorAll('[data-usage-tab]').forEach(button=>button.onclick=()=>{if(ui.tab===button.dataset.usageTab)return;ui.tab=button.dataset.usageTab;if(!failure()&&(ui.tab==='logs'||!hasData()))void load(ui,activeRange());P().refresh({resetScroll:true});});
    document.querySelectorAll('[data-usage-action]').forEach(button=>button.onclick=()=>{
      if(button.dataset.usageAction==='refresh')void reload();
      if(button.dataset.usageAction==='copy-checkup')void copyCheckup();
      if(button.dataset.usageAction==='info')info();
      if(button.dataset.usageAction==='period')P().actionSheet('统计时间',ranges.map(([value,label])=>({label:value==='30'?label+'（近30天）':label,icon:value===ui.range?P().icons.check:'',run:()=>reload(value)})));
      if(button.dataset.usageAction==='status')pickStatus();
      if(button.dataset.usageAction==='purpose')pickPurpose();
    });
    const details=$('.usage-models-more');if(details)details.ontoggle=()=>{ui.expanded=details.open;};
    const search=$('#usage-search');if(search){search.oninput=()=>{ui.query=search.value;updateLogs();};if(ui.focus){search.focus({preventScroll:true});search.setSelectionRange(ui.focus.start,ui.focus.end);ui.focus=null;}}
    bindRecords();
  }
  window.PipiUsage={open,render,bind,getView,restoreView,copyCheckup,reset:()=>{epoch++;cache.clear();ui=fresh();}};
})();
