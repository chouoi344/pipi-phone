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
  scope.deps=new Proxy({},{
    get(_target,key){return vm.runInContext(String(key),scope);},
    set(_target,key,value){
      scope.__appDependency=value;
      try{vm.runInContext(String(key)+'=__appDependency',scope);}
      finally{delete scope.__appDependency;}
      return true;
    }
  });
  return scope;
}
module.exports={appSource,appFunction,linkAppDependencies};
