// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
const {checkAbort}=require('../../../public/network-request.js');
const logger=require('../../log.cjs').forModule('engine/modules/memory');
const S=require('../../state.cjs');
const defaultModels=require('../models.cjs');
const MemoryStore=require('../memory-store.cjs');
const Facts=require('../memory-facts.cjs');
const {visibleText,withoutThoughtTags,suspectDraft,unsupportedMaterial}=require('../response.cjs');
const {isRecalled}=require('../summary-history.cjs');
const {createHash}=require('node:crypto');

const lifecycleChecked=new Map();
const extracting=new Set();
const MEMORY_BATCH_SIZE=24;
const IDLE_MS=30000;
// Leave room for a complete rerank (1.3 s on the delayed provider fixture).
const RECALL_MS=6500, MIN_RERANK_MS=2000;
function recallTimeout(){
  const timeout=AbortSignal.timeout(RECALL_MS),controller=new AbortController();
  timeout.addEventListener('abort',()=>controller.abort(Object.assign(new DOMException('检索超时','AbortError'),{abortSource:'recall'})),{once:true});
  return controller.signal;
}

function ensureData(state){
  state.engine??={};state.engine.data??={};
  const d=state.engine.data.memory??={};
  d.lastExtracted??={};
  d.cursors??={};
  d.vectors??={};
  d.meta??={};
  d.profiles??={};
  return d;
}

function limitsFor(settings){
  const preset=settings.detailPreset||'balanced';
  const defaultInject=preset==='light'?5:preset==='deep'?12:8;
  const defaultRounds=preset==='light'?8:preset==='deep'?4:6;
  return {
    maxInjectCount:Math.max(1,Math.min(30,Number.isFinite(settings.maxInjectCount)?settings.maxInjectCount:defaultInject)),
    extractEveryRounds:Math.max(1,Math.min(50,Number.isFinite(settings.extractEveryRounds)?settings.extractEveryRounds:defaultRounds)),
    idleReflectMinutes:Math.max(5,Math.min(1440,Number(settings.idleReflectMinutes)||60)),
    enableDecay:settings.enableDecay!==false,
    useEmbedding:settings.useEmbedding!==false
  };
}

function listMergedCards(state,roleId,{dataDir,status='active',limit=null}={}){
  const cards=MemoryStore.listCards(dataDir,state,roleId,{status,limit});
  if(!dataDir||!state.memories?.some(m=>m.roleId===roleId))return cards;
  const stored=MemoryStore.storedIds(dataDir,roleId);
  const legacy=MemoryStore.listCards(null,state,roleId,{status,limit:null}).filter(c=>!stored.has(c.id));
  const combined=cards.concat(legacy);
  return limit===null?combined:combined.slice(0,limit);
}

function embeddingIdentity(state){
  const ai=state.settings.ai,id=ai?.assign?.embedding;
  if(!id)return '';
  const model=ai.models?.find(row=>row.id===id);
  const sources=typeof defaultModels.effectiveSources==='function'?defaultModels.effectiveSources(ai):ai.sources;
  const source=sources?.find(row=>row.id===model?.sourceId);
  return digest(JSON.stringify([model?.sourceId,source?.baseUrl,model?.model||id,model?.dimensions??model?.extraBody?.dimensions]));
}
// Credential rotation cancels queued work without invalidating stored vectors.
function embeddingRoute(s){
  const ai=s.settings.ai,id=ai?.assign?.embedding,entry=ai?.models?.find(row=>row.id===id);
  const source=ai?.sources?.find(row=>row.id===entry?.sourceId);
  return JSON.stringify([id,source?.keyRevision,entry?.enabled,embeddingIdentity(s)]);
}
// updatedAt alone is not unique (imports and same-millisecond edits).
function vectorVersion(c){return digest(JSON.stringify([c.updatedAt,c.content,c.origin,c.sourceMessageIds]));}
function vectorCard(dir,s,roleId,{id,version},getRoleMessage){
  const card=MemoryStore.getCard(dir,s,roleId,id);
  if(card?.status!=='active'||version&&version!==vectorVersion(card))return;
  const lookup=getRoleMessage||((rid,mid)=>s.messages?.find(row=>row.id===mid&&row.roleId===rid));
  if(!MemoryStore.independentOrigin(card.origin)&&!card.sourceMessageIds?.length)return;
  if(!Array.isArray(card.sourceMessageIds)||card.sourceMessageIds.some(mid=>lookup(roleId,mid)?.status!=='sent'))return;
  if(validSources(card,s,roleId,lookup))return card;
}
const indexing=new Set();
async function rebuildVectors({getState,getMetadata,getRoleMessage,mutate,isBusy=()=>false,maintenanceBusy,runBackground,now=Date.now(),dataDir,modelApi=defaultModels,onUsage}){
  const read=getMetadata||getState,state=read(),key=dataDir||read;
  const R=require('../registry.cjs'),model=embeddingIdentity(state),data=state.engine.data.memory;
  if(data?.indexPace?.model===model&&data.indexPace.after>now)return;
  const selected=embeddingRoute(state);
  const permitted=s=>model&&selected===embeddingRoute(s)&&R.isEnabled(s,'memory')&&limitsFor(R.values(s,'memory')).useEmbedding;
  const occupied=s=>maintenanceBusy?.()||s.roles.some(r=>isBusy(r.id));
  if(indexing.has(key)||!permitted(state)||occupied(state)||data?.indexRetry?.model===model&&data.indexRetry.after>now)return;
  for(const role of state.roles){
    if(role.deleted||role.permissions?.blocked)continue;
    const roleId=role.id,version=data?.historyRevisions?.[roleId]||0,forget=data?.forgetRevisions?.[roleId]||0;
    const live=s=>permitted(s)&&s.roles.some(r=>r.id===roleId&&!r.deleted&&!r.permissions?.blocked&&r.rolePersonaId===role.rolePersonaId)&&
      (s.engine.data.memory?.historyRevisions?.[roleId]||0)===version&&(s.engine.data.memory?.forgetRevisions?.[roleId]||0)===forget;
    const current=(snapshot,token)=>vectorCard(dataDir,snapshot,roleId,token,getRoleMessage);
    const candidates=MemoryStore.vectorCandidates(dataDir,state,roleId,model,data?.dimensions?.[model],row=>{
      const card=current(state,row);
      return card&&{id:card.id,version:vectorVersion(card)};
    });
    if(!candidates.length)continue;
    const job=async({signal,mutate:write,onUsage:record=onUsage})=>{
      const s=read();
      if(!live(s)||occupied(s)||signal?.aborted)return;
      const batch=candidates.map(row=>current(s,row)).filter(Boolean);
      if(!batch.length)return;
      let rows;
      try{
        rows=await modelApi.embed(s,batch.map(c=>c.content),{onUsage:record,signal});
        if(rows.length!==batch.length||!rows.every(row=>Array.isArray(row)&&row.length&&row.length===rows[0].length&&row.every(Number.isFinite)))throw Error('嵌入结果无效');
      }catch{
        if(!signal?.aborted&&live(read()))write(st=>{
          if(!live(st))return;
          const d=ensureData(st),failures=d.indexRetry?.model===model?d.indexRetry.failures+1:1;
          d.indexRetry={model,failures,after:now+[60000,300000,3600000,86400000][Math.min(3,failures-1)]};
        });
        return;
      }
      if(signal?.aborted||!live(read()))return;
      write(st=>{
        if(!live(st))return;
        delete ensureData(st).indexRetry;
        if(runBackground)ensureData(st).indexPace={model,after:now+30000};
        batch.forEach((c,i)=>{
          const latest=current(st,{id:c.id,version:vectorVersion(c)});
          if(latest)MemoryStore.setCardVector(dataDir,st,c.id,rows[i],model,latest);
        });
      });
    };
    indexing.add(key);
    try{return await (runBackground?runBackground(job,{key:'memory-index',roleId,maintenance:true}):job({mutate}));}
    finally{indexing.delete(key);}
  }
}

// A changed card stays searchable by text while its optional embedding runs.
// Recheck the exact content and settings at dispatch and at completion.
async function reindexEdit(services,card,modelApi=defaultModels){
  if(!card||card.status!=='active')return;
  const {readMeta,dataDir,runtime,getRoleMessage}=services;
  const {roleId,id}=card,token={id,version:vectorVersion(card)},R=require('../registry.cjs');
  const state=readMeta(),model=embeddingIdentity(state),route=embeddingRoute(state);
  const context=require('../request-context.cjs').capture(state,roleId);
  if(!model)return;
  function current(s){
    if(!R.isEnabled(s,'memory')||!limitsFor(R.values(s,'memory')).useEmbedding||embeddingRoute(s)!==route)return;
    try{context.check(s);}catch(error){
      if(['CHAT_HISTORY_CHANGED','MEMORY_CHANGED'].includes(error.code))return;
      throw error;
    }
    return vectorCard(dataDir,s,roleId,token,getRoleMessage);
  }
  if(!current(state))return;
  return runtime.runBackground(async({signal,mutate,onUsage=runtime.onUsage})=>{
    const latest=readMeta(),row=current(latest);
    if(!row||signal?.aborted||runtime.maintenanceBusy?.())return;
    const vector=await modelApi.embed(latest,row.content,{signal,onUsage});
    if(signal?.aborted||!current(readMeta()))return;
    mutate(s=>{
      const live=current(s);
      if(live)MemoryStore.setCardVector(dataDir,s,id,vector,model,live);
    });
  },{key:'memory-index:'+id+':'+token.version,roleId,maintenance:true});
}

function scoreCards(cards,queryText,{vectors={},queryVector=null,weightTerms=false}={}){
  const qRaw=String(queryText||'').trim().toLowerCase();
  const qTokens=MemoryStore.tokenize(qRaw);
  const total=Math.max(1,cards.length);
  const matches=weightTerms?new Map():null;
  const termScore=t=>t.length>1?2:0.45;
  const rows=cards.map((card,index)=>{
    const hay=`${card.content}\n${(card.topics||[]).join(' ')}\n${(card.keyFacts||[]).join(' ')}`.toLowerCase();
    const cTokens=MemoryStore.tokenize(hay);
    const exact=qRaw.length>=2&&hay.includes(qRaw.slice(0,24))?2.5:0;
    const vecSim=(queryVector&&vectors[card.id])?Math.max(0,MemoryStore.cosine(queryVector,vectors[card.id])):0;
    const vecScore=vecSim*5.5;
    const importance=(card.importance||0.5)*1.4+(card.locked?0.5:0);
    const accessBoost=Math.log1p(card.accessCount||0)*0.22;
    const recency=((total-index)/total)*0.35;
    const row={card,index,lexical:exact,vecSim,score:0};
    const [small,large]=qTokens.size<cTokens.size?[qTokens,cTokens]:[cTokens,qTokens];
    for(const t of small){
      if(!large.has(t))continue;
      row.lexical+=termScore(t);
      if(!matches)continue;
      if(!matches.has(t))matches.set(t,[]);
      matches.get(t).push(row);
    }
    row.score=(matches?exact:row.lexical)+vecScore+importance+accessBoost+recency;
    return row;
  });
  if(!matches)return rows;
  // BM25 inverse document frequency, normalized to the old maximum per
  // token. Keep raw overlap for explicit keyword searches and plan matches.
  const idf=n=>Math.log((total+1)/(n+0.5)),maxIdf=idf(1);
  for(const [term,hits] of matches){
    const value=termScore(term)*idf(hits.length)/maxIdf;
    for(const row of hits)row.score+=value;
  }
  return rows;
}

