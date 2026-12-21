// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
// Local evidence only. Never opens a production profile or writes into the app's data directory.
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
const execFile=require('node:util').promisify(require('node:child_process').execFile);
const assert=require('node:assert/strict');
const root=path.resolve(__dirname,'..');
const registryPath='docs/skin-coverage/UI_SKIN_COVERAGE_REGISTRY.json';
const planPath='tests/fixtures/ui-review-plan.json';
const read=file=>JSON.parse(fs.readFileSync(file,'utf8'));
const write=(file,x)=>fs.writeFileSync(file,JSON.stringify(x,null,2)+'\n');
const hash=data=>crypto.createHash('sha256').update(data).digest('hex');
const engines=['chromium','webkit'];
const special=['first-use-notice','auth','android-keepalive','/__android/settings','/life-preview.html'];
const categories='basic schedule interaction memory stickers photo wardrobe moments'.split(' ');
const overlays='me status moments scope invite linked-books memory-import market-mine market-detail market-empty providers search-empty model-row'.split(' ');
const order='list edited header-prompt header-resume browserBack-prompt browserBack-resume native-prompt native-resume gesture-prompt gesture-resume header-parent browserBack-leave browserBack-discard browserBack-parent native-leave native-discard native-parent gesture-leave gesture-discard gesture-parent edgeSwipe-leave edgeSwipe-discard edgeSwipe-parent clean-back child-dialog child-closed cancel-gesture cancel-via-history cancel-via-escape cancel-via-mask double-back switch-card keep-category discard-category list-discard long-list new-provider-discard root chat-discard chat-return chat-guide-completed'.split(' ');
const prompts=['unsaved','destructive','callback-error','retry'];
function inventory(){
  const catalog=read(registryPath);
  const files=['public','src/web'].flatMap(dir=>fs.readdirSync(dir,{recursive:true}).map(f=>dir+'/'+f.replaceAll('\\','/')))
    .filter(f=>/\.(?:css|html|js)$/.test(f)&&!f.includes('/vendor/')).sort();
  assert.deepEqual(files,catalog.sourceManifest.map(x=>x.file).sort(),'界面文件有增删，先更新控件清单');
  for(const {file,sha256} of catalog.sourceManifest)assert.equal(hash(fs.readFileSync(file,'utf8').replace(/\r\n/g,'\n')),sha256,'界面清单过期 '+file);
  const byFile={};
  for(const r of catalog.records)(byFile[r.file]??=[]).push([r.reviewKey,r.kind,r.api,r.states,r.routes]);
  const signatures={};
  for(const [f,rows] of Object.entries(byFile))signatures[f]=[rows.length,hash(JSON.stringify(rows.sort()))];
  const modules=require('../lib/engine/registry.cjs').modules.filter(x=>x.id!=='caption').map(x=>x.id).sort();
  const skins=['classic','waterdrop',...(files.includes('public/moon-shell.css')?['moon']:[])];
  const plan={skins,modules,routes:catalog.routes.map(x=>x.name).sort(),signatures};
  return {catalog,plan};
}
function fingerprint(){
  const dirs=['lib','public','src/web','tests','android/app/src/main/java'];
  const files=['server.cjs',registryPath,planPath,...dirs.flatMap(d=>fs.readdirSync(d,{recursive:true})
    .filter(f=>/\.(?:c?js|mjs|css|html|svg|webp|png|jpe?g|java|kt|json|woff2)$/.test(f)).map(f=>d+'/'+f.replaceAll('\\','/')))];
  return hash(JSON.stringify(files.sort().map(f=>[f,hash(fs.readFileSync(f))])));
}
function expected(plan){
  const rows=[];
  const pages=plan.routes.filter(x=>!special.includes(x)&&x!=='engine-module')
    .concat(plan.modules.map(x=>'engine-module-'+x),categories.map(x=>'role-config-'+x));
  for(const engine of engines)for(const skin of plan.skins)for(const width of [320,390,1280]){
    function add(dir,labels){
      for(const label of labels)rows.push({engine,skin,width,label,dir,key:[skin,width,label].join('-')});
    }
    if(width<500){add('pages',pages);add('dialogs',prompts)}
    if(plan.skins.includes('moon')) add('detail',width===320?[...overlays,'memory-file-error']:overlays);
  }
  return rows;
}
function validateCell(cell,d){
  const {key,engine,skin,width,label,dir}=cell;
  assert.deepEqual([d.skin,d.width,d.label],[skin,width,label],key+' 状态不符');
  assert.ok(Array.isArray(d.fields)&&d.fields.length,key+' 未采集控件');
  for(const k of ['bars','images','seams'])assert.deepEqual(d[k],[],key+' '+k);
  if(dir==='detail'&&label.startsWith('market-')){
    const detail=label==='market-detail';
    assert.equal(d.route,detail?'role-persona-detail':'role-personas',key+' 设定页面错误');
    const actions=d.fields.map(f=>f.attrs?.['data-rp-action']);
    assert.ok(!actions.includes('builtin-import')&&!actions.includes('builtin-view'),key);
    const required=detail?['write','make-friend']:label==='market-empty'?['market-refresh','tab-mine']:['detail','bind','tab-market'];
    for(const action of required)assert.ok(actions.includes(action),key+' 缺少 '+action);
  }
  if(dir==='pages'){
    const route=label.replace(/^(role-config|engine-module)-.+$/,'$1');
    assert.equal(d.route,route,key+' 显示错误页面');
    assert.deepEqual(d.issues,[],key);
    if(label==='chat')assert.equal(d.fields.filter(x=>x.id.includes('.message-bubble')).length,11,key+' 聊天记录尚未就绪');
    if(label==='about'){
      assert.deepEqual(d.about,{source:true,footer:true,inlineCredits:false,download:'pipi-phone-licenses.txt',notices:39},key+' 许可下载或入口未验收');
      assert.ok(d.fields.some(x=>x.tag==='a'&&x.label?.startsWith('源代码')&&x.hit),key+' 源代码不可见');
      assert.ok(d.fields.some(x=>x.tag==='a'&&x.label==='下载随包许可'&&x.hit),key+' 随包许可不可见');
      assert.ok(!d.fields.some(x=>x.tag==='select'),key+' 仍有旧许可下拉框');
    }
    if(label.startsWith('role-config-')){
      const actual=label.slice('role-config-'.length);
      assert.deepEqual(d.selected,[actual],key+' 标签未切换');
      assert.deepEqual(d.panels,[actual],key+' 内容未切换');
    }
    if(label.startsWith('engine-module-')){
      const moduleId=label.slice('engine-module-'.length);
      const definition=require('../lib/engine/registry.cjs').modules.find(m=>m.id===moduleId);
      assert.ok(definition,key+' 模块未登记');
      const editable=definition.settings.length>0;
      assert.deepEqual(d.moduleId,[moduleId,editable?moduleId:null],key+' 地址或表单与模块不一致');
      assert.equal(d.moduleForms,editable?1:0,key+' 表单数量错误');
      assert.equal(d.moduleSaves,editable?1:0,key+' 保存按钮数量错误');
      assert.equal(d.moduleFields,editable,key+' 实际字段与模块不一致');
    }
  }
  for(const f of d.fields){
    assert.ok(Array.isArray(f.reasons)&&f.w>0&&f.h>0,key+' 无尺寸记录');
    assert.ok(!f.reasons.some(x=>['name','outside','clip'].includes(x)),key+' '+f.id);
  }
  if(dir==='dialogs'){
    assert.equal(d.key,key);assert.equal(d.engine,engine);assert.deepEqual(d.reasons,[]);
    if(label!=='callback-error')assert.equal(d.height,0,key+' 空错误区占位');
    else assert.ok(d.content&&d.height>0,key+' 未展示错误消息');
    if(skin!=='classic')assert.ok(Number.isInteger(d.whiteRun)&&d.whiteRun<3,key+' 白条');
    const expected=label==='unsaved'?['有未保存的修改','继续编辑','放弃并离开']:label==='retry'?['重新发送？','取消','重新发送']:['删除服务商？','取消','删除'];
    assert.deepEqual([d.title,...d.buttons.map(b=>b[0])],expected,key+' 弹窗身份不符');
    assert.equal(d.route,label==='retry'?'chats':'providers');
    assert.equal(d.settings,label!=='retry');
    assert.ok(d.buttons.length===2&&d.buttons.every(b=>b[3]&&b[1]>=40&&b[2]>=40),key+' 操作按钮');
  }
}
function validateNav(report,engine){
  assert.equal(report.engine,engine);assert.equal(report.passed,true);
  assert.deepEqual(report.errors,[]);assert.deepEqual(report.writes,[]);
  assert.deepEqual(report.steps.map(s=>s.step),order.filter(n=>engine==='chromium'||!n.startsWith('edgeSwipe-')),'返回步骤缺失或顺序改变');
  const steps=new Map(report.steps.map(s=>[s.step,s.actual]));
  for(const {step,expected,actual} of report.steps){
    assert.equal(actual.route,actual.history,step+' 浏览记录不同步');
    for(const [k,v] of Object.entries(expected))assert.deepEqual(actual[k],v,step+' '+k);
    const parent=step.endsWith('-parent')||step==='list-discard'||step==='root';
    const chat=step==='chat-return'||step==='chat-guide-completed';
    assert.equal(actual.route,parent?'discover':chat?'chat':'providers',step+' 返回跳级');
    assert.deepEqual(actual.stack,parent?[]:chat?['chats']:step==='chat-discard'?['chats','chat']:['discover'],step+' 返回栈错误');
    if(parent||chat)assert.equal(actual.depth,0,step+' 弹窗未关闭');
  }
  for(const mode of ['header','browserBack','native','gesture',...(engine==='chromium'?['edgeSwipe']:[])]){
    // The header leaves the repository directly. Back gestures first close the card.
    if(mode!=='header'){
      const discard=steps.get(mode+'-discard');
      assert.ok(discard.expanded===''&&discard.depth===0&&!discard.dirty,mode+' 放弃后卡片未收起');
    }
    if(mode!=='edgeSwipe'){
      const prompt=steps.get(mode+'-prompt');
      assert.ok(prompt?.route==='providers'&&prompt.depth===1&&prompt.dirty&&prompt.prompt==='有未保存的修改',mode+' 未出现正确弹窗');
      const keep=steps.get(mode+'-resume');
      assert.ok(keep?.expanded==='ds'&&keep.dirty,mode+' 草稿丢失');
    }
  }
  const discarded=steps.get('chat-discard');
  assert.ok(discarded.expanded===''&&discarded.depth===0&&!discarded.dirty,'聊天入口放弃后仍有草稿');
}
function png(file,signals,known){
  const buf=fs.readFileSync(file);
  assert.ok(buf.length>1000&&buf.readUInt32BE(0)===0x89504e47&&buf.readUInt32BE(12)===0x49484452&&buf.toString('ascii',buf.length-8,buf.length-4)==='IEND',file+' 截图不完整');
  const sha=hash(buf);
  if(known)assert.equal(sha,known[file],file+' 截图变动');
  signals[file]=sha;
  return buf.readUInt32BE(16);
}
function check(out,manifest,inv,previous){
  const {catalog,plan}=inv;
  assert.equal(manifest.source,fingerprint(),'运行中源码变化，请重新验收');
  const cells=expected(plan),issues=[],seen={},rows=[];
  function evidence(file){
    const data=fs.readFileSync(file);
    const key=path.relative(out,file).replaceAll('\\','/');
    seen[key]=hash(data);
    if(previous)assert.equal(seen[key],previous.hashes[key],key+' 记录变动');
    return JSON.parse(data);
  }
  let controls=0,steps=0;
  const sites=catalog.records.filter(r=>r.kind==='surface-call'&&r.api==='confirmDialog').map(r=>r.id);
  assert.ok(sites.length);
  for(const engine of engines){
    const dir=path.join(out,engine);
    const dialogs=evidence(path.join(dir,'dialogs/report.json'));
    assert.equal(dialogs.engine,engine);assert.deepEqual(dialogs.errors,[]);
    assert.deepEqual(dialogs.templateSites,sites);
    assert.deepEqual(dialogs.rows.map(x=>x.key).sort(),cells.filter(x=>x.engine===engine&&x.dir==='dialogs').map(x=>x.key).sort());
    const nav=evidence(path.join(out,'nav',engine,'result.json'));
    validateNav(nav,engine);steps+=nav.steps.length;
    for(const skin of plan.skins)for(const w of [320,1280])png(path.join(dir,'models','04-'+skin+'-'+w+'.png'),seen,previous?.hashes);
  }
  for(const cell of cells){
    const {engine,dir,key}=cell,rel=[engine,dir,key].join('/'),file=path.join(out,rel);
    const o=evidence(file+'.json');validateCell(cell,o);
    const w=png(file+'.png',seen,previous?.hashes);
    if(dir!=='detail'||cell.width<500)assert.equal(w,cell.width,rel+' 宽度错误');
    controls+=o.fields.length;
    const candidates=[...o.fields.filter(x=>x.reasons.length).map(x=>x.id+' '+x.reasons.join(',')),...o.xs.map(x=>x+' width')];
    if(o.skin!=='classic')candidates.push(...o.paint.map(x=>x+' background'));
    if(candidates.length)issues.push({rel,candidates});
    rows.push({rel,n:o.fields.length,flags:candidates.length});
  }
  assert.equal(new Set(rows.map(x=>x.rel)).size,cells.length);
  const gaps=catalog.records.filter(r=>r.kind==='surface-call').map(({file,line,reviewKey,api,title,states})=>
    ({file,line,reviewKey,api,title,states,evidence:api==='confirmDialog'?'共享模板已渲染，调用点需另验':'已登记，不能凭静态扫描判定已点过'}));
  write(path.join(out,'overlay-inventory.json'),gaps);
  const result={source:manifest.source,cells:cells.length,controls,steps,templateSites:sites.length,issues,hashes:seen};
  write(path.join(out,'checked.json'),result);
  fs.writeFileSync(path.join(out,'index.html'),'<!doctype html><html lang="zh-CN"><meta charset="utf-8"><title>小手机验收记录</title><style>body{font:16px/1.65 system-ui;margin:3% auto;width:92%;max-width:860px;color:#223630}a{color:#17675a}td,th{padding:5px 10px;text-align:left;border-bottom:1px solid #eee}table{width:100%}tr.mark{background:#fff6e3}</style><h1>小手机界面验收记录</h1><p>'+rows.length+' 个页面及状态组合 · '+controls+' 次控件观测 · '+steps+' 个导航步骤。黄色行含需要人工判断的尺寸、触点或颜色提示。点击页面名看截图，点击控件数量看明细。</p><p>只代表本轮自动检查范围。静态登记、模拟环境和共享模板不能替代逐项点击与真机验收。<a href="overlay-inventory.json">弹层登记</a> · <a href="checked.json">核验详情</a></p><table><tr><th>引擎 / 分组 / 状态</th><th>控件</th><th>提示</th></tr>'+rows.map(x=>'<tr class="'+(x.flags?'mark':'')+'"><td><a href="'+x.rel+'.png">'+x.rel+'</a></td><td><a href="'+x.rel+'.json">'+x.n+'</a></td><td>'+x.flags+'</td></tr>').join('')+'</table></html>');
  console.log('自动检查通过',cells.length,'状态组合',controls,'次控件观测',steps,'返回步骤',issues.length,'组需核对的提示');
  return result;
}

