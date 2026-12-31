'use strict';
const defaultModels=require('./models.cjs');
const Patterns=require('../../public/worldbook-patterns.js');
const {isRecalled}=require('./summary-history.cjs');
const ModelImages=require('./model-images.cjs');
const {dialogueNames,dialogueText}=require('./response.cjs');

const ACCENT_PALETTE=Object.freeze(['#16A38A','#7670E0','#3A96E8','#E5973B','#E46358','#565C9C']);
const MAX_BOOKS=50;
const MAX_ENTRIES_PER_BOOK=200;
const MAX_KEYS=20;
const MAX_SECONDARY_KEYS=10;
const MAX_KEY_CHARS=40;
const MATCH_MODES=['contains','whole_word','regex'];
const SECONDARY_MODES=['none','and_any','not_any','and_all','not_all'];
const MAX_ENTRY_CONTENT=20000;

const fail=(message,status=400,code='VALIDATION')=>{
  const e=new Error(message);
  e.status=status;
  e.code=code;
  throw e;
};
const isObj=x=>x!==null&&typeof x==='object'&&!Array.isArray(x);

function defaultSettings(){
  return {
    enabled:true,
    tokenBudget:1500,
    scanDepth:4,
    recursive:false,
    affectMoments:false,
  };
}

function normalizeSettings(input,previous){
  const base=previous&&isObj(previous)?{...defaultSettings(),...previous}:defaultSettings();
  if(!isObj(input))return base;
  const out={...base};
  if(input.enabled!==undefined){
    if(typeof input.enabled!=='boolean')fail('世界书开关格式错误');
    out.enabled=input.enabled;
  }
  if(input.tokenBudget!==undefined){
    if(!Number.isSafeInteger(input.tokenBudget)||input.tokenBudget<300||input.tokenBudget>30000)fail('单轮预算须在 300 ~ 30000 Tokens 之间');
    out.tokenBudget=input.tokenBudget;
  }
  if(input.scanDepth!==undefined){
    if(!Number.isSafeInteger(input.scanDepth)||input.scanDepth<1||input.scanDepth>12)fail('扫描消息条数须在 1 ~ 12 条之间');
    out.scanDepth=input.scanDepth;
  }
  if(input.recursive!==undefined){
    if(typeof input.recursive!=='boolean')fail('联动触发开关格式错误');
    out.recursive=input.recursive;
  }
  if(input.affectMoments!==undefined){
    if(typeof input.affectMoments!=='boolean')fail('朋友圈联动开关格式错误');
    out.affectMoments=input.affectMoments;
  }
  return out;
}

function cleanString(value,max,def=''){
  if(value===undefined)return def;
  if(typeof value!=='string'||value.length>max)fail(`文本须在 ${max} 字以内`);
  return value;
}

function normalizeKeywords(raw,maxCount,label,regex=false,caseSensitive=false){
  if(raw===undefined)return undefined;
  let list;
  if(typeof raw==='string'){
    list=raw.split(regex?/\n/u:/[,，、\n]/u);
  }else if(Array.isArray(raw)){
    if(!raw.every(item=>typeof item==='string'))fail(`${label}必须是文字列表`);
    list=raw;
  }else{
    fail(`${label}格式无效`);
  }
  const seen=new Set();
  const out=[];
  for(const item of list){
    const trimmed=item.trim();
    if(!trimmed)continue;
    if(!regex&&trimmed.length>MAX_KEY_CHARS)fail(`单个${label}须在 ${MAX_KEY_CHARS} 字以内`);
    const dedup=regex||caseSensitive?trimmed:trimmed.toLowerCase();
    if(seen.has(dedup))continue;
    seen.add(dedup);
    out.push(trimmed);
    if(out.length>maxCount)fail(`${label}最多 ${maxCount} 个`);
  }
  return out;
}