function selectForPrompt(state,roleId,queryText='',{dataDir,limitOverride}={}){
  const R=require('../registry.cjs');
  if(!R.isEnabled(state,'memory'))return [];
  const cards=listMergedCards(state,roleId,{dataDir}).filter(card=>validSources(card,state,roleId));
  const settings=R.values(state,'memory');
  const limit=limitOverride||limitsFor(settings).maxInjectCount;
  if(cards.length<=limit)return cards;
  const qVec=state.engine?.data?.memory?.vectors?.['query:'+roleId];
  const vectors=qVec?MemoryStore.getVectors(dataDir,state,cards.map(c=>c.id),embeddingIdentity(state),qVec.length):{};
  const scored=scoreCards(cards,queryText,{vectors,queryVector:qVec});
  return scored.sort((a,b)=>b.score-a.score).slice(0,limit).sort((a,b)=>a.index-b.index).map(x=>x.card);
}

function recordArchivedMentions(state,roleId,query,{dataDir,mutate,now=Date.now()}={}){
  const cards=listMergedCards(state,roleId,{dataDir,status:'archived'});
  const ids=scoreCards(cards,query).filter(item=>item.lexical>=2).map(item=>item.card.id);
  if(!ids.length)return;
  if(mutate)mutate(latest=>MemoryStore.markMentioned(dataDir,latest,roleId,ids,now),{messages:false});
  else if(dataDir)MemoryStore.markMentioned(dataDir,state,roleId,ids,now);
}

function validSources(card,state,roleId,getRoleMessage,getMessageRole,getMessageSource,cache){
  if(card.roleId!==roleId||card.invalidSources||MemoryStore.revokedCard(state,roleId,card.id))return false;
  if(['tool','auto'].includes(card.origin)&&[card.content,card.summary,...(card.topics||[]),...(card.keyFacts||[])].some(suspectDraft))return false;
  if(MemoryStore.hiddenByMarker(state,roleId,card.content))return false;
  const ids=card.sourceMessageIds;
  if(ids!=null&&!Array.isArray(ids))return false;
  if(!ids?.length)return true;
  const revoked=state.engine?.data?.memory?.revokedSources?.[roleId];
  return ids.every(id=>{
    if(revoked?.[id]===true)return false;
    if(getMessageSource){const row=cache?.has(id)?cache.get(id):getMessageSource(id);if(cache&&!cache.has(id))cache.set(id,row);return !row||row.role_id===roleId&&row.kind!=='recalled'&&(!row.fwd||row.fwd===roleId);}
    const row=getRoleMessage?getRoleMessage(roleId,id):state.messages.find(m=>m.id===id);
    if(!row){
      const owner=getMessageRole?getMessageRole(id):state.messages.find(m=>m.id===id)?.roleId;
      return owner===undefined||owner===roleId;
    }
    return row.roleId===roleId&&!isRecalled(row)&&(!row.meta?.forwardedFromRole||row.meta.forwardedFromRole===roleId);
  });
}

// Keep the usual relevance order for the rest of the list. Reserve at most
// one place for a matching plan/important fact and one for a protected card.
// Do this before the candidate cutoff as well as after optional reranking.
function prioritizeHistory(ranked,limit){
  const hit=ranked.find(({card,lexical})=>lexical>=2&&(card.memoryType==='PLAN'||card.importance>=.8));
  const pinned=ranked.find(row=>row.card.locked);
  const first=hit||(pinned&&!ranked[0].lexical?pinned:ranked[0]);
  const priority=new Set([first]);
  if(pinned&&limit>1)priority.add(pinned);
  return [...priority,...ranked.filter(row=>!priority.has(row))];
}
function validQueryVector(v){
  return Array.isArray(v)&&v.length>0&&v.every(Number.isFinite);
}
function stripMaskPlaceholder(text){
  const s=String(text||'');
  if(!s.includes('（已遗忘）'))return s.trim();
  return s.replace(/（已遗忘）/gu,'').replace(/^[\s，,。；;！？!?、]+|[\s，,。；;！？!?、]+$/gu,'').replace(/[ \t]{2,}/g,' ').replace(/\n{3,}/g,'\n\n').trim();
}
async function recallForPrompt(state,roleId,queryText,{dataDir,getRoleMessage,getMessageRole,getMessageSource,signal,onUsage,mutate,modelApi=defaultModels,getState=()=>state,historyPressure=false}={}){
  const R=require('../registry.cjs'),sourceCache=new Map();
  const empty={cards:[],profile:null,profileText:''};
  if(!R.isEnabled(state,'memory'))return empty;
  const settings=R.values(state,'memory'),limits=limitsFor(settings);
  // When every card fits, all of them are injected anyway; skip the embedding and rerank calls.
  const cards=listMergedCards(state,roleId,{dataDir}).filter(c=>validSources(c,state,roleId,getRoleMessage,getMessageRole,getMessageSource,sourceCache)),small=cards.length<=limits.maxInjectCount;
  const expandedQuery=stripMaskPlaceholder(maskedView(state,roleId,String(queryText??pendingQuery(state,roleId)),dataDir)).slice(-1000);
  const embed=!small&&limits.useEmbedding&&Boolean(expandedQuery)&&state.settings?.ai?.assign?.embedding;
  const rerank=!small&&Boolean(expandedQuery)&&cards.length>3&&state.settings?.ai?.assign?.rerank&&typeof modelApi.rerank==='function';
  checkAbort(signal);
  const expires=performance.now()+RECALL_MS;
  const deadline=embed||rerank?recallTimeout():null;
  const recallSignal=signal&&deadline?AbortSignal.any([signal,deadline]):deadline;
  let queryVec=null;
  if(embed){
    try{
      const vec=await modelApi.embed(state,expandedQuery,{signal:recallSignal,onUsage});
      if(validQueryVector(vec))queryVec=vec;
    }catch(error){if(signal?.aborted)throw error;}
  }
  // A source can be recalled while a remote request is in flight. Cache
  // lookups only within a synchronous stage of this recall.
  if(embed)sourceCache.clear();
  const identity=embeddingIdentity(state);
  const afterEmbedding=getState();
  if(!R.isEnabled(afterEmbedding,'memory'))return empty;
  // Re-mask against the latest forget markers if an async embed was in flight,
  // discarding only the stale vector instead of wiping unrelated memories.
  const remasked=embed?maskedView(afterEmbedding,roleId,expandedQuery,dataDir):expandedQuery;
  const liveQuery=embed?stripMaskPlaceholder(remasked).slice(-1000):expandedQuery;
  if(remasked!==expandedQuery||embed&&embeddingIdentity(afterEmbedding)!==identity)queryVec=null;
  // An endpoint can change dimensions without renaming a model. Queue
  // those rows for the same low-rate rebuild instead of mixing spaces.
  if(validQueryVector(queryVec)&&identity&&mutate&&afterEmbedding.engine.data.memory?.dimensions?.[identity]!==queryVec.length){
    mutate(st=>{
      if(embeddingIdentity(st)===identity)(ensureData(st).dimensions??={})[identity]=queryVec.length;
    },{messages:false});
  }
  const vectors=queryVec?MemoryStore.getVectors(dataDir,afterEmbedding,cards.map(c=>c.id),identity,queryVec.length):{};
  const prioritize=rows=>historyPressure&&rows.length>1?prioritizeHistory(rows,limits.maxInjectCount):rows;
  const scored=scoreCards(cards,liveQuery,{vectors,queryVector:queryVec,weightTerms:!small});
  const firstPass=prioritize(scored.sort((a,b)=>b.score-a.score)).slice(0,Math.max(16,limits.maxInjectCount));
  let finalScored=firstPass;
  checkAbort(signal);
  if(rerank&&liveQuery){
    try{
      const candidates=firstPass.map(x=>MemoryStore.getCard(dataDir,afterEmbedding,roleId,x.card.id)).filter(c=>c?.status==='active'&&validSources(c,afterEmbedding,roleId,getRoleMessage,getMessageRole,getMessageSource,sourceCache));
      const documents=candidates.map(c=>[c.content,c.topics?.length?'标签：'+c.topics.join('、'):'',c.recordedAt?'时间：'+c.recordedAt:''].filter(Boolean).join(' '));
      checkAbort(signal);
      let ranked=[];
      if(documents.length){
        if(deadline.aborted||expires-performance.now()<MIN_RERANK_MS){
          // No request was dispatched. Keep the first pass and log zero usage.
          if(onUsage)await defaultModels.report(onUsage,defaultModels.resolve(afterEmbedding,'rerank'),'rerank',[],null,{
            success:false,durationMs:0,error:{code:'RECALL_SKIPPED'}
          });
        }else{
          ranked=await modelApi.rerank(afterEmbedding,liveQuery,documents,{topN:limits.maxInjectCount,signal:recallSignal,onUsage});
        }
      }
      if(Array.isArray(ranked)&&ranked.length){
        // Reranker scores and local retrieval scores use different scales.
        // Keep the first-pass order for ties and for any unreturned rows.
        const scores=new Map();
        for(const r of ranked){
          const item=candidates[r.index];
          if(item)scores.set(item.id,r.score);
        }
        const relevance=row=>scores.get(row.card.id)??-Number.MAX_VALUE;
        finalScored=prioritize(firstPass.sort((a,b)=>relevance(b)-relevance(a)));
      }
    }catch(error){if(signal?.aborted)throw error;}
  }
  if(deadline)checkAbort(signal);
  if(rerank)sourceCache.clear();
  const afterRanking=getState();
  if(!R.isEnabled(afterRanking,'memory'))return empty;
  const mentionQuery=stripMaskPlaceholder(maskedView(afterRanking,roleId,liveQuery,dataDir));
  if(mentionQuery)recordArchivedMentions(afterRanking,roleId,mentionQuery,{dataDir,mutate});
  const picked=finalScored.map(x=>MemoryStore.getCard(dataDir,afterRanking,roleId,x.card.id)).filter(c=>c?.status==='active'&&validSources(c,afterRanking,roleId,getRoleMessage,getMessageRole,getMessageSource,sourceCache)).slice(0,limits.maxInjectCount);
  // Retrieval is speculative. Only a dispatched chat projection counts as a read.
  const profile=profileForAI(dataDir,afterRanking,roleId,getRoleMessage,getMessageRole,getMessageSource,sourceCache);
  return {
    cards:picked,
    profile,
    profileText:MemoryStore.formatProfileText(profile)
  };
}

