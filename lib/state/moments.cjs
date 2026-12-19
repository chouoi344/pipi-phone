// SPDX-License-Identifier: MIT
'use strict';
function create({
  fail,find,id,images,momentInteractionAllowed,momentPeople,selectedRecords,text,visibility,
}){
  return function apply(s,type,p,now){
    switch(type){
      case 'moment.create':{
        const content=text(p.content,10000),photos=images(p.images,p.image),location=text(p.location,200).trim();
        if(/[\r\n\u0000-\u001f]/u.test(location))fail('位置只能是单行文字');
        const mentions=p.mentions===undefined?[]:momentPeople(s,p.mentions);
        const visible=visibility(s,p.visibility);
        const {allows}=require('../../public/moment-visibility.js');
        if(mentions.some(key=>!allows(visible,key)))fail('提醒对象须在可见范围内');
        if(!content.trim()&&!photos.length)fail('请输入动态内容或图片');
        const pendingMentions=mentions.filter(key=>{
          const r=s.roles.find(item=>item.id===key);
          return r&&!r.deleted&&!r.muted&&require('../../public/moment-visibility.js').forRole({authorId:'me',visibility:visible},r);
        });
        s.moments.push({
          id:id(),authorId:'me',content,image:photos[0]||'',images:photos,location,mentions,...(pendingMentions.length?{pendingMentions}:{}),visibility:visible,likes:[],comments:[],createdAt:Date.now()
        });
        break;
      }
      case 'moment.like':{
        const m=find(s.moments,p.id);
        momentInteractionAllowed(s,m);
        const liked=p.liked===undefined?!m.likes.includes('me'):p.liked;
        if(typeof liked!=='boolean')fail('点赞状态无效');
        if(liked!==m.likes.includes('me'))m.likes=liked?[...m.likes,'me']:m.likes.filter(x=>x!=='me');
        break;
      }
      case 'moment.comment':{
        const content=text(p.content,2000);
        if(!content.trim())fail('评论不能为空');
        const moment=find(s.moments,p.id);
        momentInteractionAllowed(s,moment);
        const target=p.replyTo===undefined?null:find(moment.comments,text(p.replyTo,100),'被回复评论');
        if(p.authorId!==undefined&&p.authorId!=='me')fail('评论作者不可伪造');
        if(p.replyToAuthorId!==undefined&&p.replyToAuthorId!==target?.authorId)fail('被回复作者与原评论不符');
        moment.comments.push({
          id:id(),authorId:'me',content,...(target?{replyTo:target.id,replyToAuthorId:target.authorId}:{}),createdAt:Date.now()
        });
        break;
      }
      case 'moment.delete':if(find(s.moments,p.id).authorId!=='me')fail('只能删除自己的动态');
      s.moments=s.moments.filter(x=>x.id!==p.id);
      break;
      case 'moment.notifications.read':{
        const selected=p.ids===undefined?s.momentNotifications:selectedRecords(s.momentNotifications,p.ids);
        for(const item of selected)item.read=true;
        break;
      }
      case 'moment.comment.delete':{
        const moment=find(s.moments,p.id),comment=find(moment.comments,p.commentId,'评论');
        if(comment.authorId!=='me')fail('只能删除自己的评论');
        moment.comments=moment.comments.filter(c=>c.id!==comment.id);
        for(const c of moment.comments)if(c.replyTo===comment.id){delete c.replyTo;delete c.replyToAuthorId;}
        break;
      }
      default:return false;
    }
    return true;
  };
}
module.exports={create};
