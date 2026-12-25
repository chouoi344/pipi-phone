'use strict';
const M=require('../lib/engine/models.cjs'),P=require('../lib/providers.cjs'),C=require('../lib/engine/model-catalog.cjs');
function fixture(t,respond){
  const requests=[],usage=[],s={settings:{ai:{sources:[{id:'src',name:'本地模拟',baseUrl:'https://mock.invalid',key:'fake'}],models:[{id:'main',sourceId:'src',model:'fake',kind:'chat',capabilities:['text','tool_use'],maxContextTokens:128000,extraBody:{}}],assign:{chat:'main',chatFallbacks:[]}}}};
  t.mock.method(C,'resolveCapacity',async c=>({value:c.maxContextTokens||128000}));t.mock.method(require('node:timers/promises'),'setTimeout',async()=>{});
  t.mock.method(P,'request',async(c,url,{body})=>{requests.push(structuredClone(body));return {choices:[await respond(body,requests.length,c)]};});
  const call=(options={})=>M.call(s,{messages:[{role:'user',content:'你好'}],onUsage:r=>usage.push(r),...options});return {s,requests,usage,call};
}
// Exercise the SSE decoder explicitly now that ordinary private replies use JSON.
const streamingModelApi={...M,call:(state,options)=>M.call(state,{...options,stream:true})};
module.exports={fixture,streamingModelApi};