function parseReflection(raw,{strict=false}={}){
  const cleaned=visibleText(raw).trim().replace(/^```(?:json)?\s*/i,'').replace(/\s*```$/,'');
  const start=cleaned.indexOf('{'),end=cleaned.lastIndexOf('}');
  const slice=start>=0&&end>start&&!cleaned.startsWith('[')?cleaned.slice(start,end+1):cleaned;
  let parsed;
  // Preserve ambiguous material until we can compare it to the cited rows.
  try{parsed=JSON.parse(slice,(key,value)=>{
    if(typeof value!=='string')return value;
    const candidate=withoutThoughtTags(value);
    return suspectDraft(candidate)?candidate:visibleText(value);
  });}
  catch{
    if(strict)S.fail('记忆提炼未返回有效 JSON',502,'PROVIDER_RESPONSE');
    return {memories:[],profileUpdates:[]};
  }
  if(strict&&!Array.isArray(parsed)&&!Array.isArray(parsed?.memories)&&!Array.isArray(parsed?.profileUpdates??parsed?.profile_updates)){
    S.fail('记忆提炼结果缺少记忆或画像列表',502,'PROVIDER_RESPONSE');
  }
  const rawList=Array.isArray(parsed)?parsed:Array.isArray(parsed?.memories)?parsed.memories:[];
  const memories=[];
  for(const item of rawList){
    if(typeof item==='string'&&item.trim()){
      memories.push({content:item.trim().slice(0,500),summary:item.trim().slice(0,500),memoryType:'FACT',importance:0.65,topics:[],keyFacts:[],sentiment:'neutral'});
    }else if(item&&typeof item==='object'&&typeof item.content==='string'&&item.content.trim()){
      memories.push({
        content:item.content.trim().slice(0,800),
        subject:['user','role','other','joint'].includes(item.subject)?item.subject:undefined,
        summary:String(item.summary||item.content).trim().slice(0,500),
        memoryType:String(item.memoryType||item.memory_type||'FACT').toUpperCase(),
        importance:MemoryStore.clampImportance(item.importance,0.65),
        locked:item.locked===true,
        topics:Array.isArray(item.topics)?item.topics.map(String).slice(0,6):[],
        keyFacts:Array.isArray(item.keyFacts||item.key_facts)?(item.keyFacts||item.key_facts).map(String).slice(0,6):[],
        sentiment:String(item.sentiment||'neutral'),
        sourceMessageIds:Array.isArray(item.sourceMessageIds)?item.sourceMessageIds.slice(0,24):[]
      });
    }
    if(memories.length>=8)break;
  }
  const profileUpdates=Array.isArray(parsed?.profileUpdates||parsed?.profile_updates)?(parsed.profileUpdates||parsed.profile_updates).filter(item=>item&&typeof item==='object'&&!Array.isArray(item)).slice(0,12):[];
  return {memories,profileUpdates};
}

// The tool and reflection use the same per-friend snapshot. Update it after
// each write so even two candidates in one reflection see the new state.
function factIndex(dataDir,state,roleId){
  return listMergedCards(state,roleId,{dataDir,status:'all'}).map(card=>({card,fact:Facts.fact(card.content)}));
}

function joinedSources(dataDir,previous,sources,joint){
  const records=previous?MemoryStore.readSource(dataDir,previous.id):[];
  const ids=new Set(records.map(row=>row?.id));
  for(const id of previous?.sourceMessageIds||[])if(!ids.has(id)){
    records.push(previous.jointSources?.[id]?{id,joint:previous.jointSources[id]}:{id});ids.add(id);
  }
  const group=joint&&sources.length>1?S.id():null;
  // A second pass over the same exchange cannot turn an acknowledgement
  // into an independent citation by dropping the already-known message.
  if(group&&sources.some(row=>ids.has(row.id)))return records;
  for(const row of sources){
    if(!row.id||ids.has(row.id))continue;
    ids.add(row.id);
    records.push(group?{id:row.id,joint:group}:row.text?{id:row.id,role:row.sender,content:row.text.slice(0,300),timestamp:row.createdAt}:{id:row.id});
  }
  // Never truncate a joint group into apparent standalone evidence.
  while(records.length>24){
    const at=records[0]?.joint?0:1,key=records[at]?.joint;
    if(!key)records.splice(at,1);
    else for(let i=records.length-1;i>=0;i--)if(records[i]?.joint===key)records.splice(i,1);
  }
  return records;
}

// A previously superseded value can become true again. Require a new user
// correction and an unbroken chain to one current card. Never unarchive an
// old record or copy its citations, even when the wording is identical.
function reversionSource(dataDir,state,index,archived,corrected,next,sources){
  if(!corrected||corrected.card.locked)return;
  const preference=Facts.oppositePreference(next,corrected.fact);
  const field=index.filter(row=>preference
    ?Facts.sameFact(next,row.fact)||Facts.oppositePreference(next,row.fact)
    :row.fact.field===next.field);
  if(field.filter(row=>row.card.status==='active').length!==1)return;
  const byId=new Map(field.map(row=>[row.card.id,row.card]));
  const seen=new Set([corrected.card.id]);
  for(const row of archived){
    let card=row.card;
    const visited=new Set();
    while(!seen.has(card.id)){
      if(card.status!=='archived'||card.locked||!card.supersededBy||visited.has(card.id))return;
      visited.add(card.id);
      card=byId.get(card.supersededBy);
      if(!card)return;
    }
    for(const id of visited)seen.add(id);
  }
  const used=new Set(field.flatMap(row=>row.card.sourceMessageIds||[]));
  const currentIds=new Set(corrected.card.sourceMessageIds);
  const messages=state.messages||[];
  const last=messages.findLastIndex(m=>currentIds.has(m.id));
  // A sparse SQLite snapshot may not contain the previous message.
  const timestamps=last<0?MemoryStore.readSource(dataDir,corrected.card.id).map(m=>Number(m?.timestamp)||0):[];
  const lastAt=Math.max(0,...timestamps)||corrected.card.createdAt;
  return sources.findLast(m=>{
    if(!m.id||used.has(m.id)||!(Facts.correctionFor(next,corrected.fact,[m])||Facts.replacementFor(next,corrected.fact,[m])))return false;
    const pos=messages.findIndex(row=>row.id===m.id);
    return last>=0&&pos>=0?pos>last:m.createdAt>=lastAt;
  });
}

function writeFact(dataDir,state,roleId,index,candidate,sources,read){
  const users=sources.filter(row=>row.sender==='user').map(row=>row.text||'');
  if(unsupportedMaterial(candidate.content,users))return {saved:false,message:'没有找到用户原话支持这条记忆，未保存。'};
  const next=Facts.fact(candidate.content);
  if(Facts.ownerConflict(next,sources,S.role(state,roleId).name,{subject:candidate.subject}))
    return {saved:false,ownerConflict:true,message:'这条记忆与原话中的人物不一致，未保存。'};
  // Don't extend a stale card from a retracted source. The new message
  // may support an independent version without that retracted citation.
  const active=index.filter(row=>row.card.status==='active'&&
    (row.fact.key===next.key||next.field&&row.fact.field===next.field||Facts.oppositePreference(next,row.fact))&&
    validSources(row.card,state,roleId,read.getRoleMessage,read.getMessageRole,read.getMessageSource));
  const equal=active.find(row=>row.fact.key===next.key||Facts.canExpand(next,row.fact));
  const hashes=state.engine?.data?.memory?.forgottenHashes?.[roleId]||{};
  const expansions=active.filter(row=>Facts.canExpand(row.fact,next));
  // Replaying an older failed page cannot reverse a newer change.
  const lookup=state[Symbol.for('pipi.messageSeq')];
  const seq=id=>lookup?lookup(roleId,id):state.messages.findIndex(m=>m.id===id&&m.roleId===roleId);
  const newer=(card,test)=>{
    const matching=sources.filter(m=>test([m]));
    if(!matching.length)return false;
    const prior=Math.max(-1,...card.sourceMessageIds.map(id=>seq(id)??-1));
    return prior<0||matching.some(m=>seq(m.id)>prior);
  };
  const learned=active.filter(row=>!MemoryStore.independentOrigin(row.card.origin));
  const replacements=learned.filter(row=>!row.card.locked&&newer(row.card,rows=>Facts.replacementFor(next,row.fact,rows)));
  if(!equal&&!replacements.length&&learned.some(row=>!row.card.locked&&Facts.replacementFor(next,row.fact,sources)))
    return {saved:false,archived:true,message:'已有更新的事实依据，旧记录未写回。'};
  const corrections=learned.filter(row=>newer(row.card,rows=>Facts.correctionFor(next,row.fact,rows)));
  const corrected=corrections.length===1?corrections[0]:null;
  if(!equal){
    if(hashes[MemoryStore.deletedCardHash(candidate.content)])return {saved:false,duplicate:true,archived:true,message:'这张记忆卡已删除，不自动重新建卡。原聊天和已有摘要仍保留。'};
    const forgotten=hashes[MemoryStore.contentHash(candidate.content)]||hashes[MemoryStore.factHash(candidate.content)];
    const archived=index.filter(row=>row.card.status!=='active'&&Facts.sameFact(row.fact,next));
    const decayedMap=state.engine?.data?.memory?.decayedCards?.[roleId]||{};
    const onlyDecayed=!forgotten&&archived.length>0&&archived.every(row=>row.card.status==='archived'&&!row.card.locked&&decayedMap[row.card.id]===true);
    const fresh=!forgotten&&archived.length&&!onlyDecayed&&reversionSource(dataDir,state,index,archived,corrected||replacements[0],next,sources);
    if(forgotten||archived.length&&!fresh&&!onlyDecayed){
      return {saved:false,duplicate:true,archived:true,message:'这条记忆已归档，当前不会被回忆。需要用户在已归档记忆里恢复后才会生效。'};
    }
    if(fresh){
      sources=[fresh];
      candidate={...candidate,sourceExcerpt:'用户：'+fresh.text.slice(0,80)};
    }
  }
  const expanded=!equal&&expansions.length===1&&!MemoryStore.independentOrigin(expansions[0].card.origin)?expansions[0]:null;
  if(expanded?.card.locked||corrected?.card.locked){
    return {saved:false,locked:true,message:'原记忆已锁定，未修改。'};
  }
  const prior=(equal||expanded)?.card;
  const lockUpgrade=Boolean(prior&&!prior.locked&&candidate.locked===true);
  const duplicate=!!equal&&!corrected&&!replacements.length&&!lockUpgrade;
  let record=prior;
  // A duplicate keeps the original wording, lock, vector and age. A supported
  // detail updates the same card and invalidates only its own stale vector.
  if(!prior||expanded||lockUpgrade||!MemoryStore.independentOrigin(prior.origin)&&!prior.locked&&sources.some(source=>!prior.sourceMessageIds.includes(source.id))){
    const content=expanded?candidate.content:prior?.content||candidate.content;
    const mergedTopics=(expanded||lockUpgrade)&&candidate.topics?.length?[...new Set([...(prior.topics||[]),...candidate.topics])].slice(0,8):prior?.topics;
    const nextSentiment=lockUpgrade&&prior.sentiment==='neutral'&&candidate.sentiment&&candidate.sentiment!=='neutral'?candidate.sentiment:prior?.sentiment;
    const card=prior?{...prior,content,...(mergedTopics?{topics:mergedTopics}:{}),...(nextSentiment?{sentiment:nextSentiment}:{}),...(lockUpgrade?{locked:true,lockSource:candidate.lockSource||'auto',updatedAt:candidate.updatedAt||Date.now()}:{}),...(expanded?{summary:content,updatedAt:candidate.updatedAt||Date.now()}:{})}:candidate;
    record=MemoryStore.upsertCard(dataDir,state,roleId,card,{sourceMessages:joinedSources(dataDir,prior,sources,read.joint)});
    if(!record)return {saved:false};
    record={...card,...record};
    if(prior)Object.assign(expanded||equal,{fact:Facts.fact(record.content),card:record});
    else index.push({card:record,fact:next});
  }
  if(duplicate)return {saved:false,duplicate:true,memoryId:record.id,message:'这条记忆已经保存，无需重复记录。'};
  for(const row of corrected?[corrected]:replacements){
    MemoryStore.setCardStatus(dataDir,state,roleId,row.card.id,{status:'archived',supersededBy:record.id});
    row.card.status='archived';row.card.supersededBy=record.id;
  }
  return {saved:true,memoryId:record.id,content:record.content,...(corrected||expanded||lockUpgrade||replacements.length?{memoryUpdated:true}:{})};
}

