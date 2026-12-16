// SPDX-License-Identifier: AGPL-3.0-only
// Regenerate reference photos from an isolated local app. No account data or remote calls.
'use strict';
const path = require('node:path'), fs = require('node:fs/promises'), os = require('node:os');
const {randomUUID} = require('node:crypto');
const {chromium} = require(process.env.PIPI_PLAYWRIGHT_MODULE || 'playwright');
const {createApp} = require('../../server.cjs');
const S = require('../../lib/state.cjs'), registry = require('../../lib/engine/registry.cjs');
const activation = require('../../tests/fixtures/skin-activation.cjs');
const folder = path.join(__dirname, 'samples');
function fixture() {
  const s = S.initial();
  for (const m of registry.modules) if (m.settings.some(x=>x.key==='enabled')) registry.apply(s,m.id,{enabled:false});
  for (const name of ['小禾','林夏','沈青']) {
    S.apply(s,'role.save',{name,outreachEnabled:false,momentsAutoEnabled:false,voiceMode:'off'});
  }
  const [a,b,c] = s.roles;
  const at = Date.now()-420000;
  a.starred=true;
  S.message(s,b,'assistant','窗台上的花开了。','text',{createdAt:at});
  S.message(s,c,'assistant','明天见。','text',{createdAt:at+1000});
  S.message(s,a,'assistant','今天要不要去散步？','text',{createdAt:at+60000});
  S.message(s,a,'user','好呀，傍晚在桥边见。','text',{createdAt:at+120000});
  s.wallet.balanceCents=2650;
  s.wallet.transactions.push({id:'sample-redpacket',roleId:a.id,type:'redpacket',direction:'in',status:'pending',amountCents:123,createdAt:at+180000});
  S.message(s,a,'assistant','待领取','redpacket',{createdAt:at+180000,meta:{transactionId:'sample-redpacket',amountCents:123}});
  S.message(s,a,'assistant','给你买朵小花。','text',{createdAt:at+190000});
  S.apply(s,'worldbook.save',{name:'小城故事',scope:'global'});
  return s;
}
async function main() {
  const base=await fs.realpath(os.tmpdir()), dir=await fs.mkdtemp(path.join(base,'pipi-lookbook-'));
  let app, browser;
  try {
    const state=fixture(), friend=state.roles[0].id;
    activation.seedInstallation(dir);
    app=createApp({host:'127.0.0.1',port:0,dataDir:dir,initialState:()=>state,mediaTimers:false,providerUrlAllowlist:[],waterdropPublicKey:activation.publicKey,moonPublicKey:activation.moonPublicKey});
    const {port}=await app.listen(), origin='http://127.0.0.1:'+port;
    browser=await chromium.launch({ignoreDefaultArgs:['--hide-scrollbars'],executablePath:process.env.PIPI_BROWSER_EXECUTABLE});
    const context=await browser.newContext({viewport:{width:390,height:844},deviceScaleFactor:1.5,isMobile:true,hasTouch:true,serviceWorkers:'block',reducedMotion:'reduce'});
    await context.route('**/*',r=>new URL(r.request().url()).origin===origin?r.continue():r.abort());
    const page=await context.newPage(), errors=[];
    page.on('pageerror',e=>errors.push(e.message));page.setDefaultTimeout(5000);
    await page.goto(origin);await page.locator('#dismiss-notice').click();
    await page.locator('[name=displayName]').fill('夏至');
    const pass=randomUUID();
    for(const k of ['password','confirmPassword'])await page.locator('[name='+k+']').fill(pass);
    await page.locator('#auth-form [type=submit]').click();
    await page.locator('#view[data-route=chats]').waitFor();
    await page.evaluate(async code=>PipiSkins.configure(await Pipi.api('/api/appearance/waterdrop',{code})),activation.code);
    const sample={icons:await page.evaluate(()=>Object.fromEntries(Object.entries(Pipi.icons).map(([key,s])=>{
      if(!s)return [key,{empty:true}];
      const root=document.createElement('div');root.innerHTML=s;
      const el=root.firstElementChild;
      if(el?.localName==='svg'){el.setAttribute('xmlns','http://www.w3.org/2000/svg');return [key,{svg:el.outerHTML}]}
      const resource=s.match(/\/(?:icons|vendor)\/[\w./-]+\.svg/)?.[0];
      if(!resource)throw Error('Unmapped icon '+key);
      return [key,{file:'public'+resource}];
    }))),pages:{}};
    await fs.mkdir(folder,{recursive:true});
    for(const skin of ['classic','waterdrop','moon']) {
      await page.evaluate(s=>PipiSkins.select(s),skin);
      await page.locator('#toast.visible').waitFor({state:'hidden'});
      const shot=async(name,waitFor)=>{
        if(waitFor)await page.locator(waitFor).first().waitFor();
        if(name!=='toast')await page.locator('#toast.visible').waitFor({state:'hidden'});
        const geometry=await page.evaluate(async skin=>{
          await document.fonts.ready;
          await new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)));
          if(document.documentElement.dataset.skin!==skin)throw Error('Wrong skin');
          const rows={};
          for(const el of document.querySelectorAll('#view, #view *, #overlay *, #toast')) {
            if(el.closest('[hidden]'))continue;
            const r=el.getBoundingClientRect();
            if(!r.width||!r.height||r.bottom<1||r.y>=innerHeight||r.x>=innerWidth||r.right<1)continue;
            for(const key of [...Array.from(el.classList,x=>'.'+x),...(el.id?['#'+el.id]:[])]) {
              if(!/^[.#][a-z][a-z0-9_-]{0,48}$/i.test(key)||key in rows)continue;
              rows[key]=[r.x,r.y,r.width,r.height].map(Math.round);
            }
          }
          return rows;
        },skin);
        sample.pages[name]??={};sample.pages[name][skin]=geometry;
        await page.screenshot({type:'jpeg',quality:93,animations:'disabled',path:path.join(folder,name+'-'+skin+'.jpg')});
      };
      const go=async(name,arg)=>{
        await page.evaluate(([n,a])=>{Pipi.closeModal(false,true);Pipi.showView(n,a,false,true)},[name,arg]);
        await page.locator('#view[data-route="'+name+'"]').waitFor();
      };
      for (const name of ['chats','contacts','discover','me','settings','account-security','backup','web-notifications','skins','engine-home','engine-functions','worldbooks','wallet','moments','profile','role','role-config','chat-info','chat','favorites']) {
        await go(name,['role','role-config','chat-info','chat'].includes(name)?friend:undefined);
        await shot(name);
        if(name==='role-config'){
          const pat=page.locator('#view [data-life-field="patText"]');
          await pat.fill('肩膀');await pat.blur();
          await page.locator('#view .pt-habits').evaluate(el=>el.scrollIntoView({block:'center'}));
          await shot('friend-pat','#view [data-clear-pat]');
          await pat.fill('');
          await page.locator('#view [data-life-root]').evaluate(el=>el.scrollTop=0);
        }
        if(name==='chats'){
          await page.locator('#view [data-action=new-menu]').click();
          await shot('menu','.top-menu');
          await page.keyboard.press('Escape');
        }
        if(name==='moments'){
          await page.locator('#view [data-action=moments-settings]').click();
          await shot('management','.moment-management');
          await page.locator('#moment-generate').click();
          await shot('invite','.moment-invite');
        }
        if(name==='chat'){
          await page.locator('#chat-messages[data-scroll-ready=true]').waitFor();
          await page.locator('#view .payment-redpacket').first().click();
          await shot('receipt','.redpacket-detail-modal');
          await page.locator('#payment-detail-bill').click();
          await shot('bills','.wallet-bills-page');
        }
        if(name==='favorites'){
          await page.locator('#favorite-new').click();await shot('note','.favorite-note-editor');
          await go('moments');await page.evaluate(()=>PipiFeatures.composeMoment());await shot('post','.moment-compose');
        }
      }
      await go('providers');
      await page.locator('#view [data-provider-add]').click();
      await shot('provider','#model-provider-search');
      await go('providers');
      await page.locator('#model-relay').click();
      await shot('relay','.relay-group-badge');
      await page.evaluate(()=>PipiPersonas.reset());
      await go('role-personas');
      await page.locator('#view [data-rp-action=tab-market]').click();
      await page.locator('#view .rp-builtin').waitFor();
      await page.locator('#view .rp-builtin img').evaluateAll(imgs=>Promise.all(imgs.map(img=>img.decode())));
      await shot('market','.rp-builtin-import');
      await page.locator('#view [data-rp-action=builtin-view]').click();
      await page.locator('#view .rp-preview-prompt').waitFor();
      await page.locator('#view .rp-preview img').evaluateAll(imgs=>Promise.all(imgs.map(img=>img.decode())));
      await shot('market-detail','.rp-preview-footer');
      await page.locator('#view .back-btn').click();
      await page.locator('#view [data-rp-action=tab-mine]').click();
      await page.evaluate(()=>PipiPersonas.reset());
      await page.route(origin+'/api/preset-market?scope=builtin',r=>r.fulfill({json:{configured:false,builtins:[]}}),{times:1});
      await page.locator('#view [data-rp-action=tab-market]').click();
      await shot('market-empty','#view .rp-market-empty h3');
      await go('me'); await page.evaluate(()=>Pipi.actionSheet('更多操作',[{label:'编辑资料',run(){}},{label:'删除',danger:true,run(){}}]));await shot('sheet','.sheet-actions');
      await go('me'); await page.evaluate(()=>Pipi.confirmDialog('删除这条记录？','删除后无法恢复。',()=>{},'删除'));await shot('confirm','#overlay .alert-dialog');
      await go('me');await page.evaluate(()=>Pipi.toast('已保存',false,'success'));await shot('toast','#toast');
      console.log(skin,Object.keys(sample.pages).length);
    }
    if(errors.length)throw Error(errors.join('\n'));
    sample.fingerprint=require('node:crypto').createHash('sha256').update(require('./build-ui-registry.cjs').registry.sourceManifest.map(x=>x.sha256).join('')).digest('hex');
    await fs.writeFile(path.join(folder,'elements.json'),JSON.stringify(sample,null,1)+'\n');
  } finally {
    await browser?.close();await app?.close();
    if(path.dirname(dir)===base&&/^pipi-lookbook-[\w-]{6}$/.test(path.basename(dir)))await fs.rm(dir,{recursive:true,maxRetries:3});
  }
}
main().catch(error=>{console.error(error);process.exitCode=1});
