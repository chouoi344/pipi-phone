// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
// Optional real Chromium geometry/Selection check; no application data is used.
const fs=require('node:fs'),assert=require('node:assert/strict'),path=require('node:path');
const {appFunction}=require('./fixtures/app-source.cjs');
const {chromium}=require(process.env.PIPI_PLAYWRIGHT_MODULE||'playwright');
const root=path.join(__dirname,'..'),source=fs.readFileSync(path.join(root,'public/app.js'),'utf8');
const index=fs.readFileSync(path.join(root,'public/index.html'),'utf8');
const css=[...index.matchAll(/href="\/([^"?]+\.css)[^"]*"/g)].map(m=>fs.readFileSync(path.join(root,m[1]==='tokens.css'?'src/web/styles/tokens.css':'public/'+m[1]),'utf8')).join('\n');
const functions=appFunction('richText','chat-actions')+appFunction('linkedMessageText','chat-actions')+
  source.slice(source.indexOf('  function composerDOM('),source.indexOf('  function rememberComposerEdit('));
const resize=source.slice(source.indexOf('  function resizeComposeInput('),source.indexOf('  let stopComposerDeleteHold='));
const deleteText=source.slice(source.indexOf('  function deleteComposerText('),source.indexOf('  function scrollChat('));
const renderComposer=source.slice(source.indexOf('  const chatToolPages='),source.indexOf('  function composerPointerBusy('));
const productFunction=name=>{const start=source.indexOf('  function '+name+'('),end=source.indexOf('\n  function ',start+1);assert.ok(start>=0&&end>start,name);return source.slice(start,end);};
const social=['renderChatFilters','renderConversationGroup','renderConversationGroups','bindChatFilters'].map(productFunction).join('\n');
const trailing=['renderComposeMore','renderComposeTrailing'].map(productFunction).join('\n');
const hold=source.slice(source.indexOf('    const removeEmoji=view.querySelector'),source.indexOf('    const emojiScroll=view.querySelector',source.indexOf('    const removeEmoji=view.querySelector')));
(async()=>{
 const browser=await chromium.launch({executablePath:process.env.PIPI_BROWSER_EXECUTABLE||undefined,headless:true});
 try{for(const width of [390,1280])for(const skin of ['classic','waterdrop']){
  const page=await browser.newPage({viewport:{width,height:844}});
  await page.setContent(`<html data-skin="${skin}"><style>${css}</style><body ><div class="phone-shell"><div id="view" class="view view-stack-layer" data-route="chat"></div></div></body></html>`);
  await page.addScriptTag({content:`let panel='',composeText='',composerSelection={start:0,end:0};const esc=s=>s.replaceAll('&','&amp;').replaceAll('<','&lt;'),compiledEmoji=()=>({map:new Map([['[笑]',{}]]),expression:/(\\[笑\\])/g}),emojiSprite=()=>'<span class="wechat-emoji inline-emoji"></span>',captureChatLayout=()=>null,restoreChatLayout=()=>{};${functions}\n${resize}\nwindow.editTest={composerDOM,setComposerSelection,readComposerSelection,richText,resizeComposeInput};`});
  await page.addScriptTag({content:`(()=>{let panel='',mode='more',morePage=0;const quoteId='',icons=new Proxy({},{get:()=>''}),micMark='',iconButton=(icon,action,label)=>'<button type="button" class="icon-btn" data-action="'+action+'" aria-label="'+label+'"></button>',quotedMessage=()=>null,composeImagePreview=()=>'',composeTrailingMode=()=>mode,renderEmojiBoard=()=>'';${trailing}\n${renderComposer}document.querySelector('#view').innerHTML=renderComposer();const form=document.querySelector('#compose-form');if(form.children.length!==4||!form.querySelector('[data-action=toggle-voice] + .compose-field + [data-action=toggle-emoji] + .compose-trailing > .classic-inline-more'))throw Error('direct composer structure changed');const template=document.createElement('template');mode='send';template.innerHTML=renderComposer();if(!template.content.querySelector('.compose-trailing > [type=submit]'))throw Error('send action missing');mode='more';panel='more';template.innerHTML=renderComposer();if(template.content.querySelectorAll('.compose-panel > button').length!==8||template.content.querySelectorAll('.compose-panel > button:disabled').length!==3||template.content.querySelectorAll('.panel-dots button').length!==2)throw Error('chat tools missing');})();`});
  const result=await page.evaluate(async()=>{
   const input=document.querySelector('#compose-text'),button=document.querySelector('.classic-inline-more'),emoji=document.querySelector('[data-action=toggle-emoji]'),t=window.editTest,checks=[];input.focus();
   for(const value of ['[笑]'.repeat(6),'[笑]'.repeat(80),'中文长文'.repeat(100),'第一行\n第二行[笑]']){
    input.innerHTML=t.richText(value,true);t.setComposerSelection(input,value.length);t.resizeComposeInput(input);await new Promise(requestAnimationFrame);
    const caret=getSelection().getRangeAt(0).getBoundingClientRect(),box=input.getBoundingClientRect(),more=button.getBoundingClientRect(),smile=emoji.getBoundingClientRect();
    checks.push({text:t.composerDOM(input).text===value,selection:t.readComposerSelection(input).start===value.length,inside:caret.height>0&&caret.top>=box.top-1&&caret.bottom<=box.bottom+1,separate:box.right<=smile.left+1&&smile.width>0&&smile.right<=more.left+1&&more.width>0,height:box.height});
    for(const position of [0,Math.floor(value.length/2),value.length]){t.setComposerSelection(input,position);const actual=t.readComposerSelection(input).start;if(actual!==position&&!value.includes('[笑]'))throw Error('text selection moved');}
   }
   return checks;
  });
  for(const check of result){assert.equal(check.text,true);assert.equal(check.selection,true);assert.equal(check.inside,true,JSON.stringify({width,skin,check}));assert.equal(check.separate,true,JSON.stringify({width,skin,check}));assert.ok(check.height<=112);}
  console.log('PASS composer geometry/selection',width,skin);
  await page.evaluate(()=>{const b=document.createElement('button');b.dataset.action='emoji-delete';b.textContent='删除';document.body.append(b);});
  await page.addScriptTag({content:`const view=document,input=document.querySelector('#compose-text');panel='emoji';let route={},stopComposerDeleteHold=()=>{},composeComposing=false,sending=false;const emojiEntries=()=>[{token:'[笑]'}],rememberComposerEdit=()=>{},syncComposerDraft=()=>{paintComposer(input);setComposerSelection(input,composerSelection.start);resizeComposeInput(input);};${deleteText}\n${hold}\nwindow.holdTest={reset:()=>{composeText='[笑]'.repeat(30);composerSelection={start:composeText.length,end:composeText.length};syncComposerDraft();},read:()=>composeText};`});
  const remove=page.locator('[data-action=emoji-delete]');
  await page.evaluate(()=>holdTest.reset());await remove.click();assert.equal((await page.evaluate(()=>holdTest.read())).length,29*3,'short click deletes once');
  await page.evaluate(()=>holdTest.reset());await remove.hover();await page.mouse.down();await page.waitForTimeout(660);await page.mouse.up();
  const released=await page.evaluate(()=>holdTest.read());assert.ok(released.length<29*3&&released.length>0,'hold deletes repeatedly, not all');await page.waitForTimeout(200);assert.equal(await page.evaluate(()=>holdTest.read()),released,'release stops');
  await page.evaluate(()=>holdTest.reset());await remove.hover();await page.mouse.down();await page.mouse.move(0,0);await page.waitForTimeout(600);await page.mouse.up();assert.equal((await page.evaluate(()=>holdTest.read())).length,29*3,'leaving stops repeat');
  await page.evaluate(()=>holdTest.reset());await remove.dispatchEvent('pointerdown',{button:0,isPrimary:false,pointerId:2});assert.equal((await page.evaluate(()=>holdTest.read())).length,30*3,'secondary touch ignored');
  await remove.dispatchEvent('pointerdown',{button:0,isPrimary:true,pointerId:1});await remove.dispatchEvent('pointercancel',{isPrimary:true,pointerId:1});await page.waitForTimeout(500);assert.equal((await page.evaluate(()=>holdTest.read())).length,29*3,'cancel stops repeat');
  console.log('PASS short/held/released/leave/cancel delete',width,skin);
  await page.addScriptTag({content:`(()=>{let chatFilter='all';const view=document.querySelector('#view'),roles=[{id:'a',pinned:true,unread:0},{id:'b',pinned:false,unread:2,muted:true},{id:'c',pinned:false,unread:0}],roleById=id=>roles.find(role=>role.id===id),chatFilterMatches=role=>chatFilter==='all'||chatFilter==='unread'&&role.unread>0||chatFilter==='pinned'&&role.pinned;${social}view.innerHTML=renderChatFilters(roles)+'<div class="content"><div class="conversation-list">'+renderConversationGroups(roles,role=>'<div class="conversation-wrap"><button class="conversation" data-open-chat="'+role.id+'"></button></div>')+'<p class="classic-filter-empty" hidden></p></div></div>';bindChatFilters();const visible=()=>[...view.querySelectorAll('.conversation-wrap:not([hidden])')].map(row=>row.firstElementChild.dataset.openChat).join(',');if(visible()!=='a,b,c')throw Error('initial chat order changed');if(document.documentElement.dataset.skin==='waterdrop'&&view.querySelectorAll('.waterdrop-conversation-group').length!==2)throw Error('waterdrop groups missing from render');view.querySelector('[data-filter="unread"]').click();if(visible()!=='b')throw Error('unread filtering changed');view.querySelector('[data-filter="pinned"]').click();if(visible()!=='a')throw Error('pinned filtering changed');view.querySelector('[data-filter="all"]').click();if(visible()!=='a,b,c'||!view.querySelector('[data-open-chat="b"]').classList.contains('is-muted'))throw Error('muted/default state changed');})();`});
  console.log('PASS direct conversation groups/filter actions',width,skin);await page.close();
 }}finally{await browser.close();}
})().catch(error=>{console.error(error);process.exitCode=1;});