function profileForAI(dataDir,state,roleId,getRoleMessage,getMessageRole,getMessageSource,cache){
  const profile=MemoryStore.getProfile(dataDir,state,roleId);
  if(!MemoryStore.formatProfileText(profile))return profile;
  const redact=forgottenRedactor(state,roleId,dataDir);
  const decayedMap=state.engine?.data?.memory?.decayedCards?.[roleId]||{};
  const activeFacts=listMergedCards(state,roleId,{dataDir,status:'active'})
    .filter(c=>validSources(c,state,roleId,getRoleMessage,getMessageRole,getMessageSource,cache))
    .map(card=>Facts.fact(card.content));
  const archived=listMergedCards(state,roleId,{dataDir,status:'archived'})
    .filter(card=>!(card.status==='archived'&&!card.locked&&decayedMap[card.id]===true))
    .map(card=>Facts.fact(card.content));
  const excluded=profile.sources.filter(source=>{
    const validMessages=!source.messageIds.length||validSources({roleId,sourceMessageIds:source.messageIds},state,roleId,getRoleMessage,getMessageRole,getMessageSource,cache);
    return !validMessages||source.memoryIds.some(id=>{
      const card=MemoryStore.getCard(dataDir,state,roleId,id);
      return !card||card.status!=='active'||!validSources(card,state,roleId,getRoleMessage,getMessageRole,getMessageSource,cache);
    });
  });
  for(const section of MemoryStore.PROFILE_SECTIONS){
    for(const [field,value] of Object.entries(profile[section]||{})){
      const keep=term=>{
        if(suspectDraft(field)||suspectDraft(term)||redact(term)!==term||redact(field)!==field)return false;
        const source=profile.sources.find(s=>s.section===section&&s.field===field&&s.value===term);
        if(source?.memoryIds.length)return !excluded.includes(source);
        const matchesFact=Facts.profilePredicate(term,field);
        return !excluded.includes(source)&&(!archived.some(matchesFact)||activeFacts.some(matchesFact));
      };
      if(Array.isArray(value)){
        profile[section][field]=value.filter(keep);
        if(!profile[section][field].length)delete profile[section][field];
      }else if(!keep(value))delete profile[section][field];
    }
  }
  return profile;
}

// The card's creation time is not the time of the event. Locking, reading or
// importing a card must not turn an old preference into a recent statement.
function recordedAt(card,timezone){
  const at=card.createdAt;
  if(!Number.isSafeInteger(at)||at<=0||at>8.64e15)return;
  if(card.origin==='livingmemory_import'){
    if(card.importTimePrecision==='day')return new Date(at).toISOString().slice(0,10);
    if(card.importTimePrecision!=='time')return;
  }
  const p=require('../time.cjs').parts(at,timezone);
  const pad=n=>String(n).padStart(2,'0');
  return `${p.year}-${pad(p.month)}-${pad(p.day)} ${pad(p.hour)}:${pad(p.minute)}`;
}

function memoryLine(card,timezone,includeType=true){
  const time=recordedAt(card,timezone);
  const type=includeType&&card.memoryType&&card.memoryType!=='GENERAL'?`[${card.memoryType}] `:'';
  return (time?`[记录于 ${time}] `:'')+type+card.content;
}

function recalledCard(card,state){
  const time=recordedAt(card,state.settings?.timezone);
  return {id:card.id,type:card.memoryType,content:card.content,...(time?{recordedAt:time}:{})};
}

function toolResultForAI(name,result,state,roleId,dataDir,getRoleMessage,getMessageRole,getMessageSource){
  if(!require('../registry.cjs').isEnabled(state,'memory'))return {error:'长期记忆已关闭'};
  if(!result||result.error)return result;
  if(name==='recall_memory'){
    const memories=(result.memories||[]).map(m=>MemoryStore.getCard(dataDir,state,roleId,m.id))
      .filter(c=>c?.status==='active'&&validSources(c,state,roleId,getRoleMessage,getMessageRole,getMessageSource))
      .map(c=>recalledCard(c,state));
    return {count:memories.length,memories};
  }
  const {content,...receipt}=result;
  return receipt;
}
function isMemoryTool(name){return ['recall_memory','memorize_memory','forget_memory'].includes(name);}

function digest(text){return createHash('sha256').update(text).digest('hex');}
function createReadStamp(state,roleId,cards,profileText='',profile){
  if(!cards.length&&!profileText)return null;
  const fields=[];
  if(profileText&&profile){
    let offset=0;
    for(const section of MemoryStore.PROFILE_SECTIONS){
      for(const [field,value] of Object.entries(profile[section])){
        const start=profileText.indexOf(field+'：',offset);
        if(start<0)continue;
        offset=start+field.length+1;
        for(const term of [].concat(value)){
          const length=Math.min(term.length,profileText.length-offset);
          if(length>0)fields.push([section,field,length,digest(term.slice(0,length))]);
          offset+=term.length+1;
        }
      }
    }
  }
  return {revision:state.engine?.data?.memory?.readRevision||0,cards:[...new Map(cards.map(c=>[c.id,digest(c.content)])).entries()],fields};
}
function readStampValid(state,roleId,stamp,dataDir,getRoleMessage,getMessageRole,getMessageSource){
  if(!stamp)return true;
  if(!require('../registry.cjs').isEnabled(state,'memory')||stamp.revision!==(state.engine?.data?.memory?.readRevision||0))return false;
  for(const [id,hash] of stamp.cards){
    const card=MemoryStore.getCard(dataDir,state,roleId,id);
    if(card?.status!=='active'||digest(card.content)!==hash||!validSources(card,state,roleId,getRoleMessage,getMessageRole,getMessageSource))return false;
  }
  if(stamp.fields?.length){
    const profile=profileForAI(dataDir,state,roleId,getRoleMessage,getMessageRole,getMessageSource);
    for(const [section,field,length,hash] of stamp.fields){
      if(![].concat(profile[section]?.[field]||[]).some(term=>digest(term.slice(0,length))===hash))return false;
    }
  }
  return true;
}
function assertReadStamp(state,roleId,stamp,dataDir,getRoleMessage,getMessageRole,getMessageSource){
  if(!readStampValid(state,roleId,stamp,dataDir,getRoleMessage,getMessageRole,getMessageSource))throw Object.assign(new Error('共同记忆已变更，旧回复已停止。可重新发送。'),{name:'AbortError',code:'MEMORY_CHANGED'});
}

function forgottenRedactor(state,roleId,dataDir){
  const marks=state.engine?.data?.memory?.forgottenHashes?.[roleId];
  const markers=Object.values(state.engine?.data?.memory?.forgetMarkers?.[roleId]||{}).filter(m=>m?.active&&typeof m.content==='string');
  const cards=marks?listMergedCards(state,roleId,{dataDir,status:'forgotten'}):[];
  return require('../summary-history.cjs').factRedactor([...markers,...cards],marks);
}
// Project decoded query fields before pagination, trimming and serialization.
function maskedView(state,roleId,value,dataDir,speaker){
  const memory=state.engine?.data?.memory;
  if(!memory?.forgetMarkers?.[roleId]&&!memory?.forgottenHashes?.[roleId])return value;
  const redact=forgottenRedactor(state,roleId,dataDir);
  const visit=item=>{
    if(typeof item==='string')return speaker?redact(item,speaker):redact(redact(item,'user'),'assistant');
    if(Array.isArray(item))return item.map(visit);
    if(S.obj(item))return Object.fromEntries(Object.entries(item).map(([key,v])=>[key,visit(v)]));
    return item;
  };
  return visit(value);
}
function splitConversationWindows(msgs){
  if(!msgs.length)return [];
  const windows=[[]];
  for(const m of msgs){
    const cur=windows.at(-1);
    if(cur.length&&m.createdAt-cur.at(-1).createdAt>4*3600000)windows.push([]);
    windows.at(-1).push(m);
  }
  return windows;
}

