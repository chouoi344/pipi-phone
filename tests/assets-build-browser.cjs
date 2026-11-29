// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
const assert=require('node:assert/strict'),fs=require('node:fs/promises'),path=require('node:path'),os=require('node:os');
const {createHash}=require('node:crypto'),{gzipSync}=require('node:zlib');
const hash=bytes=>createHash('sha256').update(bytes).digest('hex');
const {createApp}=require('../server.cjs'),S=require('../lib/state.cjs');
const {chromium,webkit}=require(process.env.PIPI_PLAYWRIGHT_MODULE||'playwright');

async function cache(browser,app,label){
  const context=await browser.newContext({serviceWorkers:'block',viewport:{width:390,height:844}}),page=await context.newPage(),requests=[],responses=[],errors=[];
  const record=(req,res)=>{const url=new URL(req.url,'http://localhost');requests.push(url.pathname);res.once('finish',()=>responses.push({path:url.pathname,search:url.search,status:res.statusCode,cacheControl:res.getHeader('cache-control'),ifNoneMatch:req.headers['if-none-match']}));};app.server.on('request',record);
  page.on('pageerror',error=>errors.push(error.message));
  page.on('console',message=>{if(message.type()==='error'&&message.text()!=='Viewport argument key "interactive-widget" not recognized and ignored.')errors.push(message.text());});
  const base='http://127.0.0.1:'+app.server.address().port,report={};
  try{
    for(const visit of ['cold','warm']){
      await page.goto('about:blank');requests.length=0;responses.length=0;
      await page.goto(base);await page.waitForSelector('#auth-form');await page.waitForLoadState('networkidle');
      const css=requests.filter(name=>name.endsWith('.css')),js=requests.filter(name=>name.endsWith('.js'));
      // Server arrival order may put the selected-skin preload first. Require
      // exactly one request per URL; verify actual cascade order separately.
      if(visit==='cold'){assert.deepEqual(css.slice().sort(),['/dist/core.css','/dist/skin-classic.css'].sort());assert.deepEqual(js,['/dist/app.bundle.js']);}
      else{assert.deepEqual(css,[]);assert.deepEqual(js,[]);}
      const applied=await page.evaluate(()=>({skin:document.documentElement.dataset.skin,styles:[...document.styleSheets].filter(sheet=>sheet.href&&!sheet.disabled&&sheet.media.mediaText!=='not all').map(sheet=>new URL(sheet.href).pathname)}));
      assert.equal(applied.skin,'classic');assert.deepEqual(applied.styles,['/dist/core.css','/dist/skin-classic.css']);
      report[visit]={html:requests.filter(name=>name==='/').length,css,js,coreRequests:1+css.length+js.length,requests:[...requests],responses:[...responses],activeStyles:applied.styles};
      console.log('PASS',label,visit,JSON.stringify({html:requests.filter(name=>name==='/').length,css:css.length,js:js.length,coreRequests:1+css.length+js.length}));
    }
    requests.length=0;
    await page.evaluate(async()=>{PipiSkins.configure({waterdropActivated:true});await PipiSkins.select('waterdrop');});
    assert.deepEqual(requests.filter(name=>name.endsWith('.css')),['/dist/skin-waterdrop.css']);
    report.firstSwitch={requests:[...requests]};
    requests.length=0;
    await page.evaluate(async()=>{await PipiSkins.select('classic');await PipiSkins.select('waterdrop');});
    assert.deepEqual(requests.filter(name=>/\.(?:css|js)$/.test(name)),[]);
    const parsed=await page.evaluate(()=>[...document.styleSheets].filter(sheet=>sheet.media.mediaText!=='not all').map(sheet=>new URL(sheet.href).pathname));
    assert.deepEqual(parsed,['/dist/core.css','/dist/skin-waterdrop.css']);assert.deepEqual(errors,[]);
    report.repeatSwitch={requests:[...requests],activeStyles:parsed};report.errors=errors;
    console.log('PASS',label,'skin switch fetches only selected skin once, repeat uses cache, CSP has no errors');
    return report;
  }finally{app.server.off('request',record);await context.close();}
}

