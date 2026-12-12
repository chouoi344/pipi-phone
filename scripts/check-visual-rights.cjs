// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
// Offline inventory check. A digest confirms a reviewed file, never its ownership.
const fs = require('node:fs');
const path = require('node:path');
const {createHash} = require('node:crypto');
const project = path.resolve(__dirname, '..');
const inventoryFile = 'docs/license-audit/visual-assets.json';
const read = (root, name) => fs.readFileSync(path.join(root, name));
const normalize = bytes => bytes.toString('utf8').replace(/\r\n/g, '\n');
const digest = bytes => createHash('sha256').update(bytes).digest('hex');
const blobId = bytes => createHash('sha1').update('blob '+bytes.length+'\0').update(bytes).digest('hex');
const textFile = /\.(svg|xml|txt|md|js|css|json|html|java|kt|webmanifest)$|LICENSE$/i;
const bytesOf = (file, raw) => textFile.test(file) ? Buffer.from(normalize(raw)) : raw;
const picture = /\.(webp|svgz?|jpe?g|png|gif|ico|bmp|avif|heic|tiff?|tt[fc]|ot[fc]|woff2?|eot)$/i;

function inspect(root) {
  const files = {}, embedded = {};
  for (const dir of ['public', 'src/web', 'android/app/src']) {
    const base = path.join(root, dir);
    for (const rel of fs.readdirSync(base, {recursive:true}).sort()) {
      const name = dir + '/' + rel.replaceAll('\\', '/');
      // Gradle generates these from public/. Check the final bundle separately.
      if (name.startsWith('android/app/src/main/assets/phone/')) continue;
      if (picture.test(name) || /\/res\/(?:drawable|mipmap|font)[^/]*\/[^/]+\.xml$/i.test(name)) {
        files[name] = digest(bytesOf(name,read(root,name)));
      } else if (/\.(js|css|html|java|kt|xml)$/i.test(name)) {
        const source = normalize(read(root,name));
        const entries = source.match(/<svg\b[\s\S]*?<\/svg>|url\(\s*"data:image\/[^"]+"\s*\)|url\(\s*'data:image\/[^']+'\s*\)|data:(?:image|font|application\/(?:x-)?font)[\w/+.-]*(?:;base64)?,[^\s"'()]+|@font-face\s*\{[^}]*\}/gi);
        if (entries) embedded[name] = {count:entries.length,sha256:digest(entries.join('\n'))};
      }
    }
  }
  return {files,embedded};
}

function compare(actual, expected) {
  const issues = [];
  for (const type of ['files','embedded']) {
    for (const name of new Set([...Object.keys(actual[type]),...Object.keys(expected[type])])) {
      const value = actual[type][name], record = expected[type][name];
      if (!value) issues.push('登记项已移除 '+name);
      else if (!record) issues.push('未登记 '+name);
      else if (record.sha256 !== (type === 'files' ? value : value.sha256) ||
               type === 'embedded' && value.count !== record.count) issues.push('内容变更 '+name);
      else if (!Object.hasOwn(expected.sources, record.source) ||
               typeof expected.sources[record.source]!=='string'|| !expected.sources[record.source].trim()) issues.push('来源未说明 '+name);
    }
  }
  return issues;
}

function checkNative(root) {
  const folder='public/vendor/native-icons/';
  const entries=JSON.parse(read(root,folder+'assets-manifest.json'));
  if(new Set(entries.map(e=>e.name)).size!==16 || entries.length!==16) throw Error('原始图标登记不完整');
  const paths=s=>Array.from(s.matchAll(/\bd="([^"]+)"/g), m=>m[1]).join(';');
  for(const e of entries){
    if(!/^[a-z-]+$/.test(e.name)) throw Error('无效图标名');
    const orig=normalize(read(root,folder+'originals/'+e.name+'.svg'));
    const current=normalize(read(root,folder+e.name+'.svg'));
    if(blobId(Buffer.from(orig))!==e.gitBlobSha) throw Error('原件不符 '+e.name);
    if(e.repository==='Templarian/MaterialDesign'){
      if(orig!==current) throw Error('MDI 显示图与原件不同，核对修改声明 '+e.name);
    }else if(e.repository!=='weui/weui-icon'||!paths(orig)||paths(orig)!==paths(current)||!current.includes('Copyright 2021 Tencent, Inc.')){
      throw Error('核对 WeUI 路径与署名 '+e.name);
    }
  }
  return entries.length;
}

function checkEmoji(root, inventory) {
  // Read the data fields only. Never execute JavaScript in the tree under review.
  const js=normalize(read(root,'public/emoji.js'));
  const tokens=JSON.parse(/window\.PipiEmoji\s*=\s*Object\.freeze\((\[[\s\S]*?\])\);/.exec(js)?.[1]||'[]');
  const sprites=JSON.parse(/window\.PipiEmojiSprite\s*=\s*(\{.*?\});/.exec(js)?.[1]||'{}');
  const table=normalize(read(root,'docs/license-audit/表情来源.csv'));
  if(inventory && digest(table)!==inventory.emojiSourceSha256)throw Error('表情来源清单已变更，请核对候选原图和声明');
  const rows=table.trim().split('\n').slice(1);
  const seen=new Set();
  const references=[];
  if(tokens.length!==109 || rows.length!==218 || sprites.size!==240 ||
      sprites.url!=='/icons/emoji-noto.webp' || sprites.waterdropUrl!=='/icons/emoji-fluent3d.webp') throw Error('核对表情数量、合图路径及格距');
  for(const line of rows){
    // Existing table uses quoted fields on one line, including in the notes column.
    const [skin,r,c,label,url,sha,license]=line.slice(1,-1).split('","');
    const index=(Number(r)-1)*10+Number(c)-1, token=tokens[index];
    const slot=skin+'/'+r+'/'+c;
    const valid=skin==='经典'?license==='Apache-2.0'&&/^https:\/\/github\.com\/googlefonts\/noto-emoji\/blob\/22e564626297b4df0a40570ad81d6c05cc7c38bd\/png\/128\/emoji_u[\da-f_]+\.png$/.test(url)&&!/_u1f1[ef][\da-f]_1f1/.test(url)
      :skin==='水滴'&&license==='MIT'&&/^https:\/\/github\.com\/microsoft\/fluentui-emoji\/blob\/1ffb34c752ecf5d402f04cfb4b392c77f57c54bc\/assets\/.+\/3D\/[^/]+\.png$/.test(url);
    if(!valid || seen.has(slot) || !/^[0-9a-f]{40}$/.test(sha) || !token || token.label!==label ||
       token.token!=='['+label+']' || token.row!==Math.floor(index/10) || token.col!==index%10 ||
       token.row!==+r-1 || token.col!==+c-1 || token.x!==-24*token.col || token.y!==-24*token.row){
      throw Error('表情映射与来源记录不符 '+slot+' '+label);
    }
    seen.add(slot);
    references.push({skin,index,slot,sha});
  }
  return references;
}

// Optional local evidence collection. The source PNGs are not shipped in the product.
async function compareOriginals(root,dir,refs) {
  const sharp=require('sharp');
  const scores={};
  for(const [skin,name] of [['经典','noto'],['水滴','fluent3d']]){
    const raw=await sharp(read(root,'public/icons/emoji-'+name+'.webp')).ensureAlpha().raw().toBuffer({resolveWithObject:true});
    if(raw.info.width!==640||raw.info.height!==704||raw.info.channels!==4)throw Error('合图尺寸变化 '+name);
    let count=0,min=1;
    for(const {sha,index,slot} of refs.filter(ref=>ref.skin===skin)){
      const png=read(dir,sha+'.png');
      if(blobId(png)!==sha)throw Error('上游候选文件哈希不符 '+slot);
      const resized=await sharp(png).ensureAlpha().resize(56,56,{fit:'contain',background:'#00000000'})
        .extend({top:4,bottom:4,left:4,right:4,background:'#00000000'}).raw().toBuffer();
      let aa=0,bb=0,ab=0;
      for(let y=0;y<64;y++){
        const row=((Math.floor(index/10)*64+y)*640+(index%10)*64)*4;
        for(let x=0;x<256;x++){
          const offset=x-x%4+3, k=y*256;
          const a=raw.data[row+x]*(x%4===3?1:raw.data[row+offset]/255);
          const b=resized[k+x]*(x%4===3?1:resized[k+offset]/255);
          aa+=a*a;bb+=b*b;ab+=a*b;
        }
      }
      const score=ab/Math.sqrt(aa*bb);
      if(!(score>0.99))throw Error('候选图需要人工核对 '+slot+' '+score);
      min=Math.min(min,score);
      count++;
    }
    scores[skin]={count,minCosine:+min.toFixed(6)};
  }
  return scores;
}

function checkPackage(root,inventory,get) {
  let count=0;
  for(const file of [...Object.keys(inventory.files),...Object.keys(inventory.notices)]){
    if(!file.startsWith('public/')) continue;
    const item=get('/'+file.slice(7));
    if(!item || !bytesOf(file,read(root,file)).equals(item)) throw Error('打包图形或声明不符 '+file);
    count++;
  }
  return count;
}

async function audit({root=project,bundle=false,assets,originals}={}) {
  root=path.resolve(root);
  const base=fs.existsSync(path.join(root,inventoryFile))?root:project;
  const inventory=JSON.parse(read(base,inventoryFile));
  const current=inspect(root),issues=compare(current,inventory);
  for(const [file,hash] of Object.entries(inventory.notices)){
    if(!fs.existsSync(path.join(root,file))||digest(bytesOf(file,read(root,file)))!==hash)issues.push('声明缺失或有变动 '+file);
  }
  if(issues.length)throw Error('请先复核素材及授权，再更新登记表\n'+issues.join('\n'));
  const refs=checkEmoji(root,inventory);
  const report={inventory:path.join(base,inventoryFile),files:Object.keys(current.files).length,
    embedded:Object.values(current.embedded).reduce((sum,item)=>sum+item.count,0),
    notices:Object.keys(inventory.notices).length,originals:checkNative(root),emoji:refs.length};
  if(originals) report.emojiComparison=await compareOriginals(root,originals,refs);
  if(bundle){
    if(root!==project)throw Error('--bundle 请在对应的工作树运行本脚本');
    const compiled=await require('../lib/android-assets.cjs').compile();
    report.web=checkPackage(root,inventory,name=>compiled.files.get(name)?.bytes);
    report.androidWeb=checkPackage(root,inventory,name=>compiled.packaged.get(name)?.bytes);
  }
  if(assets){
    report.extractedPhone=checkPackage(root,inventory,name=>read(assets,'phone'+name));
    for(const entry of fs.readdirSync(assets,{recursive:true})){
      const relative=entry.replaceAll('\\','/');
      if(picture.test(relative)&&!Object.hasOwn(inventory.files,relative.replace(/^phone\//,'public/')))throw Error('APK 额外资产待核对 '+relative);
    }
    for(const file of Object.keys(inventory.notices).filter(name=>!name.startsWith('public/'))){
      const target=file.startsWith('legal/')?file:'legal/'+file;
      if(digest(bytesOf(file,read(assets,target)))!==inventory.notices[file])throw Error('APK 声明不符 '+target);
    }
  }
  return report;
}
module.exports={inspect,compare,audit,checkEmoji,checkPackage};
if(require.main===module){
  const args=process.argv.slice(2),opts={};
  while(args.length){
    const key=args.shift();
    if(key==='--bundle')opts.bundle=true;
    else if(['--root','--assets','--originals'].includes(key)&&args[0]&&!args[0].startsWith('--'))opts[key.slice(2)]=args.shift();
    else throw Error('用法: node scripts/check-visual-rights.cjs [--root 目录] [--bundle] [--assets APK解包后的assets目录] [--originals 表情候选PNG目录]');
  }
  audit(opts).then(r=>console.log(JSON.stringify(r,null,2))).catch(e=>{console.error(e.message);process.exitCode=1;});
}