function normalizeEntry(input,old={},options={}){
  if(!isObj(input))fail('词条格式无效');
  const genId=options.id||(()=>require('node:crypto').randomUUID());
  const now=Number.isFinite(options.now)?options.now:Date.now();
  const title=cleanString(input.title,50,old.title||'').trim();
  const content=cleanString(input.content,MAX_ENTRY_CONTENT,old.content||'');
  if(!title)fail('词条标题不能为空');
  if(!content.trim())fail('词条设定内容不能为空');
  const enabled=input.enabled===undefined?(old.enabled??true):Boolean(input.enabled);
  const constant=input.constant===undefined?(old.constant??false):Boolean(input.constant);
  const matchMode=input.matchMode===undefined?(old.matchMode||'contains'):input.matchMode;
  if(!MATCH_MODES.includes(matchMode))fail('匹配精度模式无效');
  const caseSensitive=input.caseSensitive===undefined?(old.caseSensitive??false):Boolean(input.caseSensitive);
  const regex=matchMode==='regex';
  const keysInput=normalizeKeywords(input.keys===undefined?(old.keys||[]):input.keys,MAX_KEYS,'触发关键词',regex,caseSensitive);
  if(enabled&&!constant&&!keysInput.length)fail('关键词触发模式至少需要填写 1 个触发关键词');
  const secondaryKeys=normalizeKeywords(input.secondaryKeys===undefined?(old.secondaryKeys||[]):input.secondaryKeys,MAX_SECONDARY_KEYS,'辅助关键词',regex,caseSensitive);
  if(regex){
    for(const key of [...keysInput,...secondaryKeys]){
      try{Patterns.compile(Patterns.expandMacros(key,{char:'char',user:'user'},true),caseSensitive);}
      catch(error){fail(error.message);}
    }
  }
  const secondaryMode=input.secondaryMode===undefined?(old.secondaryMode||'none'):input.secondaryMode;
  if(!SECONDARY_MODES.includes(secondaryMode))fail('辅助条件模式无效');
  const position=input.position===undefined?(old.position||(constant?'after_char':'before_recent')):input.position;
  if(!['before_char','after_char','before_recent'].includes(position))fail('插入位置无效');
  const order=input.order===undefined?(old.order??100):input.order;
  if(!Number.isSafeInteger(order)||order<0||order>999)fail('优先级权重须在 0 ~ 999 之间');
  let scanDepth=old.scanDepth??null;
  if(input.scanDepth!==undefined){
    if(input.scanDepth===null||input.scanDepth==='')scanDepth=null;
    else if(Number.isSafeInteger(input.scanDepth)&&input.scanDepth>=1&&input.scanDepth<=12)scanDepth=input.scanDepth;
    else fail('单独扫描条数须在 1 ~ 12 条之间');
  }
  let depth=old.depth??null;
  if(input.depth!==undefined){
    if(input.depth===null||input.depth==='')depth=null;
    else if(Number.isSafeInteger(input.depth)&&input.depth>=0&&input.depth<=12)depth=input.depth;
    else fail('深度值须在 0 ~ 12 之间');
  }
  const preventRecursion=input.preventRecursion===undefined?(old.preventRecursion??false):Boolean(input.preventRecursion);
  const excludeRecursion=input.excludeRecursion===undefined?(old.excludeRecursion??false):Boolean(input.excludeRecursion);
  const createdAt=Number.isFinite(old.createdAt)?old.createdAt:(Number.isFinite(input.createdAt)?input.createdAt:now);
  return {
    id:old.id||options.preserveId||genId(),
    title,
    content,
    enabled,
    constant,
    keys:keysInput,
    secondaryKeys:secondaryMode==='none'?[]:secondaryKeys,
    secondaryMode:secondaryKeys.length?secondaryMode:'none',
    position,
    order,
    matchMode,
    caseSensitive,
    scanDepth,
    depth,
    preventRecursion,
    excludeRecursion,
    createdAt,
    updatedAt:now,
  };
}

