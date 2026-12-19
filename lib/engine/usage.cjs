// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
const T=require('./time.cjs');
const toolEchoNotice='模型把工具调用写成了文字，请确认模型或中转服务支持工具调用。';
const empty=()=>({count:0,inputTokens:0,outputTokens:0,totalTokens:0,failures:0,estimatedCount:0});
const skipped=row=>row.purpose==='rerank'&&row.error==='检索时间不足，已跳过重排序';
function add(total,row){if(skipped(row))return;total.count++;total.inputTokens+=row.inputTokens||0;total.outputTokens+=row.outputTokens||0;total.totalTokens=total.inputTokens+total.outputTokens;if(!row.success)total.failures++;if(row.estimated)total.estimatedCount++;}
const cardId=row=>row.modelId||row.model||'';
function addModel(models,row){
  if(skipped(row))return;
  const modelId=cardId(row),model=row.model||'';
  let item=models.find(x=>!x.legacy&&x.modelId===modelId&&x.model===model);
  if(!item){item={modelId,model,...empty()};models.push(item);}
  add(item,row);
}
// Old totals grouped by card only, using its first name. Split only what
// retained calls can prove. Never decrease the total or guess a lost name.
function splitLegacy(totals,rows){
  const byCard=new Map(),duplicates=new Set();
  for(const item of totals.models){
    if(byCard.has(item.modelId))duplicates.add(item.modelId);
    byCard.set(item.modelId,[]);
  }
  for(const row of rows)byCard.get(cardId(row))?.push(row);
  totals.models=totals.models.flatMap(item=>{
    const pending={...item,legacy:true},models=[];
    if(duplicates.has(item.modelId))return [pending];
    for(const row of byCard.get(item.modelId))addModel(models,row);
    const keys=Object.keys(empty());
    for(const m of models)for(const k of keys)pending[k]-=m[k];
    if(keys.some(k=>!Number.isSafeInteger(pending[k])||pending[k]<0)||
       pending.failures>pending.count||pending.estimatedCount>pending.count||
       pending.totalTokens!==pending.inputTokens+pending.outputTokens||(!pending.count&&pending.totalTokens)){
      return [{...item,legacy:true}];
    }
    if(pending.count)models.push(pending);
    return models;
  });
  totals.groupedByModel=true;
}
function ensure(state){
  if(!state.engine.usageTotals){
    const rows=state.engine.usage||[],summary=empty(),models=[];
    for(const row of rows){add(summary,row);addModel(models,row);}
    state.engine.usageTotals={summary,models,groupedByModel:true,source:'retained-records-baseline',since:rows.length?rows.reduce((earliest,row)=>Math.min(earliest,row.at),Infinity):null};
  }else if(state.engine.usageTotals.groupedByModel!==true)splitLegacy(state.engine.usageTotals,state.engine.usage||[]);
  return state.engine.usageTotals;
}
function record(state,raw,now=Date.now()){
  const {at,modelId,model,sourceName,purpose,durationMs,inputTokens,outputTokens,estimated,success}=raw;
  const error=raw.error===toolEchoNotice?toolEchoNotice:displayError(raw.error)||'';
  const row={at,modelId,model,sourceName,purpose,durationMs,inputTokens,outputTokens,estimated,success,error,...details(raw)};
  const totals=ensure(state);add(totals.summary,row);addModel(totals.models,row);totals.since??=row.at;
  state.engine.usage??=[];state.engine.usage.push(row);state.engine.usage=state.engine.usage.filter(x=>x.at>=now-90*86400000).sort((a,b)=>a.at-b.at).slice(-20000);
  // The log viewer exposes 500 calls. Keep only aggregate counts after that
  // window so large books cannot multiply the size of the 20,000-row ledger.
  const older=state.engine.usage.length-501,old=state.engine.usage[older];
  if(old?.worldbook)state.engine.usage[older]={...old,worldbook:{...old.worldbook,selected:[],skipped:[],unmatched:[]}};
}
function recordRound(state,{id,roleId,kind,acceptedAt,modelCompletedAt,deliveredAt}){
  state.engine.roundTimings??=[];
  state.engine.roundTimings.push({id,roleId,kind,acceptedAt,modelCompletedAt,deliveredAt});
  state.engine.roundTimings=state.engine.roundTimings.slice(-100);
}
const errorLabel=/^(?:模型思考耗尽了最大回复长度|网络连接失败|请求超时|模型返回为空|模型返回格式无效|模型配置不完整|模型协议不支持|音频格式不支持|音频超出限制|请求已取消|模型服务请求失败|模型调用失败|模型服务拒绝过大请求)(?:（HTTP [0-9]{3}）)?/;
function safeError(error,secret,purpose){
  if(!error)return '';
  if(error.code==='PROVIDER_TIMEOUT'&&['embedding','rerank'].includes(purpose))return '模型请求超时';
  return require('../providers.cjs').friendlyUpstreamReason(error,secret);
}
function displayError(value){
  if(typeof value!=='string')return null;
  if(require('../providers.cjs').displayUpstreamReason(value))return value;
  if(['检索时间不足，已跳过重排序','记忆检索超时','被新消息打断','请求已主动取消','服务已停止','模型请求超时'].includes(value))return value;
  if(['请求已发出，未收到完整结果。为避免重复计费，未自动重发。','模型只返回了旧对白，请重新发送。','当前模型无法读取这张图片，请换用识图模型或配置图片转述。'].includes(value))return value;
  if(Object.values(require('./context-budget.cjs').reasons).includes(value.replace(/（HTTP (?:400|422)）$/,'')))return value;
  if(value==='模型返回格式无效，请检查服务地址，勿填网页首页'||value==='模型接口或模型名未找到，请检查服务地址中的 /v1 和模型名（HTTP 404）')return value;
  const friendly=/^(?:模型服务被防火墙拦截，请联系服务商|模型服务余额或额度不足，请检查账户|分组密钥无权限，请核对密钥分组与模型|令牌无效或已过期，请重新填写 API Key|模型服务账户已停用，请检查账户状态|模型限流，请稍后重试|分组密钥无权限或服务商拒绝访问，请核对服务配置|模型服务响应超时，请稍后重试|模型服务暂时故障，请稍后重试|模型服务不支持本次请求参数，请检查模型配置)（HTTP [0-9]{3}）$/;
  if(friendly.test(value))return value;
  const base=errorLabel.exec(value)?.[0];
  if(!base)return null;
  const suffix=value.slice(base.length);
  if(!suffix)return base;
  if(base==='模型服务拒绝过大请求（HTTP 413）'&&/^ · 本次 [0-9.]+ (?:KB|MB)$/.test(suffix))return value;
  return base;
}
const phases=new Set(['initial','retry','correction','fallback','continuation','background']);
function worldbookDetails(raw){
  const id=x=>typeof x==='string'&&x.length>0&&x.length<=100;
  const count=x=>Number.isSafeInteger(x)&&x>=0&&x<=10000;
  const tokens=x=>Number.isSafeInteger(x)&&x>=0&&x<=30000;
  if(!raw||!id(raw.roleId)||!tokens(raw.budget)||!tokens(raw.usedTokens)||raw.usedTokens>raw.budget)return null;
  const clean={roleId:raw.roleId,budget:raw.budget,usedTokens:raw.usedTokens,counts:{}};
  for(const key of ['selected','skipped','unmatched']){
    if(!count(raw.counts?.[key])||!Array.isArray(raw[key]))return null;
    clean.counts[key]=raw.counts[key];
    clean[key]=raw[key].slice(0,Math.min(100,raw.counts[key])).filter(x=>id(x?.id)&&id(x.bookId)
      &&Number.isFinite(x.tokens)&&x.tokens>=0&&['constant','keyword','recent','recursive','none'].includes(x.reason))
      .map(({id,bookId,reason,tokens})=>({id,bookId,reason,tokens}));
  }
  return clean;
}
function details(row){
  const fields={};
  for(const key of ['imageWidth','imageHeight'])if(Number.isSafeInteger(row[key])&&row[key]>0)fields[key]=row[key];
  if(row.errorCode==='PROVIDER_THINKING_LIMIT')fields.errorCode=row.errorCode;
  const worldbook=worldbookDetails(row.worldbook);
  if(worldbook)fields.worldbook=worldbook;
  for(const key of ['cacheReadTokens','cacheWriteTokens','reasoningTokens'])if(Number.isSafeInteger(row[key])&&row[key]>=0)fields[key]=row[key];
  if(Number.isSafeInteger(row.replyLimit)&&row.replyLimit>0)fields.replyLimit=row.replyLimit;
  else if(row.replyDefault===true)fields.replyDefault=true;
  for(const key of ['inputEstimated','outputEstimated','usageMissing','continuation'])if(typeof row[key]==='boolean')fields[key]=row[key];
  if(phases.has(row.phase))fields.phase=row.phase;
  return fields;
}
function report(state,{range='all',now=Date.now()}={}){
  if(!['all','1','7','15','30'].includes(range))throw Object.assign(new Error('用量时间范围无效'),{status:400,code:'VALIDATION'});
  const timezone=state.settings.timezone||T.DEFAULT_ZONE,today=T.dayKey(now,timezone),start=range==='all'?'':T.addDays(today,1-Number(range));
  const rows=(state.engine.usage||[]).filter(x=>{const day=T.dayKey(x.at,timezone);return x.at>=now-90*86400000&&day<=today&&(!start||day>=start);});
  const totals=ensure(state),summary=range==='all'?{...totals.summary}:empty(),models=range==='all'?structuredClone(totals.models):[];
  if(range!=='all')for(const row of rows){add(summary,row);addModel(models,row);}
  const trend=Array.from({length:7},(_,i)=>({date:T.addDays(today,i-6),...empty()}));
  for(const row of state.engine.usage||[]){const item=trend.find(x=>x.date===T.dayKey(row.at,timezone));if(item)add(item,row);}
  const sources=state.settings.ai?.sources||[],configured=state.settings.ai?.models||[];
  const calls=rows.filter(row=>!skipped(row));
  const items=rows.slice().sort((a,b)=>b.at-a.at).slice(0,500).map(row=>({...details(row),...(skipped(row)?{skipped:true}:{}),at:row.at,sourceName:row.sourceName||sources.find(x=>x.id===configured.find(m=>m.id===row.modelId)?.sourceId)?.name||'',purpose:row.purpose,model:row.model||'',inputTokens:row.inputTokens||0,outputTokens:row.outputTokens||0,estimated:Boolean(row.estimated),success:Boolean(row.success),durationMs:Number.isFinite(row.durationMs)?row.durationMs:null,error:row.error===toolEchoNotice?toolEchoNotice:row.success?'':displayError(row.error)}));
  const rounds=(state.engine.roundTimings||[]).slice(-100).map(({id,roleId,kind,acceptedAt,modelCompletedAt,deliveredAt})=>({id,roleId,kind,acceptedAt,modelCompletedAt,deliveredAt}));
  return {range,timezone,summary,models:models.sort((a,b)=>b.totalTokens-a.totalTokens),trend,logs:{items,total:calls.length,failedTotal:calls.filter(row=>!row.success).length,truncated:rows.length>500,limit:500},rounds,totalMeta:{source:totals.source,since:totals.since,note:'总用量从现存记录建立累计；此前已清理的记录无法恢复。明细仅保留近90天。'}};
}
module.exports={skipped,details,toolEchoNotice,empty,ensure,record,recordRound,report,safeError,displayError};