// Keep the contiguous watermark separate from the scan tail. Each gap
// records the contiguous prefix immediately before it. Closing the first
// gap can thus acknowledge any number of later successful batches.
function retryRange(cursor,manual,at){
  return cursor?.failedRanges?.find(range=>manual||!range.paused&&range.retryAt<=at);
}
// Work survives restart in the existing cursor. The runtime and lifecycle job
// share one deadline so ordinary turns do not read or queue any memory pages.
function nextReflectionAt(cursor,settings,companion=false){
  if(!cursor||!settings.enabled||!settings.autoExtract||companion&&!cursor.localTurn)return Infinity;
  const limits=limitsFor(settings),last=cursor.lastTurnAt||0;
  let due=Infinity;
  if(cursor.failedThrough||cursor.backlog||cursor.roundsSinceExtract>=limits.extractEveryRounds)
    due=Math.max(last+IDLE_MS,cursor.nextBatchAt||0);
  else if(!companion&&last&&cursor.roundsSinceExtract>0)due=last+limits.idleReflectMinutes*60000;
  for(const range of cursor.failedRanges||[])if(!range.paused&&Number.isFinite(range.retryAt))
    due=Math.min(due,range.retryAt);
  return Math.max(due,last+IDLE_MS,cursor.retryAt||0);
}
function stopAutomaticRetry(error){
  const provider=require('../../providers.cjs');
  return provider.noReplay(error)||provider.permanentFailure(error)||
    ['PROVIDER_UNCONFIGURED','PROVIDER_PROTOCOL_UNSUPPORTED','CONTEXT_LIMIT'].includes(error.code);
}
function commitPage(data,roleId,page,error,at){
  const cursor=data.cursors[roleId]??={},ranges=cursor.failedRanges??=[];
  const range=page.retry;
  if(range){
    const i=ranges.findIndex(r=>r.through===range.through);
    if(i<0)return;
    if(error){
      const gap=ranges[i];gap.retries++;
      gap.paused=stopAutomaticRetry(error)||gap.retries>=2;gap.retryAt=at+3600000;
    }else ranges.splice(i,1);
  }else{
    const before=cursor.scan||{messageId:cursor.messageId,seq:cursor.seq,count:data.lastExtracted[roleId],at:data.lastExtractedAt?.[roleId]};
    if(error)ranges.push({before,ids:page.ids,through:page.through,seq:page.seq,retries:0,retryAt:at+600000,paused:stopAutomaticRetry(error)});
    cursor.scan={messageId:page.through,seq:page.seq,count:page.count,at:Math.max(before.at||0,page.latestAt)};
    cursor.backlog=page.backlog;
    if(page.backlog)cursor.nextBatchAt=at+IDLE_MS;
    else delete cursor.nextBatchAt;
    cursor.roundsSinceExtract=Math.max(0,(cursor.roundsSinceExtract||0)-page.rounds);
  }
  cursor.idlePending=false;
  cursor.lastTurnAt||=at;
  cursor.pageVersion=(cursor.pageVersion||0)+1;
  delete cursor.failedThrough;delete cursor.failedSeq;delete cursor.retryAt;
  const prefix=ranges[0]?.before||cursor.scan;
  if(prefix){
    cursor.messageId=prefix.messageId;cursor.seq=prefix.seq;
    if(prefix.count!=null)data.lastExtracted[roleId]=prefix.count;
    if(prefix.at!=null)(data.lastExtractedAt??={})[roleId]=prefix.at;
  }
  if(!ranges.length){
    delete cursor.scan;delete cursor.failedRanges;
    if(!cursor.backlog&&!cursor.roundsSinceExtract)delete cursor.localTurn;
  }
}

function reflectionReferences(state,roleId,dataDir,getRoleMessage,recentMsgs){
  if(!recentMsgs.length)return [];
  const limit=25,cards=listMergedCards(state,roleId,{dataDir});
  // Use the same local retrieval as chat, without spending a model call.
  // Check sources only for the cards that can still enter the prompt.
  const ordered=cards.length<=limit?cards:scoreCards(cards,recentMsgs.map(m=>m.text).join('\n'),{weightTerms:true})
    .sort((a,b)=>b.score-a.score).map(row=>row.card);
  const picked=[];
  for(const card of ordered){
    if(validSources(card,state,roleId,getRoleMessage))picked.push(card);
    if(picked.length===limit)break;
  }
  return picked;
}