async function parity(browser,apps,label,output){
  const contexts=[],pages=[],scenes=[],computed=[];
  try{
    for(const app of apps){
      const context=await browser.newContext({serviceWorkers:'block',reducedMotion:'reduce'});contexts.push(context);
      const page=await context.newPage();pages.push(page);
      await page.goto('http://127.0.0.1:'+app.server.address().port);await page.waitForSelector('#auth-form');
      if(await page.locator('#dismiss-notice').count())await page.click('#dismiss-notice');
      await page.fill('[name=displayName]','资源检查');
      for(const field of await page.locator('#auth-form [type=password]').all())await field.fill('BundleBrowser2026!');
      await page.click('#auth-form [type=submit]');await page.waitForSelector('[data-open-chat]');
      await page.addStyleTag({content:'*,*::before,*::after{animation:none!important;transition:none!important;caret-color:transparent!important}'});
      await page.evaluate(()=>{PipiSkins.configure({waterdropActivated:true});Pipi.showView('skins');});
      await page.click('label.skin-option:has(input[value="waterdrop"])');
      await page.waitForFunction(()=>document.documentElement.dataset.skin==='waterdrop');
      await page.click('label.skin-option:has(input[value="classic"])');
      await page.waitForFunction(()=>document.documentElement.dataset.skin==='classic');
    }
    for(const width of [390,1280]){
      for(const page of pages)await page.setViewportSize({width,height:844});
      for(const [pass,skin]of ['classic','waterdrop','classic'].entries()){
        for(const page of pages)await page.evaluate(async skin=>{PipiSkins.configure({waterdropActivated:true});await PipiSkins.select(skin);PipiSkins.selectGlass('full');},skin);
        for(const route of ['chats','chat','skins','settings','moments']){
          for(const page of pages){
            await page.evaluate(route=>Pipi.showView(route,route==='chat'?Pipi.getState().roles[0].id:null),route);
            await page.waitForFunction(route=>document.getElementById('view').dataset.route===route&&!document.querySelector('.navigation-snapshot'),route);
            if(route==='chat')await page.waitForSelector('.message-bubble');
            await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
          }
          const snapshots=[];
          for(const page of pages)snapshots.push(await page.evaluate(()=>{
            const selectors='.phone-shell,#view,.topbar,.topbar h2,.content,.conversation-wrap,.conversation,.avatar,.message-date,.message-row,.message-bubble,.system-message,.composer,.composer textarea,.skin-option,.skin-sample,.skin-sample-bubble,.moment-card,.moment-reactions,.cell';
            return [...document.querySelectorAll(selectors)].filter(node=>node.getClientRects().length).slice(0,120).map(node=>{
              const style=getComputedStyle(node),values={};for(const key of style)if(!/^(?:--|animation|transition)/.test(key))values[key]=style.getPropertyValue(key);
              const rect=node.getBoundingClientRect();
              return {tag:node.tagName,className:node.className,rect:{x:rect.x,y:rect.y,width:rect.width,height:rect.height},values};
            });
          }));
          try{assert.deepEqual(snapshots[0],snapshots[1]);}catch(error){const file=path.join(output,label+'-'+width+'-'+skin+'-'+route+'-difference.json');await fs.writeFile(file,JSON.stringify(snapshots,null,2));throw Error('Computed styles differ: '+file);}
          const prefix='phase2-assets.'+label+'-'+width+'-'+skin+'-'+pass+'-'+route,shots=[],screenshots=[];
          for(let i=0;i<pages.length;i++){const file=prefix+'-'+(i?'production':'source')+'.png';shots.push(await pages[i].screenshot({path:path.join(output,file)}));screenshots.push(file);}
          const sharp=require('sharp'),pixels=await Promise.all(shots.map(bytes=>sharp(bytes).removeAlpha().raw().toBuffer()));
          let differentPixels=0,maxChannelDelta=0,minX=width,minY=844,maxX=-1,maxY=-1;
          for(let offset=0;offset<pixels[0].length;offset+=3){
            let delta=0;for(let channel=0;channel<3;channel++)delta=Math.max(delta,Math.abs(pixels[0][offset+channel]-pixels[1][offset+channel]));
            if(!delta)continue;differentPixels++;maxChannelDelta=Math.max(maxChannelDelta,delta);
            const point=offset/3,x=point%width,y=Math.floor(point/width);minX=Math.min(minX,x);minY=Math.min(minY,y);maxX=Math.max(maxX,x);maxY=Math.max(maxY,y);
          }
          // Preserve the original screenshots and report single-level text
          // rasterization noise exactly; resolved colors/layout still match.
          assert.ok(maxChannelDelta<=1,label+' '+width+' '+skin+' '+route+' screenshot color/layout difference requires review');
          scenes.push({width,skin,pass,route,nodes:snapshots[0].length,computedEqual:true,pixelsEqual:differentPixels===0,pixelDifference:{differentPixels,maxChannelDelta,bounds:differentPixels?[minX,minY,maxX,maxY]:null},pixelSha256:pixels.map(hash),screenshots});
          computed.push({width,skin,pass,route,source:snapshots[0],production:snapshots[1]});
          console.log('PASS',label,width,skin,route,'source and production computed styles match');
        }
      }
    }
    return {scenes,computed};
  }finally{for(const context of contexts)await context.close();}
}

