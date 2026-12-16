// SPDX-License-Identifier: AGPL-3.0-only
// Run with a local Chromium and a temporary account. No active server needed.
'use strict';
const assert = require('node:assert/strict');
const path = require('node:path'), fs = require('node:fs/promises'), os = require('node:os');
const {randomUUID} = require('node:crypto');
const {chromium} = require(process.env.PIPI_PLAYWRIGHT_MODULE || 'playwright');
const {createApp} = require('../server.cjs');
const state = require('../lib/state.cjs');

async function run() {
  const base = await fs.realpath(os.tmpdir()), dir = await fs.mkdtemp(path.join(base,'pipi-moon-ui-'));
  const moon=require('./fixtures/moon-activation.json');
  require('./fixtures/waterdrop-activation.cjs').seedInstallation(dir,moon.installationId);
  const data = state.initial();
  state.apply(data,'role.save',{name:'来信',outreachEnabled:false,momentsAutoEnabled:false,voiceMode:'off'});
  state.message(data,data.roles[0],'assistant','一封没有读完的信。','text',{createdAt:Date.now()});
  const app = createApp({dataDir:dir,moonPublicKey:moon.publicKey,host:'127.0.0.1',port:0,initialState:()=>data,mediaTimers:false,providerUrlAllowlist:[],presetMarketUrl:''});
  let browser;
  try {
    const {port} = await app.listen(), origin = 'http://127.0.0.1:'+port;
    browser = await chromium.launch({executablePath:process.env.PIPI_BROWSER_EXECUTABLE});
    for (const width of [320,390,1280]) {
      const context = await browser.newContext({viewport:{width,height:width===320?640:844},isMobile:width<700,hasTouch:width<700,reducedMotion:'reduce',serviceWorkers:'block'});
      await context.route('**/*',r=>new URL(r.request().url()).origin===origin?r.continue():r.abort());
      const page = await context.newPage(), errors=[];
      const q = selector=>page.locator(selector).first();
      const wait = ()=>page.waitForTimeout(275);
      page.setDefaultTimeout(15000);
      page.on('pageerror',e=>errors.push(e.message));
      page.on('response',r=>{if(r.status()>=400 && r.url().includes('/skins/moon/')) errors.push(r.url());});
      const shot=async name=>{
        await wait();
        const sizes=await page.evaluate(()=>{
          const shell=document.querySelector('.phone-shell'),bounds=shell.getBoundingClientRect();
          const overflow=[...document.querySelectorAll('#overlay dialog[open], #overlay > .modal-sheet, #overlay > .alert-dialog')].filter(el=>{
            const r=el.getBoundingClientRect();
            return r.width && (r.x<bounds.left-1 || r.right>bounds.right+1 || r.top<bounds.top-1 || r.bottom>bounds.bottom+1);
          }).map(el=>el.className);
          return {overflow,root:document.documentElement.scrollWidth,view:innerWidth};
        });
        if(process.env.MOON_SHOTS){
          const out=path.join(process.env.MOON_SHOTS,String(width));await fs.mkdir(out,{recursive:true});
          await page.screenshot({path:path.join(out,name+'.png'),animations:'disabled'});
        }
        assert.deepEqual(sizes.overflow,[],name+' outside frame');
        assert.ok(sizes.root<=sizes.view,name+' document overflow');
      };
      await page.goto(origin);
      await q('#auth-form').waitFor();
      if (await q('#dismiss-notice').isVisible()) await q('#dismiss-notice').click();
      if (width===320) await q('[name=displayName]').fill('试用');
      for(const input of await page.locator('#auth-form input[type=password]').all())await input.fill(password);
      await q('#auth-form [type=submit]').click();
      await page.waitForFunction(()=>window.Pipi?.getState()?.roles?.length&&!Pipi.isReadOnly());
      const go=async name=>{await page.evaluate(n=>Pipi.showView(n,undefined,false,true),name);await q('#view[data-route="'+name+'"]').waitFor();await wait();};
      const checkRail=async()=>assert.equal(await q('.skin-swatch-rail').evaluate(el=>el.scrollWidth-el.clientWidth),0,'all three built-in swatches must fit');
      await go('skins');
      await checkRail();
      await q('[data-action=skin-preview][data-skin-id=moon]').click();
      assert.equal(await page.evaluate(()=>document.documentElement.dataset.skin),'classic');
      if(width===320){
        await q('[data-action=activate-moon]').click();
        assert.equal(await q('.skin-installation-id').textContent(),moon.installationId);
        await q('.skin-activation-sheet [name=code]').fill(moon.code);
        await q('.skin-activation-sheet .modal-submit').click();
      } else {
        await q('[data-action=skin-apply][data-skin-id=moon]').click();
      }
      await page.waitForFunction(()=>localStorage.getItem('pipi.appearance.skin')==='moon');
      assert.equal(await page.evaluate(()=>PipiSkins.isUnlocked('waterdrop')),false);
      await page.reload();
      await page.waitForFunction(()=>window.Pipi?.getState()?.roles?.length&&document.documentElement.dataset.skin==='moon');
      await go('chats');
      await q('#toast.visible').waitFor({state:'hidden'});
      assert.equal(await q('#view .conversation-actions').evaluate(el=>getComputedStyle(el).opacity),'0');
      for(const name of ['contacts','discover','me','chats']){
        await q('#view .bottom-tabs [data-nav='+name+']').click();await wait();
        const icons=await page.evaluate(()=>[...document.querySelectorAll('#view .bottom-tabs .tab')].map(b=>[b.getBoundingClientRect().top,getComputedStyle(b.querySelector('.icon')).webkitMaskImage,b.classList.contains('active')]));
        assert.equal(icons.length,4);
        assert.equal(new Set(icons.map(x=>x[0])).size,1);
        assert.equal(icons.filter(x=>x[2]).length,1);
        for(const [i,glyph] of ['mail','book','discover','me'].entries()){
          const [,mask,active]=icons[i];
          assert.equal(active,['chats','contacts','discover','me'][i]===name);
          const file=glyph+(active?'-active':'')+'.svg';
          const artwork=await fs.readFile(path.join(__dirname,'../public/skins/moon',file),'utf8');
          const inline=/data:image\/svg\+xml;base64,([\w+/=]+)/.exec(mask);
          if(inline)assert.equal(Buffer.from(inline[1],'base64').toString().trim(),artwork.trim(),file);
          else assert.ok(mask.includes('/skins/moon/'+file),file+' missing');
        }
      }
      await go('contacts');
      await q('#list-search').fill('未找到的人');await wait();await shot('empty-contacts');
      assert.equal(await q('.contact-index-rail').isVisible(),false);
      const clear=q('button.search-clear');
      assert.equal(await clear.evaluate(b=>getComputedStyle(b.querySelector('.icon')).getPropertyValue('--moon-glyph').trim()),'','clear button must not inherit the search lens');
      await clear.click();await wait();
      assert.equal(await q('#list-search').inputValue(),'');
      await go('settings');
      for(const type of ['select','date','month','time']){
        await page.evaluate(kind=>{
          const opt={name:'test',label:'选项',variant:'plain'};
          const field=kind==='select'?PipiPicker.select([['a','选项一'],['b','选项二']],'a',opt):PipiPicker.date(kind,{date:'2026-12-12',month:'2026-12',time:'11:30'}[kind],opt);
          Pipi.openPage('设置',field,()=>{},'保存');
        },type);
        await q('#overlay .pipi-picker-trigger').click();
        const picker=q('#overlay > dialog.pipi-picker-native.pipi-picker-sheet');
        await picker.waitFor();await shot('picker-'+type);
        assert.ok(await picker.evaluate(dialog=>dialog.open&&dialog.matches(':modal')));
        // A native child dialog leaves the editor and its iris wallpaper in place.
        assert.ok(await q('#overlay > .page-editor').evaluate(el=>getComputedStyle(el).backgroundImage.includes('iris.webp')));
        const box=await picker.boundingBox();
        assert.ok(box.y>0,'the native backdrop must be reachable above the picker');
        await page.mouse.click(box.x+box.width/2,box.y/2);
        await picker.waitFor({state:'detached'});
        await q('#overlay > .page-editor').waitFor();
        await page.evaluate(()=>Pipi.closeModal());await wait();
      }
      await page.evaluate(()=>{
        const d=document.createElement('dialog');d.className='schedule-wardrobe-dialog';
        d.innerHTML='<form class="schedule-wardrobe-form"><div class="schedule-wardrobe-fields">'+PipiPicker.select([['a','选项一'],['b','选项二']],'a',{variant:'plain',label:'选项'})+'</div></form>';
        document.querySelector('#overlay').append(d);d.addEventListener('close',()=>d.remove(),{once:true});Pipi.openChildDialog(d);
      });
      await shot('wardrobe');await q('dialog .pipi-picker-trigger').click();
      await q('dialog.pipi-picker-native[open]').waitFor();
      await shot('native-picker');
      await q('dialog.pipi-picker-native .pipi-picker-option[aria-selected="false"]').click();
      await q('dialog.pipi-picker-native').waitFor({state:'detached'});await wait();
      assert.equal(await q('dialog.schedule-wardrobe-dialog .pipi-picker-input').inputValue(),'b');
      await page.evaluate(()=>Pipi.closeChildDialog());await wait();
      for(const key of ['avatar','cover']){
        await page.evaluate(async k=>{
          const b=await (await fetch('/skins/moon/iris.webp')).blob();
          window.cropResult=PipiLifeCrop.pick(new File([b],'cover.webp',{type:'image/webp'}),k);
        },key);
        const stage=q('.life-crop-stage canvas');await stage.waitFor();await wait();
        await stage.focus();await page.keyboard.press('+');await page.keyboard.press('ArrowDown');
        await shot('crop-'+key);
        await q(key==='avatar'?'[data-crop-cancel]':'[data-crop-confirm]').click();
        await q('.life-crop-dialog').waitFor({state:'detached'});
        assert.equal(await page.evaluate(async()=>!!(await window.cropResult)),key==='cover');
        await wait();
      }
      await page.evaluate(()=>Pipi.toast('保存失败，请检查输入内容。',true));await shot('error');
      await go('skins');
      await checkRail();
      await q('[data-action=skin-preview][data-skin-id=classic]').click();
      await q('[data-action=skin-apply][data-skin-id=classic]').click();
      await page.waitForFunction(()=>document.documentElement.dataset.skin==='classic');
      assert.deepEqual(errors,[]);
      console.log('Moon OK',width);
      await context.close();
    }
  } finally {
    await browser?.close();await app.close();
    assert.equal(path.dirname(dir),base);assert.match(path.basename(dir),/^pipi-moon-ui-[a-z0-9]{6}$/i);
    await fs.rm(dir,{recursive:true,force:true,maxRetries:3});
  }
}
const password=randomUUID();
run().catch(e=>{console.error(e);process.exitCode=1;});