async function extractForRole({getState,getRoleMessage,initialState,mutate,roleId,dataDir,signal,onUsage,modelApi=defaultModels,now=Date.now,manual=false,onBatch,maintenanceBusy}){
  const s=initialState||getState(),R=require('../registry.cjs'),settings=R.values(s,'memory'),limits=limitsFor(settings);
  if(!settings.enabled||(!manual&&!settings.autoExtract))return [];
  const role=S.role(s,roleId);S.chatAllowed(role);
  const d=s.engine?.data?.memory||{},lastCount=d.lastExtracted?.[roleId]||0,lastAt=d.lastExtractedAt?.[roleId];
  const personaRevision=role.personaRevision;
  const revision=d.settingsRevision||0,forgetRevision=d.forgetRevisions?.[roleId]||0,personaId=role.rolePersonaId;
  const historyRevision=d.historyRevisions?.[roleId]||0;
  const stillAllowed=latest=>{
    const current=latest.roles.find(r=>r.id===roleId);
    return current&&!current.deleted&&!current.permissions?.blocked&&personaId===current.rolePersonaId&&current.personaRevision===personaRevision
      &&(latest.engine?.data?.memory?.historyRevisions?.[roleId]||0)===historyRevision
      &&R.isEnabled(latest,'memory')&&(manual||R.values(latest,'memory').autoExtract)
      &&(latest.engine?.data?.memory?.settingsRevision||0)===revision&&(latest.engine?.data?.memory?.forgetRevisions?.[roleId]||0)===forgetRevision;
  };
  const rawTextOf=m=>m.type==='voice'?(m.meta?.transcript||m.content||''):(m.content||'');
  const textOf=m=>{
    const raw=rawTextOf(m);
    if(m.sender!=='assistant')return raw;
    return suspectDraft(withoutThoughtTags(raw))?'':visibleText(raw);
  };
  const eligible=s.messages.filter(m=>m.roleId===roleId&&m.status==='sent'&&(m.type==='text'||m.type==='voice')&&['user','assistant'].includes(m.sender))
    .filter(m=>rawTextOf(m).trim()).map(m=>({...m,text:textOf(m)}));
  const cursor=d.cursors?.[roleId],startId=cursor?.messageId;
  const stats=s[Symbol.for('pipi.memoryStats')];
  const retry=s[Symbol.for('pipi.memoryRetry')]===undefined?retryRange(cursor,manual,now()):s[Symbol.for('pipi.memoryRetry')];
  const version=cursor?.pageVersion||0;
  const anchor=cursor?.scan?.messageId||startId;
  const index=anchor?eligible.findIndex(m=>m.id===anchor):-1;
  const pendingRows=stats?eligible:retry?eligible.filter(m=>retry.ids.includes(m.id)):index>=0?eligible.slice(index+1):Number.isFinite(lastAt)?eligible.filter(m=>m.createdAt>lastAt):eligible.slice(lastCount);
  const fresh=stats?stats.fresh:pendingRows.length;
  const batch=pendingRows.slice(0,MEMORY_BATCH_SIZE);
  const currentPage=latest=>stillAllowed(latest)&&!signal?.aborted&&
    (latest.engine.data.memory?.cursors?.[roleId]?.pageVersion||0)===version&&latest.engine.data.memory?.cursors?.[roleId]?.messageId===startId;
  // Account for every row read by the SQL cursor, but never turn a forwarded
  // statement from another friend into a fact about the current conversation.
  const canUse=m=>!isRecalled(m)&&Boolean(textOf(m).trim())&&m.meta?.kind!=='truncated'&&(!m.meta?.forwardedFromRole||m.meta.forwardedFromRole===roleId);
  const redact=forgottenRedactor(s,roleId,dataDir);
  const recentMsgs=batch.filter(canUse).map(m=>({...m,text:redact(m.text,m.sender)})).filter(m=>m.text.replaceAll('（已遗忘）','').trim());
  // Only completed deliveries advance this counter. Old snapshots without a
  // counter (or a replayable anchor after a full history reset) use the old gate.
  const counted=Number.isFinite(cursor?.roundsSinceExtract)&&(stats||!startId||index>=0);
  const rounds=counted?cursor.roundsSinceExtract:Math.floor(fresh/2);
  if(!retry&&!manual&&!cursor?.failedThrough&&rounds<limits.extractEveryRounds&&!cursor?.backlog&&!cursor?.idlePending&&nextReflectionAt(cursor,settings)>now()){
    return [];
  }
  const windows=splitConversationWindows(recentMsgs);
  const timezone=s.settings?.timezone||require('../time.cjs').DEFAULT_ZONE,time=require('../time.cjs');
  const relativeDays={前天:-2,昨天:-1,今天:0,明天:1,后天:2};
  const snippet=windows.map(w=>w.map(m=>{
    const text=m.text;
    let sent='发送时间未知';
    if(Number.isFinite(m.createdAt)&&Number.isFinite(new Date(m.createdAt).getTime())){
      sent=time.format(m.createdAt,timezone);
      // Calendar days in the chosen zone, not 24-hour offsets across DST.
      for(const [word,offset] of Object.entries(relativeDays))if(text.includes(word))
        sent+='，'+word+'='+time.addDays(time.dayKey(m.createdAt,timezone),offset);
    }
    return '['+sent+'] '+(m.sender==='user'?'用户':role.name)+(m.id?'[消息ID：'+m.id+']':'')+'：'+text;
  }).join('\n')).join('\n---\n');
  if(!batch.length){
    if(retry)mutate(st=>{if(currentPage(st))commitPage(ensureData(st),roleId,{retry},false,now());});
    else if(cursor)mutate(st=>{
      if(!currentPage(st))return;
      const cur=ensureData(st).cursors[roleId];
      Object.assign(cur,{roundsSinceExtract:0,idlePending:false,backlog:false});
      delete cur.nextBatchAt;delete cur.failedThrough;delete cur.failedSeq;
    });
    return [];
  }
  const page={retry,currentPage,ids:batch.map(row=>row.id),through:batch.at(-1).id,seq:s[Symbol.for('pipi.memoryBatchSeq')],
    count:(stats?stats.count:eligible.length)-fresh+batch.length,latestAt:Math.max(...batch.map(m=>m.createdAt||0)),backlog:fresh>batch.length,rounds};
  onBatch?.(page);
  const existing=reflectionReferences(s,roleId,dataDir,getRoleMessage,recentMsgs);
  const profile=profileForAI(dataDir,s,roleId,getRoleMessage);
  const profileText=MemoryStore.formatProfileText(profile);
  const referenceNow=time.format(now(),timezone);
  const messages=[
    {
      role:'system',
      content:`你是长期记忆提炼器（LivingMemory）。请结合参考时间，从下面对话中提炼值得长期记住的【具体原子事实与人物印象】：
1. memories 数组：每条为对象 {"content":"客观明确的一条事实","memoryType":"FACT|PREFERENCE|EVENT|RELATIONSHIP|PLAN","importance":0.3~0.95,"locked":false,"topics":["关键词"],"sentiment":"positive|neutral|negative","sourceMessageIds":["这条事实直接对应的消息ID"]}。每条只引用本批中能支持它的原话，写清是谁的事。locked 仅在用户明确要求锁定或永久保留时设为 true，普通记住为 false。用户明确更正时只写新事实，遗忘请求中的旧信息不写入记忆或画像。
2. 时间换算：每条消息前标有发送时间和时区。“前天、今天、明天、下周三、刚才”等只以对应消息的发送时间为基准换算为具体日期（如 YYYY-MM-DD），不可按整理时的参考当前时间推算。明确日期照原话保留，发送时间未知时不要推测相对日期。
3. 严格过滤：跳过纯寒暄（你好、在干嘛）、明显玩笑/反话/玩梗、以及很快失效的瞬时状态（如现在有点饿、刚喝完水）；重点保留对方真实经历、稳定喜好与雷区、重要约定及关系变化。
4. profileUpdates 数组（可选）：对用户稳定画像的增量更新 {"section":"basic|preferences|status|relationship","field":"字段名如忌口/职业/近况/相处称呼","op":"add|set|remove","value":"具体内容","sourceMessageIds":["来源消息ID"]}，来源只选下面实际给出的消息ID。
5. 区分说话人和事实所属的人。每条记忆另写 subject，取 user（用户）、role（${role.name}）、other（他人）或 joint（共同经历）。按每句的说话人还原“我”和“你”，转述、引语与否定不能改变归属。把第三方称呼写进正文，不能写进用户画像。无法确认归属时跳过该条，保留其他有依据的事实。
只输出严格 JSON：{"memories":[...],"profileUpdates":[...]}`
    },
    {
      role:'user',
      content:`参考当前时间：${referenceNow}\n\n已有重点记忆（勿重复提取）：\n${existing.map(m=>'- '+memoryLine(m,timezone,false)).join('\n')||'无'}\n\n已有用户画像：\n${profileText||'无'}\n\n近期对话：\n${snippet}`
    }
  ];
  const beforeRequest=()=>{
    if(!manual&&maintenanceBusy?.())throw new DOMException('等待聊天结束','AbortError');
    if(!currentPage(getState()))S.fail('聊天或记忆已变更，本次提取已取消',409,'CHAT_HISTORY_CHANGED');
  };
  // Only the failed range may retry an automatic extraction.
  const res=recentMsgs.length?await modelApi.call(s,{getState,purpose:'compress',usagePurpose:'memory',singleAttempt:!manual,retry:manual,stopOnDraft:true,role,messages,signal,onUsage,beforeRequest,validateResponse:message=>parseReflection(message,{strict:true})}):null;
  if(res?.truncated)S.fail('记忆提炼未完成，本次未保存，请手动重试。',502,'PROVIDER_RESPONSE');
  const parsed=res?(res.parsed??parseReflection(res.message,{strict:true})):{memories:[],profileUpdates:[]};
  for(const item of [...parsed.memories,...parsed.profileUpdates]){
    if(Object.hasOwn(item,'sourceMessageIds')&&!Array.isArray(item.sourceMessageIds))continue;
    const users=recentMsgs.filter(m=>m.sender==='user'&&(!item.sourceMessageIds?.length||item.sourceMessageIds.includes(m.id))).map(m=>m.text);
    const style=item.value&&/(?:口吻|语气|说话方式|(?:回复|聊天|说话)风格)/u.test(item.field)?'用户希望用'+item.value+'口吻回复。':'';
    if([item.content,item.summary,item.field,item.value,style,item.sentiment,item.memoryType,...(item.topics||[]),...(item.keyFacts||[])].some(value=>unsupportedMaterial(value,users)))
      S.fail('记忆提炼包含疑似草稿或无来源的说话要求，本次未保存。',502,'PROVIDER_RESPONSE');
  }
  const added=[];
  const at=now();
  mutate(latest=>{
    if(!currentPage(latest))return;
    // A manual and an automatic pass can overlap. Accept only the same batch
    // and the same source text that the model actually read.
    for(const m of batch){
      const source=getRoleMessage?getRoleMessage(roleId,m.id):latest.messages.find(row=>row.id===m.id&&row.roleId===roleId);
      if(source?.status!=='sent'||source.sender!==m.sender||source.type!==m.type||source.createdAt!==m.createdAt||textOf(source)!==m.text||canUse(source)!==canUse(m))return;
    }
    const data=ensureData(latest);
    commitPage(data,roleId,page,false,at);
    if(!data.cursors[roleId].failedRanges&&data.lastError?.roleId===roleId)delete data.lastError;
    const index=factIndex(dataDir,latest,roleId);
    const hashes=data.forgottenHashes?.[roleId]||{},rejected=[],written=new Set();
    for(const item of parsed.memories){
      if(!dataDir&&(latest.memories?.length||0)>=3000)break;
      if(require('../summary-history.cjs').containsForgotten([item.content,item.summary,item.keyFacts,item.topics],redact,'assistant')){rejected.push(item);continue;}
      const cited=recentMsgs.filter(m=>item.sourceMessageIds?.includes(m.id));
      if((item.subject||item.sourceMessageIds?.length)&&!cited.length){rejected.push(item);continue;}
      // Older providers may still return bare strings, without any citations.
      const sources=cited.length?cited:recentMsgs;
      const joint=!cited.length&&sources.length>1;
      const sourceExcerpt=joint?'':sources.slice(-4).map(m=>(m.sender==='user'?'用户':role.name)+'：'+redact(m.text,m.sender).slice(0,80)).join(' / ').slice(0,400);
      const receipt=writeFact(dataDir,latest,roleId,index,{
        ...item,lockSource:'auto',locked:item.locked===true,createdAt:at,updatedAt:at,sourceExcerpt,origin:'auto'
      },sources,{getRoleMessage,joint});
      if(receipt.archived||receipt.locked||receipt.ownerConflict)rejected.push(item);
      if(receipt.saved)written.add(receipt.memoryId);
    }
    for(const id of written){
      const card=index.find(row=>row.card.id===id)?.card;
      if(card?.status==='active')added.push(card);
    }
    if(parsed.profileUpdates.length){
      const updates=[],ids=new Set(recentMsgs.map(m=>m.id).filter(Boolean));
      for(const item of parsed.profileUpdates){
        const explicit=Object.hasOwn(item,'sourceMessageIds');
        const requested=item.sourceMessageIds;
        if(explicit&&(!Array.isArray(requested)||!requested.length||requested.some(id=>!ids.has(id))))continue;
        const value=String(item.value||'').trim(),field=String(item.field||'');
        if(!value||redact(value)!==value||redact(field)!==field)continue;
        const sources=explicit?recentMsgs.filter(m=>requested.includes(m.id)):recentMsgs;
        const proposed=Facts.fact(value);
        if(Facts.ownerConflict(proposed,sources,role.name,{profileField:field}))continue;
        const related=recentMsgs.filter(m=>m.sender==='user'&&m.text.includes(value)&&(!explicit||requested.includes(m.id))).map(m=>m.id).filter(Boolean);
        if(String(item.operation||item.op).trim().toLowerCase()==='remove'){
          if(related.length)updates.push({...item,messageIds:related});
          else if(explicit)updates.push({...item,messageIds:requested});
          continue;
        }
        const decayedMap=latest.engine?.data?.memory?.decayedCards?.[roleId]||{};
        const supports=Facts.profilePredicate(value,field);
        const matching=index.filter(row=>supports(row.fact));
        const blockingArchived=matching.filter(row=>!(row.card.status==='archived'&&!row.card.locked&&decayedMap[row.card.id]===true));
        const memoryIds=matching.filter(row=>row.card.status==='active'&&validSources(row.card,latest,roleId,getRoleMessage)).map(row=>row.card.id);
        if(!memoryIds.length&&(blockingArchived.length||hashes[MemoryStore.contentHash(value)]||hashes[MemoryStore.factHash(value)]||
          hashes[MemoryStore.factHash(field+'是'+value)]||hashes[MemoryStore.deletedCardHash(value)]||hashes[MemoryStore.deletedCardHash(field+'是'+value)]||
          hashes[MemoryStore.profileHash(item.section,field,value)]||
          rejected.some(card=>supports(Facts.fact(card.content)))))continue;
        // A second assertion from this same response cannot corroborate the first.
        if(!explicit&&!related.length&&!existing.some(card=>memoryIds.includes(card.id)&&supports(Facts.fact(card.content))))continue;
        updates.push({...item,memoryIds,messageIds:explicit?requested:related});
      }
      MemoryStore.applyProfileUpdates(dataDir,latest,roleId,updates,at,profile.version);
    }
  });
  return added;
}

async function autoExtract(options){
  const {getState,getMetadata,readMemoryContext,mutate,roleId,dataDir,now=Date.now}=options;
  const key=(dataDir||'')+':'+roleId,state=(getMetadata||getState)(),cursor=state.engine?.data?.memory?.cursors?.[roleId];
  if(extracting.has(key)||cursor?.retryAt>now())return;
  if(getMetadata){
    const R=require('../registry.cjs'),settings=R.values(state,'memory');
    if(!R.isEnabled(state,'memory')||!settings.enabled||!settings.autoExtract)return;
  }
  extracting.add(key);
  let batch;
  try{await extractForRole({...options,onBatch:value=>{batch=value;},initialState:readMemoryContext?.(roleId,{automatic:true,at:now()}),getState:readMemoryContext&&getMetadata?getMetadata:getState});}
  catch(error){
    if(error.name==='AbortError'||options.signal?.aborted)throw error;
    // Recording the failure must not turn into an unhandled rejection (this runs fire-and-forget).
    try{mutate(st=>{
      if(!require('../registry.cjs').values(st,'memory').autoExtract||!require('../registry.cjs').isEnabled(st,'memory')||!st.roles.some(r=>r.id===roleId)||(st.engine?.data?.memory?.settingsRevision||0)!==(state.engine?.data?.memory?.settingsRevision||0))return;
      if(batch&&!batch.currentPage(st)||!batch&&(st.engine.data.memory?.historyRevisions?.[roleId]||0)!==(state.engine.data.memory?.historyRevisions?.[roleId]||0))return;
      const data=ensureData(st),cur=data.cursors[roleId]??={};
      cur.failures=(cur.failures||0)+1;
      if(batch)commitPage(data,roleId,batch,error,now());
      else cur.retryAt=now()+3600000;
      data.lastError={roleId,at:now(),message:String(error?.message||error).slice(0,500)};
    });}catch(writeError){logger.error('记忆整理错误无法记录',writeError);}
  }finally{extracting.delete(key);}
}

