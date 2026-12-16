// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
const assert=require('node:assert/strict');
const fs=require('node:fs/promises'),os=require('node:os'),path=require('node:path');
const {chromium,webkit}=require(process.env.PIPI_PLAYWRIGHT_MODULE||'playwright');
const S=require('../lib/state.cjs'),A=require('../lib/engine/actions.cjs'),R=require('../lib/engine/registry.cjs');
const {createApp}=require('../server.cjs');
const activation=require('./fixtures/waterdrop-activation.cjs');
const shots=process.env.PIPI_CARD_SHOTS;
const statuses=['pending','received','returned','unknown'];
const senders=['assistant','user'],paymentTypes=['transfer','redpacket'];
const requiredFields=['payment-title','payment-note','footer','payment-footer-state','payment-terms'];
function fixture(){
  const state=S.initial();
  state.wallet.balanceCents=100000;
  for(const status of statuses){
    S.apply(state,'role.save',{name:'阿宁',momentsAutoEnabled:false});
    const role=state.roles.at(-1);
    for(const sender of senders)for(const type of paymentTypes){
      const tx=A.transfer(state,role.id,{amountCents:123,type},sender,R.values(state,'actions'));
      if(status==='unknown')state.wallet.transactions.pop();
      else tx.status=status;
    }
  }
  return state;
}

// Sample the actual painted gradient behind each label, including wallpaper.
// Keep the footer backgrounds in place while hiding only the text.
async function readLabels(page,cards){
  const labels=await cards.evaluateAll(nodes=>nodes.flatMap((card,cardIndex)=>{
    const type=card.classList.contains('payment-redpacket')?'redpacket':'transfer';
    return [...card.querySelectorAll('.payment-title,.payment-note,.payment-footer > span')].map(label=>{
      const style=getComputedStyle(label),range=document.createRange();
      range.selectNodeContents(label);
      const box=label.getBoundingClientRect();
      const lines=[...range.getClientRects()].filter(r=>r.width>0);
      let opacity=1;
      for(let node=label;node;node=node.parentElement)opacity*=Number(getComputedStyle(node).opacity);
      return {cardIndex,type,label:label.className||'footer',text:label.textContent,color:style.color,opacity,
        fits:label.scrollWidth<=label.clientWidth+1&&lines.every(r=>r.left>=box.left-1&&r.right<=box.right+1),
        rects:lines.map(({left,right,top,bottom})=>[left,right,top,bottom])};
    });
  }));
  const bytes=await page.screenshot({animations:'disabled',scale:'css',style:'.payment-card .payment-title,.payment-card .payment-note,.payment-card .payment-footer > span {visibility:hidden!important}'});
  return page.evaluate(async({png,labels})=>{
    const image=new Image();image.src='data:image/png;base64,'+png;await image.decode();
    const canvas=document.createElement('canvas');canvas.width=image.width;canvas.height=image.height;
    const context=canvas.getContext('2d');context.drawImage(image,0,0);
    const {data}=context.getImageData(0,0,image.width,image.height);
    function luminance(rgb){
      const [r,g,b]=rgb.map(v=>v/255).map(v=>v<=.04045?v/12.92:((v+.055)/1.055)**2.4);
      return .2126*r+.7152*g+.0722*b;
    }
    return labels.map(({color,opacity,rects,...info})=>{
      const [r,g,b,a=1]=color.match(/[\d.]+/g).map(Number);
      let contrast=Infinity;
      for(const [left,right,top,bottom]of rects){
        for(let y=Math.ceil(top+2);y<bottom-1;y+=3)for(let x=Math.ceil(left+1);x<right;x+=3){
          const offset=(y*image.width+x)*4,bg=[data[offset],data[offset+1],data[offset+2]];
          const fg=[r,g,b].map((v,i)=>v*a*opacity+bg[i]*(1-a*opacity));
          const l1=luminance(fg)+.05,l2=luminance(bg)+.05;
          contrast=Math.min(contrast,Math.max(l1,l2)/Math.min(l1,l2));
        }
      }
      return {...info,contrast};
    });
  },{png:bytes.toString('base64'),labels});
}

async function checkLargeText(page){
  // Stress the rendered titles only. This is not an OS font-scaling emulator.
  await page.locator('#view .payment-title').evaluateAll(titles=>{
    for(const title of titles){
      const font=parseFloat(getComputedStyle(title).fontSize);
      for(const scale of [1.3,2]){
        title.style.setProperty('font-size',font*scale+'px','important');
        const range=document.createRange();
        range.selectNodeContents(title);
        const box=title.getBoundingClientRect(),next=title.nextElementSibling.getBoundingClientRect();
        if(title.scrollWidth>title.clientWidth+1||title.scrollHeight>title.clientHeight+1||box.bottom>next.top+1||
           [...range.getClientRects()].some(rect=>rect.left<box.left-1||rect.right>box.right+1)){
          throw Error('Clipped payment title at '+scale+'x: '+title.textContent);
        }
      }
      title.style.removeProperty('font-size');
    }
  });
}

