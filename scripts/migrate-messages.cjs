// SPDX-License-Identifier: MIT
'use strict';
// One-time bulk migration owns its SQLite allocations; exiting releases them before the server starts.
const {DatabaseSync}=require('node:sqlite'),path=require('node:path'),fs=require('node:fs');
const {create,VERSION}=require('../lib/message-store.cjs');
// Offline downgrade uses the latest committed messages, including writes made after the upgrade.
function migrate(directory,mode){
  if(!directory||mode!==undefined&&mode!=='--for-old-server')throw Error('用法：先停服务，再执行 node scripts/migrate-messages.cjs <资料目录> [--for-old-server]');
  const filename=path.join(directory,'pipi.sqlite');
  if(!fs.statSync(filename).isFile())throw Error('请选择已有的小手机数据库');
  const db=new DatabaseSync(filename);
  try{
    db.exec('PRAGMA journal_mode=WAL; PRAGMA synchronous=NORMAL; PRAGMA temp_store=MEMORY; PRAGMA cache_size=-16384; PRAGMA busy_timeout=5000;');
    if(mode==='--for-old-server'){
      db.exec('BEGIN IMMEDIATE');
      try{
        const version=db.prepare("SELECT value FROM meta WHERE key='messagesStorageVersion'").get()?.value;
        if(version&&version!==VERSION)throw Error('此程序不能转换该消息存储版本');
        if(version===VERSION){
          db.exec(`UPDATE app SET json=json_set(json,'$.messages',json((
            SELECT json_group_array(json(message)) FROM (SELECT json AS message FROM messages ORDER BY seq)
          ))) WHERE id=1;
          DELETE FROM meta WHERE key='messagesStorageVersion';`);
        }
        db.exec('COMMIT');
        return {legacy:true};
      }catch(error){db.exec('ROLLBACK');throw error;}
    }else{
      let milliseconds=0;const migrated=create({db}).migrate(ms=>{milliseconds=ms;});
      return {migrated,milliseconds};
    }
  }finally{db.close();}
}
if(require.main===module)process.stdout.write(JSON.stringify(migrate(process.argv[2],process.argv[3])));
module.exports={migrate};
