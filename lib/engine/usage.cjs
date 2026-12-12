// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
const T=require('./time.cjs');
const toolEchoNotice='模型把工具调用写成了文字，请确认模型或中转服务支持工具调用。';
const empty=()=>({count:0,inputTokens:0,outputTokens:0,totalTokens:0,failures:0,estimatedCount:0});
function add(total,row){total.count++;total.inputTokens+=row.inputTokens||0;total.outputTokens+=row.outputTokens||0;total.totalTokens=total.inputTokens+total.outputTokens;if(!row.success)total.failures++;if(row.estimated)total.estimatedCount++;}
function addModel(models,row){const key=row.modelId||row.model||'';let item=models.find(x=>x.modelId===key);if(!item){item={modelId:key,model:row.model||'',...empty()};models.push(item);}add(item,row);}
function ensure(state){
  if(!state.engine.usageTotals){
    const rows=state.engine.usage||[],summary=empty(),models=[];
    for(const row of rows){add(summary,row);addModel(models,row);}
    state.engine.usageTotals={summary,models,source:'retained-records-baseline',since:rows.length?rows.reduce((earliest,row)=>Math.min(earliest,row.at),Infinity):null};
  }
  return state.engine.usageTotals;
}
function record(state,row,now=Date.now()){
  const totals=ensure(state);add(totals.summary,row);addModel(totals.models,row);totals.since??=row.at;
  state.engine.usage??=[];state.engine.usage.push(row);state.engine.usage=state.engine.usage.filter(x=>x.at>=now-90*86400000).sort((a,b)=>a.at-b.at).slice(-20000);
}
function recordRound(state,{id,roleId,kind,acceptedAt,modelCompletedAt,deliveredAt}){
  state.engine.roundTimings??=[];
  state.engine.roundTimings.push({id,roleId,kind,acceptedAt,modelCompletedAt,deliveredAt});
  state.engine.roundTimings=state.engine.roundTimings.slice(-100);
}
const errorLabel=/^(?:网络连接失败|请求超时|模型返回为空|模型返回格式无效|模型配置不完整|模型协议不支持|音频格式不支持|音频超出限制|请求已取消|模型服务请求失败|模型调用失败|模型服务拒绝过大请求)(?:（HTTP [0-9]{3}）)?/;
function safeError(error,secret){
  if(!error)return '';
  return require('../providers.cjs').friendlyUpstreamReason(error,secret);
}
function displayError(value){
  if(typeof value!=='string')return null;
  if(['请求已发出，未收到完整结果。为避免重复计费，未自动重发。','模型只返回了旧对白，请重新发送。','当前模型无法读取这张图片，请换用识图模型或配置图片转述。'].includes(value))return value;
  if(Object.values(require('./context-budget.cjs').reasons).includes(value))return value;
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
function details(row){
  const fields={};
  for(const key of ['cacheReadTokens','cacheWriteTokens'])if(Number.isSafeInteger(row[key])&&row[key]>=0)fields[key]=row[key];
  for(const key of ['inputEstimated','outputEstimated','usageMissing','continuation'])if(typeof row[key]==='boolean')fields[key]=row[key];
  if(phases.has(row.phase))fields.phase=row.phase;
  return fields;
}
function report(state,{range='all',now=Date.now()}={}){
  if(!['all','1','7','15','30'].includes(range))throw Object.assign(new Error('用量时间范围无效'),{status:400,code:'VALIDATION'});
  const timezone=state.settings.timezone||'UTC',today=T.dayKey(now,timezone),start=range==='all'?'':T.addDays(today,1-Number(range));
  const rows=(state.engine.usage||[]).filter(x=>{const day=T.dayKey(x.at,timezone);return x.at>=now-90*86400000&&day<=today&&(!start||day>=start);});
  const totals=ensure(state),summary=range==='all'?{...totals.summary}:empty(),models=range==='all'?structuredClone(totals.models):[];
  if(range!=='all')for(const row of rows){add(summary,row);addModel(models,row);}
  const trend=Array.from({length:7},(_,i)=>({date:T.addDays(today,i-6),...empty()}));
  for(const row of state.engine.usage||[]){const item=trend.find(x=>x.date===T.dayKey(row.at,timezone));if(item)add(item,row);}
  const sources=state.settings.ai?.sources||[],configured=state.settings.ai?.models||[];
  const items=rows.slice().sort((a,b)=>b.at-a.at).slice(0,500).map(row=>({...details(row),at:row.at,sourceName:row.sourceName||sources.find(x=>x.id===configured.find(m=>m.id===row.modelId)?.sourceId)?.name||'',purpose:row.purpose,model:row.model||'',inputTokens:row.inputTokens||0,outputTokens:row.outputTokens||0,estimated:Boolean(row.estimated),success:Boolean(row.success),durationMs:Number.isFinite(row.durationMs)?row.durationMs:null,error:row.error===toolEchoNotice?toolEchoNotice:row.success?'':displayError(row.error)}));
  const rounds=(state.engine.roundTimings||[]).slice(-100).map(({id,roleId,kind,acceptedAt,modelCompletedAt,deliveredAt})=>({id,roleId,kind,acceptedAt,modelCompletedAt,deliveredAt}));
  return {range,timezone,summary,models:models.sort((a,b)=>b.totalTokens-a.totalTokens),trend,logs:{items,total:rows.length,failedTotal:rows.filter(row=>!row.success).length,truncated:rows.length>500,limit:500},rounds,totalMeta:{source:totals.source,since:totals.since,note:'总用量从现存记录建立累计；此前已清理的记录无法恢复。明细仅保留近90天。'}};
}
module.exports={details,toolEchoNotice,empty,ensure,record,recordRound,report,safeError,displayError};
