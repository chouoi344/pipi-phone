// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
const fs=require('node:fs/promises'),path=require('node:path'),{createHash}=require('node:crypto');
const digest=bytes=>createHash('sha256').update(bytes).digest('hex').slice(0,16);
const lf=text=>text.replace(/\r\n/g,'\n');
const {rules,split}=require('./build-webview83-css.cjs');

// Keep strings, regexps, template literals and ASI line breaks byte-for-byte.
// HTTP Brotli/gzip performs token compression; this only removes source headers.
function script(text){return lf(text).replace(/^(?:\s*\/\/[^\n]*(?:\n|$)|\s*\/\*[\s\S]*?\*\/)+/,'').trim();}
function notices(text){return lf(text).match(/^(?:\s*\/\/[^\n]*(?:\n|$)|\s*\/\*[\s\S]*?\*\/)+/)?.[0].trim()||'';}
function css(text,name){
  text=lf(text);let output='',space=false,last='';
  for(let i=0;i<text.length;){
    const c=text[i];
    if(c==='/'&&text[i+1]==='*'){
      const end=text.indexOf('*/',i+2);if(end<0)throw Error('Unclosed CSS comment: '+name);
      space=true;i=end+2;continue;
    }
    if(/\s/.test(c)){space=true;i++;continue;}
    // A space before :is/:where can be a descendant combinator. Preserve it.
    if(space&&output&&!/[{};,]/.test(last)&&!/[{};,]/.test(c))output+=' ';
    space=false;
    if(c==='"'||c==="'"){
      const quote=c;output+=c;i++;
      for(;i<text.length;i++){output+=text[i];if(text[i]==='\\'){output+=text[++i];continue;}if(text[i]===quote){i++;break;}}
      last=quote;
    }else{output+=c;i++;last=c;}
  }
  return output.replace(/url\((\s*)(["']?)([^"')]+)\2\s*\)/gi,(all,space,quote,value)=>{
    if(/^(?:[a-z][a-z\d+.-]*:|\/|#)/i.test(value))return all;
    const resolved=new URL(value,'http://localhost'+name);
    return 'url('+quote+resolved.pathname+resolved.search+resolved.hash+quote+')';
  });
}
function sourceManifest(html){
  const styles=[...html.matchAll(/<link\b[^>]*>/gi)].map(m=>m[0]).filter(tag=>/\brel="stylesheet"/.test(tag))
    .map(tag=>/\shref="([^"?]+)(?:\?[^"\s]*)?"/.exec(tag)?.[1]).filter(Boolean);
  const scripts=[...html.matchAll(/<script\b([^>]*)\ssrc="([^"?]+)(?:\?[^"\s]*)?"[^>]*><\/script>/gi)]
    .map(match=>({tag:match[0],file:match[2],defer:/\bdefer\b/.test(match[1])}));
  return {styles,scripts};
}

function permitsSkin(selector,skin){
  let excluded=false;
  const positive=selector.replace(/:not\(\s*\[data-skin\s*=\s*(?:"([^"]+)"|'([^']+)'|([^\]\s]+))\]\s*\)/g,(all,a,b,c)=>{if((a||b||c)===skin)excluded=true;return '';});
  if(excluded)return false;
  return [...positive.matchAll(/\[data-skin\s*=\s*(?:"([^"]+)"|'([^']+)'|([^\]\s]+))\]/g)].every(match=>(match[1]||match[2]||match[3])===skin);
}
function skinRule({selector,body},skin){
  if(/^@(?:media|supports|container|layer)\b/.test(selector)){
    const nested=rules(body).map(rule=>skinRule(rule,skin)).join('');return nested?selector+'{'+nested+'}':'';
  }
  if(/^@(?:-webkit-)?keyframes\s+waterdrop[-_]/.test(selector)&&skin!=='waterdrop')return '';
  if(selector.startsWith('@'))return selector+'{'+body+'}';
  const kept=split(selector,',').filter(branch=>permitsSkin(branch,skin));
  return kept.length?kept.join(',')+'{'+body+'}':'';
}
function skinBootstrap(urls,legacy){
  return `(function(){'use strict';var urls=${JSON.stringify(urls)},root=document.documentElement,active='classic',sheets={},ticket=0;
try{if(localStorage.getItem('pipi.appearance.skin')==='waterdrop')active='waterdrop';}catch(error){if(error.name!=='SecurityError')throw error;}
root.dataset.skin=active;
var legacyUrls=${JSON.stringify(legacy)};
document.write('<link rel="stylesheet" id="pipi-skin-style" href="'+urls[active]+'"><link rel="stylesheet" id="legacy-layout" data-href="'+legacyUrls[active]+'">');
var anchor=document.getElementById('legacy-layout'),oldLayout=!CSS.supports('selector(:is(*))'),current={main:document.getElementById('pipi-skin-style'),legacy:anchor};sheets[active]=current;
function sheet(url,before){var link=document.createElement('link');link.rel='stylesheet';link.href=url;link.media='not all';link.ready=new Promise(function(resolve,reject){link.onload=resolve;link.onerror=function(){link.remove();reject(new Error('皮肤样式加载失败'));};});before.parentNode.insertBefore(link,before);return link;}
window.PipiSkinAssets={use:function(id,apply){var order=++ticket;if(current===sheets[id]){apply();return Promise.resolve();}
var next=sheets[id];if(!next){next={main:sheet(urls[id],anchor)};if(oldLayout)next.legacy=sheet(legacyUrls[id],anchor);sheets[id]=next;}
return Promise.all([next.main.ready,next.legacy&&next.legacy.ready]).then(function(){if(order!==ticket)return;current.main.media='not all';if(current.legacy)current.legacy.media='not all';next.main.media='all';if(next.legacy)next.legacy.media='all';current=next;apply();},function(error){delete sheets[id];throw error;});}};
})();`;
}

function bundle(input){
  const text=name=>{const bytes=input.get(name);if(!bytes)throw Error('Missing static build source: '+name);return bytes.toString('utf8');};
  const template=lf(text('/index.html')),sources=sourceManifest(template);
  // Small custom publicDir fixtures keep their original, unbundled contract.
  if(!template.includes('<!-- pipi:bundle -->'))return {files:new Map(input),packaged:new Map(input),scriptHashes:[],sources,bundled:false};
  const generated=new Map(),add=(name,value)=>{const bytes=Buffer.from(value);generated.set(name,bytes);return name+'?v='+digest(bytes);};
  const entries=sources.styles.flatMap(name=>rules(text(name)).map(rule=>({name,classic:skinRule(rule,'classic'),waterdrop:skinRule(rule,'waterdrop')})));
  const boundary=entries.findIndex(rule=>rule.classic!==rule.waterdrop);
  if(boundary<0)throw Error('Static source template has no skin boundary');
  const join=(entries,skin)=>{
    const chunks=[];let previous='';
    for(const entry of entries){if(!entry[skin])continue;if(previous!==entry.name){chunks.push({name:entry.name,value:''});previous=entry.name;}chunks[chunks.length-1].value+=entry[skin];}
    return '/* Generated from public/index.html; component license notices follow. */\n'+chunks.map(({name,value})=>'/* '+name+' */\n'+notices(text(name))+'\n'+css(value,name)).join('\n')+'\n';
  };
  const core=add('/dist/core.css',join(entries.slice(0,boundary),'classic'));
  const skins={classic:add('/dist/skin-classic.css',join(entries.slice(boundary),'classic')),
    waterdrop:add('/dist/skin-waterdrop.css',join(entries.slice(boundary),'waterdrop'))};
  const legacyRules=rules(text('/webview83.css'));
  const legacy={classic:add('/dist/webview83.css','/* SPDX-License-Identifier: AGPL-3.0-only; generated WebView fallback. */\n'+css(legacyRules.map(rule=>skinRule(rule,'classic')).join(''),'/webview83.css')),
    waterdrop:add('/dist/webview83-waterdrop.css','/* SPDX-License-Identifier: AGPL-3.0-only; generated WebView fallback. */\n'+css(legacyRules.map(rule=>skinRule(rule,'waterdrop')).join(''),'/webview83.css'))};
  const app=add('/dist/app.bundle.js','/* SPDX-License-Identifier: AGPL-3.0-only; generated in source order. */\n'+sources.scripts.filter(item=>item.defer).map(item=>'/* '+item.file+' */\n'+notices(text(item.file))+'\n;(function(){\n'+script(text(item.file))+'\n})();').join('\n')+'\n');
  const early=sources.scripts.filter(item=>!item.defer&&item.file==='/local-cache.js');
  const skinPreload=early.length?`(function(){'use strict';if(/PipiPhoneAndroid\\/|Android[^)]*;\\s*wv\\)/.test(navigator.userAgent)&&!CSS.supports('selector(:is(*))'))return;var skin='classic';try{if(localStorage.getItem('pipi.appearance.skin')==='waterdrop')skin='waterdrop';}catch(error){if(error.name!=='SecurityError')throw error;}var link=document.createElement('link');link.rel='preload';link.as='style';link.fetchPriority='low';link.href=${JSON.stringify(skins)}[skin];document.head.appendChild(link);})();\n`:'';
  const preload=(skinPreload+early.map(item=>notices(text(item.file))+'\n'+script(text(item.file))).join('\n')).replace(/<\/script/gi,'<\\/script');
  const bootstrap=(skinBootstrap(skins,legacy)+'\n'+sources.scripts.filter(item=>!item.defer&&item.file!=='/local-cache.js').map(item=>'/* '+item.file+' */\n'+notices(text(item.file))+'\n'+script(text(item.file))).join('\n')).replace(/<\/script/gi,'<\\/script');
  const scriptHashes=[preload,bootstrap].filter(Boolean).map(code=>"'sha256-"+createHash('sha256').update(code).digest('base64')+"'");
  let html=template.replace(/\s*<link\b[^>]*\brel="stylesheet"[^>]*>/gi,'')
    .replace(/\s*<script\b[^>]*\ssrc="[^"]+"[^>]*><\/script>/gi,'')
    .replace('<!-- pipi:bundle -->','<!-- Production entry generated from the unbundled public/index.html template. -->');
  // Core stays a real stylesheet even without JavaScript. The early inline
  // discovers only the selected skin; its later stylesheet reuses that URL.
  html=html.replace('</head>','  <link rel="stylesheet" href="'+core+'">\n  <script data-pipi-bootstrap>'+bootstrap+'</script>\n</head>')
    .replace('</body>','  <script defer src="'+app+'" fetchpriority="high"></script>\n</body>');
  generated.set('/index.html',Buffer.from(html));
  if(preload){html=html.replace(/(<meta\b[^>]*\bname="viewport"[^>]*>)/,match=>match+'\n  <script data-pipi-preload>'+preload+'</script>');generated.set('/index.html',Buffer.from(html));}
  const files=new Map([...input,...generated]),consumed=new Set([...sources.styles,...sources.scripts.map(item=>item.file),'/webview83.css','/life-preview.html']);
  const packaged=new Map([...files].filter(([name])=>!consumed.has(name)||name==='/index.html'));
  return {files,packaged,scriptHashes,sources,bundled:true};
}

async function writeRelease(output,{dev=false,source}={}){
  const release=await require('../lib/android-assets.cjs').compile(source,{dev});
  let previous;
  try{previous=JSON.parse(await fs.readFile(path.join(output,'bundle.json'),'utf8'));}catch(error){if(error.code!=='ENOENT')throw error;}
  // Only retire files owned by the previous generated manifest. This lets a
  // debug/release rebuild switch back without shipping obsolete source files.
  for(const name of Object.keys(previous?.assets||{}))if(!release.packaged.has(name)){
    const target=path.resolve(output,name.slice(1));
    if(!target.startsWith(path.resolve(output)+path.sep))throw Error('Invalid generated asset path: '+name);
    await fs.rm(target,{force:true});
  }
  for(const [name,item]of release.packaged){const target=path.join(output,name.slice(1));await fs.mkdir(path.dirname(target),{recursive:true});await fs.writeFile(target,item.bytes);}
  await fs.writeFile(path.join(output,'bundle.json'),JSON.stringify(release.android)+'\n');
  return release;
}
async function writePrebuilt(output,{source}={}){
  const release=await require('../lib/android-assets.cjs').compile(source,{dev:false}),generated={},precompressed={format:1,quality:10,files:{}},zlib=require('node:zlib');
  for(const [name,item]of release.files)if(name==='/index.html'||name.startsWith('/dist/')){
    const target=path.join(output,name.slice(1));await fs.mkdir(path.dirname(target),{recursive:true});await fs.writeFile(target,item.bytes);generated[name]=item.version;
    if(item.bytes.length>1024){
      // One encoder at a time, before serving. Android writeRelease never writes sidecars.
      const bytes=zlib.brotliCompressSync(item.bytes,{params:{[zlib.constants.BROTLI_PARAM_QUALITY]:precompressed.quality,[zlib.constants.BROTLI_PARAM_SIZE_HINT]:item.bytes.length}});
      if(bytes.length<item.bytes.length){await fs.writeFile(target+'.br',bytes);precompressed.files[name]={sourceVersion:item.version,sha256:createHash('sha256').update(bytes).digest('hex'),bytes:bytes.length};}
    }
  }
  await fs.writeFile(path.join(output,'release.json'),JSON.stringify({format:1,sourceHash:release.sourceHash,buildHash:release.buildHash,scriptHashes:release.scriptHashes,packaged:[...release.packaged.keys()],generated,precompressed})+'\n');
  return release;
}
if(require.main===module){
  const args=process.argv.slice(2),at=args.indexOf('--out'),from=args.indexOf('--source'),prebuild=args.includes('--prebuild'),output=at<0?path.resolve(__dirname,prebuild?'../build/web-assets':'../android/app/src/main/assets/phone'):path.resolve(args[at+1]);
  (prebuild?writePrebuilt:writeRelease)(output,{dev:process.env.PIPI_DEV_UNBUNDLED==='1',source:from<0?undefined:path.resolve(args[from+1])}).then(result=>console.log(JSON.stringify({output,bundled:result.bundled,sha256:result.android.sha256,files:result.packaged.size}))).catch(error=>{console.error(error);process.exitCode=1;});
}
module.exports={bundle,writeRelease,writePrebuilt,sourceManifest,css,script,permitsSkin,skinRule};