function jobs(plan){
  return engines.flatMap(engine=>['dialog-states','page-draft-leave','model-discovery',...(plan.skins.includes('moon')?['skin-surfaces']:[]),'ui-page-audit'].map(script=>({engine,script})));
}
function compare(actual,expected){
  assert.deepEqual(actual,expected,'源码入口有变化。逐项核对后更新 tests/fixtures/ui-review-plan.json，禁止盲目更新');
}
async function main(){
  const action=process.argv[2],target=process.argv[3];
  assert.ok(['--plan','--run','--check'].includes(action)&&target,'node tests/acceptance-gate.cjs --plan|--run|--check 输出目录');
  const out=path.resolve(target);
  process.chdir(root);
  const inv=inventory();
  if(action==='--plan'){
    fs.mkdirSync(out,{recursive:true});
    write(path.join(out,'candidate.json'),inv.plan);
    return;
  }
  compare(inv.plan,read(planPath));
  const file=path.join(out,'run.json'),list=jobs(inv.plan);
  if(action==='--run'){
    assert.ok(!fs.existsSync(out)||fs.readdirSync(out).length===0,'每轮使用新的空目录，避免混入旧截图');
    fs.mkdirSync(out,{recursive:true});
    const manifest={source:fingerprint(),started:new Date().toISOString(),passed:[]};
    write(file,manifest);
    await Promise.all(engines.map(async engine=>{
    for(const {script} of list.filter(j=>j.engine===engine)){
      const name=engine+'-'+script,base=path.join(out,engine);
      const env={...process.env,PIPI_TEST_ENGINE:engine,PIPI_NAV_OUT:path.join(out,'nav'),
        PIPI_PROVE_AUDIT:'0',PIPI_DISCOVERY_SCREENSHOTS:path.join(base,'models'),
        PIPI_SKIN_AUDIT_OUT:script==='ui-page-audit'?path.join(base,'pages'):script==='skin-surfaces'?base:out};
      const args=['tests/'+script+'-browser.cjs',...(script==='page-draft-leave'?[engine]:[])];
      const task=await execFile(process.execPath,args,{env,encoding:'utf8',timeout:480000,windowsHide:true}).catch(error=>error);
      fs.writeFileSync(path.join(out,name+'.log'),(task.stdout||'')+(task.stderr||'')+(task instanceof Error?task.message:''));
      console.log(name,task instanceof Error?'FAIL':'OK');
      if(task instanceof Error)continue;
      manifest.passed.push(name);write(file,manifest);
    }
    }));
    manifest.finished=new Date().toISOString();write(file,manifest);
  }
  const manifest=read(file);
  assert.ok(manifest.finished);
  assert.deepEqual(manifest.passed.sort(),list.map(x=>x.engine+'-'+x.script).sort(),'未跑齐或有失败，检查各日志');
  const previous=action==='--check'?read(path.join(out,'checked.json')):null;
  check(out,manifest,inv,previous);
}
module.exports={inventory,order,expected,validateCell,validateNav,compare,jobs};
if(require.main===module)main().catch(e=>{console.error(e);process.exitCode=1});
