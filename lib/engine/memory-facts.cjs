// SPDX-License-Identifier: AGPL-3.0-only
'use strict';

// Similarity is useful for search, but even a one-character difference can
// change a name, negation, date or code. Mutation requires positive evidence.
function clean(text){
  return String(text??'').normalize('NFKC').trim().replace(/[“”「」『』‘’"]/gu,'')
    .replace(/\s+/g,' ').replace(/([一-龥]) | (?=[一-龥])/gu,'$1').replace(/[。.!！]+$/u,'');
}
function forgetKey(value){
  // Keep significant identifier punctuation (A-B and AB are distinct).
  return String(value??'').normalize('NFKC').toLocaleLowerCase().replace(/[\s，,。！!？?“”「」『』"：:；;、]/gu,'');
}

// Only unwrap a schedule when a reminder command is present. This is a
// display-time projection, never a change to saved facts or their digests.
const schedulePrefix=/^(?:今天|明天|后天|今晚|今早|明早|明晚|后早|后晚|早上|上午|中午|下午|晚上|凌晨|稍后|一会儿?|过会儿?|等会儿?|到点|到时候?|(?:这|下下?|本)?(?:周|星期|礼拜)[一二三四五六日天末]?|(?:\d{4}[年./-])?\d{1,2}[月./-]\d{1,2}(?:日|号)?|\d{1,2}[:：]\d{2}|[零〇一二两三四五六七八九十\d]{1,3}点(?:半|[一二三四五六七八九十\d]{1,3}分?)?)\s*/u;
const reminderPrefix=/^(?:提醒(?:一下)?我|帮我记(?:下|住)?|记得|记住)(?:一下)?\s*[：:]?\s*/u;
function reminderFact(text){
  let rest=text,command=false;
  for(let i=0;i<12;i++){
    const reminder=rest.match(reminderPrefix);
    const token=reminder||rest.match(schedulePrefix)||rest.match(/^(?:请你?|麻烦你?|帮我|再|在)\s*/u);
    if(!token)break;
    if(reminder)command=true;
    rest=rest.slice(token[0].length);
  }
  return command&&rest?rest:text;
}
const codeLabel=/(?:接头|联络|见面|秘密|约定的)?(?:暗号|口令|密语|暗语)|行李编号|取件码|取货码|订单号|航班号|门牌号|学号|工号|房间号|档案编号|归档号|车次|密码|编号/u;
const dateLabel=/生日|纪念日|(?:旅行|见面|出发|面试|约会|开学|婚礼|答辩|考试|聚会)(?:的)?(?:日期|时间|日)?/u;
const datePattern=/(?:(\d{4})[年./-])?(\d{1,2})[月./-](\d{1,2})(?:日|号)?/u;
const preference=/(?:最|很|特别|非常)?(?:不喜欢|不爱|喜欢|喜爱|偏爱|讨厌|爱好|爱喝|爱吃)/u;
const correction=/(?:说错|记错|写错|弄错|填错|搞错|更正|纠正|改为|改到|改成|改在|改回|订正|变更为|不是.{1,30}是|(?:不要|别)(?:再)?记(?:成|错成?))/u;
function subject(prefix,speaker){
  const owner=prefix.replace(/^(?:请记住|记住|更正一下|更正|之前说错了)[,:]?/,'').replace(/的$/,'');
  // Only resolve the owner, never pronouns inside a name, code or quotation.
  // Stored cards have no speaker and keep their existing keys and hashes.
  if(speaker==='user'||speaker==='assistant'){
    if(owner==='我'||owner==='本人')return speaker==='assistant'?'角色':'用户';
    if(owner==='你')return speaker==='assistant'?'用户':'角色';
  }
  return owner.replace(/^(?:用户本人|用户|对方|本人|我)(?=的|$)/,'用户');
}
function baseCode(label){
  return /暗号|口令|密语|暗语/.test(label)?'暗号':label;
}
function fact(raw,speaker){
  const text=clean(raw),plain={text,key:'text:'+text};
  if(!text||/[?？\n]|(?:不是|并非|没有|不要|不再|别再|如果|假如|可能|也许)/u.test(text))return plain;
  // Qualifiers about writing the card are not additional personal facts.
  // Keep actual conditions, names, dates of use and independent facts intact.
  const normalized=text
    .replace(/^(?:和|与|跟)(?:用户|对方)(?:约定|约好)[:：](?=两人|双方|我们)/u,'')
    .replace(/\((?:只此一条|仅此一次|只记一次|只记录一次)(?:,?(?:勿|不|不要)重复(?:记录|保存)?)?\)$/u,'')
    .replace(/,\d{4}-\d{1,2}-\d{1,2}\s*约定$/u,'')
    .replace(/\((?:双方|两人|双方两人)(?:之间)?(?:使用|约定)\)$/u,'')
    .replace(/,(?:只此一条|仅此一条|只记一次|勿重复记录)$/u,'')
    .replace(/,(?:\d{4}-\d{1,2}-\d{1,2}\s*)?由(?:用户|对方)提出,需(?:要)?长期记住$/u,'');
  const [head,...tail]=normalized.replace(/^(?:用户(?:要求|希望|让)(?:我|角色)?|请你?)记住[: ,]?/u,'')
    .replace(/^(?:再次|再)?(?:更正|纠正|订正)(?:一下)?[:,]?/u,'').split(/[,;。！!]/u);
  const detail=tail.join(',').trim();
  let match=head.match(codeLabel),slot,value,owner;
  if(match){
    slot=baseCode(match[0]);
    let prefix=head.slice(0,match.index),suffix=head.slice(match.index+match[0].length);
    if(codeLabel.test(suffix)||preference.test(prefix))return plain;
    const reversed=prefix.match(/^(.*?)(?:把|将|用(?!户)|以)([\p{L}\d_-]{2,64}?)(?:作为|作为了|当作|定为|设为|当成|做|作)$/u);
    const stated=prefix.match(/^([\p{L}\d_-]{2,64}?)(?:是|为)((?:双方|用户|我们|彼此|两人|二人|用户(?:与|和|跟)(?:我|角色|对方))?(?:之间)?(?:约定)?的?)$/u);
    if(reversed&&!suffix){prefix=reversed[1];value=reversed[2];}
    else if(stated&&!suffix){prefix=stated[2];value=stated[1];}
    else value=suffix.replace(/^(?:被)?(?:也是|为|是|定为|定成|定下为|设为|约定为|改成|改为|改回|更正为|更正回|纠正为|叫做|叫|:)?[: ]*/u,'');
    if(!/^[\p{L}\d_-]{2,64}$/u.test(value))return plain;
    prefix=prefix.replace(/一个$/u,'')
      .replace(/(?:约定|约好|约定好|设定|设置|商定|定下|约好的|说好|说好的|确定)(?:了|的)?$/u,'');
    owner=subject(prefix,speaker);
    if(slot==='暗号'&&/^(?:双方|用户|我们|彼此|两人|二人|两个人|我们两个|我们两个人|(?:我|角色|本人)?(?:与|和|跟)(?:用户|对方)|用户(?:与|和|跟)(?:我|角色|对方|本人))?(?:之间)?$/u.test(owner))owner='双方';
  }else if((match=head.match(dateLabel))&&datePattern.test(head)){
    const date=head.match(datePattern);
    if(date.index<match.index||datePattern.test(head.slice(date.index+date[0].length))||date.index+date[0].length!==head.length)return plain;
    if(!/^(?:是|为|:|在|定在|定为|改在|改为|改到|改成|改回到?|更正为|更正回|纠正为)?$/.test(head.slice(match.index+match[0].length,date.index).trim()))return plain;
    slot=match[0].replace(/的?(?:日期|时间)$/,'');
    value=[date[1]||'',Number(date[2]),Number(date[3])].join('-');
    owner=subject(head.slice(0,match.index),speaker);
  }else if((match=head.match(/^(用户|角色|我|你|本人|对方)(?:的)?(?:现在|目前|如今|已经)?(?:的)?(现居城市|居住城市|现居地|现居于?|居住在|住在|住址|地址|搬到|职业|工作岗位|工作|从事)(?:是|为|在|改为|改成|变为|换成|了|:)?(.+?)了?$/u))){
    if(match[1]==='你'&&!speaker)return plain;
    owner=subject(match[1],speaker);
    slot=/职业|工作|从事/.test(match[2])?'职业':'住所';
    value=match[3].replace(/的工作$/,'');
    if(match[2]==='工作'&&!/工作(?:是|为|改为|改成|换成|:)/.test(head))return plain;
    if(!value||/[、或和]|曾经|以前|打算|计划|将要|兼职|暂住/.test(value))return plain;
  }else if((match=head.match(preference))){
    const verb=match[0].replace(/^(?:很|特别|非常)/,'');
    slot=verb.replace(/^喜爱$/,'喜欢');
    value=head.slice(match.index+match[0].length);
    owner=subject(head.slice(0,match.index).replace(/(?:现在|如今|目前|改为|改成|改)$/u,''),speaker);
    if(!value||preference.test(value))return plain;
  }else return plain;
  const field=JSON.stringify([owner||'用户',slot]);
  return {text,field,value,detail,slot,owner:owner||'用户',key:JSON.stringify([field,value,detail])};
}

function sameFact(left,right){
  return left.key===right.key||Boolean(left.field&&left.field===right.field&&left.value===right.value);
}
function canExpand(short,long){
  if(!short.field||short.detail||!long.detail||!sameFact(short,long))return false;
  // A second independent statement must not be swallowed by a longer prefix.
  return !/[,;]|^(?:我|他|她|用户|对方|另外|还有|但是|不过|不是|不再)|改为|改成|更正/.test(long.detail)
    &&!codeLabel.test(long.detail)&&!dateLabel.test(long.detail)&&!preference.test(long.detail)
    &&/^(?:尤其|特别是|更偏|只能|只在|用于|仅用|用来|通常|一般|每次|偏好|最好|具体|口味|不加|加冰|少糖|无糖|原因|因为)/.test(long.detail);
}
// Compare opposing preferences without changing the identities or hashes of
// existing facts. A second interest, a qualifier or someone else is distinct.
function oppositePreference(a,b){
  return a.owner==='用户'&&b.owner==='用户'&&!a.detail&&!b.detail&&a.value===b.value&&
    (a.slot==='喜欢'&&b.slot==='不喜欢'||a.slot==='不喜欢'&&b.slot==='喜欢');
}
function clauseMatchesFact(body,target,speaker){
  const b=body.trim().replace(/了$/u,'');
  if(!b)return false;
  if(target.slot==='职业'){
    const job=b.match(/^(?:(?:现在|目前|如今|已经|后来|改行|转行|改为|改成|换成|换成了?)\s*)*(?:的?(?:职业|工作岗位|工作)(?:是|为|:)?|是|当|做|从事)(?:一名|一个|个)?(.+?)(?:的工作)?$/u);
    if(job&&job[1].trim()===target.value)return true;
  }
  if(target.slot==='住所'){
    const home=b.replace(/^(?:已经|后来|改为|改成|换成)/u,'').replace(/^搬去/u,'搬到');
    const probe=fact('我'+home,speaker);
    if(!probe.detail&&sameFact(target,probe))return true;
  }
  const normalized=b
    .replace(/^(?:已经|只|完全|真的|改为|改成|换成)+/u,'')
    .replace(/^不再喜欢/u,'不喜欢')
    .replace(/^(?:不爱吃|不爱喝|不再爱)/u,'不喜欢')
    .replace(/^改喝/u,'爱喝')
    .replace(/^改吃/u,'爱吃');
  const probe=fact('我'+normalized,speaker);
  if(!probe.detail&&sameFact(target,probe))return true;
  if(target.slot==='不喜欢'&&!probe.detail&&probe.owner===target.owner&&['不喜欢','不爱','讨厌'].includes(probe.slot)&&probe.value===target.value)return true;
  return false;
}
function pastPresentChange(next,old,source){
  if(!source||source.meta?.forwardedFromRole)return false;
  if(next.owner==='用户'&&source.sender!=='user')return false;
  if(next.owner==='角色'&&source.sender!=='assistant')return false;
  const speaker=source.sender==='assistant'?'assistant':'user';
  const raw=clean(source.text);
  if(!raw||/[?？“”「」『』"‘’]|如果|假如|假设|可能|打算|计划|暂时|举例|引用|兼职/u.test(raw))return false;
  if(/(?:朋友|同事|同学|闺蜜|老板|老师|室友|邻居|别人|妹妹|姐姐|哥哥|弟弟|妈妈|爸爸|家人|小[\p{L}]{1,3}|阿[\p{L}]{1,3}|老[\p{L}]{1,3}|[他她])(?:跟我|和我|之前|刚才)?(?:说|讲|提到|转述|觉得|以为)/u.test(raw))return false;
  const parts=raw.split(/[,;。!]/u).map(p=>p.trim()).filter(Boolean);
  for(let i=0;i+1<parts.length;i++){
    const past=parts[i].match(/^(?:对了|其实|顺便说(?:一下|下)?|我说错了|更正一下|说错了)?\s*(?:我(?:以前|曾经|之前|原本|原来)|(?:以前|曾经|之前|原本|原来)我)(.+)$/u);
    if(!past)continue;
    const present=parts[i+1].match(/^(?:(?:可是|但是|但|不过)\s*)?(?:我)?(?:现在|目前|如今|后来|已经|改行|转行|改为|改成|换成)(.+)$/u);
    if(!present)continue;
    if(clauseMatchesFact(past[1],old,speaker)&&clauseMatchesFact(present[1],next,speaker))return true;
  }
  return false;
}
function directChange(next,old,source){
  if(source.sender!=='user'||source.meta?.forwardedFromRole||/[?？“”「」『』"‘’]/u.test(source.text))return false;
  if(pastPresentChange(next,old,source))return true;
  const text=clean(source.text).replace(/^(?:对了|其实|我说错了|更正一下|说错了)[,，:：]?\s*/u,'');
  if(!/^我(?:现在|目前|如今|已经|又)?(?:喜欢|不喜欢|不再喜欢|不爱吃|不爱喝)/u.test(text))return false;
  const probe=fact(text.replace(/了$/u,'').replace(/^我(?:现在|目前|如今|已经|又)/u,'我').replace(/^我(?:不再喜欢|不爱吃|不爱喝)/u,'我不喜欢'),'user');
  return !probe.detail&&sameFact(next,probe);
}
function replacementFor(next,old,sources){
  if(oppositePreference(next,old))return sources.some(m=>directChange(next,old,m));
  if(!next.field||next.field!==old.field||next.value===old.value||!['用户','角色'].includes(next.owner))return false;
  const single=['职业','住所'].includes(next.slot);
  if(!single&&!preference.test(next.slot))return false;
  return sources.some(source=>{
    if(!old.detail&&!next.detail&&pastPresentChange(next,old,source))return true;
    const text=clean(source.text);
    if(!text||/[?？]|如果|假设|可能|打算|曾经|以前|计划|暂时|举例|引用|兼职/.test(text))return false;
    if(next.owner==='用户'&&source.sender!=='user')return false;
    const speaker=source.sender==='assistant'?'角色':'用户';
    const evidence=text.split(/[,;。!]/).some(part=>{
      const clause=part.replace(/^我(?=的|现在|如今|目前|已经|现居|住在|居住|搬到|职业|从事|改|最|喜欢)/,speaker);
      if(next.slot==='职业'&&clause.replace(/^(用户|角色)(?:现在|目前)?是(?:一名|个)?/,'')===next.value&&clause.startsWith(next.owner))return true;
      const probe=fact(clause);
      return probe.field===next.field&&probe.value===next.value;
    });
    if(!evidence)return false;
    if(single)return true;
    return ['不再喜欢','不喜欢','不再爱'].some(verb=>text.includes(verb+old.value))||
      ['改成','改为','换成'].some(verb=>text.includes(old.value+verb))||
      next.slot==='最喜欢'&&/(?:现在|改为|改成|如今)/.test(text);
  });
}
function correctionFor(next,old,sources){
  if(!next.field||old.field!==next.field||old.value===next.value||!dateLabel.test(next.slot)&&!codeLabel.test(next.slot))return false;
  return sources.some(message=>{
    if(message.sender!=='user')return false;
    const text=clean(message.text);
    if(/[?？]|(?:如果|假如|假设|是否|不要(?:改|动|更正|换|变|替换)|不是说|没说|别改|不改|可能|取消|算了|保留)/u.test(text))return false;
    const change=text.match(correction);
    if(!change||!text.includes(next.slot)&&!(next.slot==='暗号'&&/口令|暗语|密语/.test(text)))return false;
    // Only an explicit correction of this very field can retire a card.
    // The same date or code mentioned about someone else is insufficient.
    const labels=[...text.matchAll(new RegExp(codeLabel.test(next.slot)?codeLabel:dateLabel,'gu'))];
    if(labels.length!==1)return false;
    const label=labels[0];
    if(!label||baseCode(label[0].replace(/的?(?:日期|时间)$/,''))!==next.slot)return false;
    const prefix=text.slice(0,label.index).split(/[,。!;]/u).at(-1)
      .replace(/^(?:对了|其实|顺便说(?:一下|下)?|请|帮我)?(?:再次|再)?(?:更正|纠正|订正)(?:一下)?[: ]?/u,'')
      .replace(/^(?:对了|其实|请你?|帮我|麻烦你?)?(?:把|将)?/u,'');
    const probe=fact(prefix+next.slot+'是'+(codeLabel.test(next.slot)?'AA':'1月1日'));
    if(probe.field!==next.field)return false;
    const rejectClause=/(?:不要|别)(?:再)?(?:把.{0,12})?记(?:成|错成?)/u;
    const keptParts=(rejectClause.test(change[0])?text:text.slice(change.index).replace(/^[^,;。!]*不是.{1,30}?是/,'')).split(/[,;。!]/u).map(part=>part.trim()).filter(part=>part&&!rejectClause.test(part));
    const target=keptParts.join(',');
    if(codeLabel.test(next.slot)){
      return keptParts.some(part=>part.split(/(?:改为|改成|改回|更正回|变更为|改到|是|为|:)/u).at(-1).trim()===next.value);
    }
    const dates=[...target.matchAll(new RegExp(datePattern,'gu'))];
    if(dates.length!==1)return false;
    const date=dates[0];
    return !!date&&[date[1]||'',Number(date[2]),Number(date[3])].join('-')===next.value;
  });
}

// Prefer explicit profile references. Older records have only an abbreviated
// field value, which must not associate every card sharing a number or person.
function profilePredicate(term,field=''){
  const b=fact(term),combined=fact(field+'是'+b.text);
  return a=>{
    if(!b.text)return false;
    if(a.key===b.key)return true;
    if(!a.field)return false;
    if(b.field)return sameFact(a,b);
    if(dateLabel.test(a.slot)||codeLabel.test(a.slot)){
      return sameFact(a,combined)||a.owner==='双方'&&a.slot==='暗号'&&a.value===b.text&&!codeLabel.test(field);
    }
    return a.owner==='用户'&&(a.value===b.text||a.value.replace(/^(吃|喝|用|看|玩|听)/,'')===b.text);
  };
}
// Check the owner, not just the presence of a word in a message. Do not
// change stored fact keys: old cards, manual edits and recall depend on them.
function ownerConflict(target,sources,roleName,{subject,profileField}={}){
  const profile=profileField!==undefined;
  const ownerOf=owner=>owner==='角色'||owner===roleName?'role':owner==='用户'?'user':null;
  const inferred=profile?'user':ownerOf(target.owner);
  if(inferred&&subject&&subject!==inferred)return true;
  const expected=inferred||subject;
  if(!['user','role'].includes(expected))return false;
  const supports=profile?profilePredicate(target.text,profileField):null;
  let conflict=false;
  for(const source of sources){
    // A new sentence can refer to a different person in the same message.
    for(const clause of String(source.text||'').split(/[,，。；;！!\n]/u)){
      const text=clause.trim().replace(/^(我|你|用户|角色)(?:自己|本人)?(?:也|还|同样|确实|真的|其实)(?=最|很|喜欢|不喜欢|爱|住在)/u,'$1');
      const probe=fact(text,source.sender);
      if(!probe.field||probe.owner==='双方')continue;
      const sameValue=profile?supports({...probe,owner:'用户',field:JSON.stringify(['用户',probe.slot])}):
        probe.value===target.value&&probe.slot.replace(/^最/,'')===target.slot?.replace(/^最/,'');
      if(!sameValue)continue;
      // A sentence without an explicit owner is inconclusive, even if
      // the legacy fact parser defaults an omitted subject to the user.
      if(preference.test(text)&&text.search(preference)===0)continue;
      const actual=ownerOf(probe.owner);
      if(actual===expected)return false;
      if(actual||/^(?:我|你|用户|角色)?的?(?:朋友|同事|同学|闺蜜|家人|妈妈|爸爸|妹妹|姐姐|弟弟|哥哥)|^(?:他|她|小[\p{L}]{1,3})$/u.test(probe.owner)
        ||/(?:不是我|不是本人|我自己不|我不喜欢)/u.test(source.text))conflict=true;
    }
  }
  return conflict;
}
function profileMatch(content,term,field){
  return profilePredicate(term,field)(fact(content));
}
module.exports={fact,forgetKey,reminderFact,oppositePreference,replacementFor,sameFact,canExpand,correctionFor,profileMatch,profilePredicate,ownerConflict};
