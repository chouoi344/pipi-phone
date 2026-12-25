'use strict';
const Worldbook=require('../engine/worldbook.cjs');
const {isDeepStrictEqual}=require('node:util');
// Only an in-process caller can supply a receipt. Never persist it in a book.
const importReceipt=Symbol('worldbook.importReceipt');
function checkImportSize(bytes){
  if(bytes>16*1024*1024)require('../state.cjs').fail('导入请求含 JSON 包装不能超过 16 MiB',413,'LIMIT');
}

function create({checkEditFields,fail,find,id,obj,role,text}){
  function checkBookEdit(p,old){
    checkEditFields(p,old);
    if(!p.expectedFields||p.scope===undefined)return;
    // The two fields form one audience. Per-field checks alone would allow
    // mixing a newer scope with the list that belonged to a previous scope.
    const key=p.roleIds===undefined?'manualRoleIds':'roleIds';
    const sameAudience=source=>old.scope===source.scope&&isDeepStrictEqual(old[key],source[key]);
    if(!sameAudience(p.expectedFields)&&!sameAudience(p))
      fail('世界书生效范围已修改，请刷新后重新核对',409,'EDIT_CONFLICT');
  }
  return function apply(s,type,p,now){
    s.worldbooks??=[];
    s.settings.worldbook=Worldbook.normalizeSettings(s.settings.worldbook);
    switch(type){
      case 'worldbook.settings.save':{
        s.settings.worldbook=Worldbook.normalizeSettings(p,s.settings.worldbook);
        break;
      }
      case 'worldbook.save':{
        const old=p.id?find(s.worldbooks,text(p.id,100),'世界书'):null;
        if(old)checkBookEdit(p,old);
        if(!old&&s.worldbooks.length>=Worldbook.MAX_BOOKS)fail(`世界书最多创建 ${Worldbook.MAX_BOOKS} 本`,413,'LIMIT');
        const next=Worldbook.normalizeBook(s,p,old||{},{id,now});
        if(old)Object.assign(old,next);
        else s.worldbooks.push(next);
        break;
      }
      case 'worldbook.delete':{
        const target=find(s.worldbooks,text(p.id,100),'世界书');
        s.worldbooks=s.worldbooks.filter(book=>book.id!==target.id);
        for(const item of s.rolePersonas)if(item.worldbookIds)item.worldbookIds=item.worldbookIds.filter(id=>id!==target.id);
        break;
      }
      case 'worldbook.toggle':{
        const target=find(s.worldbooks,text(p.id,100),'世界书');
        if(typeof p.enabled!=='boolean')fail('开关参数无效');
        target.enabled=p.enabled;
        target.updatedAt=now;
        break;
      }
      case 'worldbook.bind':{
        const target=find(s.worldbooks,text(p.id,100),'世界书');
        checkBookEdit(p,target);
        const updated=Worldbook.normalizeBook(s,{scope:p.scope,roleIds:p.roleIds,manualRoleIds:p.manualRoleIds},target,{id,now});
        target.scope=updated.scope;
        target.manualRoleIds=updated.manualRoleIds;
        target.excludedRoleIds=updated.excludedRoleIds;
        target.updatedAt=now;
        break;
      }
      case 'worldbook.bindRole':{
        const friend=role(s,text(p.roleId,100));
        const readIds=values=>{
          if(!Array.isArray(values)||values.length>Worldbook.MAX_BOOKS||!values.every(x=>typeof x==='string'))fail('世界书选择列表无效');
          const ids=new Set(values);
          for(const bookId of ids)find(s.worldbooks,bookId,'世界书');
          return ids;
        };
        const delta=p.addBookIds!==undefined||p.removeBookIds!==undefined;
        const wanted=delta?readIds(p.addBookIds===undefined?[]:p.addBookIds):readIds(p.bookIds);
        const removed=delta?readIds(p.removeBookIds===undefined?[]:p.removeBookIds):null;
        if(delta&&[...wanted].some(bookId=>removed.has(bookId)))fail('同一本世界书不能同时添加和移除');
        for(const book of s.worldbooks){
          if(book.scope!=='roles'||(delta&&!wanted.has(book.id)&&!removed.has(book.id)))continue;
          if(wanted.has(book.id)){
            if(book.manualRoleIds.includes(friend.id)&&!book.excludedRoleIds.includes(friend.id))continue;
            book.excludedRoleIds=book.excludedRoleIds.filter(rid=>rid!==friend.id);
            if(!book.manualRoleIds.includes(friend.id))book.manualRoleIds.push(friend.id);
          }else{
            if(!book.roleIds.includes(friend.id))continue;
            book.manualRoleIds=book.manualRoleIds.filter(rid=>rid!==friend.id);
            book.excludedRoleIds.push(friend.id);
          }
          book.updatedAt=now;
        }
        break;
      }
      case 'worldbook.entry.save':{
        const book=find(s.worldbooks,text(p.bookId,100),'世界书');
        const old=p.id?find(book.entries,text(p.id,100),'词条'):null;
        checkEditFields(p,old,'bookId');
        if(!old&&book.entries.length>=Worldbook.MAX_ENTRIES_PER_BOOK)fail(`单本世界书最多 ${Worldbook.MAX_ENTRIES_PER_BOOK} 条词条`,413,'LIMIT');
        const next=Worldbook.normalizeEntry(p,old||{},{id,now});
        if(old)Object.assign(old,next);
        else book.entries.push(next);
        book.updatedAt=now;
        break;
      }
      case 'worldbook.entry.delete':{
        const book=find(s.worldbooks,text(p.bookId,100),'世界书');
        const entry=find(book.entries,text(p.entryId,100),'词条');
        book.entries=book.entries.filter(item=>item.id!==entry.id);
        book.updatedAt=now;
        break;
      }
      case 'worldbook.entry.toggle':{
        const book=find(s.worldbooks,text(p.bookId,100),'世界书');
        const entry=find(book.entries,text(p.entryId,100),'词条');
        if(typeof p.enabled!=='boolean')fail('开关参数无效');
        if(p.enabled&&!entry.constant&&!entry.keys?.length)fail('请先填写触发关键词或改为常驻词条');
        entry.enabled=p.enabled;
        entry.updatedAt=now;
        book.updatedAt=now;
        break;
      }
      case 'worldbook.import':{
        if(s.worldbooks.length>=Worldbook.MAX_BOOKS)fail(`世界书最多创建 ${Worldbook.MAX_BOOKS} 本`,413,'LIMIT');
        const fallbackName=typeof p.fallbackName==='string'?p.fallbackName.slice(0,40):'导入的世界书';
        const raw=p.raw!==undefined?p.raw:p.data;
        if(raw===undefined||(!obj(raw)&&typeof raw!=='string'))fail('导入内容无效');
        checkImportSize(Buffer.byteLength(JSON.stringify({type,payload:p})));
        let parsed;
        try{parsed=Worldbook.parseImport(raw,fallbackName);}
        catch(err){fail(err.message||'世界书 JSON 解析失败',err.status||400,err.code||'VALIDATION');}
        const scope=p.scope==='global'?'global':'roles';
        const manualRoleIds=scope==='roles'?(p.manualRoleIds??p.roleIds??[]):[];
        const book=Worldbook.normalizeBook(s,{
          name:p.name||parsed.name,
          description:p.description!==undefined?p.description:parsed.description,
          accent:p.accent||parsed.accent,
          enabled:true,
          scope,
          manualRoleIds,
          entries:parsed.entries,
        },{},{id,now});
        s.worldbooks.push(book);
        if(p[importReceipt])Object.assign(p[importReceipt],{
          createdId:book.id,importedCount:book.entries.length,skipped:parsed.skipped,
          skippedCount:Object.values(parsed.skipped).reduce((total,count)=>total+count,0),truncatedCount:0,
        });
        break;
      }
      default:return false;
    }
    return true;
  };
}

module.exports={create,importReceipt,checkImportSize};
