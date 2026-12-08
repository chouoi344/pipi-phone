'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const dns=require('node:dns').promises;
const Module=require('node:module');
const loadModule=Module._load;
Module._load=function(request,...args){
  try{return loadModule.call(this,request,...args);}
  catch(error){
    if(error.message.startsWith('Could not load the "sharp" module using the win32-x64 runtime'))throw Object.assign(new Error("Cannot find module 'sharp'"),{code:'MODULE_NOT_FOUND'});
    throw error;
  }
};
const http=require('node:http');
const Providers=require('../lib/providers.cjs');
const AddressContext=require('../lib/local-provider-address-context.cjs');
const Models=require('../lib/engine/models.cjs');
const previousPrivateOverride=process.env.ALLOW_PRIVATE_PROVIDERS;
delete process.env.ALLOW_PRIVATE_PROVIDERS;
test.after(()=>{
  if(previousPrivateOverride===undefined)delete process.env.ALLOW_PRIVATE_PROVIDERS;
  else process.env.ALLOW_PRIVATE_PROVIDERS=previousPrivateOverride;
});
function addressUrl(address){
  return 'http://'+(address.includes(':')?'['+address+']':address);
}
function assertBlocked(address,localMode=true){
  return assert.rejects(AddressContext.run(localMode,()=>Providers.destination(addressUrl(address),'/models')),{code:'PROVIDER_SSRF'});
}
test('普通服务器继续拒绝 Fake-IP、私网与映射私网地址',async()=>{
  for(const address of ['198.18.0.1','198.19.255.254','10.0.0.1','172.16.0.1','192.168.1.1','fc00::1','::ffff:198.18.0.1','::ffff:10.0.0.1','::ffff:c0a8:101'])await assertBlocked(address,false);
});
test('单机模式放行指定 Fake-IP、局域网模型地址及对应 IPv4-mapped 地址',async()=>{
  for(const address of ['198.18.0.0','198.19.255.255','10.0.0.1','172.16.0.1','172.31.255.254','192.168.1.1','fc00::1','fdff:ffff::1','::ffff:198.18.0.1','::ffff:c612:1','::ffff:10.0.0.1','::ffff:ac10:1','::ffff:c0a8:101']){
    await AddressContext.run(true,async()=>{
      const result=await Providers.destination(addressUrl(address),'/models');
      assert.equal(result.addresses.length,1,address);
    });
  }
});
test('单机模式始终拒绝回环、未指定、链路本地和元数据地址及其映射形式',async()=>{
  for(const address of ['0.0.0.0','0.1.2.3','127.0.0.1','127.255.255.254','::','0:0:0:0:0:0:0:0','::1','169.254.0.1','169.254.169.254','fe80::1','febf::1','fd00:ec2::254','::ffff:0.0.0.0','::ffff:127.0.0.1','::ffff:7f00:2','::ffff:169.254.169.254'])await assertBlocked(address,true);
});
test('单机模式仅放行任务指定的私网范围，其他保留地址继续拒绝',async()=>{
  for(const address of ['100.64.0.1','192.0.2.1','198.51.100.1','203.0.113.1','224.0.0.1','2001:db8::1','2002::1'])await assertBlocked(address,true);
});
test('DNS 结果只要混入一个禁止地址就拒绝，全部允许地址则放行',async t=>{
  let answers=[{address:'198.18.0.1',family:4},{address:'169.254.169.254',family:4}];
  t.mock.method(dns,'lookup',async()=>answers);
  await assert.rejects(AddressContext.run(true,()=>Providers.destination('http://mixed-provider.test','/models')),{code:'PROVIDER_SSRF'});
  answers=[{address:'198.18.0.1',family:4},{address:'192.168.1.5',family:4},{address:'8.8.8.8',family:4}];
  const result=await AddressContext.run(true,()=>Providers.destination('http://mixed-provider.test','/models'));
  assert.equal(result.addresses.length,3);
});
test('本地模式会沿计时器传给后台任务，普通服务器计时器保持关闭',async()=>{
  const scheduled=localMode=>AddressContext.run(localMode,()=>new Promise(resolve=>setTimeout(()=>resolve(AddressContext.isLocalMode()),0)));
  assert.equal(await scheduled(true),true);
  assert.equal(await scheduled(false),false);
});
test('并存应用的异步请求各自读取本地模式，不互相串值',async t=>{
  t.mock.method(dns,'lookup',async()=>[{address:'192.168.1.5',family:4}]);
  const [local,server]=await Promise.allSettled([
    AddressContext.run(true,()=>Providers.destination('http://shared-provider.test','/models')),
    AddressContext.run(false,()=>Providers.destination('http://shared-provider.test','/models'))
  ]);
  assert.equal(local.status,'fulfilled');
  assert.equal(server.status,'rejected');
  assert.equal(server.reason.code,'PROVIDER_SSRF');
});
test('旧服务器环境开关保持原行为，但不会覆盖单机模式的危险地址拦截',async()=>{
  process.env.ALLOW_PRIVATE_PROVIDERS='1';
  await assert.doesNotReject(AddressContext.run(false,()=>Providers.destination('http://192.168.1.5','/models')));
  await assert.doesNotReject(AddressContext.run(false,()=>Providers.destination('http://[::ffff:8.8.8.8]','/models')));
  await assertBlocked('127.0.0.1',true);
  await assertBlocked('::ffff:7f00:1',true);
  await assert.doesNotReject(AddressContext.run(true,()=>Providers.destination('http://192.168.1.5','/models')));
  delete process.env.ALLOW_PRIVATE_PROVIDERS;
});
test('服务商测试、获取服务商模型和模型设置页列表共用地址安全门',async t=>{
  let outboundRequests=0;
  t.mock.method(http,'request',()=>{outboundRequests++;throw new Error('不应建立连接');});
  const legacyState={settings:{providers:{chat:{key:'test-key',baseUrl:'http://127.0.0.1/v1',model:'test-model'}}}};
  await assert.rejects(AddressContext.run(true,()=>Providers.test(legacyState,'chat')),{code:'PROVIDER_SSRF'});
  await assert.rejects(AddressContext.run(true,()=>Providers.models(legacyState,'chat')),{code:'PROVIDER_SSRF'});
  const modernState={settings:{ai:{sources:[]}}};
  await assert.rejects(AddressContext.run(true,()=>Models.list(modernState,{baseUrl:'http://127.0.0.1/v1',key:'test-key',kind:'chat',template:'compatible'})),{code:'PROVIDER_SSRF'});
  assert.equal(outboundRequests,0);
});
