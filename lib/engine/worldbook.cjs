'use strict';
const defaultModels=require('./models.cjs');
const Patterns=require('../../public/worldbook-patterns.js');

const ACCENT_PALETTE=Object.freeze(['#16A38A','#7670E0','#3A96E8','#E5973B','#E46358','#565C9C']);
const MAX_BOOKS=50;
const MAX_ENTRIES_PER_BOOK=200;
const MAX_KEYS=20;
const MAX_SECONDARY_KEYS=10;
const MAX_KEY_CHARS=40;
const MATCH_MODES=['contains','whole_word','regex'];
const SECONDARY_MODES=['none','and_any','not_any','and_all','not_all'];
const MAX_ENTRY_CONTENT=4000;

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
    if(!Number.isSafeInteger(input.tokenBudget)||input.tokenBudget<300||input.tokenBudget>6000)fail('单轮预算须在 300 ~ 6000 Tokens 之间');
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
    list=raw.split(regex?/\n/u:/[,，\n]/u);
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
  let roleIds=Array.isArray(old.roleIds)?[...old.roleIds]:[];
  if(input.roleIds!==undefined){
    if(!Array.isArray(input.roleIds)||input.roleIds.length>200||!input.roleIds.every(x=>typeof x==='string'))fail('绑定好友列表无效');
    const unique=[];
    const seen=new Set();
    for(const rid of input.roleIds){
      if(seen.has(rid))continue;
      if(!validRoles.has(rid)){
        if(options.allowRoleDrop)continue;
        fail('绑定的好友不存在',404,'NOT_FOUND');
      }
      seen.add(rid);
      unique.push(rid);
    }
    roleIds=unique;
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
    roleIds:scope==='roles'?roleIds:[],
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

function parseKeysLoose(raw,maxCount,caseSensitive=false){
  const list=typeof raw==='string'?raw.split(/[,，\n]/u):Array.isArray(raw)?raw:[];
  const seen=new Set(),out=[];
  for(const item of list){
    if(typeof item!=='string')continue;
    const trimmed=clampText(item,MAX_KEY_CHARS).trim();
    if(!trimmed)continue;
    const lower=caseSensitive?trimmed:trimmed.toLowerCase();
    if(seen.has(lower))continue;
    seen.add(lower);
    out.push(trimmed);
    if(out.length>=maxCount)break;
  }
  return out;
}

function parseNum(value){
  if(value===null||value===undefined||value===''||typeof value==='boolean')return NaN;
  const n=Number(value);
  return Number.isFinite(n)?n:NaN;
}

function stripGlobalFlag(pattern){
  if(typeof pattern!=='string'||!pattern.startsWith('/'))return pattern;
  const end=pattern.lastIndexOf('/');
  if(end<=0)return pattern;
  const flags=pattern.slice(end+1);
  if(!flags.includes('g'))return pattern;
  return pattern.slice(0,end+1)+flags.replace(/g/g,'');
}

function parseRegexKeysLoose(raw,maxCount,{stripG=false}={}){
  const list=typeof raw==='string'?raw.split(/\n/u):Array.isArray(raw)?raw:[];
  const seen=new Set(),out=[];
  for(const item of list){
    if(typeof item!=='string')continue;
    let trimmed=item.trim();
    if(!trimmed)continue;
    if(stripG)trimmed=stripGlobalFlag(trimmed);
    if(seen.has(trimmed))continue;
    seen.add(trimmed);
    out.push(trimmed);
    if(out.length>=maxCount)break;
  }
  return out;
}

function hasRegexSyntax(list){
  return list.some(key=>{
    if(typeof key!=='string')return false;
    if(key.startsWith('/')&&key.lastIndexOf('/')>0)return true;
    const stripped=key.replace(/\{\{\s*(?:char|user)\s*\}\}/gi,'');
    return /[.*+?^${}()|[\]\\]/.test(stripped);
  });
}

function importedKeys(raw,maxCount,label,regex,caseSensitive){
  return regex?normalizeKeywords(raw??[],maxCount,label,true):parseKeysLoose(raw,maxCount,caseSensitive);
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
  if(!isObj(data))fail('JSON 根节点必须是对象');

  // Format 1: Pipi native export
  if(data.format==='pipi-worldbook'&&isObj(data.book)){
    const b=data.book;
    return {
      source:'pipi',
      name:clampText(b.name||fallbackName,40).trim()||'导入的世界书',
      description:clampText(b.description||'',120).trim(),
      accent:ACCENT_PALETTE.includes(b.accent)?b.accent:ACCENT_PALETTE[0],
      entries:(Array.isArray(b.entries)?b.entries:[]).slice(0,MAX_ENTRIES_PER_BOOK).filter(e=>isObj(e)&&String(e.content||'').trim()).map(e=>{
        const matchMode=MATCH_MODES.includes(e.matchMode)?e.matchMode:'contains';
        const regex=matchMode==='regex';
        const keys=importedKeys(e.keys,MAX_KEYS,'触发正则',regex,e.caseSensitive);
        const constant=e.constant===true;
        const secondaryKeys=importedKeys(e.secondaryKeys,MAX_SECONDARY_KEYS,'辅助正则',regex,e.caseSensitive);
        const secondaryMode=secondaryKeys.length&&SECONDARY_MODES.includes(e.secondaryMode)?e.secondaryMode:'none';
        const orderNum=parseNum(e.order);
        const order=Number.isFinite(orderNum)?Math.max(0,Math.min(999,Math.round(orderNum))):100;
        const scanDepth=Number.isSafeInteger(e.scanDepth)&&e.scanDepth>=1&&e.scanDepth<=12?e.scanDepth:null;
        const depth=Number.isSafeInteger(e.depth)&&e.depth>=0&&e.depth<=12?e.depth:null;
        return {
          title:clampText(e.title||keys[0]||'未命名词条',50).trim()||'未命名词条',
          content:clampText(e.content,MAX_ENTRY_CONTENT),
          enabled:e.enabled!==false&&(constant||keys.length>0),
          constant,
          keys,
          secondaryKeys:secondaryMode==='none'?[]:secondaryKeys,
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
  const bookRoot=isObj(data.data?.character_book)?data.data.character_book
    :isObj(data.character_book)?data.character_book
    :data;
  const rawEntries=Array.isArray(bookRoot.entries)?bookRoot.entries
    :isObj(bookRoot.entries)?Object.values(bookRoot.entries)
    :null;
  if(!rawEntries)fail('无法识别的世界书 JSON 格式（需包含 entries 或 character_book）');

  const name=clampText(bookRoot.name||data.name||data.data?.name||fallbackName,40).trim()||'导入的世界书';
  const description=clampText(bookRoot.description||'',120).trim();
  const entries=[];
  for(const item of rawEntries){
    if(!isObj(item))continue;
    const ext=isObj(item.extensions)?item.extensions:{};
    const content=clampText(item.content??item.entry??'',MAX_ENTRY_CONTENT);
    if(!content.trim())continue;
    const caseSensitive=Boolean(ext.case_sensitive??item.caseSensitive??item.case_sensitive);
    const regexOption=item.use_regex??item.useRegex??ext.use_regex;
    const rawKeys=item.key??item.keys;
    const rawSecKeys=item.keysecondary??item.secondary_keys;
    const probeKeys=parseRegexKeysLoose(rawKeys,MAX_KEYS,{stripG:true});
    const probeSec=parseRegexKeysLoose(rawSecKeys,MAX_SECONDARY_KEYS,{stripG:true});
    const probes=[...probeKeys,...probeSec];
    // Standalone World Info may encode a regex in each slash-delimited key
    // without a use_regex flag. Do not reinterpret punctuation in mixed lists.
    const regex=regexOption===true?hasRegexSyntax(probes):
      regexOption==null&&probes.length>0&&probes.every(k=>/^\/.+\/[imu]*$/u.test(k));
    const keys=regex?probeKeys:parseKeysLoose(rawKeys,MAX_KEYS,caseSensitive);
    const secondaryKeys=regex?probeSec:parseKeysLoose(rawSecKeys,MAX_SECONDARY_KEYS,caseSensitive);
    // A keyless draft or unsupported vector entry must never become public lore.
    const constant=item.constant===true;
    let secondaryMode='none';
    if(secondaryKeys.length&&item.selective!==false){
      const logic=ext.selectiveLogic??item.selectiveLogic??item.selective_logic;
      if(logic===3||logic==='and_all')secondaryMode='and_all';
      else if(logic===2||logic==='not_any')secondaryMode='not_any';
      else if(logic===1||logic==='not_all')secondaryMode='not_all';
      else secondaryMode='and_any';
    }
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
    const wholeWord=Boolean(ext.match_whole_words??item.matchWholeWords??item.match_whole_words);
    const preventRecursion=Boolean(ext.prevent_recursion??item.preventRecursion??item.prevent_recursion);
    const excludeRecursion=Boolean(ext.exclude_recursion??item.excludeRecursion??item.exclude_recursion);
    entries.push({
      title,
      content,
      enabled:!disabled,
      constant,
      keys,
      secondaryKeys:secondaryMode==='none'?[]:secondaryKeys,
      secondaryMode,
      position,
      order,
      matchMode:regex?'regex':wholeWord?'whole_word':'contains',
      caseSensitive,
      scanDepth,
      depth,
      preventRecursion,
      excludeRecursion,
    });
    if(entries.length>=MAX_ENTRIES_PER_BOOK)break;
  }
  if(!entries.length)fail('文件中没有可导入的有效词条');
  return {
    source:'sillytavern',
    name,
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
  const persona=role?.personaId?state?.personas?.find(p=>p.id===role.personaId):null;
  return {
    char:role?.name||'',
    user:persona?.name||state?.profile?.name||'',
  };
}

function messageScanText(m){
  if(!m)return '';
  const parts=[];
  if(m.type==='voice')parts.push(m.meta?.transcript||m.transcript||m.content||'');
  else if(m.type==='text')parts.push(m.content||'');
  else if(m.type==='forward'&&Array.isArray(m.meta?.entries)){
    for(const item of m.meta.entries)if(item?.content&&!item.unavailable&&item.meta?.kind!=='recalled')parts.push(item.content);
  }
  else if(m.meta?.caption)parts.push(m.meta.caption);
  if(m.meta?.quote?.content&&!m.meta.quote.unavailable)parts.push(m.meta.quote.content);
  return parts.filter(Boolean).join('\n');
}

function activeBooksForRole(state,roleId){
  const list=state?.worldbooks||[];
  if(!list.length)return [];
  return list.filter(book=>book&&book.enabled!==false&&(book.scope==='global'||(book.scope==='roles'&&Array.isArray(book.roleIds)&&book.roleIds.includes(roleId))));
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
function planForRole(state,roleId,{messages=[],instruction=''}={}){
  const settings=normalizeSettings(state?.settings?.worldbook);
  const empty={enabled:settings.enabled,budget:settings.tokenBudget,usedTokens:0,skippedCount:0,matched:[],beforeChar:'',afterChar:'',beforeRecent:''};
  if(!settings.enabled)return ()=>empty;
  const books=activeBooksForRole(state,roleId);
  if(!books.length)return ()=>empty;

  const vars=macroVars(state,roleId);
  const recent=[];
  for(let i=messages.length-1;i>=0&&recent.length<12;i--){
    const m=messages[i];
    if(!m||(m.roleId!=null&&m.roleId!==roleId)||m.sender==='system'||
      m.meta?.kind==='recalled'||m.meta?.kind==='truncated')continue;
    recent.push(messageScanText(m));
  }
  recent.reverse();
  const extra=String(instruction||'').trim();
  const textByDepth=new Map();
  const scan=Patterns.planEntries(books,settings,vars,entry=>{
    const depth=entry.scanDepth||settings.scanDepth;
    if(!textByDepth.has(depth))textByDepth.set(depth,[...recent.slice(-depth),extra].filter(Boolean).join('\n'));
    return textByDepth.get(depth);
  },estimateTokens);
  return maxContextTokens=>{
    const cap=maxContextTokens>0?Math.min(settings.tokenBudget,Math.floor(maxContextTokens*.25)):settings.tokenBudget;
    return assemble(scan(cap));
  };
}

function assemble({selected,usedTokens,skipped:skippedCount,budget:cap}){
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
    matched:selected,
    beforeChar:formatEntryBlock(byPos.before_char,Patterns.headings.before_char),
    afterChar:formatEntryBlock(byPos.after_char,Patterns.headings.after_char),
    beforeRecent:formatEntryBlock(byPos.before_recent,Patterns.headings.before_recent),
  };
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
  ACCENT_PALETTE,
  MAX_BOOKS,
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
  resolveForMoments,
  estimateTokens,
};