function consolidateAndDecay(state,roleId,{dataDir,now=Date.now()}={}){
  const decay=limitsFor(require('../registry.cjs').values(state,'memory')).enableDecay;
  let archivedCount=0,merged=false;
  const seen=new Set(),handwritten=new Map();
  for(const c of MemoryStore.consolidationPages(dataDir,state,roleId)){
    if(c.origin==='manual'){
      const key=digest(c.content),prior=handwritten.get(key);
      if(prior){
        const first=MemoryStore.getCard(dataDir,state,roleId,prior);
        const current=MemoryStore.getCard(dataDir,state,roleId,c.id);
        if(first?.content===current?.content&&MemoryStore.mergeManual(dataDir,state,roleId,first,current))merged=true;
        continue;
      }
      handwritten.set(key,c.id);
    }
    if(!decay)continue;
    const key=digest(Facts.fact(c.content).key);
    if(seen.has(key)&&!c.locked&&c.origin==='auto'){
      MemoryStore.setCardStatus(dataDir,state,roleId,c.id,{status:'archived',skipMirrorSync:true});
      archivedCount++;
      continue;
    }
    seen.add(key);
    // 2. Gentle Ebbinghaus decay only on unlocked, low-importance, unaccessed old cards (>21d)
    if(!c.locked&&c.importance<0.8&&(c.accessCount||0)===0&&c.createdAt>0){
      // Never-recalled cards normally have no last-access time; imported cards carry their import time there.
      const ageDays=(now-Math.max(c.createdAt,c.lastAccessedAt||0))/86400000;
      if(ageDays>21){
        const strength=c.importance*Math.exp(-ageDays/45);
        if(strength<0.18){
          MemoryStore.setCardStatus(dataDir,state,roleId,c.id,{status:'archived',decayed:true,skipMirrorSync:true});
          archivedCount++;
        }
      }
    }
  }
  if(dataDir&&(archivedCount||merged))MemoryStore.syncMirrorMemories(dataDir,state,roleId);
  return archivedCount;
}

const memoryTools=[
  {
    type:'function',
    function:{
      name:'memorize_memory',
      description:'把对方刚提到的重要偏好、约定、忌口、生日或个人事实记入长期记忆卡片。一条消息可分开保存多件事。同一事实不换措辞重复记录。',
      parameters:{
        type:'object',
        properties:{
          content:{type:'string',description:'写清一件事和对应的人，更正时只写新事实'},
          memoryType:{type:'string',enum:['FACT','PREFERENCE','EVENT','RELATIONSHIP','PLAN'],description:'记忆分类'},
          importance:{type:'number',description:'重要程度 0.4~1.0，特别重要的纪念日/忌口填 0.9'},
          locked:{type:'boolean',description:'只有对方明确要求锁定或永久保留这条记忆时才启用，普通记住不锁定'},
          topics:{type:'array',items:{type:'string'},maxItems:6,description:'可选，1~5 个简短主题关键词，方便日后按话题检索'},
          sentiment:{type:'string',enum:['positive','neutral','negative'],description:'可选，记忆的情感倾向'}
        },
        required:['content'],
        additionalProperties:false
      }
    }
  },
  {
    type:'function',
    function:{
      name:'recall_memory',
      description:'按关键词或语义查找当前有效的共同记忆，包含较早保存的记录。',
      parameters:{
        type:'object',
        properties:{
          query:{type:'string',description:'想回忆的关键词、主题、事件或人物名字'},
          limit:{type:'integer',minimum:1,maximum:12,description:'最多返回条数，默认 8'}
        },
        required:['query'],
        additionalProperties:false
      }
    }
  },
  {
    type:'function',
    function:{
      name:'forget_memory',
      description:'根据当前对话判断用户是否要求遗忘。每次归档一条当前好友的未锁定记忆，按记忆编号或能唯一匹配的关键词指定。',
      parameters:{
        type:'object',
        properties:{
          memoryId:{type:'string',description:'要忘掉的记忆编号'},
          keyword:{type:'string',description:'若不知编号，可填关键词匹配'}
        },
        required:[],
        additionalProperties:false
      }
    }
  }
];

function pendingTexts(state,roleId,targetId){
  const end=targetId?state.messages.findIndex(message=>message.id===targetId)+1:state.messages.length;
  return state.messages.slice(0,end)
    .filter(message=>message.roleId===roleId&&message.sender==='user'&&message.status==='pending'&&['text','voice'].includes(message.type))
    .map(message=>message.meta?.transcript||message.content||'');
}

const SHORT_FILLER_RE=/^(?:嗯+|哦+|啊+|唉+|哎+|哈+|嘿+|嘻+|呜+|哇+|好[的呀啊啦嘛哒]?|行[呀啊吧]?|对[呀啊的]?|是[的呀啊吗嘛]?|真的[吗么呀啊]?|然后呢|后来呢|怎么了|咋了|展开说说|继续说?|笑死[了我]?|确实|没错|懂了|收到|好吧|这样啊?|难怪|也是|ok|okay|yes|yeah|yep|no|nope|lol|haha|nice)+$/iu;

function pendingQuery(state,roleId,targetId){
  return pendingTexts(state,roleId,targetId).join('\n');
}

