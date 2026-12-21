// SPDX-License-Identifier: AGPL-3.0-only
// Keep the lookbook out of the release bundle. Only index local sources.
'use strict';
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
const {registry:r,parsedCssRules:rules}=require('./build-ui-registry.cjs');
const {parts,names,tiles}=require('./components.cjs'),sample=require('./samples/elements.json');
const root=path.resolve(__dirname,'../..'),read=f=>fs.readFileSync(path.join(root,f),'utf8');
function check(condition,detail){if(!condition)throw Error(detail)}
const fileAt=({file,line})=>file+':'+line;
const sourceKey=crypto.createHash('sha256').update(r.sourceManifest.map(x=>x.sha256).join('')).digest('hex');
check(!r.metrics.parseErrors.length,'Source parser failed');
check(sample.fingerprint===sourceKey,'界面源码已变化，请先运行 node docs/skin-coverage/capture-library.cjs');
for(const x of r.iconUses){
 if(x.url&&/^\/(?:icons|vendor\/native-icons)\//.test(x.url))
  check(fs.existsSync(path.join(root,'public',x.url)),fileAt(x)+' 缺图 '+x.url);
}
const styles=Array.from(read('public/index.html').matchAll(/<link\b[^>]*rel="stylesheet"[^>]*href="\/([^"?]+)/g),m=>m[1]==='tokens.css'?'src/web/styles/tokens.css':'public/'+m[1]);
const sorted=rules.filter(x=>styles.includes(x.file)).sort((a,b)=>styles.indexOf(a.file)-styles.indexOf(b.file));
const symbols=new Map(),tokens=[],declarations=new Map();
const trim=s=>s.replace(/\s+/g,' ').trim();
for(const rule of sorted){
 const sels=rule.selectors.join(', '),where=fileAt(rule);
 for(const {prop,value} of rule.declarations) {
  if(prop==='--wd-symbol-pos'){
   const [x,y]=value.split(' ').map(parseFloat),i=Math.round(x*7/100)+8*Math.round(y/25);
   check(tiles[i]&&!symbols.has(i),'检查水滴图标坐标 '+value);
   symbols.set(i,{name:tiles[i],pos:value,where,selector:sels});
  }
  if(prop.startsWith('--')&&(rule.file==='src/web/styles/tokens.css'||rule.file==='public/moon.css')){
   const scope=sels.includes('data-skin="moon"')?'moon':sels.includes('data-skin="waterdrop"')?'waterdrop':sels.includes(':root')?'classic':'other';
   if(!declarations.has(prop))declarations.set(prop,{name:prop,values:[],uses:[]});
   declarations.get(prop).values.push({scope,value,where,selector:sels,at:rule.atRule});
  }
 }
}
check(symbols.size===tiles.length,'合图与命名表不一致');
for(const rule of sorted){
 for(const key of new Set(rule.declarations.flatMap(d=>Array.from(d.value.matchAll(/var\((--[\w-]+)/g),x=>x[1])))){
  const item=declarations.get(key);if(item)item.uses.push(fileAt(rule));
 }
}
tokens.push(...declarations.values());
const defs=new Map(r.iconDefinitions.filter(x=>x.file==='public/app.js').map(x=>[x.name,x]));
const icons=[];
for(const [key,obj] of Object.entries(sample.icons)){
 if(obj.empty)continue;
 const def=defs.get(key);check(def&&names[key],'为图标补充来源和中文名 '+key);
 check(!obj.file||fs.existsSync(path.join(root,obj.file)),key);
 icons.push({kind:'应用图标',name:names[key],key,where:fileAt(def),...obj,
 refs:[...new Set(r.iconUses.filter(x=>(x.name===key&&x.kind==='icon-map-reference')||(x.helper==='icon'&&x.argument===key&&x.targetKind==='icons-or-local-factory')).map(fileAt))]});
}
const sprite='public/icons/ui/waterdrop-glass.svg';
check(/viewBox="0 0 192 120"/.test(read(sprite)),'检查合图尺寸');
for(let i=0;i<tiles.length;i++)icons.push({kind:'水滴合图',...symbols.get(i),key:'第 '+(1+Math.floor(i/8))+' 行 · 第 '+(1+i%8)+' 列',file:sprite});
for(const file of [...r.iconResources.map(x=>x.file),...r.vendorIconResources]){
 const used=icons.filter(i=>i.file===file&&i.kind==='应用图标');
 const refs=r.iconUses.filter(x=>x.url==='/'+file.slice(7)).map(fileAt);
 icons.push({kind:'资源文件',name:used.map(x=>x.name).join(' / ')||path.basename(file),key:path.basename(file),file,refs:[...new Set(refs.concat(used.map(x=>x.where)))]});
}
const pages=r.routes.map(({label,name,file,line,entryPath,renderer})=>({label,name,where:file+':'+line,entryPath,renderer}));
const records=r.records.map(x=>({id:x.id,kind:x.kind,where:fileAt(x),title:trim([x.label,x.helper,x.selector||x.tag].filter(t=>t&&t!=='{动态}').join(' ')).slice(0,105)||x.function||x.kind,
 routes:x.routes||[],body:trim(x.source||x.classExpression||x.origin||'').slice(0,180),fn:x.function}));
const personaRoutes={market:'role-personas','market-empty':'role-personas','market-detail':'role-persona-detail'};
const components=parts.map(([name,group,scene,sel,note])=>{
 const keys=sel.split(' '),rects={};
 for(const skin of ['classic','waterdrop','moon']){
  const box=sample.pages[scene][skin][keys[0]];
  check(box&&box[2]&&box[3],name+' '+skin+' 采样未识别 '+keys[0]);
  check(fs.existsSync(path.join(__dirname,'samples',scene+'-'+skin+'.jpg')),scene+' missing');
  rects[skin]=box;
 }
 const route=({'friend-pat':'role-config',receipt:'chat',bills:'wallet',management:'moments',invite:'moments',...personaRoutes,provider:'providers',relay:'providers',note:'favorites',post:'moments',menu:'chats',sheet:'me',toast:'me',confirm:'me'})[scene]||scene;
 const entry=pages.find(p=>p.name===route);
 const js=[...new Set(keys.flatMap(k=>r.records.filter(x=>(x.selector||'').split(/(?=[.#])/).includes(k)||x.attributes?.class?.split(/\s+/).includes(k.slice(1))||x.attributes?.id===k.slice(1)).sort((a,b)=>Number(b.routes?.includes(route))-Number(a.routes?.includes(route))).map(fileAt).slice(0,4)))];
 const css=[];
 for(const rule of sorted){
  const matches=rule.selectors.filter(s=>s.match(/[.#][\w-]+/g)?.some(x=>keys.includes(x)));
  if(!matches.length)continue;
  const selector=matches[0];
  css.push({where:fileAt(rule),selector:selector.slice(0,220),at:rule.atRule,
   props:rule.declarations.map(d=>d.prop).join(' '),skin:selector.includes('data-skin="moon"')?'月白':selector.includes('waterdrop')?'水滴':selector.includes('data-skin="classic"')?'经典':'共用或条件'});
 }
 check(css.length,name+' CSS 未匹配');
 return {name,scene,route,group,note,keys,rects,header:entry.label,js:js.length?js:[entry.where],css};
});
const android='android/app/src/main/java/com/pipiphone/app/';
const native=[['首次启动与单机入口','FirstLaunchModeForm'],['连接服务器与登录','FirstConnectionForm'],['原生弹窗和按钮','NativeDialogStyle'],['手机优先与同步开关','PhoneChatOptions'],['原生通知样式','PhoneNotificationStyle'],['系统栏、键盘与 WebView','MainActivity']].map(([name,k])=>{
 const file=android+k+'.java',body=read(file);
 const line=body.split('\n').findIndex(l=>l.includes('class '+k))+1;
 check(line>0,file);
 return {name,where:file+':'+line};
});
const data={project:r.projectVersion,sourceKey,components,icons,tokens,pages,records,native,styles,hidden:r.hiddenAndSpecialSurfaces.map(x=>[x.selector,x.route,x.states,fileAt(x.source)])};
const output=path.join(__dirname,'library-data.js');
const js='// Generated by build-library.cjs. Do not edit.\nwindow.SKIN_BOOK='+JSON.stringify(data).replaceAll('<','\\u003c')+';\n';
if(process.argv.includes('--check'))check(fs.readFileSync(output,'utf8').replace(/\r\n/g,'\n')===js,'索引已变化，运行 node docs/skin-coverage/build-library.cjs');
else fs.writeFileSync(output,js);
console.log({version:r.projectVersion,components:components.length,pages:pages.length,records:records.length,tokens:tokens.length,icons:icons.length,app:icons.filter(x=>x.kind==='应用图标').length,tiles:symbols.size,native:native.length});