function normalizeBook(state,input,old={},options={}){
  if(!isObj(input))fail('世界书格式无效');
  const genId=options.id||(()=>require('node:crypto').randomUUID());
  const now=Number.isFinite(options.now)?options.now:Date.now();
  const name=cleanString(input.name,40,old.name||'').trim();
  if(!name)fail('世界书名称不能为空');
  const description=cleanString(input.description,120,old.description||'').trim();
  const enabled=input.enabled===undefined?(old.enabled??true):Boolean(input.enabled);
  const scope=input.scope===undefined?(old.scope||'global'):input.scope;
  if(!['global','roles'].includes(scope))fail('生效范围无效');
  const validRoles=new Set((state?.roles||[]).map(r=>r.id));
  function readers(ids){
    if(!Array.isArray(ids)||ids.length>200||!ids.every(x=>typeof x==='string'))fail('绑定好友列表无效');
    const unique=[];
    const seen=new Set();
    for(const rid of ids){
      if(seen.has(rid))continue;
      if(!validRoles.has(rid)){
        if(options.allowRoleDrop)continue;
        fail('绑定的好友不存在',404,'NOT_FOUND');
      }
      seen.add(rid);
      unique.push(rid);
    }
    return unique;
  }
  const manual=old.manualRoleIds??old.roleIds??[];
  const selected=input.manualRoleIds===undefined?input.roleIds:input.manualRoleIds;
  let roleIds=selected===undefined?[...manual]:readers(selected);
  const excluded=new Set(options.preserveIds?readers(input.excludedRoleIds??[]):old.excludedRoleIds);
  if(old.id&&scope==='roles'&&selected!==undefined){
    // The editor shows effective readers. Leave unchanged card links inherited
    // so removing a card later does not turn them into permanent selections.
    const effectiveEdit=input.manualRoleIds===undefined;
    const previous=new Set(effectiveEdit?old.roleIds:manual);
    if(effectiveEdit&&old.scope==='global'){
      const cards=new Set(state.rolePersonas.filter(c=>c.worldbookIds?.includes(old.id)).map(c=>c.id));
      for(const r of state.roles)if(cards.has(r.rolePersonaId))previous.add(r.id);
    }
    const wanted=new Set(roleIds);
    for(const rid of previous)if(!wanted.has(rid))excluded.add(rid);
    for(const rid of wanted)excluded.delete(rid);
    if(effectiveEdit&&old.scope==='roles')roleIds=roleIds.filter(rid=>!previous.has(rid)||manual.includes(rid));
  }
  const accent=input.accent===undefined?(old.accent||ACCENT_PALETTE[0]):String(input.accent||'');
  const safeAccent=ACCENT_PALETTE.includes(accent)?accent:ACCENT_PALETTE[0];
  let entries=Array.isArray(old.entries)?old.entries:[];
  if(input.entries!==undefined){
    if(!Array.isArray(input.entries))fail('世界书词条列表格式无效');
    if(input.entries.length>MAX_ENTRIES_PER_BOOK)fail(`单本世界书最多 ${MAX_ENTRIES_PER_BOOK} 条词条`,413,'LIMIT');
    const seenIds=new Set();
    entries=input.entries.map(raw=>{
      const preserveId=options.preserveIds&&typeof raw?.id==='string'&&raw.id.trim()&&!seenIds.has(raw.id)?raw.id.trim().slice(0,100):undefined;
      const normalized=normalizeEntry(raw,{},{id:genId,now,preserveId});
      if(seenIds.has(normalized.id))normalized.id=genId();
      seenIds.add(normalized.id);
      return normalized;
    });
  }
  const createdAt=Number.isFinite(old.createdAt)?old.createdAt:(Number.isFinite(input.createdAt)?input.createdAt:now);
  return {
    id:old.id||options.preserveId||genId(),
    name,
    description,
    enabled,
    scope,
    manualRoleIds:scope==='roles'?roleIds:[],
    excludedRoleIds:scope==='roles'?[...excluded]:[],
    roleIds:scope==='roles'?[...roleIds]:[],
    ...(options.preserveIds&&scope==='roles'&&input.manualRoleIds===undefined
      ?{legacyRoleIds:[...roleIds]}:options.preserveIds&&Array.isArray(input.legacyRoleIds)
        ?{legacyRoleIds:roleIds.filter(id=>input.legacyRoleIds.includes(id))}:{}),
    accent:safeAccent,
    entries,
    createdAt,
    updatedAt:now,
  };
}

function clampText(value,max){
  const text=String(value??'').replace(/\0/g,'');
  return text.length>max?text.slice(0,max):text;
}

