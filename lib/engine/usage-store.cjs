// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
// The app row owns cumulative and daily counters. The event index and log
// live in the same SQLite file and are written by the same transaction.
// Do not copy the index or the log into every chat snapshot.
const Usage=require('./usage.cjs');
function create(db){
  db.exec('CREATE TABLE IF NOT EXISTS usage_seen(id TEXT PRIMARY KEY) WITHOUT ROWID;'+
    'CREATE TABLE IF NOT EXISTS usage_log(seq INTEGER PRIMARY KEY,at INTEGER NOT NULL,day TEXT NOT NULL,called INTEGER NOT NULL,failed INTEGER NOT NULL,json TEXT NOT NULL);'+
    'CREATE INDEX IF NOT EXISTS usage_recent ON usage_log(at DESC,seq DESC);'+
    'CREATE INDEX IF NOT EXISTS usage_counts ON usage_log(day,at,called,failed)');
  const claim=db.prepare('INSERT OR IGNORE INTO usage_seen VALUES(?)');
  const append=db.prepare('INSERT INTO usage_log(at,day,called,failed,json) VALUES(?,?,?,?,?)');
  const expire=db.prepare('DELETE FROM usage_log WHERE at<?');
  // A quiet installation can be reopened months later without recording
  // another call. Expire only details, never the idempotency index.
  const cutoff=()=>Date.now()-90*86400000;
  expire.run(cutoff());
  const count=db.prepare('SELECT count(*) n FROM usage_log');
  const trim=db.prepare('DELETE FROM usage_log WHERE seq IN (SELECT seq FROM usage_log ORDER BY at,seq LIMIT ?)');
  function insert(row){
    const called=Usage.skipped(row)?0:1;
    append.run(row.at,row.day,called,row.success?0:called,JSON.stringify(row));
  }
  function prune(now){
    expire.run(now-90*86400000);
    const excess=count.get().n-20000;
    if(excess>0)trim.run(excess);
  }
  function replace(state,now=Date.now()){
    if(!db.isTransaction)throw Error('用量导入需要主库事务');
    Usage.prepare(state);
    const engine=state.engine;
    db.exec('DELETE FROM usage_seen; DELETE FROM usage_log');
    for(const id of engine.usageProcessed)claim.run(id);
    for(const row of engine.usage)insert(row);
    prune(now);
    engine.usage=[];delete engine.usageProcessed;
  }
  function page({start,today,now,offset,limit}){
    const params=[start,today,now-90*86400000];
    const where=' FROM usage_log WHERE day BETWEEN ? AND ? AND at>=?';
    const counts=db.prepare('SELECT count(*) n,total(called) total,total(failed) failedTotal'+where).get(...params);
    const rows=db.prepare('SELECT json FROM usage_log INDEXED BY usage_recent WHERE at>=? AND day BETWEEN ? AND ? ORDER BY at DESC,seq DESC LIMIT ? OFFSET ?')
      .all(params[2],start,today,limit,offset).map(row=>JSON.parse(row.json));
    return {...counts,rows};
  }
  function bind(state,writable=false){
    Object.defineProperty(state,Usage.storeKey,{configurable:true,value:{page,...(writable?{
      claim(id){if(!db.isTransaction)throw Error('用量入账需要主库事务');return claim.run(id).changes;},
      append(row,now){
        insert(row);prune(now);
        // Full worldbook diagnostics are only needed for the latest 500.
        db.exec("UPDATE usage_log SET json=json_set(json,'$.worldbook.selected',json('[]'),'$.worldbook.skipped',json('[]'),'$.worldbook.unmatched',json('[]')) WHERE seq=(SELECT seq FROM usage_log ORDER BY at DESC,seq DESC LIMIT 1 OFFSET 500) AND json_type(json,'$.worldbook')='object'");
      }
    }:{})}});
    return state;
  }
  function exportInto(state,reader=db){
    if(!state.engine.usageDaily)return; // pre-migration media archive
    state.engine.usage=reader.prepare('SELECT json FROM usage_log WHERE at>=? ORDER BY at,seq').iterate(cutoff()).map(row=>JSON.parse(row.json)).toArray();
    state.engine.usageProcessed=reader.prepare('SELECT id FROM usage_seen').iterate().map(row=>row.id).toArray();
  }
  return {replace,bind,exportInto,page};
}
module.exports={create};
