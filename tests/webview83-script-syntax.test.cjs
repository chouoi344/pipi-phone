// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs/promises'),path=require('node:path'),vm=require('node:vm');
const {compile}=require('../lib/android-assets.cjs');

// Node >=24, already required by this project, ships Acorn for its own REPL.
// Use that existing parser only in tests: no production dependency or regex
// approximation of JavaScript. Fail clearly if a future Node removes it.
const parserSource=process.binding('natives')['internal/deps/acorn/acorn/dist/acorn'];
assert.equal(typeof parserSource,'string','This syntax gate needs the Acorn parser bundled with the supported Node runtime');
const exportsObject={},context={exports:exportsObject,module:{exports:exportsObject}};
vm.runInNewContext(parserSource,context,{filename:'node:bundled-acorn'});
const parse=(code,filename)=>{
  try{return context.module.exports.parse(code,{ecmaVersion:2020,sourceType:'script'});}
  catch(error){throw new SyntaxError(filename+':'+error.loc.line+':'+(error.loc.column+1)+' '+error.message);}
};
const inline=(html,filename)=>[...html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script\s*>/gi)]
  .filter(([,attributes])=>!/(?:^|\s)src\s*=/.test(attributes)&&!/(?:^|\s)type\s*=\s*["'](?:application\/(?:ld\+)?json|importmap)["']/i.test(attributes))
  .map((match,index)=>({name:filename+' inline '+(index+1),code:match[2]}));

test('the WebView 83 syntax gate accepts ES2020 and rejects logical assignment even inside unused functions',()=>{
  parse('const item={value:1}; const n=item?.value??0; async function f(){return await Promise.resolve(n);}','supported');
  parse('const text="??="; /* a ||= b */ const expression=/&&=/;','strings and comments are not operators');
  for(const operator of ['??=','||=','&&='])assert.throws(()=>parse('function notCalled(){let value;value'+operator+'1;}','unsupported'),/unsupported:1:/);
});

test('every shipped source script and compiled HTML/bootstrap/bundle parses with the WebView 83 grammar',async()=>{
  const directory=path.resolve(__dirname,'../public'),entries=await fs.readdir(directory,{recursive:true,withFileTypes:true}),scripts=[];
  for(const entry of entries){
    if(!entry.isFile()||!/[.](?:js|html)$/i.test(entry.name))continue;
    const filename=path.join(entry.parentPath,entry.name),name=path.relative(directory,filename).replaceAll('\\','/'),code=await fs.readFile(filename,'utf8');
    scripts.push(...(name.endsWith('.js')?[{name:'source /'+name,code}]:inline(code,'source /'+name)));
  }
  const webDirectory=path.resolve(__dirname,'../src/web'),webEntries=await fs.readdir(webDirectory,{recursive:true,withFileTypes:true});
  for(const entry of webEntries){
    if(!entry.isFile())continue;
    const filename=path.join(entry.parentPath,entry.name),name=path.relative(webDirectory,filename).replaceAll('\\','/');
    if(!/^(?:core|app)\/[\w-]+\.js$/.test(name))continue;
    const code=await fs.readFile(filename,'utf8');
    scripts.push({name:'source /'+name,code});
    assert.doesNotMatch(code,/\.findLast\s*\(/,name+' avoids the findLast runtime API');
    assert.doesNotMatch(code,/\binset\s*:/,name+' avoids unsupported inline inset shorthand');
  }
  const built=await compile(undefined,{dev:false});
  for(const [name,item]of built.packaged){
    if(name.endsWith('.js'))scripts.push({name:'compiled '+name,code:item.bytes.toString()});
    if(name.endsWith('.html'))scripts.push(...inline(item.bytes.toString(),'compiled '+name));
  }
  assert.ok(scripts.some(item=>item.name==='source /local-cache.js'));
  assert.ok(scripts.some(item=>item.name.startsWith('compiled /index.html inline')));
  assert.ok(scripts.some(item=>item.name==='compiled /dist/app.bundle.js'));
  for(const script of scripts)parse(script.code,script.name);
  const app=parse(built.packaged.get('/dist/app.bundle.js').bytes.toString(),'classic application entry');
  assert.equal(app.body.length,1);
  assert.equal(app.body[0].type,'ExpressionStatement');
  assert.equal(app.body[0].expression.type,'CallExpression');
  assert.ok(['ArrowFunctionExpression','FunctionExpression'].includes(app.body[0].expression.callee.type),'the entry is a self-running classic IIFE');
  function visit(node){
    if(!node||typeof node!=='object')return;
    assert.notEqual(node.type,'ImportExpression','dynamic import is blocked by the Android nonce-only script policy');
    assert.ok(!(node.type==='CallExpression'&&node.callee.type==='Identifier'&&node.callee.name==='require'),'browser IIFE must not depend on the Node CommonJS loader');
    for(const value of Object.values(node))if(Array.isArray(value))value.forEach(visit);else if(value&&typeof value==='object')visit(value);
  }
  visit(app);
  console.log('PASS WebView 83 / ES2020 source and compiled scripts: '+scripts.length);
});

test('the chat renderer avoids the findLast runtime API and unsupported inline inset shorthand',async()=>{
  const root=path.resolve(__dirname,'../public');
  assert.doesNotMatch(await fs.readFile(path.join(root,'waterdrop-chat.js'),'utf8'),/\.findLast\s*\(/);
  assert.doesNotMatch(await fs.readFile(path.join(root,'app.js'),'utf8'),/\binset\s*:/);
});