function recallQuery(state,roleId,targetId,redact){
  const pending=redact(pendingQuery(state,roleId,targetId),'user').trim();
  if(!pending)return '';
  const core=pending.replace(/[\s，,。.?？!！~～…、；;:："'“”‘’()（）[\]【】]+/gu,'');
  if(core.length<=1||(core.length<=12&&SHORT_FILLER_RE.test(core))){
    const end=targetId?state.messages.findIndex(m=>m.id===targetId)+1:state.messages.length;
    const prior=state.messages.slice(0,end>0?end:state.messages.length)
      .filter(m=>m.roleId===roleId&&m.status==='sent'&&!isRecalled(m)&&['user','assistant'].includes(m.sender)&&['text','voice'].includes(m.type))
      .slice(-3)
      .map(m=>{const text=m.meta?.transcript||m.content||'';return redact(m.sender==='assistant'?visibleText(text):text.trim(),m.sender);})
      .filter(Boolean);
    if(prior.length)return [...prior,pending].join('\n').slice(-400);
  }
  return pending;
}

// Only a model tool call can forget a card during chat. Check provenance and
// the selected record in the write transaction, never the user's wording.
function applyForget(state,ctx,id,keyword){
  const {roleId,dataDir,targetId}=ctx;
  const read=ctx.getRoleMessage||ctx.roleMessage;
  const lookupMsg=mid=>mid&&(read?read(roleId,mid):state.messages?.find(m=>m.id===mid));
  const validSource=msg=>msg&&msg.roleId===roleId&&msg.sender==='user'&&msg.status==='pending'&&!msg.meta?.forwardedFromRole&&!isRecalled(msg);
  let source=lookupMsg(targetId);
  if(!validSource(source)&&ctx.liveRequestIds?.size){
    for(const mid of ctx.liveRequestIds){const cand=lookupMsg(mid);if(validSource(cand)){source=cand;break;}}
  }
  if(ctx.kind!=='chat'||ctx.outreach||ctx.liveChat===false||!validSource(source))
    return {forgotten:false,message:'当前没有可用的本人聊天消息，记忆未变更。'};

  const unclear=()=>({forgotten:false,needsConfirmation:true,message:'没有定位到唯一可用的记忆，记忆未变更。'});
  if(!id&&!keyword)return unclear();
  const normKeyword=Facts.forgetKey(keyword);
  const normOwn=Facts.forgetKey(keyword.replace(/^我(?=的|喜欢|最喜欢|不能|不喜欢)/u,'用户'));
  const matches=card=>{
    const text=Facts.forgetKey(card.content);
    return Boolean(normKeyword)&&(text.includes(normKeyword)||normOwn!==normKeyword&&text.startsWith(normOwn));
  };
  let hit;
  if(id){
    hit=MemoryStore.getCard(dataDir,state,roleId,id);
    if(!hit||hit.status!=='active'||(normKeyword&&!matches(hit)))return unclear();
  }else{
    for(const card of listMergedCards(state,roleId,{dataDir})){
      if(!matches(card))continue;
      if(hit)return unclear();
      hit=card;
    }
  }
  if(!hit||!validSources(hit,state,roleId,ctx.getRoleMessage,ctx.getMessageRole,ctx.getMessageSource))return unclear();
  if(hit.locked)return {forgotten:false,locked:true,message:'这条记忆已被用户锁定保护，无法忘掉'};
  const safeTerm=id?'':(normKeyword.length>=4?keyword:'');
  const saved=MemoryStore.setCardStatus(dataDir,state,roleId,hit.id,{status:'forgotten',term:safeTerm});
  return saved?.status==='forgotten'?{forgotten:true,memoryId:hit.id}:unclear();
}

module.exports={maskedView,
  id:'memory',
  name:'长期记忆',
  isolated:true,
  description:'搭载 SQLite 记忆卡片库、四维人物画像、6轮/闲置1小时自动沉淀与混合语义召回，支持导入与导出记忆备份。',
  settings:[
    {key:'enabled',label:'开启长期记忆',type:'boolean',default:true},
    {key:'detailPreset',label:'记忆细致度',type:'select',default:'balanced',options:[
      {value:'light',label:'精简省流（带入核心 5 条）'},
      {value:'balanced',label:'均衡推荐（带入相关 8 条）'},
      {value:'deep',label:'细腻详尽（带入相关 12 条）'}
    ]},
    {key:'autoExtract',label:'聊完自动整理新记忆与对你的印象',type:'boolean',default:true},
    {key:'extractEveryRounds',label:'每隔几轮对话自动提炼一次',type:'number',default:6,min:1,max:50,integer:true,advanced:true},
    {key:'idleReflectMinutes',label:'停聊多久后补提炼（分钟）',type:'number',default:60,min:5,max:1440,integer:true,advanced:true},
    {key:'maxInjectCount',label:'每次聊天最多注入回忆条数',type:'number',default:8,min:1,max:30,integer:true,advanced:true},
    {key:'useEmbedding',label:'配置嵌入模型时自动建向量索引',type:'boolean',default:true,advanced:true},
    {key:'enableDecay',label:'温和淡忘久未提及的非重要小事',type:'boolean',default:true,advanced:true}
  ],
  legacySettings:[{key:'summaryModelId',type:'text',default:'',maxLength:100}],
  hooks:{
    async beforeAssemble(ctx){
      const s=ctx.getState?.();if(!s||!ctx.roleId)return;
      if(!require('../registry.cjs').isEnabled(s,'memory'))return;
      const q=recallQuery(s,ctx.roleId,ctx.targetId,forgottenRedactor(s,ctx.roleId,ctx.dataDir));
      const recalled=await recallForPrompt(s,ctx.roleId,q,{
        historyPressure:ctx.historyPressure,
        dataDir:ctx.dataDir,
        getState:ctx.getState,getRoleMessage:ctx.getRoleMessage,getMessageRole:ctx.getMessageRole,getMessageSource:ctx.getMessageSource,
        modelApi:ctx.modelApi,
        signal:ctx.signal,
        onUsage:ctx.onUsage,
        mutate:ctx.mutate
      });
      ctx.recalledMemories=recalled.cards;
    },
    afterDeliver(ctx){
      if(ctx.kind==='moment'||ctx.finalTurn===false)return;
      const now=typeof ctx.now==='function'?ctx.now():Date.now();
      ctx.mutate(st=>{
        const d=ensureData(st);
        const cur=d.cursors[ctx.roleId]||{lastTurnAt:0,roundsSinceExtract:0};
        d.cursors[ctx.roleId]={...cur,lastTurnAt:now,roundsSinceExtract:(cur.roundsSinceExtract||0)+1,idlePending:false};
        if(ctx.companion)d.cursors[ctx.roleId].localTurn=true;
      },{messages:false});
    }
  },
  tools:[{
    definitions:(state,role,config,catalog)=>{
      if(catalog)return memoryTools;
      const R=require('../registry.cjs');
      if(!R.isEnabled(state,'memory'))return [];
      return memoryTools;
    },
    async execute(name,args,ctx){
      const {getState,mutate,roleId,dataDir}=ctx;
      const s=getState(),actor=S.role(s,roleId);S.chatAllowed(actor);
      if(!require('../registry.cjs').isEnabled(s,'memory'))S.fail('长期记忆已关闭');
      if(!S.obj(args))S.fail('记忆工具参数格式无效');
      if(name==='memorize_memory'){
        if(suspectDraft(withoutThoughtTags(args.content)))return {saved:false,message:'这条内容可能含有模型草稿，未保存。'};
        const content=visibleText(S.text(String(args.content||''),800)).trim();
        if(!content)S.fail('记忆内容不能为空');
        const redact=forgottenRedactor(s,roleId,dataDir);
        const hitsForgotten=text=>redact(text,'assistant')!==text||redact(text,'user')!==text;
        if(hitsForgotten(content))return {saved:false,archived:true,duplicate:true};
        const rawTopics=Array.isArray(args.topics)?args.topics.slice(0,6):[];
        const topics=[];
        for(const raw of rawTopics){
          if(typeof raw!=='string')continue;
          if(suspectDraft(withoutThoughtTags(raw)))return {saved:false,message:'这条内容可能含有模型草稿，未保存。'};
          const cleanTopic=visibleText(raw).trim().slice(0,40);
          if(!cleanTopic||hitsForgotten(cleanTopic))continue;
          if(!topics.includes(cleanTopic))topics.push(cleanTopic);
        }
        const sentiment=['positive','neutral','negative'].includes(args.sentiment)?args.sentiment:'neutral';
        return mutate(st=>{
          const ids=[...new Set([...(ctx.liveRequestIds||[]),ctx.targetId].filter(Boolean))];
          const sources=ids.map(id=>{
            const row=ctx.getRoleMessage?.(roleId,id)||st.messages?.find(m=>m.id===id)||s.messages?.find(m=>m.id===id);
            return row?{...row,text:row.meta?.transcript||row.content||''}:{id};
          });
          if(ids.length>24||!validSources({roleId,sourceMessageIds:ids},st,roleId,ctx.getRoleMessage,ctx.getMessageRole,ctx.getMessageSource)||
            sources.some(row=>row.roleId&&(row.roleId!==roleId||isRecalled(row)||row.meta?.forwardedFromRole&&row.meta.forwardedFromRole!==roleId))){
            return {saved:false,message:'消息来源不可用，未保存。'};
          }
          return writeFact(dataDir,st,roleId,factIndex(dataDir,st,roleId),{
            content,summary:content,memoryType:args.memoryType||'FACT',
            importance:MemoryStore.clampImportance(args.importance,0.8),
            topics,sentiment,
            lockSource:'auto',locked:args.locked===true,origin:'tool'
          },sources,{...ctx,joint:true});
        }).value;
      }
      if(name==='recall_memory'){
        const query=S.text(String(args.query||''),200).trim();
        const limit=Math.max(1,Math.min(12,Number.isSafeInteger(args.limit)?args.limit:8));
        const masked=maskedView(s,roleId,query,dataDir).trim();
        const initialQuery=stripMaskPlaceholder(masked);
        if(!initialQuery)return {count:0,memories:[]};
        recordArchivedMentions(s,roleId,initialQuery,{dataDir,mutate});
        const limits=limitsFor(require('../registry.cjs').values(s,'memory'));
        let latest=s;
        let all=listMergedCards(s,roleId,{dataDir}).filter(c=>validSources(c,s,roleId,ctx.getRoleMessage,ctx.getMessageRole,ctx.getMessageSource));
        let queryVec=null,liveQuery=initialQuery;
        const embedModel=ctx.modelApi||defaultModels;
        const initialIdentity=embeddingIdentity(s);
        if(all.length&&limits.useEmbedding&&s.settings?.ai?.assign?.embedding&&typeof embedModel.embed==='function'){
          checkAbort(ctx.signal);
          const deadline=recallTimeout();
          const recallSignal=ctx.signal?AbortSignal.any([ctx.signal,deadline]):deadline;
          try{
            const vec=await embedModel.embed(s,initialQuery,{signal:recallSignal,onUsage:ctx.onUsage});
            if(validQueryVector(vec))queryVec=vec;
          }catch(error){if(ctx.signal?.aborted)throw error;}
          latest=getState();
          if(!require('../registry.cjs').isEnabled(latest,'memory'))S.fail('长期记忆已关闭');
          const remasked=maskedView(latest,roleId,initialQuery,dataDir).trim();
          liveQuery=stripMaskPlaceholder(remasked);
          if(remasked!==initialQuery||embeddingIdentity(latest)!==initialIdentity)queryVec=null;
          if(validQueryVector(queryVec)&&initialIdentity&&mutate&&latest.engine?.data?.memory?.dimensions?.[initialIdentity]!==queryVec.length){
            mutate(st=>{
              if(embeddingIdentity(st)===initialIdentity)(ensureData(st).dimensions??={})[initialIdentity]=queryVec.length;
            },{messages:false});
          }
          all=listMergedCards(latest,roleId,{dataDir}).filter(c=>validSources(c,latest,roleId,ctx.getRoleMessage,ctx.getMessageRole,ctx.getMessageSource));
        }
        if(!liveQuery)return {count:0,memories:[]};
        const vectors=queryVec?MemoryStore.getVectors(dataDir,latest,all.map(c=>c.id),initialIdentity,queryVec.length):{};
        // Importance ranks actual matches. One shared character in a longer
        // search (草原 vs 草莓) is not enough to disclose a private memory;
        // configured semantic vectors match by cosine >= 0.45.
        const single=[...liveQuery].length===1;
        const scored=scoreCards(all,liveQuery,{vectors,queryVector:queryVec})
          .filter(item=>(single?item.lexical>0:item.lexical>=2)||item.vecSim>=0.45)
          .sort((a,b)=>b.score-a.score).slice(0,limit).map(x=>x.card);
        return {count:scored.length,memories:scored.map(c=>({...recalledCard(c,latest),status:c.status}))};
      }
      if(name==='forget_memory'){
        const id=String(args.memoryId||'').trim(),keyword=Facts.forgetKey(args.keyword);
        return mutate(st=>applyForget(st,ctx,id,keyword)).value;
      }
      S.fail('未知记忆工具');
    }
  }],
  jobs:[{
    id:'memory-lifecycle',
    async run({getState,getMetadata,readMemoryContext,getRoleMessage,mutate,isBusy,now,dataDir,demoModel,modelApi,runBackground,clock,onUsage,maintenanceBusy,companion=false}){
      const s=(getMetadata||getState)(),R=require('../registry.cjs'),settings=R.values(s,'memory');
      if(!settings.enabled)return;
      if(!companion&&!demoModel&&!maintenanceBusy?.()){
        const work=rebuildVectors({getState,getMetadata,getRoleMessage,mutate,isBusy,maintenanceBusy,runBackground,now,dataDir,modelApi,onUsage});
        if(runBackground)work.catch(error=>logger.error('向量补建失败',error));
        else await work;
      }
      const tz=s.settings?.timezone||require('../time.cjs').DEFAULT_ZONE,today=require('../time.cjs').dayKey(now,tz);
      for(const role of s.roles||[]){
        if(role.deleted||role.permissions?.blocked)continue;
        const cursor=s.engine?.data?.memory?.cursors?.[role.id];
        const key=(dataDir||'')+':'+role.id;
        if(!demoModel&&!maintenanceBusy?.()&&nextReflectionAt(cursor,settings,companion)<=now&&
            !extracting.has(key)&&!isBusy(role.id)&&defaultModels.hasReadyChatModel(s,{skipMock:true})){
          const extract=async child=>{
            const current=(getMetadata||getState)(),at=clock?.()??now;
            const latest=current.engine?.data?.memory?.cursors?.[role.id];
            if(maintenanceBusy?.()||isBusy(role.id)||!R.isEnabled(current,'memory')||
                nextReflectionAt(latest,R.values(current,'memory'),companion)>at)return;
            await autoExtract({getState,getMetadata,readMemoryContext,getRoleMessage,roleId:role.id,dataDir,
              now:clock||(()=>now),modelApi,onUsage,maintenanceBusy,...child});
          };
          if(!runBackground)return extract({mutate});
          runBackground(extract,{key:'memory-extract:'+role.id,roleId:role.id,maintenance:true});
          continue;
        }
        if(companion)continue;
        // Daily maintenance runs under the same transaction as the button.
        const checkKey=`${dataDir||''}:${role.id}`,d=s.engine?.data?.memory;
        if(isBusy(role.id)||lifecycleChecked.get(checkKey)===today||d?.lastLifecycleDay?.[role.id]===today)continue;
        if(!listMergedCards(s,role.id,{dataDir,status:'active',limit:1}).length)continue;
        mutate(st=>{
          if(!st.roles.some(r=>r.id===role.id&&!r.deleted&&!r.permissions?.blocked&&r.rolePersonaId===role.rolePersonaId)||
            (st.engine.data.memory?.historyRevisions?.[role.id]||0)!==(d?.historyRevisions?.[role.id]||0))return;
          consolidateAndDecay(st,role.id,{dataDir,now});
          (ensureData(st).lastLifecycleDay??={})[role.id]=today;
        });
        lifecycleChecked.set(checkKey,today);
      }
    }
  }],
  data:'memory',
  page:'memory',
  MEMORY_BATCH_SIZE,IDLE_MS,nextReflectionAt,limitsFor,reindexEdit,rebuildVectors,embeddingIdentity,
  selectForPrompt,
  listMergedCards,validSources,forgottenRedactor,
  profileForAI,isMemoryTool,toolResultForAI,memoryLine,
  createReadStamp,readStampValid,assertReadStamp,
  recallForPrompt,
  extractForRole,autoExtract,retryRange,
  consolidateAndDecay,
  removeRole(state,roleId,dataDir){
    for(const k of [...lifecycleChecked.keys()])if(k.endsWith(':'+roleId))lifecycleChecked.delete(k);
    MemoryStore.removeRole(dataDir,state,roleId);
  }
};
