// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
const scrypt=require('node:util').promisify(crypto.scrypt);

async function deriveHash(password,salt){
  return (await scrypt(password,salt,64,{N:16384,r:8,p:1,maxmem:64*1024*1024})).toString('hex');
}

// Old resets removed the password before asking the owner to finish in the browser.
// Keep those accounts closed to public registration, even across multiple restarts.
function migrate({dataDir,getMeta,setMeta,db,transaction}){
  const obsolete=getMeta('setupToken');
  if(obsolete!==undefined||getMeta('passwordResetPending')||getMeta('resetPasswordConsumed')||
      (getMeta('password')&&!getMeta('accountInitialized'))){
    transaction(()=>{
      // Old successful registrations and paired phones wrote an empty marker.
      if(getMeta('password')||getMeta('passwordResetPending')==='1'||obsolete===''){
        setMeta('accountInitialized','1');
        if(!getMeta('password'))db.exec('DELETE FROM sessions');
      }
      db.exec("DELETE FROM meta WHERE key IN ('setupToken','passwordResetPending','resetPasswordConsumed')");
    });
  }
  const file=path.join(dataDir,'setup-token.txt');
  try{
    const stat=fs.lstatSync(file,{throwIfNoEntry:false});
    if(stat?.isFile()&&stat.size<=128){
      const value=fs.readFileSync(file,'utf8').trim();
      if(value===obsolete||/^[a-f0-9]{48}$/.test(value))fs.unlinkSync(file);
    }
  }catch(error){
    if(error.code!=='ENOENT')require('./log.cjs').forModule('account').warn('未能清理旧的安装文件，已停用。');
  }
}

// Server console only. Never publish a password-less account or put a password in argv.
async function reset(db,password,confirm){
  if(typeof password!=='string'||password.length<8||password.length>256)throw Error('新密码需要 8 至 256 个字符');
  if(password!==confirm)throw Error('两次输入的新密码不一致');
  const read=db.prepare('SELECT value FROM meta WHERE key=?');
  const previous=read.get('password')?.value;
  if(!previous&&!read.get('accountInitialized')?.value)throw Error('请先在网页完成首次设置');
  if(read.get('phoneProfile')?.value)throw Error('请在对应的服务器上修改密码');
  const salt=crypto.randomBytes(24).toString('hex'),hash=await deriveHash(password,salt);
  db.exec('BEGIN IMMEDIATE');
  try{
    if(read.get('password')?.value!==previous)throw Error('账号已变化，请重试');
    db.prepare("INSERT OR REPLACE INTO meta(key,value) VALUES('password',?)").run(JSON.stringify({salt,hash}));
    db.exec("INSERT OR REPLACE INTO meta(key,value) VALUES('accountInitialized','1'); DELETE FROM sessions; COMMIT");
  }catch(error){
    if(db.isTransaction)db.exec('ROLLBACK');
    throw error;
  }
}

async function main(){
  const {stdin,stdout}=process;
  if(!stdin.isTTY||!stdout.isTTY)throw Error('请在服务器交互式终端中执行');
  const file=path.join(process.env.DATA_DIR||path.join(__dirname,'..','data'),'pipi.sqlite');
  if(!fs.statSync(file,{throwIfNoEntry:false})?.isFile())throw Error('未找到原数据库，请检查 DATA_DIR');
  const {Writable}=require('node:stream');
  const rl=require('node:readline/promises').createInterface({
    input:stdin,terminal:true,historySize:0,output:new Writable({write(_chunk,_encoding,done){done();}})
  });
  const cancel=new AbortController();
  rl.once('SIGINT',()=>cancel.abort());
  rl.once('close',()=>cancel.abort());
  const ask=prompt=>{stdout.write(prompt);return rl.question('',{signal:cancel.signal});};
  let password,confirm;
  try{
    password=await ask('新访问密码（输入不显示）：');
    confirm=await ask('\n再次输入新密码：');
  }finally{rl.close();stdout.write('\n');}
  const db=new (require('node:sqlite').DatabaseSync)(file,{timeout:5000});
  try{await reset(db,password,confirm);}finally{db.close();}
  stdout.write('密码已重设，旧登录已失效。请用新密码登录。\n');
}
if(require.main===module)main().catch(error=>{
  console.error(error.name==='AbortError'?'已取消':error.message);
  process.exitCode=1;
});
module.exports={deriveHash,migrate,reset};
