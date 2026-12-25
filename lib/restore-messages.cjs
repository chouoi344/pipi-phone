// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
const {DatabaseSync}=require('node:sqlite');
const path=require('node:path');
const {checkAbort}=require('../public/network-request.js');

// A disposable index in the private restore directory. Never attach this
// database to the live one. Only validated rows enter the final transaction.
const source=Symbol.for('pipi.restoreMessages'),staged=Symbol.for('pipi.stagedMessages');
function create(directory,{checkSpace,signal,prepare}){
  const db=new DatabaseSync(path.join(directory,'restore-messages.sqlite'));
  try{
    db.exec(`PRAGMA journal_mode=OFF; PRAGMA cache_size=-4096; PRAGMA temp_store=FILE;
      CREATE TABLE history(id TEXT UNIQUE NOT NULL,json TEXT NOT NULL,quote TEXT,media INTEGER,payment INTEGER);
      CREATE INDEX history_media ON history(media) WHERE media=1;
      BEGIN`);
    const add=db.prepare('INSERT INTO history VALUES(?,?,?,?,?) ON CONFLICT(id) DO NOTHING');
    const find=db.prepare('SELECT rowid,json FROM history WHERE id=?');
    const exists=db.prepare('SELECT 1 FROM history WHERE id=?');
    const update=db.prepare('UPDATE history SET json=?,media=?,quote=NULL WHERE rowid=?');
    const withMedia=json=>/\/api\/media\/|data:(?:image|audio)\/|"quote":/i.test(json)?1:0;
    let bytes=0,count=0;
    function save(rowid,message,old){
      const json=JSON.stringify(message);
      if(json!==old){
        if(old)bytes+=Buffer.byteLength(json)-Buffer.byteLength(old);
        update.run(json,withMedia(json),rowid);
      }
    }
    // Finish each read before updating the same table. Keyset pagination
    // also avoids holding a JS array of all quote sources or attachments.
    function* selected(condition){
      const next=db.prepare('SELECT rowid,json,quote FROM history WHERE rowid>? AND '+condition+' ORDER BY rowid LIMIT 64');
      let after=0;
      for(;;){
        const batch=[];
        let size=0;
        for(const row of next.iterate(after)){
          batch.push(row);size+=row.json.length+(row.quote?.length||0);
          if(size>=512*1024)break;
        }
        checkAbort(signal);
        if(!batch.length)return;
        for(const row of batch){after=row.rowid;yield row;}
      }
    }
    return {
      prepare,
      has:id=>Boolean(exists.get(id)),
      get(id){if(typeof id!=='string')return;const row=find.get(id);return row&&JSON.parse(row.json);},
      position(id){if(typeof id==='string')return find.get(id)?.rowid;},
      get bytes(){return bytes;},
      add(message,quote){
        const json=JSON.stringify(message);
        bytes+=Buffer.byteLength(json);
        if((count++%1024)===0){checkAbort(signal);checkSpace(0);}
        if(!add.run(message.id,json,quote===undefined?null:JSON.stringify(quote),withMedia(json),message.meta?.transactionId?1:0).changes)
          throw Object.assign(new Error('备份中记录标识缺失或重复'),{status:400,code:'INVALID'});
      },
      *quotes(){
        for(const row of selected('quote IS NOT NULL')){
          const message=JSON.parse(row.json);
          yield [message,JSON.parse(row.quote)];
          save(row.rowid,message,row.json);
        }
      },
      *payments(){for(const row of selected('payment=1'))yield JSON.parse(row.json);},
      editMedia(fn){
        for(const row of selected('media=1')){
          const message=JSON.parse(row.json);
          fn(message);save(row.rowid,message,row.json);
        }
      },
      *rows(){
        let n=0;
        for(const {json} of db.prepare('SELECT json FROM history ORDER BY rowid').iterate()){
          if(!(n++%1024)){checkAbort(signal);checkSpace(0);}
          yield JSON.parse(json);
        }
      },
      close:()=>db.close()
    };
  }catch(error){db.close();throw error;}
}
module.exports={create,source,staged};
