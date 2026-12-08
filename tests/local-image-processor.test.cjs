// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),path=require('node:path'),{spawnSync}=require('node:child_process'),sharp=require('sharp');
test('the four server sharp call sites use the Android bridge when sharp is absent',async()=>{
 const png=await sharp({create:{width:96,height:64,channels:4,background:{r:30,g:140,b:220,alpha:1}}}).png().toBuffer();
 const webp=await sharp(png).webp().toBuffer(),directory=path.resolve(__dirname,'../android/app/build/qa016/image-bridge');
 const result=spawnSync(process.execPath,[path.join(__dirname,'fixtures/local-image-processor-no-sharp.cjs'),png.toString('base64'),webp.toString('base64'),directory],{cwd:path.resolve(__dirname,'..'),encoding:'utf8',timeout:30000});
 assert.equal(result.status,0,result.stderr||result.stdout);
});
