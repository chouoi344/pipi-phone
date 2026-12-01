// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),http=require('node:http');
const Connection=require('../public/connection-state.js');
test('local status probes forward Retry-After without JSON, prefer body values and preserve HTTP reachability',async t=>{
  const at=Date.parse('2026-11-30T10:00:00Z'),requests=[],seen=[];let reply;
  const server=http.createServer((req,res)=>{requests.push({url:req.url,method:req.method});res.writeHead(reply.status,{...(reply.header===undefined?{}:{'Retry-After':reply.header}),'Content-Type':reply.data===undefined?'text/html':'application/json'});res.end(reply.data===undefined?'<html>synthetic proxy</html>':JSON.stringify(reply.data));});
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));t.after(()=>{server.closeAllConnections();return new Promise(resolve=>server.close(resolve));});const origin='http://127.0.0.1:'+server.address().port;
  const connection=Connection.create({fetch:(path,options)=>fetch(origin+path,options),storage:null,now:()=>at,onReachable:result=>seen.push(result)});t.after(()=>connection.stop());
  for(const sample of [{status:429,header:'7',expected:7},{status:429,header:'19',data:{retryAfter:3},expected:3},{status:429,header:'19',data:{retryAfter:0},expected:0},{status:429,header:'19',data:{retryAfter:'4'},expected:4},{status:429,header:'Mon, 30 Nov 2026 10:00:09 GMT',expected:9},{status:429,header:'invalid-private-header',expected:undefined},{status:200,data:{authenticated:true,appSessionScope:'synthetic'},expected:undefined}]){
    reply=sample;const result=await connection.probe('retry');assert.equal(result.reachable,true);assert.equal(result.status,sample.status);assert.equal(result.retryAfter,sample.expected);assert.equal(seen.at(-1).retryAfter,sample.expected);assert.equal(connection.getState().state,'online');
  }
  assert.equal(requests.length,7);assert.ok(requests.every(request=>request.url==='/api/status'&&request.method==='GET'));assert.doesNotMatch(JSON.stringify(connection.diagnostics()),/synthetic proxy|invalid-private-header|appSessionScope/);
});
