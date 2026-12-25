'use strict';
// Read-only source inventory. The only writes are beside this script.
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const crypto = require('node:crypto');
const out = __dirname;
const root = path.resolve(out, '../..');
const acornModule = {exports:{}};
vm.runInNewContext(process.binding('natives')['internal/deps/acorn/acorn/dist/acorn'], {module:acornModule,exports:acornModule.exports});
const acorn = acornModule.exports;
const rel = p => path.relative(root,p).replaceAll('\\','/');
const read = p => fs.readFileSync(path.join(root,p),'utf8').replace(/\r\n/g,'\n');
const walkFiles = dir => fs.readdirSync(dir,{withFileTypes:true}).flatMap(e => e.isDirectory()?walkFiles(path.join(dir,e.name)):[path.join(dir,e.name)]);
const files = [...walkFiles(path.join(root,'public')), ...walkFiles(path.join(root,'src/web'))].filter(p=>/\.(?:js|html|css)$/.test(p)&&!p.includes(path.sep+'vendor'+path.sep)).map(rel).sort();
const sources = new Map(files.map(p=>[p,read(p)]));
const records = [], functionDefinitions = [], routeDefinitions = [], literalPools = [], callSites = [], parseErrors = [], iconDefinitions=[], namedEnumerations=[], interactionBindings=[];
const tagSeen=new Set();
const htmlTags = new Set('a article aside audio b body br button canvas circle code dd details dialog div dl dt em fieldset figcaption figure footer form h1 h2 h3 h4 h5 head header hr html i iframe img input label legend li link main meta nav ol option p path picture polygon polyline pre progress rect section select small source span strong style summary svg table tbody td textarea th thead time title tr ul video'.split(' '));
const overlayAPIs = new Set(['openModal','openPage','openNestedPage','openChildDialog','detailPage','openLifeView','momentSelectionPage','actionSheet','openPickerSheet','confirmDialog','lightbox','openPhoto','toast']);
const helperTypes = {plainCell:'button',toggleCell:'switch',iconButton:'button',field:'input',input:'input',select:'picker',date:'picker',button:'button',row:'button',check:'switch',fnSwitchRow:'switch',fnFieldRow:'schema-field',fnAdvDetails:'collapsible',fold:'collapsible',singleChoiceSheet:'surface',sheet:'surface',page:'surface',confirmDelete:'surface',statusSvg:'inline-svg-fragment',avatar:'avatar',nativeIcon:'icon-use',assetIcon:'icon-use',uiIcon:'icon-use',icon:'icon-use',heading:'shell',header:'shell',tabs:'subtab'};
const fileRoutes = {
 'public/app.js':['global/shared'], 'src/web/app/settings-pages.js':['settings','profile','skins','about','role-config','contact-settings','contact-permissions'],
 'src/web/app/chat-actions.js':['chat','chat-search','global-search'], 'src/web/app/voice-session.js':['chat'], 'src/web/app/media-upload.js':['chat','profile','stickers'],
 'public/model-settings.js':['engine-home','providers'], 'public/engine-ui.js':['engine-home','providers','engine-functions','engine-module','role-stickers','role-reminders','role-references','role-schedule','memories'],
 'public/features.js':['moments','moment-album','ledger','wallet','favorites','services'], 'public/personas.js':['role-personas','role-persona-detail'],
 'public/voice-warehouse.js':['voice-warehouse'],
 'public/worldbooks.js':['worldbooks','worldbook-detail'], 'public/life-ui.js':['role-config','life-workbench'], 'public/life-basic.js':['role-config:basic'],
 'public/schedule-ui.js':['role-config:schedule','role-schedule'], 'public/usage-ui.js':['engine-usage'], 'public/reminder-ui.js':['role-reminders','engine-module:scheduler'],
 'public/account-ui.js':['account-security'], 'public/storage-ui.js':['storage'], 'public/android-page.js':['/__android/settings'],
 'public/wardrobe-import.js':['role-config:wardrobe'], 'public/life-crop.js':['profile','role-config'], 'public/stickers.js':['stickers','role-stickers'],
 'public/picker-sheet.js':['global/shared'], 'public/first-use-notice.js':['first-use-notice'], 'public/classic-entries.js':['global/shared'],
 'public/updates.js':['about','settings'], 'public/phone-frame.js':['global/shared'], 'public/waterdrop-chat.js':['chat'], 'public/voice-hold.js':['chat'],
 'public/index.html':['boot/global'], 'public/life-preview.html':['/life-preview.html']
};
const pos = (file,offset) => {const before=sources.get(file).slice(0,offset),i=before.lastIndexOf('\n');return {file,line:before.split('\n').length,column:offset-i,offset};};
const clean = value => String(value??'').replace(/\s+/g,' ').trim();
const sourceOf = (file,n) => n?sources.get(file).slice(n.start,n.end):'';
const propName = n => n&&(n.type==='Identifier'?n.name:n.type==='Literal'?String(n.value):'');
const callName = n => n?.type==='Identifier'?n.name:n?.type==='MemberExpression'?propName(n.property):n?.type==='ChainExpression'?callName(n.expression):'';
const textOf = (file,n) => !n?'':n.type==='Literal'?String(n.value):clean(sourceOf(file,n));
function functionName(node,parent){
 if(node.type==='FunctionDeclaration')return node.id?.name;
 if(parent?.type==='VariableDeclarator')return propName(parent.id);
 if(parent?.type==='Property'&&parent.value===node)return propName(parent.key);
 if(parent?.type==='AssignmentExpression')return clean(sourceOf(currentFile,parent.left));
 return '';
}
let currentFile='';
const functionContext = (file,stack) => ({function:stack.at(-1)?.name||'<top-level>',functionKey:stack.at(-1)?.key||file+'::<top-level>',routes:[]});
function add(kind,file,offset,fields,stack=[]){
 const context=functionContext(file,stack);
 const rec={kind,...pos(file,offset),...context,...fields};records.push(rec);return rec;
}
function classifyTag(tag,attrs){
 const cls=attrs.class||'', role=attrs.role||'', cats=[];
 const tokens=cls.replace(/EXPR\s*/g,'').split(/\s+/);
 if(tag==='button'||tag==='summary'||tag==='a'&&attrs.href||['button','tab','option','switch','menuitem'].includes(role)||Object.keys(attrs).some(k=>/^data-(?:action|nav|feature-view|engine-action|wb-action|rp-action|life-action|status-preset|favorite-kind|comment|open|picker-value|picker-option)$/.test(k)))cats.push('button');
 if(['input','textarea','select','option'].includes(tag))cats.push('control');
 if(tag==='details')cats.push('collapsible');
 if(tag==='dialog'||['dialog','alertdialog'].includes(role)||tokens.some(c=>['page-editor','modal-sheet','action-sheet','sheet-actions','alert-dialog','pipi-picker-sheet','picker-sheet','lightbox','bubble-menu','top-menu','vg-surface','voice-confirm-card','toast','moment-comment-bar','moment-action-menu','payment-note-dialog','skin-activation-sheet','wardrobe-import-dialog','first-notice'].includes(c))||attrs.popover!==undefined)cats.push('surface');
 if(/(?:tabs|segmented|filters|filter-bar|tablist|subtabs)/.test(cls)||role==='tablist')cats.push('subtab');
 if(tag==='svg')cats.push('inline-svg');
 if(tag==='img'||/\b(?:icon|mask-icon|avatar|badge|tab-dot|red-dot|unread|status|pill|chip|separator|skeleton|offline|banner|guide)\b/.test(cls)||['status','alert','progressbar'].includes(role)||tag==='hr')cats.push('visual');
 if(['article','section','fieldset','nav','header','footer','form'].includes(tag)||/(?:card|bubble|empty|chart|container|section|group|panel|surface|list|notice|callout|skeleton)/.test(cls))cats.push('container');
 if(/(?:form-field|field-help|field-label|error|hint|note)/.test(cls))cats.push('form-support');
 return cats;
}
function parseAttrs(raw){
 const attrs={};let m;
 const re=/([a-zA-Z_:][\w:.-]*)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+)))?/g;
 // Attribute ranges are taken from the reconstructed literal; source is retained separately.
 while((m=re.exec(raw)))if(m[1]!=='EXPR')attrs[m[1].toLowerCase()]=(m[2]??m[3]??m[4]??'').trim();
 return attrs;
}
function selector(tag,attrs){
 if(attrs.id&&!attrs.id.includes('EXPR'))return '#'+attrs.id;
 const cls=(attrs.class||'').replace(/EXPR\s*/g,'').split(/\s+/).filter(x=>/^[a-zA-Z_][\w-]*$/.test(x));
 const action=Object.entries(attrs).find(([k,v])=>/^data-(?:action|nav|engine-action|feature-view|wb-action|rp-action|life-action|picker-kind)$/.test(k)&&v&&!v.includes('EXPR'));
 const name=attrs.name&&!attrs.name.includes('EXPR')?'[name="'+attrs.name+'"]':'';
 return tag+(cls.length?'.'+cls.join('.'):'')+name+(action?'['+action[0]+'="'+action[1]+'"]':'');
}
function scanHTML(file,text,start,stack,origin){
 // HTML-aware lexer: quoted > characters cannot terminate a tag.
 let i=0;
 while(i<text.length){
  const at=text.indexOf('<',i);if(at<0)break;
  if(text.startsWith('<!--',at)){const end=text.indexOf('-->',at+4);i=end<0?text.length:end+3;continue;}
  const match=/^<([a-zA-Z][\w:-]*)\b/.exec(text.slice(at));if(!match||!htmlTags.has(match[1].toLowerCase())){i=at+1;continue;}
  let cursor=at+match[0].length,quote='';
  for(;cursor<text.length;cursor++){const ch=text[cursor];if(quote){if(ch===quote)quote='';}else if(ch==='"'||ch==="'")quote=ch;else if(ch==='>')break;}
  if(cursor===text.length){i=at+1;continue;}
  const tag=match[1].toLowerCase(),raw=text.slice(at,cursor+1),attrs=parseAttrs(raw.slice(match[0].length,-1));
  const cats=classifyTag(tag,attrs);
  const source=sources.get(file).slice(start+at,start+cursor+1);
  const tail=text.slice(cursor+1,Math.min(text.length,cursor+251));
  const label=clean(tail.split(/<\//)[0].replace(/<[^>]*>/g,' ').replace(/EXPR[ ]*/g,'{动态}'));
  const key=file+':'+(start+at);
  if(cats.length&&!tagSeen.has(key)){tagSeen.add(key);add('dom-template',file,start+at,{tag,attributes:attrs,categories:cats,selector:selector(tag,attrs),label,source,origin,templateMultiplicity:/\.map\(|Array\.from\(|\.repeat\(/.test(origin)?'repeated-by-data':'one-per-render-branch',states:states(tag,attrs,cats)},stack);}
  i=cursor+1;
 }
}
function states(tag,attrs,cats){
 const st=[];if(cats.includes('button'))st.push('normal','pressed','focused','disabled');
 if(attrs['aria-selected']!==undefined||attrs['aria-pressed']!==undefined||/active|selected/.test(attrs.class||''))st.push('selected','unselected');
 if(attrs.role==='switch'||attrs.type==='checkbox'||attrs.type==='radio')st.push('on/checked','off/unchecked');
 if(['input','textarea','select'].includes(tag))st.push('empty','filled','invalid','focused','disabled');
 if(tag==='details')st.push('closed','open');
 if(cats.includes('surface'))st.push('open','closed','back/close','nested/restore');
 if(cats.includes('visual')||cats.includes('container'))st.push('normal','empty/loading/error-when-rendered');
 return [...new Set(st)];
}
function traverse(node,parent,stack,file){
 if(!node||typeof node.type!=='string')return;
 let nextStack=stack;
 if(/Function/.test(node.type)){
  const name=functionName(node,parent);
  if(name){const key=file+'::'+name+'@'+node.start;nextStack=[...stack,{name,key}];functionDefinitions.push({key,name,end:node.end,...pos(file,node.start),calls:[],routeCandidates:new Set()});}
 }
 if(node.type==='BinaryExpression'&&node.operator==='+'&&!(parent?.type==='BinaryExpression'&&parent.operator==='+')){
  const virtual=Array(node.end-node.start).fill(' ');
  function flatten(n){
   if(n.type==='BinaryExpression'&&n.operator==='+'){flatten(n.left);flatten(n.right);}
   else if(n.type==='Literal'&&typeof n.value==='string'){
    const raw=sourceOf(file,n).slice(1,-1).replace(/\\(["'`])/g,' $1').replace(/\\[nr]/g,'  ');for(let i=0;i<raw.length;i++)virtual[n.start+1-node.start+i]=raw[i];
   }else if(n.type==='TemplateLiteral'){
    const raw=sourceOf(file,n).slice(1,-1).split('');for(const expression of n.expressions)for(let i=expression.start-n.start-3;i<expression.end-n.start;i++)raw[i]=' ';
    for(let i=0;i<raw.length;i++)virtual[n.start+1-node.start+i]=raw[i];
   }else for(let i=0;i<Math.min(4,n.end-n.start);i++)virtual[n.start-node.start+i]='EXPR'[i];
  }
  flatten(node);scanHTML(file,virtual.join(''),node.start,nextStack,'concatenated-expression: '+clean(sourceOf(file,node)).slice(0,180));
 }
 if(node.type==='Literal'&&typeof node.value==='string'){
  literalPools.push({file,node,stack:nextStack});
  if(/<[a-z]/i.test(node.value)){
   let raw=sourceOf(file,node).slice(1,-1).replace(/\\(["'`])/g,' $1').replace(/\\[nr]/g,'  ');
   scanHTML(file,raw,node.start+1,nextStack,clean(sourceOf(file,parent)).slice(0,180));
  }
 }
 if(node.type==='TemplateLiteral'){
  let reconstructed=sources.get(file).slice(node.start+1,node.end-1).split('');
  for(const expr of node.expressions){
   const begin=expr.start-node.start-3,end=expr.end-node.start; // include ${ and } while preserving offsets
   for(let at=Math.max(0,begin);at<Math.min(reconstructed.length,end);at++)reconstructed[at]=' ';
   for(let j=0;j<Math.min(4,end-begin);j++)reconstructed[begin+j]='EXPR'[j];
  }
  scanHTML(file,reconstructed.join('').replace(/\\(["'`])/g,' $1'),node.start+1,nextStack,clean(sourceOf(file,parent)).slice(0,180));
 }
 if(node.type==='CallExpression'||node.type==='NewExpression'){
  const name=callName(node.callee),args=node.arguments||[],context=functionContext(file,nextStack),site={name,...pos(file,node.start),...context,args:args.map(n=>textOf(file,n)),source:clean(sourceOf(file,node)),node};
  callSites.push(site);
  if(name==='addEventListener'&&args[0]?.type==='Literal'&&/^(?:click|dblclick|contextmenu|pointerdown|pointerup|pointermove|keydown|keyup|submit|input|change|toggle|touchstart|touchend)$/.test(args[0].value))interactionBindings.push({bindingType:'event-listener',event:args[0].value,target:clean(sourceOf(file,node.callee.object)),...pos(file,node.start),...context,source:site.source});
  if(name==='on'&&args[0]?.type==='Literal'&&args[1]?.type==='Literal')interactionBindings.push({bindingType:'selector-helper',event:args[1].value,selector:args[0].value,...pos(file,node.start),...context,source:site.source});
  if(overlayAPIs.has(name))add('surface-call',file,node.start,{api:name,title:args[0]?textOf(file,args[0]):'',selector:name==='toast'?'#toast':name==='openPickerSheet'?'.picker-sheet':name==='lightbox'||name==='openPhoto'?'.lightbox':'#overlay',source:site.source,states:['open','closed','back/close','nested/restore'],coverageStatus:'STATIC_ONLY'},nextStack);
  // The switch helper takes a label and a field name. Background cache,
  // receipt and update checks taking zero or one argument are not controls.
  else if(helperTypes[name]&&(name!=='check'||args.length>=2))add('helper-call',file,node.start,{helper:name,category:helperTypes[name],arguments:site.args,source:site.source,states:helperTypes[name]==='collapsible'?['open','closed']:['normal','pressed/selected','disabled-if-supported'],coverageStatus:'STATIC_ONLY'},nextStack);
  if(name==='createElement')add('dom-construction',file,node.start,{tag:args[0]?textOf(file,args[0]):'<dynamic>',source:site.source,coverageStatus:'STATIC_ONLY'},nextStack);
  if(name==='set'&&node.callee.type==='MemberExpression'&&sourceOf(file,node.callee.object)==='routes'&&args[0]?.type==='Literal')routeDefinitions.push({name:args[0].value,renderer:args[1]?.type==='Identifier'?args[1].name:'<inline>',...pos(file,node.start),source:site.source,definitionKind:'routes.set'});
 }
 if(node.type==='VariableDeclarator'&&propName(node.id)==='renderers'&&node.init?.type==='ObjectExpression'){
  for(const prop of node.init.properties)routeDefinitions.push({name:propName(prop.key),renderer:prop.value.name||'<inline>',...pos(file,prop.start),source:sourceOf(file,prop),definitionKind:'renderer-map'});
 }
 if(node.type==='VariableDeclarator'&&node.init?.type==='ArrayExpression'&&node.init.elements.length&&/categor|tabs|field|preset|range|choice|mode|group|status|template|filter|type|profile|season/i.test(propName(node.id))){
  namedEnumerations.push({kind:'named-array',name:propName(node.id),...pos(file,node.start),function:functionContext(file,nextStack).function,values:staticValue(node.init),instanceCount:node.init.elements.length,source:clean(sourceOf(file,node.init))});
 }
 // Include later Object.assign maps such as the status marks and the
 // native icon name list. Keep the same source locations as literal definitions.
 if(node.type==='CallExpression'&&sourceOf(file,node.callee)==='Object.assign'&&node.arguments[0]?.name==='icons'){
  for(const group of node.arguments.slice(1)){
   if(group.type==='ObjectExpression'){
    for(const prop of group.properties)if(prop.type==='Property')iconDefinitions.push({name:propName(prop.key),expression:sourceOf(file,prop.value),...pos(file,prop.start)});
   }else if(group.type==='CallExpression'&&sourceOf(file,group.callee)==='Object.fromEntries'){
    const map=group.arguments[0],list=map?.callee?.object;
    if(list?.type==='ArrayExpression'&&map.callee.property.name==='map'&&map.arguments[0]?.body?.elements?.[1]?.callee?.name==='nativeIcon'){
     for(const item of list.elements)if(typeof item.value==='string')iconDefinitions.push({name:item.value,expression:"nativeIcon('"+item.value+"')",...pos(file,item.start)});
    }
   }
  }
 }
 if(node.type==='VariableDeclarator'&&propName(node.id)==='icons'&&node.init?.type==='ObjectExpression')for(const prop of node.init.properties)if(prop.type==='Property')iconDefinitions.push({name:propName(prop.key),expression:sourceOf(file,prop.value),...pos(file,prop.start)});
 if(node.type==='AssignmentExpression'&&node.left.type==='MemberExpression'&&sourceOf(file,node.left.object)==='icons')iconDefinitions.push({name:propName(node.left.property),expression:sourceOf(file,node.right),...pos(file,node.start)});
 if(node.type==='AssignmentExpression'&&node.left.type==='MemberExpression'&&/^on(?:click|dblclick|contextmenu|pointerdown|pointerup|pointermove|keydown|keyup|submit|input|change|toggle|touchstart|touchend)$/.test(propName(node.left.property)))interactionBindings.push({bindingType:'event-property',event:propName(node.left.property).slice(2),target:clean(sourceOf(file,node.left.object)),...pos(file,node.start),...functionContext(file,nextStack),source:clean(sourceOf(file,node))});
 // CSS class names assigned by code (both .className =, .classList.add/toggle/replace including spreads, insertAdjacentHTML, and dataset writes).
 if(node.type==='AssignmentExpression'&&node.left.type==='MemberExpression'&&propName(node.left.property)==='className')add('class-assignment',file,node.start,{classExpression:textOf(file,node.right),source:clean(sourceOf(file,node))},nextStack);
 if(node.type==='CallExpression'&&node.callee.type==='MemberExpression'&&/^(?:add|toggle|replace)$/.test(propName(node.callee.property))&&node.callee.object.type==='MemberExpression'&&propName(node.callee.object.property)==='classList'){
  const added=node.arguments.map(a=>a.type==='Literal'&&typeof a.value==='string'?a.value:clean(sourceOf(file,a))).filter(Boolean);
  if(added.length)add('class-assignment',file,node.start,{classExpression:added.join(' '),api:'classList.'+propName(node.callee.property),source:clean(sourceOf(file,node))},nextStack);
 }
 if(node.type==='CallExpression'&&node.callee.type==='MemberExpression'&&propName(node.callee.property)==='insertAdjacentHTML')add('dom-construction',file,node.start,{tag:'insertAdjacentHTML',source:clean(sourceOf(file,node)).slice(0,180),coverageStatus:'STATIC_ONLY'},nextStack);
 if(node.type==='AssignmentExpression'&&node.left.type==='MemberExpression'&&node.left.object.type==='MemberExpression'&&propName(node.left.object.property)==='dataset')add('class-assignment',file,node.start,{classExpression:'data-'+propName(node.left.property),api:'dataset',source:clean(sourceOf(file,node)).slice(0,180)},nextStack);
 for(const [key,val]of Object.entries(node)){
  if(['start','end','loc','range'].includes(key))continue;
  if(Array.isArray(val)){for(const child of val)if(child&&typeof child.type==='string')traverse(child,node,nextStack,file);}
  else if(val&&typeof val.type==='string')traverse(val,node,nextStack,file);
 }
}
for(const file of files){
 currentFile=file;const source=sources.get(file);
 if(file.endsWith('.js')){
  try{traverse(acorn.parse(source,{ecmaVersion:'latest',sourceType:'script',locations:true,allowReturnOutsideFunction:true}),null,[],file);}
  catch(error){parseErrors.push({file,message:error.message});}
 }else if(file.endsWith('.html'))scanHTML(file,source,0,[],'html-document');
}

// Source-owned route identities. These are independently anchored to executable definitions.
function lineOf(file,text){const source=sources.get(file);const offset=source.indexOf(text);if(offset<0)throw Error('Missing route anchor '+file+' '+text);return pos(file,offset);}
function route(name,file,anchor,renderer,extra={}){if(!routeDefinitions.some(r=>r.name===name))routeDefinitions.push({name,...lineOf(file,anchor),renderer,definitionKind:'branch/set',...extra});}
for(const name of ['moments','moment-album','ledger','wallet','favorites','services'])route(name,'public/app.js','const featureNames','<PipiFeatures.render>');
for(const name of ['engine-home','providers','engine-usage','engine-functions','engine-module','role-stickers','role-reminders','role-references','role-schedule'])route(name,'public/engine-ui.js','const names','<PipiEngine.render>');
route('life-workbench','public/engine-ui.js',"name==='life-workbench'",'<PipiLife.render>');
route('role-personas','public/personas.js',"if(name!=='role-personas')",'render');
route('role-persona-detail','public/personas.js',"if(name==='role-persona-detail')",'render');
route('voice-warehouse','public/voice-warehouse.js',"if (name !== 'voice-warehouse')",'render');
route('worldbooks','public/worldbooks.js',"name === 'worldbooks'",'renderShelf');
route('worldbook-detail','public/worldbooks.js',"name === 'worldbook-detail'",'renderBookDetail');
route('contact-more','public/app.js',"if(name==='contact-more')",'renderContactMore');
for(const name of ['stickers','contact-tags','tag-contacts'])route(name,'public/app.js',"if(['stickers','contact-tags','tag-contacts']",name==='stickers'?'renderStickers':'renderContactTags');
route('auth','public/app.js','function renderAuth','renderAuth',{routeType:'gate-renderer',note:'Authentication UI, rendered before authenticated routes; not a showView route.'});
route('first-use-notice','public/first-use-notice.js','function','<first-use notice>',{routeType:'onboarding-overlay',note:'首次使用浮层，不是主视图 data-route。'});
route('/__android/settings','public/android-page.js','function','<PipiAndroidPage>',{routeType:'external-browser-path',note:'Android 管理路径，由 location.href 进入；需原生桥与平台上下文。'});
route('/life-preview.html','public/life-preview.html','<html','<preview>',{routeType:'developer-preview-path'});

const routeCN={chats:'消息',contacts:'通讯录',discover:'发现',me:'我',chat:'聊天',role:'朋友资料',settings:'设置',skins:'外观与皮肤',profile:'个人信息',about:'关于屁屁机',backup:'存储空间与备份入口',memories:'共同记忆','chat-info':'聊天信息','role-config':'好友配置','contact-settings':'资料设置','contact-permissions':'朋友权限',blacklist:'黑名单','chat-search':'查找聊天记录','global-search':'全局搜索','new-friends':'新的朋友','add-friend':'添加朋友','android-keepalive':'后台通知与保活','profile-more':'个人更多资料',status:'当前状态','status-history':'历史状态','status-picker':'选择状态','status-editor':'编辑状态','web-notifications':'网页通知',storage:'存储空间','account-security':'账号与安全','friend-permissions':'朋友权限入口','friend-profile':'朋友资料字段页','contact-more':'朋友更多信息',stickers:'表情库','contact-tags':'标签','tag-contacts':'标签内朋友',moments:'朋友圈','moment-album':'朋友圈相册',ledger:'记账本',wallet:'钱包',favorites:'收藏',services:'服务','engine-home':'模型配置',providers:'服务商与密钥','engine-usage':'用量与日志','engine-functions':'陪伴功能','engine-module':'陪伴功能模块页','role-stickers':'好友表情库','role-reminders':'好友提醒','role-references':'好友参考图','role-schedule':'好友日程','life-workbench':'好友配置预览工作台','role-personas':'设定仓库','role-persona-detail':'设定详情','voice-warehouse':'音色仓库',worldbooks:'世界书','worldbook-detail':'世界书详情',auth:'登录/首次配置','first-use-notice':'首次使用须知','/__android/settings':'Android 设置','/life-preview.html':'开发用生活预览'};
const routePaths={
chats:'底部 消息',contacts:'底部 通讯录',discover:'底部 发现',me:'底部 我',chat:'消息/通讯录 → 好友 → 发消息',role:'通讯录 → 好友',settings:'我 → 设置',skins:'我 → 设置 → 外观与皮肤',profile:'我 → 个人资料卡',about:'我 → 设置 → 关于屁屁机',backup:'我 → 设置 → 存储空间与备份',memories:'好友配置 → 记忆','chat-info':'聊天 → 右上更多','role-config':'朋友资料/聊天信息 → 好友配置','contact-settings':'朋友资料 → 更多','contact-permissions':'资料设置 → 朋友权限',blacklist:'设置/朋友权限 → 通讯录黑名单','chat-search':'聊天信息 → 查找聊天内容','global-search':'消息 → 搜索','new-friends':'通讯录 → 新的朋友','add-friend':'通讯录 → 添加朋友','android-keepalive':'设置 → 后台通知与保活','profile-more':'个人信息 → 更多信息',status:'我 → 当前状态','status-history':'状态 → 历史','status-picker':'我 → 添加状态','status-editor':'状态 → 修改','web-notifications':'设置 → 网页通知',storage:'设置 → 存储空间','account-security':'设置 → 账号与安全','friend-permissions':'设置 → 朋友权限','friend-profile':'朋友资料 → 资料字段','contact-more':'朋友资料 → 更多信息',stickers:'我 → 表情管理','contact-tags':'通讯录 → 标签','tag-contacts':'通讯录 → 标签 → 具体标签',moments:'发现/我/朋友资料 → 朋友圈','moment-album':'我 → 朋友圈',ledger:'服务 → 记账本',wallet:'服务 → 钱包',favorites:'我/聊天更多 → 收藏',services:'我 → 服务','engine-home':'发现/设置 → 模型配置',providers:'模型配置 → 服务商与密钥','engine-usage':'发现 → 用量与日志','engine-functions':'发现 → 陪伴功能','engine-module':'陪伴功能 → 功能模块','role-stickers':'好友配置 → 表情包','role-reminders':'好友提醒/定时提醒列表','role-references':'好友配置 → 照片/参考图','role-schedule':'好友配置 → 日程 → 查看全天日程','life-workbench':'开发预览或 role-config 的共享工作台','role-personas':'通讯录/发现 → 设定仓库','role-persona-detail':'设定仓库 → 设定卡片','voice-warehouse':'我 → 音色仓库',worldbooks:'发现 → 世界书','worldbook-detail':'世界书 → 书卡片',auth:'未登录/首次配置自动显示','first-use-notice':'首次启动显示须知','/__android/settings':'设置 → Android 设置','/life-preview.html':'开发路径直接打开'};
const roleRouteNames=new Set(['chat','role','memories','chat-info','role-config','contact-settings','contact-more','contact-permissions','chat-search','friend-profile','role-stickers','role-reminders','role-references','role-schedule','life-workbench']);
const aliases=[{requested:'model-config',actual:'engine-home',evidence:lineOf('public/engine-ui.js',"if(name==='engine-home')")},{requested:'usage',actual:'engine-usage',evidence:lineOf('public/engine-ui.js',"if(name==='engine-usage')")},{requested:'personas',actual:'role-personas',evidence:lineOf('public/personas.js',"if(name!=='role-personas')")},{requested:'android-settings',actual:'/__android/settings',evidence:lineOf('public/app.js',"case 'android-settings':")},{requested:'sticker-store',actual:'stickers',evidence:lineOf('public/app.js',"if(name==='sticker-store')")}];
for(const r of routeDefinitions){r.label=routeCN[r.name]||r.name;r.entryPath=routePaths[r.name]||'见进入调用清单';r.argument=roleRouteNames.has(r.name)?'{roleId: actual state.roles[].id}':r.name==='engine-module'?'{moduleId: active engine registry id}':['role-persona-detail','worldbook-detail','tag-contacts'].includes(r.name)?'{actual item id/tag value}':r.name==='role-personas'?'{optional folderId}':r.name==='moments'||r.name==='moment-album'?'{optional roleId/filter}':'null/optional route-specific state';r.dataRoute=['first-use-notice','/__android/settings','/life-preview.html'].includes(r.name)?null:r.name;}

// Assign exact function-owned route contexts, then propagate down local helper calls.
const fnMap = new Map(functionDefinitions.map(f=>[f.key,f]));
for(const def of functionDefinitions){
 for(const r of routeDefinitions)if(r.renderer===def.name&&(r.file===def.file||r.file==='public/app.js'&&def.file.startsWith('src/web/app/')))def.routeCandidates.add(r.name);
 const n=def.name;
 const explicit={renderChats:['chats'],renderContacts:['contacts'],renderDiscover:['discover'],renderMe:['me'],renderChat:['chat'],renderAuth:['auth'],renderRole:['role'],renderSettings:['settings'],renderProfile:['profile'],renderProfileMore:['profile-more'],renderStatus:['status'],renderStatusHistory:['status-history'],renderStatusPicker:['status-picker'],renderStatusEditor:['status-editor'],renderSkins:['skins'],renderAbout:['about'],renderBackup:['backup'],renderRoleConfig:['role-config'],renderChatInfo:['chat-info'],renderWebNotifications:['web-notifications'],renderAndroidKeepalive:['android-keepalive'],renderContactMore:['contact-more'],renderBlacklist:['blacklist'],renderContactSettings:['contact-settings'],renderContactPermissions:['contact-permissions'],renderChatSearch:['chat-search'],renderGlobalSearch:['global-search'],renderBookDetail:['worldbook-detail'],renderShelf:['worldbooks'],renderMoments:['moments'],renderMomentAlbum:['moment-album'],renderLedger:['ledger'],renderWallet:['wallet'],renderFavorites:['favorites'],renderServices:['services'],renderFunctionsHub:['engine-functions'],renderModule:['engine-module'],renderFriendlyModule:['engine-module'],renderModels:['providers'],renderRoleMemories:['memories']};
 if(explicit[n])explicit[n].forEach(r=>def.routeCandidates.add(r));
}
const defsByFileName = new Map();
for(const d of functionDefinitions){const k=d.file+'::'+d.name;const list=defsByFileName.get(k)||[];list.push(d);defsByFileName.set(k,list);}
for(const call of callSites){const f=fnMap.get(call.functionKey);if(f){for(const target of defsByFileName.get(call.file+'::'+call.name)||[])f.calls.push(target.key);}}
for(let pass=0;pass<20;pass++){let changed=false;for(const fn of functionDefinitions)for(const key of fn.calls)for(const r of fn.routeCandidates){const target=fnMap.get(key);if(!target.routeCandidates.has(r)){target.routeCandidates.add(r);changed=true;}}if(!changed)break;}
function contextRoutes(rec){const exact=[...fnMap.get(rec.functionKey)?.routeCandidates||[]];return exact.length?{routes:exact,contextConfidence:'local-function-call-graph'}:{routes:fileRoutes[rec.file]||['global/shared'],contextConfidence:'file-scope-candidates'};}
function priority(rec){const routes=(rec.routes||[]).map(r=>r.split(':')[0]);if(routes.some(r=>['boot/global','global/shared','chats','contacts','discover','me','auth'].includes(r)))return 'L1';if(routes.some(r=>['chat','chat-info','chat-search'].includes(r)))return 'L2';if(routes.some(r=>['settings','profile','profile-more','skins','about','engine-home','providers','role','role-config','worldbooks','worldbook-detail','role-personas','role-persona-detail','voice-warehouse','account-security','storage','backup','engine-module','contact-settings','contact-permissions','contact-more','friend-profile','friend-permissions','blacklist','web-notifications','android-keepalive','status','status-picker','status-editor','status-history','add-friend','new-friends'].includes(r))||rec.categories?.includes('control')||rec.kind==='surface-call'&&rec.api!=='toast')return 'L3';return 'L4';}
for(const rec of records){Object.assign(rec,contextRoutes(rec));rec.priority=priority(rec);rec.coverageStatus||='STATIC_ONLY';}
for(const rec of routeDefinitions){rec.priority=priority({routes:[rec.name]});rec.coverageStatus='STATIC_ONLY';}

// Every source icon resource, inline SVG and use site; dynamic helper names stay explicit.
const iconFiles=walkFiles(path.join(root,'public/icons')).filter(p=>/\.(svg|png|webp|jpe?g|gif|ico)$/i.test(p)).map(rel).sort();
const vendorIcons=walkFiles(path.join(root,'public/vendor/native-icons')).filter(p=>p.endsWith('.svg')&&!p.includes(path.sep+'originals'+path.sep)).map(rel).sort();
const iconResources=iconFiles.map(file=>({file,url:'/'+file.slice(7),type:path.extname(file).slice(1),bytes:fs.statSync(path.join(root,file)).size,sha256:crypto.createHash('sha256').update(fs.readFileSync(path.join(root,file))).digest('hex'),usageSites:[]}));
const iconUses=[];
const byCallLocation=new Map(callSites.map(x=>[x.file+'@'+x.offset,x.node]));
function literals(expr){
 if(expr?.type==='ConditionalExpression')return [...literals(expr.consequent),...literals(expr.alternate)];
 return expr?.type==='Literal'&&typeof expr.value==='string'?[expr.value]:[];
}
for(const [file,source] of sources){
 const re=/(?:\/?(?:public\/)?icons\/[a-zA-Z0-9_./-]+\.(?:svg|png|webp|jpg|gif)|\/vendor\/native-icons\/[a-zA-Z0-9_.-]+\.svg)/g;let m;
 while((m=re.exec(source)))iconUses.push({kind:'literal-resource-url',...pos(file,m.index),url:m[0].replace(/^public\//,'/'),context:clean(source.slice(Math.max(0,m.index-100),m.index+160))});
}
for(const rec of records.filter(r=>r.kind==='helper-call'&&r.category==='icon-use')){
 const arg=rec.arguments[0]||'',expr=byCallLocation.get(rec.file+'@'+rec.offset)?.arguments[0];
 const isStatic=expr?.type==='Literal'&&typeof expr.value==='string';
 const resourceFactory=['assetIcon','uiIcon'].includes(rec.helper)||rec.helper==='nativeIcon';
 const base=rec.helper==='nativeIcon'&&rec.file==='public/app.js'?'/vendor/native-icons/':'/icons/ui/';
 // Enumerate both arms. A missing file can hide behind a transaction type.
 if(resourceFactory&&!isStatic)for(const variant of new Set(literals(expr))){
  iconUses.push({kind:'conditional-resource',...pos(rec.file,rec.offset),helper:rec.helper,argument:variant,url:base+variant+'.svg',routes:rec.routes});
 }
 const mapsInline=['public/model-settings.js','public/life-ui.js'].includes(rec.file)&&rec.helper==='icon';
 iconUses.push({kind:'icon-helper-call',...pos(rec.file,rec.offset),helper:rec.helper,argument:arg,url:isStatic&&resourceFactory?base+arg+'.svg':null,targetKind:resourceFactory?'resource-file':mapsInline?'inline-svg-map':'icons-or-local-factory',dynamic:!isStatic,routes:rec.routes,context:rec.function});
}
const finalIconMap=new Map();for(const def of iconDefinitions)if(def.file==='public/app.js')finalIconMap.set(def.name,def);
for(const [file,source] of sources){if(!file.endsWith('.js'))continue;const re=/\b(?:P\(\)\.)?icons(?:\.([A-Za-z_$][\w$]*)|\[([^\]]+)\])/g;let m;while((m=re.exec(source))){
 const name=m[1]||m[2],isDefinition=/^\s*=(?!=)/.test(source.slice(m.index+m[0].length)),def=finalIconMap.get(name),factory=def&&/^(assetIcon|nativeIcon)\('([^']+)'/.exec(def.expression),url=factory?(factory[1]==='nativeIcon'?'/vendor/native-icons/':'/icons/ui/')+factory[2]+'.svg':null;
 iconUses.push({kind:isDefinition?'icon-map-assignment':'icon-map-reference',...pos(file,m.index),name,dynamic:!m[1],url,definition:def?{file:def.file,line:def.line,expression:def.expression}:null,context:clean(source.slice(Math.max(0,m.index-60),m.index+120))});
}}
for(const res of iconResources)res.usageSites=iconUses.filter(u=>u.url?.split('?')[0]===res.url).map(u=>({file:u.file,line:u.line,column:u.column,kind:u.kind}));

// Active engine schema settings: metadata is parsed without loading/starting any application module.
const schemaSettings=[];
const activeModuleIds=['waiting','schedule','voice','selfie','outreach','life-moments','memory','segments','actions','compression','caption','scheduler'];
function staticValue(n){if(!n)return undefined;if(n.type==='Literal')return n.value;if(n.type==='UnaryExpression'&&n.operator==='-'&&n.argument.type==='Literal')return -n.argument.value;if(n.type==='ArrayExpression')return n.elements.map(staticValue);if(n.type==='ObjectExpression')return Object.fromEntries(n.properties.filter(p=>p.type==='Property').map(p=>[propName(p.key),staticValue(p.value)]));return '<expression>';}
for(const moduleId of activeModuleIds){
 const file='lib/engine/modules/'+moduleId+'.cjs',source=read(file);sources.set(file,source);
 const ast=acorn.parse(source,{ecmaVersion:'latest'});
 const variables=new Map();
 for(const node of ast.body)if(node.type==='VariableDeclaration')
  for(const decl of node.declarations)if(decl.id.type==='Identifier')variables.set(decl.id.name,decl.init);
 function schemaArray(n){
  if(n.type==='Identifier')return schemaArray(variables.get(n.name));
  if(n.type!=='ArrayExpression')throw Error('Unsupported schema expression '+file+' '+n.type);
  const result=[];
  for(const setting of n.elements){
   if(setting.type==='ObjectExpression')result.push({node:setting,data:staticValue(setting)});
   else if(setting.type==='SpreadElement'&&setting.argument.type==='CallExpression'&&callName(setting.argument.callee)==='map'&&setting.argument.callee.object.type==='ArrayExpression'){
    const input=setting.argument.callee.object,fn=setting.argument.arguments[0],keys=fn.params[0].elements.map(propName);
    for(const element of input.elements){const values=staticValue(element),bound=Object.fromEntries(keys.map((key,i)=>[key,values[i]])),body=fn.body;
     const data=Object.fromEntries(body.properties.map(p=>[propName(p.key),p.value.type==='Identifier'?bound[p.value.name]:staticValue(p.value)]));result.push({node:element,data});}
   }else throw Error('Unsupported schema element '+file+' '+setting.type);
  }
  return result;
 }
 // Only the exported module describes controls. A local {settings} in a
 // scheduling ticket is runtime data, not another settings schema.
 const exported=ast.body.map(node=>node.expression).find(expr=>expr?.type==='AssignmentExpression'&&
  expr.left.object?.name==='module'&&expr.left.property?.name==='exports')?.right;
 const settings=exported?.properties?.find(p=>p.type==='Property'&&propName(p.key)==='settings');
 if(!settings)throw Error('Missing exported settings in '+file);
 for(const setting of schemaArray(settings.value)){
  const data=setting.data;
  if(!data.key)throw Error('Missing setting key in '+file);
  schemaSettings.push({moduleId,...pos(file,setting.node.start),...data,source:clean(source.slice(setting.node.start,setting.node.end)),selector:'#engine-module-form [name="'+data.key+'"]',route:'engine-module:'+moduleId,coverageStatus:'STATIC_ONLY',roleOnly:!!data.roleOnly,priority:'L3'});
 }
}

// Additional source-driven finite enumerations are expanded separately, not merged into template-site counts.
const enumerations=[];
for(const call of callSites){
 if(call.name==='map'&&call.node.callee.type==='MemberExpression'&&call.node.callee.object.type==='ArrayExpression'){
  const array=call.node.callee.object,values=staticValue(array);
  if(values.some(v=>v!==null&&v!==undefined))enumerations.push({kind:'finite-literal-map',...pos(call.file,array.start),function:call.function,routes:contextRoutes(call).routes,values,instanceCount:values.length,source:clean(sourceOf(call.file,array))});
 }
}
for(const item of namedEnumerations)enumerations.push({...item,routes:fileRoutes[item.file]||['global/shared']});
const inlineSvgFragments=literalPools.filter(l=>/<(?:path|circle|rect|polygon)\b/.test(l.node.value)&&!/<svg\b/.test(l.node.value)).map(l=>({...pos(l.file,l.node.start),...functionContext(l.file,l.stack),source:l.node.value}));
for(const fragment of inlineSvgFragments)Object.assign(fragment,contextRoutes(fragment));
for(const binding of interactionBindings){Object.assign(binding,contextRoutes(binding));binding.priority=priority(binding);}
const rawTagReconciliation={rawCounts:{button:0,input:0,textarea:0,select:0,details:0,dialog:0,svg:0},matchedCounts:{button:0,input:0,textarea:0,select:0,details:0,dialog:0,svg:0},nonUITokens:[],unmatched:[]};
for(const file of files.filter(f=>/\.(?:js|html)$/.test(f))){const source=sources.get(file);for(const match of source.matchAll(/<(button|input|textarea|select|details|dialog|svg)\b/g)){
 const tag=match[1];rawTagReconciliation.rawCounts[tag]++;
 if(records.some(r=>r.file===file&&r.offset===match.index&&r.tag===tag))rawTagReconciliation.matchedCounts[tag]++;
 else if(file==='src/web/app/media-upload.js'&&tag==='svg'&&source.slice(match.index-20,match.index).includes('startsWith'))rawTagReconciliation.nonUITokens.push({...pos(file,match.index),tag,reason:'MIME sniffing prefix string, not SVG UI markup.'});
 else if(tag==='button'&&file==='src/web/app/settings-pages.js'&&callSites.some(site=>{
  if(site.file!==file||site.name!=='replace'||site.node.arguments[0]?.value!=='<button ')return false;
  const [from,to]=site.node.arguments,parts=to?.type==='ConditionalExpression'?[from,to.consequent,to.alternate]:[from,to];
  return parts.every(p=>p?.type==='Literal'&&['<button ','<button disabled '].includes(p.value))&&parts.some(p=>p.start+1===match.index);
 }))rawTagReconciliation.nonUITokens.push({...pos(file,match.index),tag,reason:'Existing button prefix replacement for paired mode creates no new element.'});
 else rawTagReconciliation.unmatched.push({...pos(file,match.index),tag,source:source.slice(match.index,match.index+180)});
}}
if(rawTagReconciliation.unmatched.length)throw Error('Unmatched required raw HTML sites: '+JSON.stringify(rawTagReconciliation.unmatched));

// Attach minimal measured facts from this run's evidence index, with no cookies/tokens.
const runtimeObservations=[];
const runtimeIndexFile=path.join(out,'RUNTIME_VERIFICATION_INDEX.md');
if(fs.existsSync(runtimeIndexFile)){
 const lines=fs.readFileSync(runtimeIndexFile,'utf8').split(/\r?\n/);
 for(let i=0;i<lines.length;i++){
  const line=lines[i];if(!/^\| (?:Core|Features|Social) \|/.test(line))continue;
  const cols=line.split('|').slice(1,-1).map(clean),match=/\[([^\]]+)\]\(([^)]+)\)/.exec(cols[3]||'');
  if(cols.length<6||!match)continue;
  const viewport=/\b(\d+)×(\d+)\b/.exec(cols[1]),skin=cols[1].split(' ')[0],screenshot=match[2];
  runtimeObservations.push({id:'RUN-'+String(runtimeObservations.length+1).padStart(4,'0'),probe:cols[0],skin,viewport:viewport?[Number(viewport[1]),Number(viewport[2])]:null,route:cols[2],scene:match[1],screenshot,screenshotExists:fs.existsSync(path.join(out,screenshot)),expandedDetails:Number(cols[4]),how:cols[5],status:'OBSERVED_RENDER_ONLY',evidenceIndex:'RUNTIME_VERIFICATION_INDEX.md:'+String(i+1)});
 }
}
let fixtureBindings={};
const fixtureFile=path.join(out,'features/fixture-session.json');
if(fs.existsSync(fixtureFile)){const data=JSON.parse(fs.readFileSync(fixtureFile));fixtureBindings={source:'features/fixture-session.json',scope:'Synthetic isolated local fixture; not production IDs.',roleId:data.roleId,bookId:data.bookId,personaId:data.personaId,folderId:data.folderId};}
for(const r of routeDefinitions){r.observedRenderEvidenceIds=runtimeObservations.filter(x=>x.route===r.name&&x.screenshotExists).map(x=>x.id);r.runtimeStatus=r.observedRenderEvidenceIds.length?'OBSERVED_RENDER_ONLY':'NOT_OBSERVED';if(roleRouteNames.has(r.name)&&fixtureBindings.roleId)r.exampleArgument=fixtureBindings.roleId;if(r.name==='worldbook-detail')r.exampleArgument=fixtureBindings.bookId;if(r.name==='role-persona-detail')r.exampleArgument=fixtureBindings.personaId;if(r.name==='role-personas')r.exampleArgument={folderId:fixtureBindings.folderId};}
const firstUseEntry=routeDefinitions.find(r=>r.name==='first-use-notice');
firstUseEntry.observedRenderEvidenceIds=runtimeObservations.filter(r=>/first-use|first-notice/.test(r.scene)&&r.screenshotExists).map(r=>r.id);
firstUseEntry.runtimeStatus=firstUseEntry.observedRenderEvidenceIds.length?'OBSERVED_OVERLAY_ONLY':'NOT_OBSERVED';
routeDefinitions.find(r=>r.name==='android-keepalive').runtimeQualification='Production Web view with mocked native-host responses; OS settings not opened.';
routeDefinitions.find(r=>r.name==='/__android/settings').runtimeStatus='NATIVE_HOST_REQUIRED';
routeDefinitions.find(r=>r.name==='/life-preview.html').runtimeStatus='RELEASE_HTTP_404';
const hiddenAndSpecialSurfaces=[
 {id:'HID-001',selector:'.vg-surface',route:'chat',source:lineOf('public/voice-hold.js',"surface.className = 'vg-surface'"),states:['voice','cancel','text','opening-microphone','recording','60s-capped','stt-unavailable'],status:'DOM_CREATED_PROGRAMMATICALLY',note:'全屏录音层由createElement创建；两套皮肤均须透底可见聊天，data-mode三态必须分别实测。'},
 {id:'HID-002',selector:'.voice-confirm-card',route:'chat',source:lineOf('src/web/app/voice-session.js','<section class="modal-sheet voice-confirm-card"'),states:['loading','recognized-editable','error','original-audio','confirm-disabled','confirm-enabled'],status:'IN_TEMPLATE_REGISTRY',note:'转文字确认卡含独立textarea、错误和三按钮。'},
 {id:'HID-003',selector:'.rp-sheet .rp-voice-list',route:'role-persona-detail',source:lineOf('public/personas.js','function chooseVoice'),style:lineOf('public/voice-warehouse.css','#overlay .rp-voice-list'),states:['no-model','disabled-model','unassigned','loading','empty','error','selection','preview','same-source-switch','manual','default','save-conflict'],status:'DYNAMIC_CLASS_SHEET',note:'人设档案的「声音与模型」打开贴底音色选择窗。核对渠道提示，试听不误选，选择后回填并关闭。同渠道换音色保留来源，手填或默认清除来源，跨端冲突保留草稿。'},
 {id:'HID-004',selector:'.life-crop-dialog',route:'profile/role-config',source:lineOf('public/life-crop.js',"createElement('dialog')"),states:['open','drag','zoom','cancel','confirm'],status:'DOM_CREATED_PROGRAMMATICALLY',note:'裁剪原生dialog由脚本创建，走openChildDialog或openModal fallback。'},
 {id:'HID-005',selector:'.bubble-menu / .message-selection-toolbar',route:'chat',source:lineOf('src/web/app/chat-actions.js','bubble-menu'),states:['text-bubble','voice-bubble','image-bubble','dark-wallpaper','multi-select'],status:'DOM_CREATED_PROGRAMMATICALLY',note:'聊天长按气泡菜单与多选底栏；不得越出顶栏/输入栏，无错位菱形箭头，多指取消无残留。'},
 {id:'HID-006',selector:'.pipi-picker-sheet',route:'global/shared',source:lineOf('public/app.js','pipi-picker-sheet'),states:['select','date','month','time','nested-under-page-editor'],status:'DOM_CREATED_PROGRAMMATICALLY',note:'四类底部选择器；二级弹出时必须保留父全屏页壁纸，底边贴齐视口，320px日历格≥44×44。'},
 {id:'HID-007',selector:'.life-view-dialog / .rp-replace-dialog / .schedule-wardrobe-dialog',route:'role-config/role-personas',source:lineOf('public/life-ui.js','life-view-dialog'),states:['open','confirm','cancel'],status:'DIALOG_OR_MODAL',note:'居中浮窗与底部表单抽屉不冲突，遮罩清晰，按钮≥44×44。'},
 {id:'HID-008',selector:'.classic-entry-sheet / .chat-background-editor / .contact-remark-editor / .offline-banner / #toast',route:'global/shared',source:lineOf('public/classic-entries.js',"classList.add('classic-entry-sheet')"),states:['bottom-anchored','light-wallpaper','dark-wallpaper','offline'],status:'DYNAMIC_CLASS_SHEET',note:'全部底部抽屉（含暂未开放说明、聊天背景、备注标签）必须贴齐视口底边（top:auto;bottom:0），严禁贴顶悬空或底边露壁纸。'},
 {id:'HID-009',selector:'.rp-city-sheet',route:'role-persona-detail',source:lineOf('public/personas.js','function chooseCity'),style:lineOf('public/personas.css','.page-editor.rp-city-sheet'),states:['unset','domestic','overseas','search','custom','keyboard','dismiss'],status:'DYNAMIC_CLASS_SHEET',note:'地区抽屉用三列宫格，搜索支持城市、首字母、省份或国家。点选或按回车直接回填，遮罩和返回取消。'},
 {id:'HID-010',selector:'.wb-preview-sheet',route:'worldbooks/worldbook-detail',source:lineOf('public/worldbooks.js','function openTester'),style:lineOf('public/worldbooks.css','.wb-preview-sheet'),states:['global','role','book','paused','selected','skipped','unmatched','recent','dismiss'],status:'DYNAMIC_CLASS_SHEET',note:'从顶栏测触发进入。按朋友模拟，详情仅列本书，保留真实总预算。关闭时取消待发预览。'},
 {id:'HID-011',selector:'.wb-entry-form / .wb-writer',route:'worldbook-detail',source:lineOf('public/worldbooks.js','function openEntryModal'),style:lineOf('public/worldbooks.css','.wb-entry-form'),states:['constant','keyword','chips','regex','advanced','writer','keyboard','return'],status:'DYNAMIC_CLASS_SHEET',note:'蓝灯常驻、绿灯关键词，未按回车的词也保存。全屏写返回后检查正文、字数、预算和进阶参数。'},
 {id:'HID-012',selector:'.vw-sheet',route:'voice-warehouse',source:lineOf('public/voice-warehouse.js','function openAddSheet'),style:lineOf('public/voice-warehouse.css','.vw-sheet-tip'),states:['add','preview','duplicate','edit','delete','favorite','return','reload'],status:'DYNAMIC_CLASS_SHEET',note:'我 → 音色仓库。核对手填音色 ID、底部提示和水滴皮肤的分组标题、卡片小字。收藏回包迟到时已删音色不重现，返回「我」并刷新后数量仍正确。'}
];

// Real balanced-brace multi-line CSS rule parser for skin coverage auditing (handles nested @media/@supports, multi-line selectors, and exact CSS token boundaries).
function parseCssRules(file, cssText) {
 const stripped = cssText.replace(/\/\*[\s\S]*?\*\//g, m => m.replace(/[^\n]/g, ' '));
 const rules = [];
 const stack = [];
 let i = 0, len = stripped.length;
 function skipWs() { while (i < len && /\s/.test(stripped[i])) i++; }
 function readUntil(stopChars) {
  const start = i; let quote = '';
  while (i < len) {
   const ch = stripped[i];
   if (quote) { if (ch === '\\') { i += 2; continue; } if (ch === quote) quote = ''; i++; continue; }
   if (ch === '"' || ch === "'") { quote = ch; i++; continue; }
   if (stopChars.includes(ch)) break;
   i++;
  }
  return { text: stripped.slice(start, i), start };
 }
 function splitSelectors(raw) {
  const out = []; let depth = 0, quote = '', cur = '';
  for (let k = 0; k < raw.length; k++) {
   const ch = raw[k];
   if (quote) { cur += ch; if (ch === '\\') { cur += raw[++k] || ''; continue; } if (ch === quote) quote = ''; continue; }
   if (ch === '"' || ch === "'") { quote = ch; cur += ch; continue; }
   if (ch === '(' || ch === '[') depth++;
   else if (ch === ')' || ch === ']') depth = Math.max(0, depth - 1);
   if (ch === ',' && depth === 0) { if (cur.trim()) out.push(clean(cur)); cur = ''; }
   else cur += ch;
  }
  if (cur.trim()) out.push(clean(cur));
  return out;
 }
 function parseDecls(body) {
  const decls = []; let quote = '', depth = 0, cur = '';
  for (let k = 0; k <= body.length; k++) {
   const ch = body[k] || ';';
   if (quote) { cur += ch; if (ch === '\\') { cur += body[++k] || ''; continue; } if (ch === quote) quote = ''; continue; }
   if (ch === '"' || ch === "'") { quote = ch; cur += ch; continue; }
   if (ch === '(') depth++; else if (ch === ')') depth = Math.max(0, depth - 1);
   if (ch === ';' && depth === 0) {
    const colon = cur.indexOf(':');
    if (colon > 0) decls.push({ prop: cur.slice(0, colon).trim().toLowerCase(), value: clean(cur.slice(colon + 1)) });
    cur = '';
   } else cur += ch;
  }
  return decls;
 }
 while (i < len) {
  skipWs(); if (i >= len) break;
  if (stripped[i] === '}') { stack.pop(); i++; continue; }
  const header = readUntil('{;');
  const term = stripped[i]; i++;
  if (term === ';') continue;
  const h = clean(header.text);
  const line = stripped.slice(0, header.start).split('\n').length;
  if (h.startsWith('@')) {
   if (/^@(?:media|supports|layer|container|document)\b/i.test(h)) stack.push(h);
   else {
    let depth = 1, quote = '';
    while (i < len && depth > 0) {
     const ch = stripped[i++];
     if (quote) { if (ch === '\\') i++; else if (ch === quote) quote = ''; continue; }
     if (ch === '"' || ch === "'") quote = ch;
     else if (ch === '{') depth++; else if (ch === '}') depth--;
    }
   }
   continue;
  }
  const bodyStart = i; let depth = 1, quote = '';
  while (i < len && depth > 0) {
   const ch = stripped[i++];
   if (quote) { if (ch === '\\') i++; else if (ch === quote) quote = ''; continue; }
   if (ch === '"' || ch === "'") quote = ch;
   else if (ch === '{') depth++; else if (ch === '}') depth--;
  }
  const body = stripped.slice(bodyStart, i - 1);
  rules.push({ file, line, atRule: stack.join(' && '), selectors: splitSelectors(h), declarations: parseDecls(body) });
 }
 return rules;
}

const cssFilesList = files.filter(f => f.endsWith('.css'));
const parsedCssRules = cssFilesList.flatMap(f => parseCssRules(f, sources.get(f)));
const waterdropBgTokens = new Set();
const tokenExtractRe = /[.#][a-zA-Z_-][a-zA-Z0-9_-]*/g;
for (const rule of parsedCssRules) {
 const hasBgDecl = rule.declarations.some(d => d.prop === 'background' || d.prop === 'background-color');
 if (!hasBgDecl) continue;
 for (const sel of rule.selectors) {
  if (!sel.includes('data-skin="waterdrop"') && !sel.includes("data-skin='waterdrop'")) continue;
  for (const tok of sel.match(tokenExtractRe) || []) waterdropBgTokens.add(tok);
 }
}
const neutralOpaqueRe = /^(?:#fff(?:fff)?|white|#f[0-9a-f]{2}|#f[0-9a-f]{5}|#e[0-9a-f]{2}|#e[0-9a-f]{5}|#d[0-9a-f]{2}|#d[0-9a-f]{5}|var\(--bg-surface\)|var\(--bg-subtle\))(?:\s*!important)?$/i;
const neutralColorOnly = val => {
 const m = val.match(/#([0-9a-f]{3}|[0-9a-f]{6})\b/i);
 if (!m) return neutralOpaqueRe.test(val);
 let h = m[1].toLowerCase();
 if (h.length === 3) h = h[0]+h[0]+h[1]+h[1]+h[2]+h[2];
 const r = parseInt(h.slice(0,2),16), g = parseInt(h.slice(2,4),16), b = parseInt(h.slice(4,6),16);
 return Math.max(r,g,b) >= 210 && (Math.max(r,g,b) - Math.min(r,g,b)) <= 24;
};
const cssOpaqueLeaks = [];
const cssUnblurredWaterdropCards = [];
const cssBottomSheetRules = [];
const bottomSheetClasses = ['classic-entry-sheet','chat-background-editor','contact-remark-editor','model-sheet','usage-sheet','skin-activation-sheet','pt-settings-sheet','pipi-picker-sheet','wardrobe-import-dialog','sheet-actions'];
for (const rule of parsedCssRules) {
 for (const sel of rule.selectors) {
  const isWd = sel.includes('data-skin="waterdrop"') || sel.includes("data-skin='waterdrop'");
  const isClassicOnly = sel.includes('data-skin="classic"') || sel.includes("data-skin='classic'") || sel.includes('not([data-skin="waterdrop"])');
  if (!isWd && !isClassicOnly && !rule.file.includes('waterdrop')) {
   const bgDecl = rule.declarations.find(d => (d.prop === 'background' || d.prop === 'background-color') && neutralColorOnly(d.value));
   if (bgDecl) {
    const tokens = sel.match(tokenExtractRe) || [];
    const lastTok = tokens[tokens.length - 1];
    if (lastTok && !waterdropBgTokens.has(lastTok) && !/skin-stage|skin-swatch|avatar-empty|message-failure|emoji-drag|modal-handle|pipi-picker-handle|redpacket-panel-handle|usage-log-row/.test(lastTok)) {
     cssOpaqueLeaks.push({ file: rule.file, line: rule.line, token: lastTok, declaration: bgDecl.prop + ':' + bgDecl.value, selector: sel.slice(0, 120) });
    }
   }
  }
  if (isWd) {
   const bf = rule.declarations.find(d => d.prop === 'backdrop-filter' && d.value.includes('--ui-card-filter'));
   if (bf) cssUnblurredWaterdropCards.push({ file: rule.file, line: rule.line, snippet: sel.slice(0, 140) });
  }
  for (const cls of bottomSheetClasses) {
   if (new RegExp('\\.' + cls + '(?![a-zA-Z0-9_-])').test(sel)) {
    const geom = rule.declarations.filter(d => ['position','top','bottom','left','right','width','height','max-height'].includes(d.prop));
    if (geom.length) cssBottomSheetRules.push({ className: cls, file: rule.file, line: rule.line, snippet: sel.slice(0, 90) + ' { ' + geom.map(d => d.prop + ':' + d.value).join('; ') + ' }' });
   }
  }
 }
}
const cssSkinCoverageAudit = {
 parsedCssRuleCount: parsedCssRules.length,
 unoverriddenClassicOpaqueCount: cssOpaqueLeaks.length,
 unblurredWaterdropCardBlockCount: cssUnblurredWaterdropCards.length,
 bottomSheetGeometryRuleCount: cssBottomSheetRules.length,
 cssOpaqueLeaks,
 cssUnblurredWaterdropCards,
 cssBottomSheetRules
};
const routeVariants=[
 ...['outreach','scheduler','schedule','actions','voice','selfie','memory','waiting','segments'].map(value=>({route:'engine-module',argument:value,kind:'visible-module',...lineOf('public/engine-ui.js','const FN_GROUPS')})),
 ...['life-moments','compression','caption'].map(value=>({route:'engine-module',argument:value,kind:value==='caption'?'redirect-to-engine-home':'non-hub-schema-module',...lineOf('public/engine-ui.js',"if(name==='engine-module'&&arg==='caption')")})),
 ...['basic','schedule','interaction','memory','stickers','photo','wardrobe','moments'].map(value=>({route:'role-config',tab:value,argument:fixtureBindings.roleId,kind:'friend-config-tab',...lineOf('public/life-ui.js','const categories =')})),
 ...['chat','stt','tts','image','embedding','rerank'].map(value=>({route:'providers',tab:value,kind:'provider-category',...lineOf('public/model-settings.js','const categories=')})),
 ...['mine','market'].map(value=>({route:'role-personas',tab:value,kind:'persona-tab',...lineOf('public/personas.js','function renderTabs')})),
 ...['usage','logs'].map(value=>({route:'engine-usage',tab:value,kind:'usage-tab',...lineOf('public/usage-ui.js','const fresh=')})),
 ...['select','date','month','time'].map(value=>({route:'global/shared',pickerKind:value,kind:'picker-variant',...lineOf('public/picker-sheet.js','function field')})),
 ...['setup','login','connection-error'].map(value=>({route:'auth',state:value,kind:'auth-gate',...lineOf('public/app.js','function renderAuth')}))
];

// Display IDs follow source order within this snapshot. They shift after insertions.
records.sort((a,b)=>a.file.localeCompare(b.file)||a.offset-b.offset||a.kind.localeCompare(b.kind));
const counters={};for(const rec of records){const prefix={'dom-template':'DOM','helper-call':'HLP','surface-call':'OVL','dom-construction':'CRT','class-assignment':'CLS'}[rec.kind];rec.id=prefix+'-'+String(counters[prefix]=(counters[prefix]||0)+1).padStart(5,'0');}
// Exact cross-revision candidates. A changed template requires a new review.
const reviewMatches=new Map();
for(const rec of records){
  const signature=JSON.stringify([rec.kind,rec.file,rec.function,rec.source||rec.classExpression||rec.origin||'']);
  rec.reviewKey=crypto.createHash('sha256').update(signature).digest('hex').slice(0,24);
  reviewMatches.set(rec.reviewKey,(reviewMatches.get(rec.reviewKey)||0)+1);
}
for(const rec of records)rec.reviewKeyCount=reviewMatches.get(rec.reviewKey);
routeDefinitions.sort((a,b)=>a.name.localeCompare(b.name));routeDefinitions.forEach((r,i)=>r.id='RTE-'+String(i+1).padStart(3,'0'));
iconResources.forEach((r,i)=>r.id='ICO-'+String(i+1).padStart(4,'0'));
iconUses.forEach((r,i)=>r.id='IUS-'+String(i+1).padStart(4,'0'));
schemaSettings.forEach((r,i)=>r.id='SCH-'+String(i+1).padStart(4,'0'));
enumerations.forEach((r,i)=>r.id='ENU-'+String(i+1).padStart(4,'0'));
inlineSvgFragments.forEach((r,i)=>r.id='ISF-'+String(i+1).padStart(4,'0'));
iconDefinitions.forEach((r,i)=>r.id='IDE-'+String(i+1).padStart(4,'0'));
interactionBindings.forEach((r,i)=>r.id='EVT-'+String(i+1).padStart(4,'0'));

const dom=records.filter(r=>r.kind==='dom-template');
const countBy=(list,key)=>Object.fromEntries([...new Set(list.map(key))].sort().map(value=>[value,list.filter(x=>key(x)===value).length]));
const controlSub = r => r.tag==='input'?'input:'+(r.attributes.type?.includes('EXPR')?'dynamic':r.attributes.type||'text'):r.tag;
const buttonType = r=>r.attributes.role==='switch'?'switch-button':/danger|delete/.test(r.attributes.class||'')?'danger':/back-btn/.test(r.attributes.class||'')?'back':/close|cancel/.test(r.attributes.class||'')?'close/cancel':/nav-text/.test(r.attributes.class||'')?'header-text':/tab/.test(r.attributes.class||'')?'tab':/cell|row/.test(r.attributes.class||'')?'list-row':/primary/.test(r.attributes.class||'')?'primary':/secondary/.test(r.attributes.class||'')?'secondary':/icon-btn/.test(r.attributes.class||'')?'icon':'other';
const metrics={
 sourceFiles:files.length,sourceJSFiles:files.filter(f=>f.endsWith('.js')).length,parsedJSFiles:files.filter(f=>f.endsWith('.js')).length-parseErrors.length,parseErrors,
 routes:routeDefinitions.filter(r=>!r.routeType).length,allRouteAndGateEntries:routeDefinitions.length,
 sourceRecords:records.length,recordsByKind:countBy(records,r=>r.kind),domTemplateSites:dom.length,
 surfaceCalls:records.filter(r=>r.kind==='surface-call').length,surfaceCallsByAPI:countBy(records.filter(r=>r.kind==='surface-call'),r=>r.api),
 surfaceTemplateSites:dom.filter(r=>r.categories.includes('surface')).length,
 detailsTemplateSites:dom.filter(r=>r.tag==='details').length,collapsibleHelperCalls:records.filter(r=>r.kind==='helper-call'&&r.category==='collapsible').length,
 subtabTemplateSites:dom.filter(r=>r.categories.includes('subtab')).length,
 buttonsTemplateSites:dom.filter(r=>r.categories.includes('button')).length,buttonClasses:countBy(dom.filter(r=>r.categories.includes('button')),buttonType),
 clickableHelperCalls:records.filter(r=>r.kind==='helper-call'&&['button','switch'].includes(r.category)).length,
 controlsTemplateSites:dom.filter(r=>r.categories.includes('control')&&r.tag!=='option').length,controlTypes:countBy(dom.filter(r=>r.categories.includes('control')),controlSub),
 inputPickerHelperCalls:records.filter(r=>r.kind==='helper-call'&&['input','picker','schema-field'].includes(r.category)).length,
 schemaFieldDefinitions:schemaSettings.length,publicSchemaFieldDefinitions:schemaSettings.filter(s=>!s.roleOnly).length,
 inlineSvgTemplateSites:dom.filter(r=>r.tag==='svg').length,inlineSvgFragmentLiterals:literalPools.filter(l=>/<(?:path|circle|rect|polygon)\b/.test(l.node.value)&&!/<svg\b/.test(l.node.value)).length,
 iconResources:iconResources.length,svgIconResources:iconResources.filter(i=>i.type==='svg').length,vendorNativeSvgResources:vendorIcons.length,
 iconUseSites:iconUses.length,iconUseTypes:countBy(iconUses,u=>u.kind),unresolvedDynamicIconUseSites:iconUses.filter(u=>u.dynamic).length,
 visualTemplateSites:dom.filter(r=>r.categories.includes('visual')).length,containerTemplateSites:dom.filter(r=>r.categories.includes('container')).length,
 containerClassFamilies:[...new Set(dom.filter(r=>r.categories.includes('container')).flatMap(r=>(r.attributes.class||'').split(/\s+/).filter(c=>/^[a-zA-Z_][\w-]*$/.test(c)&&c!=='EXPR')))].length,
 formSupportTemplateSites:dom.filter(r=>r.categories.includes('form-support')).length,
 priorityRecordCounts:countBy(records,r=>r.priority),finiteLiteralMapEnumerations:enumerations.length,
 templateDynamicAttributeSites:dom.filter(r=>Object.values(r.attributes).some(v=>v.includes('EXPR'))).length,
 runtimeVerifiedRecords:0,
 interactionBindingSites:interactionBindings.length,
 iconMapDefinitions:iconDefinitions.length,
 runtimeObservedScenes:runtimeObservations.length,
 routesWithObservedRender:routeDefinitions.filter(r=>r.observedRenderEvidenceIds.length).length,
 runtimeScreenshotsMissing:runtimeObservations.filter(r=>!r.screenshotExists).length,
 cssOpaqueLeakCount:cssOpaqueLeaks.length,
 cssUnblurredWaterdropCardBlockCount:cssUnblurredWaterdropCards.length,
 rawTagReconciliation
};

const manifest=files.map(file=>({file,bytes:Buffer.byteLength(sources.get(file)),sha256:crypto.createHash('sha256').update(sources.get(file)).digest('hex'),records:records.filter(r=>r.file===file).length}));
const registry={formatVersion:3,generatedAt:new Date().toISOString(),projectVersion:JSON.parse(read('package.json')).version,sourceRoot:'.',scope:'Current browser source (public + src/web); Android bundled copies excluded from source totals. Active engine schema metadata and CSS skin coverage audit included.',countingUnits:{domTemplate:'One HTML element opening-tag source site, parsed from JS string/template literals or HTML. Runtime lists and alternatives may repeat or exclude it.',helperCall:'One helper invocation source site. Counted separately from the shared DOM template definition, to avoid double-counting.',route:'One concrete executable data-route identity; gates/external paths shown separately.',surface:'One invocation source site, plus DOM surface templates separately. Helper wrappers can open different titles at runtime.',iconResource:'One file under public/icons, regardless of whether a direct use is statically resolvable.'},coverage:{staticParsing:parseErrors.length?'INCOMPLETE':'ALL_SCOPED_JS_PARSED',runtime:'ROUTE_RENDER_OBSERVATIONS_LINKED_SEPARATELY',visualVerdict:'No PASS inferred from static enumeration or route rendering.',completenessClaim:'Complete source-site inventory for the stated parser classes; this is not a claim of complete runtime combinations or visual skin acceptance.',limitations:['File-scope route candidates are explicitly marked; call-graph contexts can include shared helper consumers.','Runtime data create unbounded friend/message/card instances; inventory records source templates and finite literal enumerations.','HTML built by concatenation or DOM API is additionally listed as helper/construction/class-assignment sites; a complete flattened DOM per state requires runtime binding.','Dynamic SVG names/indices and CSS-only pseudos are tracked as expressions; resource use mapping may need runtime resolution.','No 390×844 or 320×640 visual PASS is asserted here; refer to the separately produced runtime evidence and audit report.']},metrics,routeAliases:aliases,routes:routeDefinitions,routeVariants,fixtureBindings,runtimeObservations,hiddenAndSpecialSurfaces,cssSkinCoverageAudit,records,interactionBindings,iconResources,vendorIconResources:vendorIcons,iconDefinitions,iconUses,inlineSvgFragments,schemaSettings,finiteEnumerations:enumerations,sourceManifest:manifest};
module.exports = {registry, parsedCssRules, literals};
if (require.main === module) {
fs.writeFileSync(path.join(out,'UI_SKIN_COVERAGE_REGISTRY.json'),JSON.stringify(registry,null,2)+'\n');

const md=[];
const escMD=v=>String(v??'').replaceAll('|','\\|').replaceAll('\n',' ').replaceAll('`','ˋ');
const loc=r=>r.file+':'+r.line+(r.column?':'+r.column:'');
const row=(...cells)=>'| '+cells.map(escMD).join(' | ')+' |';
function table(headers,rows){md.push(row(...headers),row(...headers.map(()=>'---')),...rows.map(c=>row(...c)),'');}
md.push('# 全站 UI 元素与新皮肤验收总清单','',`源码版本：${registry.projectVersion}。生成时间：${registry.generatedAt}。本文件与同名 JSON 由 docs/skin-coverage/build-ui-registry.cjs 只读提取生成。`,'',
'这是一份静态源码实例清单。每个模板节点、弹层调用、控件辅助函数调用、图标资源与引用都有独立 ID 和精确行列；循环列表记录模板及数据展开规则，不能把会随好友/消息数量变化的页面写成固定 DOM 总数。这里的数量可复算，静态列入清单不代表手机画面已经通过验收。','',
'## 汇总计数面板','',
'各行计数单位独立：同一个按钮的共享模板和调用位置分开统计，不能把这两列相加当成实际按钮总数。`dom-template` 的类别可以重叠（如按钮同时属于浮层），所有唯一源码记录按 ID 去重。','');
table(['项目','精确数量','计数单位'],[
['可执行主视图路由',metrics.routes,'data-route 身份'],['路由/门禁/外部路径合计',metrics.allRouteAndGateEntries,'routes 条目'],['弹层 API 调用位置',metrics.surfaceCalls,'surface-call；按 API 见后表'],['浮层 HTML 模板',metrics.surfaceTemplateSites,'独立源码节点'],['details 模板',metrics.detailsTemplateSites,'<details> 源码位置'],['折叠辅助函数调用',metrics.collapsibleHelperCalls,'fold / fnAdvDetails 调用位置'],['分页/分段/筛选组模板',metrics.subtabTemplateSites,'源码位置'],['按钮/可点击模板',metrics.buttonsTemplateSites,'源码节点'],['按钮类目',Object.keys(metrics.buttonClasses).length,'按职责分类'],['按钮/开关辅助函数调用',metrics.clickableHelperCalls,'调用位置'],['输入/textarea/select模板',metrics.controlsTemplateSites,'不含 option'],['输入/选择辅助函数调用',metrics.inputPickerHelperCalls,'调用位置'],['引擎设置 schema',metrics.schemaFieldDefinitions,'逐字段定义（含 roleOnly）'],['传到前端的 schema 字段',metrics.publicSchemaFieldDefinitions,'排除 roleOnly'],['public/icons 资源',metrics.iconResources,'图片文件'],['其中 SVG 资源',metrics.svgIconResources,'文件'],['补充 vendor 原生 SVG',metrics.vendorNativeSvgResources,'排除 originals 副本'],['JS/HTML 内联 SVG 模板',metrics.inlineSvgTemplateSites,'<svg> 源码位置'],['SVG 子图形字符串',metrics.inlineSvgFragmentLiterals,'由 statusSvg/categoryMark 等套壳'],['图标引用位置',metrics.iconUseSites,'URL、helper、icons 映射引用'],['动态图标引用待绑定',metrics.unresolvedDynamicIconUseSites,'表达式位置'],['视觉元素模板',metrics.visualTemplateSites,'头像/角标/图像/状态'],['卡片/布局容器模板',metrics.containerTemplateSites,'源码节点'],['卡片/容器 class 类目',metrics.containerClassFamilies,'唯一静态 class token'],['表单标签/帮助/错误模板',metrics.formSupportTemplateSites,'源码节点'],['有限字面量循环展开',metrics.finiteLiteralMapEnumerations,'ENU 分组'],['唯一源码记录合计',metrics.sourceRecords,'records ID 去重'],['本清单已运行验证记录',0,'静态生成器不产生视觉 PASS']]);
md.push('## 方法、边界与复算','',
`- 前端扫描 ${metrics.sourceFiles} 个文件，其中 JS ${metrics.sourceJSFiles} 个，Acorn 成功解析 ${metrics.parsedJSFiles} 个；解析失败 ${parseErrors.length} 个。扫描范围 public/ 与 src/web/，排除第三方 vendor 源码；public/icons/ 与 vendor/native-icons 图标单列。`,
'- 使用 JavaScript AST（语法树，按代码结构读懂字符串与调用）逐一提取字符串/模板；HTML lexer 识别引号，避免把属性里的 > 当成标签结束。原始 source、精确 offset、line、column 保留在 JSON。',
'- `DOM` 是 HTML 源码节点；`HLP` 是具体辅助函数调用；`OVL` 是弹层 API 调用；`CRT` 是 createElement 位置；`CLS` 是运行期 className 赋值。重复渲染、条件分支、数据循环不会被冒充成独立固定实例。',
'- routes 的进入路径是人工归纳的导航说明；具体触发代码在 DOM 的 data-nav/data-action 和辅助调用参数中。路由候选通过同文件调用图传播；不确定的上下文标为 file-scope-candidates。',
'- 动态列表、模型/城市/日历选项、schema 字段、同一参数化弹窗的不同标题必须在验收时绑定真实数据。JSON 的有限字面量枚举和字段 schema 用于补足这些变体。',
'- 当前生成器没有进行视觉测量。390×844、320×640、水滴/经典、浅底/深色/花哨壁纸的结果必须来自运行截图与 DOM 测量；没有证据的项目保持 STATIC_ONLY。',
'- 复算命令：`node docs/skin-coverage/build-ui-registry.cjs`。写入仅限本目录下两个清单文件。','',
'## 路由真实名称与规范别名','');
table(['规范叫法','真实身份','来源'],aliases.map(r=>[r.requested,r.actual,loc(r.evidence)]));
md.push('## 全部页面、路由、认证与引导入口','');
table(['ID','级别','页面 / data-route','进入路径','参数 / 条件','运行渲染证据数','源码'],routeDefinitions.map(r=>[r.id,r.priority,r.label+' / '+r.name,r.entryPath,r.argument+(r.note?'；'+r.note:''),r.observedRenderEvidenceIds.length,loc(r)]));
md.push('### 有限路由与分页变体（逐项展开）','');
table(['路由','真实参数/Tab/状态','类型','源码'],routeVariants.map(r=>[r.route,r.argument||r.tab||r.state||r.pickerKind,r.kind,loc(r)]));
md.push('### 本轮真实夹具参数','',
'下列 ID 只属于已隔离的合成测试数据，不能用于正式服务。复跑时应读取新夹具状态。','');
table(['字段','值'],Object.entries(fixtureBindings).filter(([key])=>key.endsWith('Id')));
md.push('### 路由渲染观察与静态条目分开','',
`从本轮 [运行证据索引](RUNTIME_VERIFICATION_INDEX.md) 导入 ${metrics.runtimeObservedScenes} 个有截图场景，${metrics.routesWithObservedRender} 个路由/门禁条目有同名渲染观察。截图文件缺失 ${metrics.runtimeScreenshotsMissing} 个。这里仅说明页面出现过，单个按钮、输入框或所有状态是否合格仍需逐项证据。`,
'首次使用须知与 auth 共屏，单独渲染观察须见 [路由运行对账](ROUTE_RUNTIME_CROSSWALK.md)；Android 路径由原生宿主处理，开发预览路径在发布模式为404。','');
table(['类型','原始候选数','AST模板匹配数'],Object.entries(rawTagReconciliation.rawCounts).map(([tag,n])=>[tag,n,rawTagReconciliation.matchedCounts[tag]]));
md.push(`必查标签漏配 ${rawTagReconciliation.unmatched.length} 个；另排除 SVG MIME 探测字符串 1 处及配对模式替换既有按钮前缀 ${rawTagReconciliation.nonUITokens.filter(item=>item.tag==='button').length} 处。`,'');
md.push('## 隐藏表面与特殊状态（禁止按不可见跳过）','');
table(['ID','表面 / 路由','状态','必须跑的变体','说明 / 源码'],hiddenAndSpecialSurfaces.map(r=>[r.id,r.selector+' / '+r.route,r.status,r.states.join(', '),r.note+' '+loc(r.source)+(r.style?'；'+loc(r.style):'')]));
md.push('## 弹层调用按 API 对账','');table(['API','调用位置数'],Object.entries(metrics.surfaceCallsByAPI));
md.push('## 全部弹窗、抽屉、浮层、提示调用','',
'参数化标题保留原表达式；下方逐条列出 API 触发位置，紧接着列所有浮层模板与原生 dialog。按钮、输入、SVG 细项在各自清单用相同 DOM ID 关联。','');
table(['ID','级别','API / 标题','触发函数 / 路由候选','选择器','源码'],records.filter(r=>r.kind==='surface-call').map(r=>[r.id,r.priority,r.api+' / '+r.title,r.function+' / '+r.routes.join(', '),r.selector,loc(r)]));
table(['ID','级别','浮层模板','状态','路由 / 函数','源码'],dom.filter(r=>r.categories.includes('surface')).map(r=>[r.id,r.priority,r.selector,r.states.join(', '),r.routes.join(', ')+' / '+r.function,loc(r)]));
md.push('## 全部折叠区与分页、分段、筛选组','');
table(['ID','级别','类型 / 标签','选择器或参数','路由 / 函数','源码'],records.filter(r=>r.kind==='dom-template'&&(r.categories.includes('collapsible')||r.categories.includes('subtab'))||r.kind==='helper-call'&&['collapsible','subtab'].includes(r.category)).map(r=>[r.id,r.priority,r.tag||r.helper,r.selector||r.arguments.join(' · '),r.routes.join(', ')+' / '+r.function,loc(r)]));
md.push('## 全部按钮与可点击节点','',
'每个模板节点列出常态、按压、焦点、禁用；具有 aria-selected/pressed 或 active 类的节点追加选中/未选中。角色开关和 checkbox 追加开/关。以下是源码位置数；实际循环数据数量由夹具决定。','');
table(['按钮职责类目','模板位置数'],Object.entries(metrics.buttonClasses));
table(['ID','级别','职责 / 文案','关键选择器','路由 / 函数','源码'],dom.filter(r=>r.categories.includes('button')).map(r=>[r.id,r.priority,buttonType(r)+' / '+(r.attributes['aria-label']||r.label),r.selector,r.routes.join(', ')+' / '+r.function,loc(r)]));
md.push('## 全部输入、文本框、原生选择、隐藏值、开关、上传','',
'输入框与帮助/错误位置分别列出；自定义 picker 的共享 hidden input 和可点击 trigger 都保留，具体 select/date 调用在辅助函数表中。','');
table(['控件类型','模板数'],Object.entries(metrics.controlTypes));
table(['ID','级别','类型 / 名称','选择器','路由 / 函数','源码'],dom.filter(r=>r.categories.includes('control')).map(r=>[r.id,r.priority,controlSub(r)+' / '+(r.attributes.name||r.attributes['aria-label']||r.attributes.placeholder||r.label),r.selector,r.routes.join(', ')+' / '+r.function,loc(r)]));
md.push('## 全部表单标签、帮助、错误与提示模板','');
table(['ID','级别','标签 / 文案','选择器','路由 / 函数','源码'],dom.filter(r=>r.categories.includes('form-support')).map(r=>[r.id,r.priority,r.label,r.selector,r.routes.join(', ')+' / '+r.function,loc(r)]));
md.push('## 全部具体辅助函数调用（覆盖参数化控件与弹页）','',
'共享的按钮/输入模板只定义一次，这里逐条展开它被谁调用、标题/字段名是什么。source 与完整参数在 JSON；此表保留全部调用参数。','');
table(['ID','级别','类别 / helper','参数','路由 / 函数','源码'],records.filter(r=>r.kind==='helper-call').map(r=>[r.id,r.priority,r.category+' / '+r.helper,r.arguments.join(' · '),r.routes.join(', ')+' / '+r.function,loc(r)]));
md.push('## 引擎动态表单逐字段 schema','',
'schema（字段说明表）来自当前启用模块源码。roleOnly 表示仅在好友设置使用；部分字段由专用页面替代或隐藏，不能按本表行数冒充当前画面控件数。每个模块均需检查默认、已配置、禁用及高级展开分支。','');
table(['ID','模块 / 字段','类型 / 标签','提示 / 条件','源码'],schemaSettings.map(r=>[r.id,r.moduleId+' / '+r.key,r.type+' / '+r.label,(r.hint||'')+(r.advanced?'；advanced':'')+(r.roleOnly?'；roleOnly':'')+(r.showWhen?'；showWhen='+JSON.stringify(r.showWhen):''),loc(r)]));
md.push('## 全部 public/icons 图标与图片资源及使用位置','',
'0 个直接解析使用位置只表示静态 URL/辅助函数不能绑定该文件，资源仍列入验收；动态图标映射必须看后表并在运行时验证。','');
table(['ID','资源','类型 / bytes','已解析使用位置'],iconResources.map(r=>[r.id,r.file,r.type+' / '+r.bytes,r.usageSites.length?r.usageSites.map(u=>loc(u)).join('; '):'0（可能由动态名称/映射引用）']));
md.push('### 补充 vendor 原生 SVG（不含 originals）','');table(['资源'],vendorIcons.map(f=>[f]));
md.push('## 全部图标引用、icons 映射与动态名称','');
table(['ID','类别 / 名称','目标资源或表达式','上下文','源码'],iconUses.map(r=>[r.id,r.kind+' / '+(r.name||r.helper||''),r.url||r.argument||r.name,r.context||'',loc(r)]));
md.push('## 全部 JS/HTML 内联 SVG','');
table(['ID','选择器','路由 / 函数','源码'],dom.filter(r=>r.tag==='svg').map(r=>[r.id,r.selector,r.routes.join(', ')+' / '+r.function,loc(r)]));
md.push('### 内联 SVG 子图形字符串（每条定义）','');
table(['ID','路由 / 函数','SVG 内容','源码'],inlineSvgFragments.map(r=>[r.id,r.routes.join(', ')+' / '+r.function,r.source,loc(r)]));
md.push('### icons 映射的每次定义与覆盖','');
table(['ID','名称','定义表达式','源码'],iconDefinitions.map(r=>[r.id,r.name,r.expression,loc(r)]));
md.push('## 全部头像、角标、状态标签、图像、骨架、横幅与引导','');
table(['ID','级别','类型 / 标签','选择器','路由 / 函数','源码'],dom.filter(r=>r.categories.includes('visual')).map(r=>[r.id,r.priority,r.tag+' / '+r.label,r.selector,r.routes.join(', ')+' / '+r.function,loc(r)]));
md.push('## 全部卡片、消息气泡、空态、图表与视觉容器','');
table(['ID','级别','标签 / 内容','选择器','路由 / 函数','源码'],dom.filter(r=>r.categories.includes('container')).map(r=>[r.id,r.priority,r.tag+' / '+r.label,r.selector,r.routes.join(', ')+' / '+r.function,loc(r)]));
md.push('## 代码创建 DOM 与运行期 class 赋值补充','',
'这些位置补足 template 之外的 DOM 构造和状态类；对照原函数确认追加到哪个父节点、是否是用户可见节点。','');
table(['ID','级别','类型','表达式','路由 / 函数','源码'],records.filter(r=>['dom-construction','class-assignment'].includes(r.kind)).map(r=>[r.id,r.priority,r.kind,r.source,r.routes.join(', ')+' / '+r.function,loc(r)]));
md.push('## 全部交互事件绑定位置','',
'覆盖显式 onclick/oninput/onchange/ontoggle 等属性、addEventListener 及 on(selector,event) 辅助绑定。列表卡片、头像、画布、长按/拖动等可能不使用 button 标签；此表用事件目标补足这些入口。动态目标表达式保留原文，不伪造唯一CSS选择器。','');
table(['ID','级别','事件 / 类型','选择器或目标表达式','路由 / 函数','源码'],interactionBindings.map(r=>[r.id,r.priority,r.event+' / '+r.bindingType,r.selector||r.target,r.routes.join(', ')+' / '+r.function,loc(r)]));
md.push('## 有限数据循环的逐项枚举','');
table(['ID','实例数','每项值','路由 / 函数','源码'],enumerations.map(r=>[r.id,r.instanceCount,JSON.stringify(r.values),r.routes.join(', ')+' / '+r.function,loc(r)]));
md.push('## L1–L4 新皮肤完整验收跑单','',
'所有唯一记录都按优先级列入以下跑单；JSON 可按 priority 筛选实际 ID。每行均检查水滴与经典，390×844 与 320×640；按钮需点按，表单需输入长中文与空值，折叠需展开，浮层需关闭/返回并检查父层恢复。触控区 ≥44×44；文字对比度 ≥4.5:1，图标/关键边框 ≥3:1。','');
table(['优先级','范围','唯一源码记录数','额外必测状态'],[
['L1','全局壳层、认证、底栏、四个主 Tab',metrics.priorityRecordCounts.L1||0,'loading/离线/空态/未读99+/搜索/一级返回'],
['L2','聊天、信息、搜索、语音与消息菜单',metrics.priorityRecordCounts.L2||0,'文本/语音/图片/表情/引用/转发/转账/红包；录音三态；语音确认卡；长按/多选'],
['L3','全站表单、模型、好友配置、世界书、设定、设置',metrics.priorityRecordCounts.L3||0,'字段帮助/错误/禁用；select/picker；全部 details；嵌套编辑器；每个分页'],
['L4','朋友圈、钱包、记账、用量、提醒、特殊页',metrics.priorityRecordCounts.L4||0,'空/已有数据/错误/加载；分页/筛选；上传/撤销/弹层层级']]);
md.push('### 每一项的验收记录字段','',
'`registryId, route, routeArg, trigger, skin, viewport, wallpaper, state, screenshot, bounds, computedStyle, interactionResult, verdict, reason`。verdict 只能由真实截图/量测写 PASS 或 FAIL；没打开就是 NOT_RUN，平台/服务条件欠缺就是 BLOCKED。','',
'### 明确尚需运行绑定的覆盖缺口','',
'1. 所有 records 当前状态是 STATIC_ONLY；本清单没有把静态枚举写成视觉验收通过。',
`2. ${metrics.templateDynamicAttributeSites} 个模板位置包含动态属性；${metrics.unresolvedDynamicIconUseSites} 个图标引用含动态名称/索引，需要运行时绑定具体值。`,
'3. 引擎模块真实 ID：'+activeModuleIds.join(', ')+'。其中 caption 进入 engine-module 时重定向 engine-home；life-moments/compression 等是否出现在功能入口取决于 registry 的 page 元数据，不能只凭模块存在断言访客能进入。',
'4. 好友配置分页：basic、schedule、interaction、memory、stickers、photo、wardrobe、moments；关联世界书是独立选择弹层。实际 roleId 必须取运行夹具 state.roles[].id，禁止凭空填 1/2 后落回主屏误报通过。',
'5. CSS 伪元素、系统原生媒体/文件选择界面、原生 Android 设置 UI 不能只靠模板列举证明显示效果；需平台运行。Android 已打包副本本轮不计入 Web 源码总数。','');
md.push('## CSS 皮肤覆盖静态漏洞扫描（水滴液态玻璃防漏网红线）','',
`本节由扫描脚本自动从全站 CSS 规则反查生成：发现 **${cssOpaqueLeaks.length}** 条非水滴 CSS 的经典不透明白/灰底色规则尚未在水滴皮肤中显式覆盖，**${cssUnblurredWaterdropCards.length}** 处水滴卡片规则仍挂载 \`--ui-card-filter\`（none）而未启用单层雾感。`,'');
table(['文件与行号','目标选择器 Token','经典底色声明','规则片段'],cssOpaqueLeaks.map(x=>[x.file+':'+x.line,x.token,x.declaration,x.selector]));
md.push('### 仍挂载 `--ui-card-filter`（无雾感）的水滴卡片区块','');
table(['文件与行号','代码片段'],cssUnblurredWaterdropCards.map(x=>[x.file+':'+x.line,x.snippet]));
md.push('## 扫描文件对账','');
table(['文件','bytes','唯一源码记录数','SHA-256'],manifest.map(f=>[f.file,f.bytes,f.records,f.sha256]));
fs.writeFileSync(path.join(out,'UI_SKIN_COVERAGE_REGISTRY.md'),md.join('\n').trimEnd()+'\n');
console.log(JSON.stringify({metrics,outputs:['UI_SKIN_COVERAGE_REGISTRY.md','UI_SKIN_COVERAGE_REGISTRY.json']},null,2));
}
