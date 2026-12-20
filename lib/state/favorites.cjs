// SPDX-License-Identifier: MIT
'use strict';
function create({
  Stickers,addRoleStickers,bool,emojiRecents,emojiToken,fail,find,id,images,obj,role,
  selectedRecords,stickerImageKey,text,
}){
  return function apply(s,type,p,now){
    switch(type){
      case 'emoji.use':{
        const tokens=p.tokens===undefined?[emojiToken(p.token)]:emojiRecents(p.tokens);
        const recent=new Set(tokens);
        s.emojiRecents=[...tokens,...s.emojiRecents.filter(value=>!recent.has(value))].slice(0,24);
        break;
      }
      case 'sticker.add':{
        const {images,names}=Stickers.addition(p);
        for(const [i,img] of images.entries())if(!s.stickers.some(x=>stickerImageKey(x.image)===stickerImageKey(img)))s.stickers.push({id:id(),image:img,createdAt:Date.now(),...(names?.[i]?{name:names[i]}:{})});
        break;
      }
      case 'sticker.semantic.save':Stickers.save(s,p);break;
      case 'role.stickers.add':{
        const r=role(s,text(p.roleId,100));
        if(!Array.isArray(p.stickerIds)||!p.stickerIds.length||p.stickerIds.length>200)fail('请选择 1 至 200 张表情');
        const selected=p.stickerIds.map(value=>find(s.stickers,text(value,100),'收藏表情'));
        addRoleStickers(s,r,selected);
        break;
      }
      case 'sticker.delete':find(s.stickers,p.id,'收藏表情');
      s.stickers=s.stickers.filter(x=>x.id!==p.id);
      break;
      case 'favorite.save':{
        const old=p.id?find(s.favorites,p.id,'收藏'):null;
        if(old&&old.type!=='note')fail('只能编辑笔记收藏');
        const content=text(p.content,100000,old?.content||''),photos=p.images===undefined?(old?.meta.images||[]):images(p.images);
        const input=p.todos===undefined?(old?.meta.todos||[]):p.todos;
        if(!Array.isArray(input)||input.length>100||!input.every(obj))fail('待办清单最多 100 项');
        const seen=new Set(),todos=input.map(todo=>{
          const key=todo.id===undefined?id():text(todo.id,100),value=text(todo.text,1000).trim();
          if(!key||seen.has(key)||!value)fail('待办标识重复或文字为空');
          seen.add(key);return {id:key,text:value,done:bool(todo.done)};
        });
        if(!content.trim()&&!photos.length&&!todos.length)fail('笔记不能为空');
        const note={id:old?.id||id(),type:'note',content,meta:{images:photos,todos},createdAt:old?.createdAt||Date.now(),updatedAt:Date.now()};
        if(old)Object.assign(old,note);else s.favorites.push(note);
        break;
      }
      case 'favorite.delete':find(s.favorites,p.id);
      s.favorites=s.favorites.filter(x=>x.id!==p.id);
      break;
      case 'favorite.deleteMany':{
        const selected=new Set(selectedRecords(s.favorites,p.ids).map(f=>f.id));
        s.favorites=s.favorites.filter(f=>!selected.has(f.id));
        break;
      }
      default:return false;
    }
    return true;
  };
}
module.exports={create};