async function run(engine,browser,origin,roles){
  const page=await browser.newPage({isMobile:true,hasTouch:true,viewport:{width:390,height:844},deviceScaleFactor:2,serviceWorkers:'block',reducedMotion:'reduce'});
  const errors=[];
  page.on('pageerror',e=>errors.push(e.message));
  page.setDefaultTimeout(12000);
  await page.goto(origin);
  await page.locator('#dismiss-notice').click();
  await page.locator('[name=displayName]').fill('卡片测试');
  for(const name of ['password','confirmPassword'])await page.locator('[name='+name+']').fill('Local-card-test-2026');
  await page.locator('#auth-form [type=submit]').click();
  await page.locator('#view[data-route=chats]').waitFor();
  const api=page.context().request;
  const session=await (await api.get(origin+'/api/status')).json();
  const activationResponse=await api.post(origin+'/api/appearance/waterdrop',{headers:{Origin:origin,'X-CSRF-Token':session.csrfToken},data:{code:activation.code}});
  assert.equal(activationResponse.status(),200);
  await page.evaluate(settings=>PipiSkins.configure(settings),await activationResponse.json());
  const settle=()=>page.evaluate(()=>new Promise(done=>requestAnimationFrame(()=>requestAnimationFrame(()=>done()))));
  for(const skin of ['classic','waterdrop']){
    await page.evaluate(name=>PipiSkins.select(name),skin);
    for(const width of [320,390]){
      await page.setViewportSize({width,height:844});
      const minimum={};
      for(const [index,status]of statuses.entries()){
        await page.evaluate(id=>Pipi.showView('chat',id),roles[index].id);
        const cards=page.locator('#view .payment-card.payment-state-'+status);
        await cards.first().waitFor();await settle();
        assert.equal(await cards.count(),senders.length*paymentTypes.length);
        // Collect the rendered content independently of the contrast sampler.
        // A missing field on one card must not be masked by an extra field on another.
        const cardTexts=await cards.evaluateAll(nodes=>nodes.map(card=>
          [...card.querySelectorAll('.payment-copy > *, .payment-footer > *')].map(field=>field.textContent)));
        assert.equal(await page.locator('#view .payment-card').count(),cardTexts.length,'unexpected payment card state');
        const list=page.locator('#view .chat-messages');
        await list.evaluate(el=>{el.style.removeProperty('background');});
        if(shots&&status==='pending'){
          await fs.mkdir(shots,{recursive:true});
          await page.screenshot({path:path.join(shots,[engine,skin,width].join('-')+'.png')});
        }
        for(const wallpaper of ['default','black','white']){
          if(wallpaper!=='default')await list.evaluate((el,color)=>el.style.setProperty('background',color,'important'),wallpaper);
          const labels=await readLabels(page,cards);
          for(const [cardIndex,texts] of cardTexts.entries()){
            const sampled=labels.filter(item=>item.cardIndex===cardIndex);
            const context=[engine,skin,width,status,wallpaper,'card',cardIndex].join(' ');
            assert.deepEqual(sampled.map(item=>item.text),texts,context+' label coverage');
            for(const field of requiredFields){
              assert.ok(sampled.some(item=>item.label===field&&item.text.trim()),context+' missing '+field);
            }
          }
          for(const item of labels){
            const info=[engine,skin,width,status,wallpaper,item.type,item.label,item.text].join(' ');
            const key=item.type+' '+item.label;
            minimum[key]=Math.min(minimum[key]??Infinity,item.contrast);
            assert.ok(item.fits,info+' clipped');
            assert.ok(Number.isFinite(item.contrast)&&item.contrast>=4.5,info+' contrast '+item.contrast);
          }
        }
        if(status==='pending')await checkLargeText(page);
      }
      console.log(engine,skin,width,Object.fromEntries(Object.entries(minimum).map(([k,v])=>[k,v.toFixed(2)])));
    }
  }
  assert.deepEqual(errors,[]);
}

(async()=>{
  for(const engine of process.argv.length>2?process.argv.slice(2):['chromium','webkit']){
    const dataDir=await fs.mkdtemp(path.join(os.tmpdir(),'pipi-payment-colors-'));
    let app,browser;
    try{
      const state=fixture();
      activation.seedInstallation(dataDir);
      app=createApp({host:'127.0.0.1',port:0,dataDir,initialState:()=>state,mediaTimers:false,providerUrlAllowlist:[],waterdropPublicKey:activation.publicKey});
      const {port}=await app.listen();
      browser=engine==='webkit'?await webkit.launch():await chromium.launch({executablePath:process.env.PIPI_BROWSER_EXECUTABLE});
      await run(engine,browser,'http://127.0.0.1:'+port,state.roles);
    }finally{
      await browser?.close();await app?.close();
      assert.equal(path.dirname(dataDir),path.resolve(os.tmpdir()));
      assert.match(path.basename(dataDir),/^pipi-payment-colors-[a-zA-Z0-9]{6}$/);
      await fs.rm(dataDir,{recursive:true,maxRetries:3});
    }
  }
})().catch(error=>{console.error(error);process.exitCode=1;});
