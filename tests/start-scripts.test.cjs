'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path'),{spawn}=require('node:child_process');
const windows=process.platform==='win32',script=windows?'start.cmd':'start.sh';
async function run(t,mode){
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'pipi-start-wrapper-'));t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
  fs.copyFileSync(path.join(__dirname,'..',script),path.join(dir,script));fs.mkdirSync(path.join(dir,'node_modules/sharp'),{recursive:true});
  fs.writeFileSync(path.join(dir,'package.json'),JSON.stringify({dependencies:{sharp:'synthetic-only'},devDependencies:{esbuild:'synthetic-only'}}));fs.writeFileSync(path.join(dir,'node_modules/sharp/package.json'),JSON.stringify({version:'synthetic-only',main:'index.js'}));fs.writeFileSync(path.join(dir,'node_modules/sharp/index.js'),'module.exports={};');
  fs.mkdirSync(path.join(dir,'node_modules/esbuild'));fs.writeFileSync(path.join(dir,'node_modules/esbuild/package.json'),JSON.stringify({version:'synthetic-only'}));
  fs.writeFileSync(path.join(dir,'server.cjs'),`const fs=require('node:fs');const n=Number(fs.existsSync('attempts')?fs.readFileSync('attempts','utf8'):0)+1;fs.writeFileSync('attempts',String(n));process.exit(${mode==='crash'?'n===1?7:0':mode==='interrupt'?'130':'0'});`);
  const begin=performance.now(),output=[];const child=spawn(windows?(process.env.ComSpec||'cmd.exe'):'/bin/sh',windows?['/d','/c',path.join(dir,script)]:[script],{cwd:dir,windowsHide:true,env:{...process.env,PATH:path.dirname(process.execPath)+path.delimiter+process.env.PATH},stdio:['ignore','pipe','pipe']});
  child.stdout.on('data',v=>output.push(v));child.stderr.on('data',v=>output.push(v));const result=await new Promise((resolve,reject)=>{const timer=setTimeout(()=>{child.kill();reject(Error('startup wrapper did not terminate'));},12000);child.on('error',e=>{clearTimeout(timer);reject(e);});child.on('exit',(code,signal)=>{clearTimeout(timer);resolve({code,signal});});});
  return {...result,attempts:Number(fs.readFileSync(path.join(dir,'attempts'),'utf8')),elapsedMs:performance.now()-begin,output:Buffer.concat(output).toString(),script};
}
test('native startup wrapper restarts one crash after its two-second pause',async t=>{const value=await run(t,'crash');assert.equal(value.code,0);assert.equal(value.attempts,2);assert.ok(value.elapsedMs>=1900,JSON.stringify(value));assert.match(value.output,/restarting in 2 seconds/);console.log('Executed '+value.script+' crash/restart on '+process.platform);});
test('native startup wrapper leaves an ordinary shutdown stopped',async t=>{const value=await run(t,'normal');assert.equal(value.code,0);assert.equal(value.attempts,1);assert.doesNotMatch(value.output,/restarting/);});
test('native startup wrapper does not turn an intentional interrupt into a restart loop',async t=>{const value=await run(t,'interrupt');assert.equal(value.code,0);assert.equal(value.attempts,1);assert.doesNotMatch(value.output,/restarting/);});
