// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
const fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const source=fs.readFileSync(path.join(__dirname,'../../public/picker-sheet.js'),'utf8');
function install(context){
  context.document??={};
  context.document.addEventListener??=()=>{};
  vm.runInContext(source,context);
}
module.exports={install};
