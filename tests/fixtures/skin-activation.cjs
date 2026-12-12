// SPDX-License-Identifier: MIT
'use strict';
const path=require('node:path'),{DatabaseSync}=require('node:sqlite');
const water=require('./waterdrop-activation.cjs'),moon=require('./moon-activation.json');
// Only UI scenarios that require all skins use this already activated fixture.
// No private key is packaged. The production verifier rejects these signatures.
function seedInstallation(dir,id=moon.installationId){
  water.seedInstallation(dir,id);
  const db=new DatabaseSync(path.join(dir,'pipi.sqlite'));
  try{db.prepare("INSERT INTO meta(key,value) VALUES('moonCode',?)").run(moon.code);}
  finally{db.close();}
}
module.exports={...water,moonPublicKey:moon.publicKey,seedInstallation};