function parseNum(value){
  if(value===null||value===undefined||value===''||typeof value==='boolean')return NaN;
  const n=Number(value);
  return Number.isFinite(n)?n:NaN;
}

function mapPositionNative(raw,constant){
  if(raw==='before_char'||raw===0||raw==='0')return 'before_char';
  if(raw==='after_char'||raw===1||raw==='1')return 'after_char';
  if(raw==='before_recent'||raw==='in_chat'||raw==='at_depth')return 'before_recent';
  return constant?'after_char':'before_recent';
}

function mapPositionST(raw,constant){
  const num=typeof raw==='string'&&/^\d+$/.test(raw.trim())?Number(raw.trim()):raw;
  if(num==='before_char'||num===0)return constant?'before_char':'before_recent';
  if(num==='after_char'||num===1||num===5||num===6)return constant?'after_char':'before_recent';
  if(num==='before_recent'||num==='in_chat'||num==='at_depth'||num==='before_an'||num==='after_an'||(typeof num==='number'&&num>=2))return 'before_recent';
  return constant?'after_char':'before_recent';
}

function parseImport(raw,fallbackName='导入的世界书'){
  const data=typeof raw==='string'?JSON.parse(raw):raw;
  const {source,name,book:bookRoot,entries:rawEntries,skipped}=Patterns.preflightImport(data,fallbackName);

  // Format 1: Pipi native export
  if(source==='pipi'){
    const b=bookRoot;
    return {
      source,name,skipped,
      description:clampText(b.description||'',120).trim(),
      accent:ACCENT_PALETTE.includes(b.accent)?b.accent:ACCENT_PALETTE[0],
      entries:rawEntries.map(e=>{
        const {keys,secondaryKeys,secondaryMode,matchMode}=e;
        const constant=e.constant===true;
        const orderNum=parseNum(e.order);
        const order=Number.isFinite(orderNum)?Math.max(0,Math.min(999,Math.round(orderNum))):100;
        const scanDepth=Number.isSafeInteger(e.scanDepth)&&e.scanDepth>=1&&e.scanDepth<=12?e.scanDepth:null;
        const depth=Number.isSafeInteger(e.depth)&&e.depth>=0&&e.depth<=12?e.depth:null;
        return {
          title:clampText(e.title||keys[0]||'未命名词条',50).trim()||'未命名词条',
          content:e.content,
          enabled:e.enabled!==false&&(constant||keys.length>0),
          constant,
          keys,
          secondaryKeys,
          secondaryMode,
          position:mapPositionNative(e.position,constant),
          order,
          matchMode,
          caseSensitive:Boolean(e.caseSensitive),
          scanDepth,
          depth,
          preventRecursion:Boolean(e.preventRecursion),
          excludeRecursion:Boolean(e.excludeRecursion),
        };
      }),
    };
  }

  // Format 2: SillyTavern Character Card V2/V3 embedded character_book OR standalone World Info JSON
  const description=clampText(bookRoot.description||'',120).trim();
  const entries=[];
  for(const item of rawEntries){
    const ext=isObj(item.extensions)?item.extensions:{};
    const content=item.content;
    const {caseSensitive,keys,secondaryKeys,secondaryMode,matchMode}=item;
    // A keyless draft or unsupported vector entry must never become public lore.
    const constant=item.constant===true;
    const orderNum=parseNum(item.order??item.insertion_order??item.priority);
    const order=Number.isFinite(orderNum)?Math.max(0,Math.min(999,Math.round(orderNum))):100;
    const scanNum=parseNum(ext.scan_depth??item.scanDepth??item.scan_depth);
    const scanDepth=Number.isFinite(scanNum)&&scanNum>=1?Math.min(12,Math.round(scanNum)):null;
    const depthNum=parseNum(ext.depth??item.depth);
    const rawPos=ext.position??item.position;
    const position=mapPositionST(rawPos,constant);
    const depth=position==='before_recent'&&Number.isFinite(depthNum)&&depthNum>=0?Math.min(12,Math.round(depthNum)):null;
    const disabled=item.disable===true||item.enabled===false||(!constant&&!keys.length);
    const title=clampText(item.comment||item.name||item.title||keys[0]||'未命名词条',50).trim()||'未命名词条';
    const preventRecursion=Boolean(ext.prevent_recursion??item.preventRecursion??item.prevent_recursion);
    const excludeRecursion=Boolean(ext.exclude_recursion??item.excludeRecursion??item.exclude_recursion);
    entries.push({
      title,
      content,
      enabled:!disabled,
      constant,
      keys,
      secondaryKeys,
      secondaryMode,
      position,
      order,
      matchMode,
      caseSensitive,
      scanDepth,
      depth,
      preventRecursion,
      excludeRecursion,
    });
  }
  return {
    source,name,skipped,
    description,
    accent:ACCENT_PALETTE[0],
    entries,
  };
}

