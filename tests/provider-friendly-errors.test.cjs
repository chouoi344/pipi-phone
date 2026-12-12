// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),http=require('node:http');
const Providers=require('../lib/providers.cjs'),Usage=require('../lib/engine/usage.cjs');

test('real HTTP 404 and webpage JSON failures explain the next configuration step and stay safe in logs',async t=>{
  const previous=process.env.ALLOW_PRIVATE_PROVIDERS;process.env.ALLOW_PRIVATE_PROVIDERS='1';
  const server=http.createServer((req,res)=>{
    if(req.url==='/not-found'){res.writeHead(404,{'Content-Type':'application/json'});res.end(JSON.stringify({error:{message:'private upstream detail sk-secret-fixture'}}));}
    else{res.writeHead(200,{'Content-Type':'text/html'});res.end('<html>private upstream page sk-secret-fixture</html>');}
  });
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  t.after(async()=>{server.closeAllConnections();await new Promise(resolve=>server.close(resolve));if(previous===undefined)delete process.env.ALLOW_PRIVATE_PROVIDERS;else process.env.ALLOW_PRIVATE_PROVIDERS=previous;});
  const c={baseUrl:'http://127.0.0.1:'+server.address().port,key:'sk-secret-fixture',timeoutSeconds:2};
  for(const [route,code,expected]of [['/not-found','PROVIDER_ERROR',/HTTP 404.*$/],['/webpage','PROVIDER_RESPONSE',/勿填网页首页/]]){
    const error=await Providers.request(c,route).then(()=>assert.fail('invalid upstream response accepted'),error=>error);
    assert.equal(error.code,code);assert.match(error.message,expected);
    const visible=Usage.safeError(error,c.key);assert.equal(Usage.displayError(visible),visible);
    assert.doesNotMatch(visible,/private|sk-secret-fixture|<html>/);
    if(route==='/not-found'){assert.match(visible,/\/v1/);assert.match(visible,/模型名/);}
    else{assert.equal(error.invalidJson,true);assert.match(visible,/服务地址/);}
  }
  assert.equal(Usage.safeError({code:'PROVIDER_RESPONSE'}),'模型返回格式无效','structured model output failures keep their established diagnosis');
  assert.equal(Usage.displayError('模型返回格式无效，请检查服务地址，勿填网页首页 sk-secret-fixture'),'模型返回格式无效','arbitrary suffix is stripped by the established safe base label');
});
