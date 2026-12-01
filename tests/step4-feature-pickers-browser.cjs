// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
const assert=require('node:assert/strict'),fs=require('node:fs/promises'),path=require('node:path'),os=require('node:os');
const {chromium,webkit}=require(process.env.PIPI_PLAYWRIGHT_MODULE||'playwright');
const {createApp}=require('../server.cjs'),S=require('../lib/state.cjs'),activation=require('./fixtures/waterdrop-activation.cjs');
const pad=value=>String(value).padStart(2,'0'),month=date=>date.getFullYear()+'-'+pad(date.getMonth()+1);
async function main(){
  const output=path.resolve(process.env.PIPI_STEP4_PICKERS_OUTPUT||path.join(__dirname,'../test-results/step4-feature-pickers'));
  await fs.mkdir(output,{recursive:true});const dataDir=await fs.mkdtemp(path.join(os.tmpdir(),'pipi-step4-feature-pickers-'));activation.seedInstallation(dataDir);
  const now=new Date(),currentMonth=month(now),previousMonth=month(new Date(now.getFullYear(),now.getMonth()-1,1)),day=currentMonth+'-14',otherDay=currentMonth+'-15';
  const initial=S.initial();S.apply(initial,'role.save',{name:'筛选好友甲'});S.apply(initial,'role.save',{name:'筛选好友乙'});
  const roleId=initial.roles[0].id;initial.settings.timezone='UTC';initial.settings.modules.outreach={quietHoursEnabled:false};initial.roles.forEach(role=>role.momentsAutoEnabled=false);
  initial.ledger=[{id:'expense-current',date:day,type:'expense',category:'餐饮',merchant:'当前月餐饮',amountCents:1234,note:''},{id:'income-current',date:day,type:'income',category:'工资',merchant:'当前月收入',amountCents:5000,note:''},{id:'expense-previous',date:previousMonth+'-14',type:'expense',category:'交通',merchant:'上个月交通',amountCents:987,note:''}];
  S.message(initial,initial.roles[0],'assistant','精确日期命中');initial.messages[0].createdAt=Date.parse(day+'T08:00:00Z');
  S.message(initial,initial.roles[0],'assistant','相邻日期排除');initial.messages[1].createdAt=Date.parse(otherDay+'T08:00:00Z');
  const app=createApp({dataDir,host:'127.0.0.1',port:0,initialState:()=>initial,mediaTimers:false,providerUrlAllowlist:[],waterdropPublicKey:activation.publicKey});
  let browser;const results=[];
  try{
    await app.listen();const origin='http://127.0.0.1:'+app.server.address().port;browser=process.argv.includes('--webkit')?await webkit.launch():await chromium.launch({channel:'chrome'});
    for(const width of [390,1280])for(const skin of ['classic','waterdrop']){
      const context=await browser.newContext({viewport:{width,height:900},serviceWorkers:'block',reducedMotion:'reduce'}),page=await context.newPage(),errors=[];page.setDefaultTimeout(10000);page.on('pageerror',error=>errors.push(error.message));
      const trigger=selector=>page.locator(selector).locator('..').locator('.pipi-picker-trigger');
      const choose=async(selector,label)=>{
        const changing=await page.locator(selector).evaluate((input,label)=>{const option=JSON.parse(input.dataset.pickerOptions).find(([,title])=>title.includes(label));if(String(option[0])===input.value)return false;window.pickerChangeCompleted=new Promise(resolve=>input.addEventListener('change',()=>resolve(),{once:true}));return true;},label);
        await trigger(selector).click();await page.locator('.pipi-picker-option').filter({hasText:label}).click();await page.locator('.pipi-picker-sheet').waitFor({state:'detached'});
        if(changing)await page.evaluate(()=>window.pickerChangeCompleted);
      };
      await page.goto(origin);if(await page.locator('#dismiss-notice').count())await page.locator('#dismiss-notice').click();
      if(await page.locator('[name=displayName]').count()){await page.locator('[name=displayName]').fill('选择器验收');await page.locator('[name=confirmPassword]').fill('Step4-Isolated-Pickers-Only');}
      await page.locator('[name=password]').fill('Step4-Isolated-Pickers-Only');await page.locator('#auth-form [type=submit]').click();await page.locator('#view[data-route=chats]').waitFor();
      const status=await(await context.request.get(origin+'/api/status')).json();await context.request.post(origin+'/api/appearance/waterdrop',{headers:{Origin:origin,'X-CSRF-Token':status.csrfToken},data:{code:activation.code}});
      await page.evaluate(skin=>{PipiSkins.configure({waterdropActivated:true});PipiSkins.select(skin);Pipi.showView('ledger');},skin);await page.locator('#ledger-flow').waitFor({state:'attached'});
      assert.equal(await page.locator('[data-ledger]').count(),2+results.length);await choose('#ledger-flow','收入');assert.equal(await page.locator('[data-ledger]').count(),1+results.length);assert.match(await page.locator('.ledger-entries').textContent(),/当前月收入/);
      await choose('#ledger-flow','全部收支');await choose('#ledger-category','餐饮');assert.equal(await page.locator('[data-ledger]').count(),1);assert.match(await page.locator('.ledger-entries').textContent(),/当前月餐饮/);await choose('#ledger-category','全部分类');
      await trigger('#ledger-month').click();if(previousMonth.slice(0,4)!==currentMonth.slice(0,4))await page.locator('[data-picker-prev]').click();await page.locator('[data-picker-value="'+previousMonth+'"]').click();await page.locator('.pipi-picker-sheet').waitFor({state:'detached'});await page.waitForFunction(()=>document.querySelector('.ledger-entries').textContent.includes('上个月交通'));assert.equal(await page.locator('[data-ledger]').count(),1);assert.match(await page.locator('.ledger-entries').textContent(),/上个月交通/);
      await page.screenshot({path:path.join(output,skin+'-'+width+'-ledger.png')});
      await page.locator('#ledger-add').click();const form=page.locator('.page-editor .modal-form');await form.locator('[name=amount]').fill('3.21');await form.locator('[name=merchant]').fill('选择器保存-'+width+'-'+skin);
      await choose('[name=type]','收入');assert.equal(await form.locator('[name=amount]').inputValue(),'3.21');await choose('[name=category]','工资');
      await trigger('[name=date]').click();await page.locator('[data-picker-value="'+day+'"]').click();await page.locator('.pipi-picker-sheet').waitFor({state:'detached'});
      assert.equal(await form.locator('[name=date]').inputValue(),day);await form.locator('.modal-submit').click();await page.locator('.page-editor').waitFor({state:'detached'});
      const saved=await page.evaluate(name=>Pipi.getState().ledger.find(item=>item.merchant===name),'选择器保存-'+width+'-'+skin);assert.equal(saved.date,day);assert.equal(saved.type,'income');assert.equal(saved.category,'工资');assert.equal(saved.amountCents,321);
      await page.evaluate(()=>{Pipi.showView('discover');Pipi.showView('moments');});await page.locator('[data-action=moments-settings]').click();await choose('#moment-role-filter','筛选好友甲的可见动态');await page.locator('#moment-role-filter').waitFor({state:'detached'});
      await page.locator('[data-action=moments-settings]').click();assert.equal(await page.locator('#moment-role-filter').inputValue(),roleId);await choose('#moment-role-filter','我的朋友圈');await page.locator('#moment-role-filter').waitFor({state:'detached'});
      await page.evaluate(roleId=>Pipi.showView('chat-search',roleId),roleId);await trigger('#chat-search-date').click();await page.locator('[data-picker-value="'+day+'"]').click();await page.locator('.pipi-picker-sheet').waitFor({state:'detached'});
      await page.waitForFunction(()=>document.querySelector('[data-history-results]').textContent.includes('精确日期命中'));assert.doesNotMatch(await page.locator('[data-history-results]').textContent(),/相邻日期排除/);assert.equal(await page.locator('#chat-search-date').inputValue(),day);await page.screenshot({path:path.join(output,skin+'-'+width+'-chat-date.png')});
      await page.route('**/api/engine/voices',route=>route.fulfill({status:200,contentType:'application/json',body:JSON.stringify({voices:[{voice_id:'voice-first',name:'测试音色甲'},{voice_id:'voice-second',name:'测试音色乙'}]})}));
      // The current Life workbench overrides role-config. Exercise its retained
      // compatibility voice editor through a local test route using the same action.
      await page.evaluate(roleId=>{const state=Pipi.getState();Pipi.setState({...state,roles:state.roles.map(role=>role.id===roleId?{...role,voiceMode:'on'}:role),voiceAvailability:{enabled:true,modelReady:true}});Pipi.registerRoute('picker-voice-test',()=>'<button type="button" data-action="edit-role-voice">打开兼容音色编辑器</button>');Pipi.showView('picker-voice-test',roleId);},roleId);await page.locator('[data-action=edit-role-voice]').click();await page.locator('#role-voice-refresh').click();await page.waitForFunction(()=>document.querySelector('#role-voice-picker').dataset.pickerOptions.includes('voice-second'));
      await choose('#role-voice-picker','测试音色乙');assert.equal(await page.locator('[name=voiceId]').inputValue(),'voice-second');await page.locator('.page-editor .modal-submit').click();await page.locator('.page-editor').waitFor({state:'detached'});
      assert.equal(await page.evaluate(roleId=>Pipi.getState().roles.find(role=>role.id===roleId).voiceId,roleId),'voice-second');assert.deepEqual(errors,[]);results.push({width,skin,ledgerFilter:true,parentDraft:true,exactDate:true,voiceOptions:true,errors});await context.close();
    }
    await fs.writeFile(path.join(output,'results.json'),JSON.stringify(results,null,2));console.log(JSON.stringify({passed:results.length,output}));
  }finally{await browser?.close();await app.close();await fs.rm(dataDir,{recursive:true,force:true});}
}
main().catch(error=>{console.error(error);process.exitCode=1;});
