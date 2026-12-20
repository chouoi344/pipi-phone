// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const sources=new Map();
function appSource(name='app'){
  if(!sources.has(name))sources.set(name,fs.readFileSync(path.join(__dirname,'../..',name==='app'?'public/app.js':'src/web/app/'+name+'.js'),'utf8'));
  return sources.get(name);
}
function appFunction(name,...modules){
  for(const source of modules.map(appSource)){
    const match=new RegExp('^  (?:async )?function '+name+'\\(','m').exec(source);
    if(!match)continue;
    const lineEnd=source.indexOf('\n',match.index),line=source.slice(match.index,lineEnd).trimEnd();
    if(line.endsWith('}'))return line+'\n';
    const end=source.indexOf('\n  }',match.index);
    assert.ok(end>match.index,name+' boundary');
    return source.slice(match.index,end+4)+'\n';
  }
  assert.fail(name+' exists in '+modules.join(', '));
}
// Function slices keep the production dependency accesses. Link them to the
// mutable variables supplied by each pre-existing isolated UI fixture.
function linkAppDependencies(scope){
  scope.phonePaired??=false;
  scope.deps=new Proxy({},{
    get(_target,key){
      // Optional hooks on the real dependencies object read as undefined when absent.
      if(key==='needsChatModel'||key==='explainMissingModel')return vm.runInContext('typeof '+key+'==="undefined"?undefined:'+key,scope);
      return vm.runInContext(String(key),scope);
    },
    set(_target,key,value){
      scope.__appDependency=value;
      try{vm.runInContext(String(key)+'=__appDependency',scope);}
      finally{delete scope.__appDependency;}
      return true;
    }
  });
  return scope;
}
function installOutboxFixture(scope,rows=new Map()){
  scope.connection??={};
  scope.connection.getState??=()=>({recentSuccess:false});
  scope.sessionScope||='a'.repeat(64);
  scope.sessionConfirmed=true;scope.localMode='online';scope.chatEpoch='i'+'a'.repeat(24);
  scope.lastStatus={appearance:{installationId:'test'},appSessionScope:scope.sessionScope};
  scope.crypto||=require('node:crypto').webcrypto;
  scope.chatImageSequence??=1;scope.isLocalMode=()=>false;
  scope.window.PipiLocalCache={async outbox(_scope,{op,id,row,previous,stamp}){
    if(op==='list')return [...rows.values()];
    if(op==='remove')return rows.delete(id);
    if(op==='put'){
      if((rows.get(previous||id)?.stamp||'')!==(stamp||''))return false;
      if(previous)rows.delete(previous);
      rows.set(id,row);return true;
    }
  }};
  const api=scope.api;
  scope.api=(url,...args)=>url==='/api/chat/receipts'?Promise.resolve({receipts:[]}):api(url,...args);
  return rows;
}
function installChatFixture(scope){
  scope.URL=URL;
  vm.runInContext(fs.readFileSync(require.resolve('../../public/chat-readiness.js'),'utf8'),scope);
  scope.state={messages:[],settings:{ai:{
    assign:{chat:'sample-model'},sources:[{id:'site',baseUrl:'https://test.invalid',keySet:true}],
    models:[{id:'sample-model',sourceId:'site',model:'fixture',kind:'chat',capabilities:['text']}]
  }}};
}
module.exports={installOutboxFixture,appSource,appFunction,linkAppDependencies,installChatFixture};
