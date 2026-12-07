// SPDX-License-Identifier: MIT
'use strict';
const {AsyncLocalStorage}=require('node:async_hooks');
const context=new AsyncLocalStorage(),hidden='[已脱敏]';
const protectedKey=/password|passwd|api.?key|secret|token|cookie|authorization|csrf|credential|private.?key|access.?key.?id|signature|密码|密钥|令牌|^key$/i;
const protectedText=/(?:password|passwd|api[\s_-]?key|secret|token|cookie|authorization|csrf|credential|private[\s_-]?key|access[\s_-]?key[\s_-]?id|signature|密码|密钥|令牌)["']?\s*[:=：]|\b(?:Bearer|Basic)\s+\S|:\/\/[^\s/@:]+:[^\s/@]+@|\b(?:[0-9a-f]{48}|[0-9a-f]{64})\b|\b(?:sk-|sk_(?:live|test)_|rk_(?:live|test)_|xox[baprs]-|gh[pousr]_|github_pat_|glpat-|hf_|npm_|pypi-)[A-Za-z0-9_-]{8,}|\b(?:AKIA|ASIA|AIza|ya29\.)[A-Za-z0-9_-]{12,}|-----BEGIN [\w ]*PRIVATE KEY-----|\beyJ[\w-]+\.[\w-]+\.[\w-]+/i;
const history=new Array(200);let cursor=0,count=0;
function clean(value,depth=0){
  if(value==null||typeof value==='number'||typeof value==='boolean')return value;
  if(typeof value!=='object'){
    const s=String(value);
    return protectedText.test(s)?hidden:s.slice(0,1600);
  }
  if(depth>=4)return '[截断]';
  if(value instanceof Error)return {message:clean(value.message),stack:clean(value.stack)};
  if(Array.isArray(value))return value.slice(0,10).map(item=>clean(item,depth+1));
  const result=Object.create(null);
  for(const key of Object.keys(value).slice(0,16))result[clean(key)]=protectedKey.test(key)?hidden:clean(value[key],depth+1);
  return result;
}
function forModule(module){
  function emit(level,msg,...details){
    const record={time:new Date().toISOString(),level,module,requestId:context.getStore(),message:clean(msg)};
    if(details.length)record.fields=clean(details.length===1?details[0]:details);
    let line=JSON.stringify(record);
    if(Buffer.byteLength(line)>8192){record.fields='[截断]';line=JSON.stringify(record);}
    if(level==='error'||level==='warn'){history[cursor]=line;cursor=(cursor+1)%history.length;count=Math.min(count+1,history.length);}
    console[level](line);
  }
  return {info:(...args)=>emit('info',...args),warn:(...args)=>emit('warn',...args),error:(...args)=>emit('error',...args)};
}
function recent(){
  return Array.from({length:count},(_,i)=>JSON.parse(history[(cursor-count+i+history.length)%history.length]));
}
module.exports={forModule,recent,withRequest:(id,fn)=>context.run(id,fn)};
