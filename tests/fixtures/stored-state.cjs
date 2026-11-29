// SPDX-License-Identifier: MIT
'use strict';
const {create,readState}=require('../../lib/message-store.cjs');

// Seed or inspect both physical tables in an isolated test database.
function writeState(db,state){
  const store=create({db});
  db.exec('BEGIN IMMEDIATE');
  try{
    if(store.normalized())store.replace(state);
    else db.prepare('UPDATE app SET json=? WHERE id=1').run(JSON.stringify(state));
    db.exec('COMMIT');
  }
  catch(error){db.exec('ROLLBACK');throw error;}
}
module.exports={readState,writeState};
