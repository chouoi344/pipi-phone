// SPDX-License-Identifier: AGPL-3.0-only
'use strict';

// Similarity is useful for search, but even a one-character difference can
// change a name, negation, date or code. Mutation requires positive evidence.
function clean(text){
  return String(text??'').normalize('NFKC').trim().replace(/[“”「」『』‘’"]/gu,'')
    .replace(/\s+/g,' ').replace(/([一-龥]) | (?=[一-龥])/gu,'$1').replace(/[。.!！]+$/u,'');
}
const codeLabel=/(?:接头|联络|见面|秘密|约定的)?(?:暗号|口令|密语|暗语)|行李编号|取件码|取货码|订单号|航班号|门牌号|学号|工号|房间号|档案编号|归档号|车次|密码|编号/u;
const dateLabel=/生日|纪念日|(?:旅行|见面|出发|面试|约会|开学|婚礼|答辩|考试|聚会)(?:的)?(?:日期|时间|日)?/u;
const datePattern=/(?:(\d{4})[年./-])?(\d{1,2})[月./-](\d{1,2})(?:日|号)?/u;
const preference=/(?:最|很|特别|非常)?(?:不喜欢|不爱|喜欢|喜爱|偏爱|讨厌|爱好|爱喝|爱吃)/u;
const correction=/(?:说错|记错|写错|弄错|更正|纠正|改为|改到|改成|改在|改回|订正|变更为|不是.{1,30}是)/u;
function subject(prefix){
  return prefix.replace(/^(?:请记住|记住|更正一下|更正|之前说错了)[,:]?/,'').replace(/的$/,'')
    .replace(/^(?:用户本人|用户|对方|本人|我)(?=的|$)/,'用户');
}
function baseCode(label){
  return /暗号|口令|密语|暗语/.test(label)?'暗号':label;
}
function fact(raw){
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
    owner=subject(prefix);
    if(slot==='暗号'&&/^(?:双方|用户|我们|彼此|两人|二人|两个人|我们两个|我们两个人|(?:我|角色|本人)?(?:与|和|跟)(?:用户|对方)|用户(?:与|和|跟)(?:我|角色|对方|本人))?(?:之间)?$/u.test(owner))owner='双方';
  }else if((match=head.match(dateLabel))&&datePattern.test(head)){
    const date=head.match(datePattern);
    if(date.index<match.index||datePattern.test(head.slice(date.index+date[0].length))||date.index+date[0].length!==head.length)return plain;
    if(!/^(?:是|为|:|在|定在|定为|改在|改为|改到|改成|改回到?|更正为|更正回|纠正为)?$/.test(head.slice(match.index+match[0].length,date.index).trim()))return plain;
    slot=match[0].replace(/的?(?:日期|时间)$/,'');
    value=[date[1]||'',Number(date[2]),Number(date[3])].join('-');
    owner=subject(head.slice(0,match.index));
  }else if((match=head.match(preference))){
    const verb=match[0].replace(/^(?:很|特别|非常)/,'');
    slot=verb.replace(/^喜爱$/,'喜欢');
    value=head.slice(match.index+match[0].length);
    owner=subject(head.slice(0,match.index));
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
function correctionFor(next,old,sources){
  if(!next.field||old.field!==next.field||old.value===next.value||!dateLabel.test(next.slot)&&!codeLabel.test(next.slot))return false;
  return sources.some(message=>{
    if(message.sender!=='user')return false;
    const text=clean(message.text);
    if(/[?？]|(?:如果|假如|假设|是否|不要|不是说|没说|别改|不改|可能|取消|算了|保留)/u.test(text))return false;
    const change=text.match(correction);
    if(!change||!text.includes(next.slot)&&!(next.slot==='暗号'&&/口令|暗语|密语/.test(text)))return false;
    // Only an explicit correction of this very field can retire a card.
    // The same date or code mentioned about someone else is insufficient.
    const labels=[...text.matchAll(new RegExp(codeLabel.test(next.slot)?codeLabel:dateLabel,'gu'))];
    if(labels.length!==1)return false;
    const label=labels[0];
    if(!label||baseCode(label[0].replace(/的?(?:日期|时间)$/,''))!==next.slot)return false;
    const prefix=text.slice(0,label.index).split(/[,。!;]/u).at(-1)
      .replace(/^(?:请|帮我)?(?:再次|再)?(?:更正|纠正|订正)(?:一下)?[: ]?/u,'');
    const probe=fact(prefix+next.slot+'是'+(codeLabel.test(next.slot)?'AA':'1月1日'));
    if(probe.field!==next.field)return false;
    const target=text.slice(change.index).replace(/^不是.{1,30}?是/,'');
    if(codeLabel.test(next.slot)){
      const corrected=target.split(/(?:改为|改成|改回|更正回|变更为|改到|是|为|:)/u).at(-1).trim();
      return corrected===next.value;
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
function profileMatch(content,term,field){
  return profilePredicate(term,field)(fact(content));
}
module.exports={fact,sameFact,canExpand,correctionFor,profileMatch,profilePredicate};
