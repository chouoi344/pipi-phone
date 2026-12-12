/* SPDX-License-Identifier: AGPL-3.0-only */
'use strict';
const path = require('node:path');
const assert = require('node:assert/strict');
const root = path.join(__dirname, '../public');


async function main() {
  const release = await require('../lib/android-assets.cjs').compile();
  const css = release.files.get('/dist/app.css').bytes.toString('utf8');
  const engine = process.env.PIPI_TEST_ENGINE || 'chromium';
  const driver = engine === 'chromium83' ? require(process.env.PIPI_BROWSER_DRIVER) :
    require(process.env.PIPI_PLAYWRIGHT_MODULE || 'playwright')[engine];
  const browser = await driver.launch({headless:true, executablePath:process.env.PIPI_BROWSER_EXECUTABLE || undefined});
  try {
    for (const width of [390,1280]) {
      const page = await browser.newPage();
      const viewport = {width,height:844};
      if (engine === 'chromium83') await page.setViewport(viewport);
      else await page.setViewportSize(viewport);
      for (const skin of ['waterdrop','classic']) for (const wallpaper of [false,true]) {
        await page.setContent('<html data-skin="'+skin+'" data-glass="balanced"><head><style>'+css+'</style></head><body><main class="phone-shell"><div id="view" data-route="chat" data-chat-role="alice" class="'+(wallpaper?'has-custom-wallpaper':'')+'"><div class="chat-messages" id="chat-messages"><div class="message-date">14:20</div><div class="message-row"><div class="message-bubble">你好</div></div><div class="message-row mine"><button data-chat-avatar="self"><span class="avatar"></span></button><div class="message-bubble">好久不见</div></div><div class="system-message">小林拍了拍我</div></div></div><div id="overlay" class="overlay-root"></div></main></body></html>');
        const styles = await page.evaluate(() => {
          const style = selector => getComputedStyle(document.querySelector(selector));
          return ['.message-bubble','.mine .message-bubble'].map(s => style(s).backgroundImage);
        });
        if (skin === 'waterdrop') {
          assert.match(styles[0], /linear-gradient/);
          const expected=await page.evaluate(()=>{
            const view=document.getElementById('view'),sample=document.createElement('div');
            view.appendChild(sample);
            const result=['--waterdrop-glass','--waterdrop-glass-self'].map(token=>{
              sample.style.backgroundImage='var('+token+')';
              return getComputedStyle(sample).backgroundImage;
            });
            sample.remove();
            return result;
          });
          assert.deepEqual(styles,expected,'incoming and outgoing bubbles use their own glass tokens');
        }
        const swipeColors = await page.evaluate(() => {
          const samples = document.createElement('div');
          samples.innerHTML = '<div class="conversation-actions"><button class="unread-action">标为未读</button><button class="delete-action">删除</button></div><button class="chat-swipe-action is-unread">标为未读</button><button class="chat-swipe-action" data-swipe-action="unread">标为未读</button>';
          document.getElementById('view').appendChild(samples);
          const colors = [...samples.querySelectorAll('button')].map(node => getComputedStyle(node).backgroundColor);
          samples.remove();
          return colors;
        });
        const unread=skin==='waterdrop'?'rgb(40, 88, 90)':'rgb(148, 96, 34)';
        assert.deepEqual(swipeColors,[unread,'rgb(195, 57, 57)',unread,unread],'swipe actions keep legible white labels and distinguish deletion');
        await page.addScriptTag({path:path.join(root,'../src/web/core/view-stack.js')});
        const feedback = await page.evaluate(() => {
          const date = getComputedStyle(document.querySelector('.message-date'));
          const notice = getComputedStyle(document.querySelector('.system-message'));
          const props = ['fontSize','color','lineHeight','marginBottom','paddingTop','backgroundColor'];
          const matched = props.every(key => date[key] === notice[key]);
          const view=document.getElementById('view'),button=view.querySelector('[data-chat-avatar="self"]');
          const before={messages:[]},event={id:'new',roleId:'alice',sender:'system',meta:{kind:'pat',author:'alice',target:'self'}};
          const after={messages:[event]},motion=window.PipiViewStack;
          const update=(old,next)=>{motion.observeChatState(old,next,view);motion.decorateView(view,{name:'chat',arg:'alice'});};
          update(null,after);
          const initial=button.classList.contains('avatar-patting');
          update(before,after);
          const animated=button.classList.contains('avatar-patting');
          button.classList.remove('avatar-patting');
          update(after,after);update(null,after);
          const replayed=button.classList.contains('avatar-patting');
          return {matched,initial,animated,replayed};
        });
        assert.deepEqual(feedback,{matched:true,initial:false,animated:true,replayed:false});
        console.log('PASS',engine,width,skin,wallpaper?'custom wallpaper':'default wallpaper');
      }
      await page.close();
    }
  } finally {await browser.close();}
}
main().catch(error => {console.error(error);process.exitCode=1;});