function exportBook(book){
  return {
    format:'pipi-worldbook',
    version:1,
    exportedAt:Date.now(),
    book:{
      name:book.name,
      description:book.description||'',
      accent:book.accent||ACCENT_PALETTE[0],
      entries:(book.entries||[]).map(e=>({
        title:e.title,
        content:e.content,
        enabled:e.enabled!==false,
        constant:Boolean(e.constant),
        keys:[...(e.keys||[])],
        secondaryKeys:[...(e.secondaryKeys||[])],
        secondaryMode:e.secondaryMode||'none',
        position:e.position||(e.constant?'after_char':'before_recent'),
        order:e.order??100,
        matchMode:e.matchMode||'contains',
        caseSensitive:Boolean(e.caseSensitive),
        scanDepth:e.scanDepth??null,
        depth:e.depth??null,
        preventRecursion:Boolean(e.preventRecursion),
        excludeRecursion:Boolean(e.excludeRecursion),
      })),
    },
  };
}

function macroVars(state,roleId){
  const role=state?.roles?.find(r=>r.id===roleId);
  return {char:role?.name||'',user:'用户'};
}

// The prompt and the trigger window share the stored meanings. This path never
// requests a caption or transcription and never treats an image source as prose.
function imageLabel(m){return (m.meta?.stickerId||m.stickerId)?'（表情包）':'（图片）';}
function excerpt(text,limit){
  // A quote includes at most 60 Unicode characters, including its media label.
  return text.length>limit?[...text.slice(0,limit*2)].slice(0,limit).join(''):text;
}
function stickerDescription(state,m,labels=true,limit=Infinity){
  const meta=m.meta||m;
  if(!meta.stickerId)return '';
  let snapshot=meta.stickerSemantic;
  if(!snapshot){
    const image=ModelImages.source(m).image;
    if(!image)return '';
    const current=require('./stickers.cjs').get(state,image);
    if(current?.status==='ready')snapshot=current;
  }
  if(!snapshot)return '';
  const parts=[];
  for(const [prefix,value] of [['',snapshot.meaning],['标签：',snapshot.tags?.join('、')],['场景：',snapshot.usage],
    ['',snapshot.description],['图中文字：',snapshot.visibleText]]){
    if(!value)continue;
    limit-=prefix.length+(parts.length?1:0);
    if(limit<=0)break;
    const text=excerpt(value,limit);
    parts.push((labels?prefix:'')+text);
    if(Number.isFinite(limit))limit-=[...text].length;
  }
  return parts.join('；');
}
function stickerHistoryDescription(state,m,{assistant=false,limit=Infinity}={}){
  const meta=m.meta||m;
  if(!meta.stickerId)return '';
  let snapshot=meta.stickerSemantic;
  if(!snapshot){
    const image=ModelImages.source(m).image;
    if(!image)return '';
    const current=require('./stickers.cjs').get(state,image);
    if(current?.status==='ready')snapshot=current;
  }
  if(!snapshot)return '';
  const meaning=String(snapshot.meaning||'').trim();
  const visibleText=String(snapshot.visibleText||'').trim();
  if(assistant){
    const cap=Math.min(limit,40);
    return meaning?excerpt(meaning,cap):(visibleText?excerpt(visibleText,cap):'');
  }
  if(!meaning)return visibleText?excerpt('「'+visibleText+'」',limit):'';
  const base=excerpt(meaning,limit);
  if(!visibleText||meaning.includes(visibleText))return base;
  const remaining=Number.isFinite(limit)?limit-[...base].length:Infinity;
  const tag='「'+visibleText+'」';
  if(remaining<=2)return base;
  return Number.isFinite(remaining)?base+excerpt(tag,remaining):base+tag;
}
function imageMeaning(state,m,labels=true,quoted=false){
  const caption=m.meta?.caption||m.caption||'';
  const expired=ModelImages.expired(m,'image');
  const limit=quoted?60-(expired?'[图片已过期] ':imageLabel(m)).length:Infinity;
  const desc=!expired&&stickerDescription(state,m,labels,limit);
  return desc||excerpt(caption,limit);
}
function voiceText(m){
  return m.meta?.transcript||m.transcript||(m.content==='[语音]'?'':m.content)||'';
}
function cleanAssistantText(text,messageIds,dialogueContext){
  return require('./stickers.cjs').stripStickerTags(dialogueText(text,messageIds,dialogueContext));
}
function visible(m){
  return m&&!m.unavailable&&!isRecalled(m)&&m.sender!=='system'&&m.meta?.kind!=='truncated';
}
// Match the storage limits even for legacy snapshots. A bundle remains one
// message in the scan window regardless of the number of forwarded leaves.
function* forwardItems(m,depth=1,budget={left:100}){
  if(depth>3||!Array.isArray(m.meta?.entries))return;
  for(const entry of m.meta.entries){
    if(budget.left--<=0)return;
    if(!visible(entry))continue;
    if(entry.type==='forward')yield* forwardItems(entry,depth+1,budget);
    // Old forwarded text snapshots only had content. Keep the words without
    // reintroducing an untyped media URL into either the prompt or the scan.
    else if(!entry.type)yield {...entry,type:'text',content:semanticText(entry.content)};
    else yield entry;
  }
}
function semanticText(text){
  if(typeof text!=='string')return '';
  const plain=text.replace(/data:[^\s,]{1,128},[a-zA-Z0-9+/=_%-]+|(?:https?|file):\/\/[^\s，。！？、<>"'）]+|\/api\/media\/[\w.%-]+(?:[?#][\w=&.%+-]+)?/gi,' ');
  return plain.trim()?plain:'';
}
function messageScanText(state,m,context,messageIds){
  const parts=[];
  let remaining=m.type==='forward'?100000:Infinity;
  function add(value,quoted=false){
    if(typeof value!=='string'||!value||remaining<=0)return;
    const text=semanticText(quoted?excerpt(value,60):value).slice(0,remaining);
    if(text){parts.push(text);remaining-=text.length;}
  }
  function read(item,quoted=false){
    if(!visible(item)||remaining<=0)return;
    if(item.type==='voice'){
      const text=voiceText(item);
      add(item.sender==='assistant'?dialogueText({content:text},messageIds):text,quoted);
    }else if(item.type==='text'||(quoted&&!item.type)){
      add(item.sender==='assistant'?cleanAssistantText(item.content,messageIds,context):item.content,quoted);
    }
    if(item.type==='image'||item.meta?.image||item.image||ModelImages.expired(item,'image')){
      add(imageMeaning(state,item,false,quoted));
    }
    if(!quoted&&item.meta?.quote)read(item.meta.quote,true);
  }
  read(m);
  if(m.type==='forward')for(const entry of forwardItems(m)){
    if(remaining<=0)break;
    read(entry);
  }
  return parts.join('\n');
}

// Older roleIds cannot distinguish overlapping manual selections. Keep
// their provenance on the manual links until the user removes each link.
function refreshBindings(state,now){
  if(!state.worldbooks.length)return;
  const cards=new Map(state.rolePersonas.map(c=>[c.id,new Set(c.worldbookIds||[])]));
  const roles=new Set(state.roles.map(r=>r.id));
  for(const book of state.worldbooks){
    const scoped=book.scope==='roles';
    if(!book.manualRoleIds){
      book.manualRoleIds=[...(book.roleIds||[])];
      if(book.manualRoleIds.length)book.legacyRoleIds=[...book.manualRoleIds];
    }
    book.manualRoleIds=scoped?book.manualRoleIds.filter(id=>roles.has(id)):[];
    const excluded=new Set((book.excludedRoleIds||[]).filter(id=>scoped&&roles.has(id)));
    book.excludedRoleIds=[...excluded];
    const effective=new Set(book.manualRoleIds.filter(id=>!excluded.has(id)));
    if(book.legacyRoleIds){
      book.legacyRoleIds=book.legacyRoleIds.filter(id=>effective.has(id));
      if(!book.legacyRoleIds.length)delete book.legacyRoleIds;
    }
    if(scoped)for(const r of state.roles)if(!excluded.has(r.id)&&cards.get(r.rolePersonaId)?.has(book.id))effective.add(r.id);
    const next=[...effective];
    if(now&&(next.length!==book.roleIds?.length||next.some((id,i)=>book.roleIds[i]!==id)))book.updatedAt=now;
    book.roleIds=next;
  }
}

function activeBooksForRole(state,roleId){
  const list=state?.worldbooks||[];
  if(!list.length)return [];
  const role=state.roles?.find(r=>r.id===roleId);
  const selected=state.rolePersonas?.find(p=>p.id===role?.rolePersonaId)?.worldbookIds;
  return list.filter(book=>book&&book.enabled!==false&&(book.scope==='global'||(book.scope==='roles'&&!book.excludedRoleIds?.includes(roleId)&&
    ((book.manualRoleIds??book.roleIds)?.includes(roleId)||selected?.includes(book.id)))));
}

function estimateTokens(text){
  return defaultModels.estimate(text||'');
}

function formatEntryBlock(entries,heading){
  if(!entries.length)return '';
  const body=entries.map(item=>(item.renderedContent!==undefined?item.renderedContent:item.entry.content).trim()).filter(Boolean).join('\n\n');
  return body?`${heading}\n${body}`:'';
}

function resolveForRole(state,roleId,options={}){
  return planForRole(state,roleId,options)(options.maxContextTokens);
}

// Scan once per turn. Each candidate gets its own budget without repeating
// macro expansion or changing which keywords were matched by this conversation.
function planForRole(state,roleId,{messages=[],instruction='',currentIds,messageIds}={}){
  const settings=normalizeSettings(state?.settings?.worldbook);
  const empty=max=>({enabled:settings.enabled,budget:Patterns.tokenBudget(settings,max),usedTokens:0,skippedCount:0,matched:[],skippedItems:[],unmatched:[],beforeChar:'',afterChar:'',beforeRecent:''});
  if(!settings.enabled)return empty;
  const books=activeBooksForRole(state,roleId);
  if(!books.length)return empty;

  const vars=macroVars(state,roleId);
  const recent=[],context={names:dialogueNames(state,roleId)};
  for(let i=messages.length-1;i>=0&&recent.length<12;i--){
    const m=messages[i];
    if(!visible(m)||(m.roleId!=null&&m.roleId!==roleId))continue;
    recent.push({id:m.id,text:messageScanText(state,m,context,messageIds)});
  }
  recent.reverse();
  const extra=semanticText(instruction).trim();
  const ids=currentIds==null?null:new Set(currentIds);
  const textByDepth=new Map();
  const windowFor=entry=>{
    const depth=entry.scanDepth||settings.scanDepth;
    if(!textByDepth.has(depth)){
      const rows=recent.slice(-depth);
      const join=items=>[...items.map(row=>row.text),extra].filter(Boolean).join('\n');
      const current=ids?rows.filter(row=>ids.has(row.id)):extra?[]:rows.slice(-1);
      textByDepth.set(depth,{full:join(rows),current:join(current)});
    }
    return textByDepth.get(depth);
  };
  const scan=Patterns.planEntries(books,settings,vars,entry=>windowFor(entry).full,estimateTokens,entry=>windowFor(entry).current);
  return maxContextTokens=>assemble(scan(Patterns.tokenBudget(settings,maxContextTokens)));
}

function assemble({selected,usedTokens,skipped:skippedCount,skippedItems,unmatched,budget:cap}){
  const byPos={before_char:[],after_char:[],before_recent:[]};
  for(const item of selected)byPos[Patterns.position(item.entry)].push(item);
  const sortTop=(a,b)=>{
    const cDiff=Number(Boolean(b.entry.constant))-Number(Boolean(a.entry.constant));
    if(cDiff)return cDiff;
    const oDiff=(a.entry.order??100)-(b.entry.order??100);
    if(oDiff)return oDiff;
    return (a.bookIdx-b.bookIdx)||(a.entryIdx-b.entryIdx);
  };
  byPos.before_char.sort(sortTop);
  byPos.after_char.sort(sortTop);
  byPos.before_recent.sort((a,b)=>{
    const dDiff=(b.entry.depth??0)-(a.entry.depth??0);
    if(dDiff)return dDiff;
    const oDiff=(a.entry.order??100)-(b.entry.order??100);
    if(oDiff)return oDiff;
    return (a.bookIdx-b.bookIdx)||(a.entryIdx-b.entryIdx);
  });

  return {
    enabled:true,
    budget:cap,
    usedTokens,
    skippedCount,
    skippedItems,
    unmatched,
    matched:selected,
    beforeChar:formatEntryBlock(byPos.before_char,Patterns.headings.before_char),
    afterChar:formatEntryBlock(byPos.after_char,Patterns.headings.after_char),
    beforeRecent:formatEntryBlock(byPos.before_recent,Patterns.headings.before_recent),
  };
}

// The complete request can run out of room after the book itself fits.
// Keep the matching details for usage without changing another model's plan.
function skipForContext(plan){
  if(!plan.matched.length)return plan;
  const skippedItems=plan.matched.concat(plan.skippedItems);
  return assemble({selected:[],usedTokens:0,skipped:skippedItems.length,skippedItems,unmatched:plan.unmatched,budget:plan.budget});
}
function resolveForMoments(state,roleId,{maxContextTokens=0}={}){
  const settings=normalizeSettings(state?.settings?.worldbook);
  if(!settings.enabled||!settings.affectMoments)return '';
  const books=activeBooksForRole(state,roleId);
  if(!books.length)return '';
  const vars=macroVars(state,roleId);
  const constants=[];
  let bookIdx=0;
  for(const book of books){
    let entryIdx=0;
    for(const entry of book.entries||[]){
      if(entry&&entry.enabled!==false&&entry.constant&&entry.content?.trim()){
        constants.push({book,entry,bookIdx,entryIdx,renderedContent:Patterns.expandMacros(entry.content,vars,false)});
      }
      entryIdx++;
    }
    bookIdx++;
  }
  if(!constants.length)return '';
  constants.sort((a,b)=>((b.entry.order??100)-(a.entry.order??100))||(a.bookIdx-b.bookIdx)||(a.entryIdx-b.entryIdx));
  const cap=Math.min(600,maxContextTokens>0?Math.min(settings.tokenBudget,Math.floor(maxContextTokens*0.15)):settings.tokenBudget);
  const selected=[];
  const heading='# 世界观背景（供创作朋友圈参考）';
  let used=estimateTokens(heading+'\n');
  for(const item of constants){
    const tok=estimateTokens((selected.length?'\n\n':'')+item.renderedContent.trim());
    if(used+tok>cap+1e-7)continue;
    used+=tok;
    selected.push(item);
  }
  selected.sort((a,b)=>((a.entry.order??100)-(b.entry.order??100))||(a.bookIdx-b.bookIdx)||(a.entryIdx-b.entryIdx));
  return formatEntryBlock(selected,heading);
}

module.exports={
  stickerDescription,stickerHistoryDescription,imageLabel,imageMeaning,voiceText,cleanAssistantText,forwardItems,
  ACCENT_PALETTE,
  refreshBindings,MAX_BOOKS,
  MAX_ENTRIES_PER_BOOK,
  defaultSettings,
  normalizeSettings,
  normalizeEntry,
  normalizeBook,
  parseImport,
  exportBook,
  activeBooksForRole,
  resolveForRole,
  planForRole,
  skipForContext,
  diagnostics:Patterns.diagnostics,
  resolveForMoments,
  estimateTokens,
};