(async()=>{
  const temp=await fs.mkdtemp(path.join(os.tmpdir(),'pipi-bundle-browser-')),production=path.join(temp,'production'),source=path.join(temp,'source');
  const output=path.resolve(process.env.PIPI_ASSET_EVIDENCE||path.join(__dirname,'../test-results/assets-build'));await fs.mkdir(output,{recursive:true});
  await fs.cp(path.join(__dirname,'../public'),production,{recursive:true});await fs.cp(production,source,{recursive:true});
  await fs.writeFile(path.join(source,'index.html'),(await fs.readFile(path.join(source,'index.html'),'utf8')).replace('<!-- pipi:bundle -->','<!-- explicit source fixture -->'));
  const state=S.initial();S.apply(state,'role.save',{name:'样式检查'});const role=state.roles[0];
  S.message(state,role,'user','你好，检查消息样式');S.message(state,role,'assistant','两种入口保持一样。');S.apply(state,'message.pat',{roleId:role.id});
  const apps=[source,production].map((publicDir,index)=>createApp({dataDir:path.join(temp,'data-'+index),publicDir,host:'127.0.0.1',port:0,mediaTimers:false,initialState:()=>structuredClone(state)}));
  try{
    for(const app of apps)await app.listen();
    const engine=process.argv[2]||'chromium',browser=await (engine==='webkit'?webkit:chromium).launch(engine==='webkit'?{headless:true,executablePath:process.env.PIPI_WEBKIT}:{channel:'chrome',headless:true});
    try{
      const cacheReport=await cache(browser,apps[1],engine),visual=await parity(browser,apps,engine,output),computedFile='phase2-assets.'+engine+'.computed.json.gz';
      const computedBytes=gzipSync(Buffer.from(JSON.stringify(visual.computed)));
      await fs.writeFile(path.join(output,computedFile),computedBytes);
      await fs.writeFile(path.join(output,'phase2-assets.'+engine+'.json'),JSON.stringify({at:new Date().toISOString(),engine,browserVersion:browser.version(),visitor:{setupForm:true,skinRadioSwitchAndReturn:true},cache:cacheReport,scenes:visual.scenes,computed:{file:computedFile,sha256:hash(computedBytes),omittedPropertyPrefixes:['--','animation','transition'],reason:'Custom property source whitespace and disabled animation timing are excluded; every resolved visual property is compared.'}},null,2)+'\n');
    }finally{await browser.close();}
    console.log('Browser asset evidence:',output);
  }finally{for(const app of apps)await app.close();await fs.rm(temp,{recursive:true,force:true});}
})().catch(error=>{console.error(error);process.exitCode=1;});
