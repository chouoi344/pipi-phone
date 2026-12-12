// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
(()=>{
const b=window.SKIN_BOOK,$=s=>document.querySelector(s),q=$('#search'),body=$('#main'),dialog=$('#info');
const escape=x=>String(x??'').replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;').replaceAll("'",'&#39;');
const labels=['组件实样','图标与素材','样式变量','页面与源码','新皮肤'];
const highlights=['底部导航','通讯录入口卡片','新建与编辑笔记','聊天输入栏','红包消息卡片','确认对话框'];
const priority=x=>highlights.includes(x.name)?highlights.indexOf(x.name):highlights.length;
const data=[[...b.components].sort((a,z)=>priority(a)-priority(z)),b.icons,b.tokens];
const kinds=['所有组件',...new Set(b.components.map(x=>x.group))];
const types=['全部图标','应用图标','水滴合图','资源文件'];
const groups=['全部页面','安卓原生','模板与调用','隐藏状态'];
const tokenNames={accent:'主题色',radius:'圆角',shadow:'阴影',bg:'背景',ink:'文字',wd:'水滴',glass:'玻璃',switch:'开关',border:'边框',danger:'警告',font:'字体',ease:'动效',search:'搜索',primary:'主按钮',header:'标题栏',secondary:'次要控件',checkmark:'勾选'};
const titleOf=t=>tokenNames[t.name.slice(2).split('-')[0]]||'其他';
const tags=['全部变量',...new Set(b.tokens.map(titleOf))],byRoute=new Map(b.pages.map(p=>[p.name,p.label]));
const entries=b.pages.map(p=>({...p,kind:'页面与入口',title:p.label,body:p.entryPath+' · '+p.name+' · '+p.renderer}));
const android=b.native.map(n=>({...n,kind:'安卓原生',title:n.name,body:'原生 Android · 不能只改网页样式'}));
const hidden=b.hidden.map(([name,r,states,where])=>({kind:'隐藏状态',title:name,where,routes:[r],body:states.join(' · ')}));
const dirs=[entries,android,b.records,hidden];
const loc=(a)=>{const file=a.replace(/:\d+$/,''),line=a.slice(file.length+1);return '<a href="../../'+escape(file)+(line?'#L'+line:'')+'" target="_blank" rel="noopener">'+escape(a)+'</a>'};
const refs=arr=>'<div class="refs">'+[...new Set(arr.filter(Boolean))].map(loc).join('')+'</div>';
let mode=0,sub=0,skin='waterdrop',limit=48,items=[],route='';
const styleName=s=>s==='moon'?'月白':s==='waterdrop'?'水滴':'经典';
const button=(op,i,label,active)=>'<button data-'+op+'="'+i+'" aria-pressed="'+(active===i)+'" class="'+(active===i?'on':'')+'">'+escape(label)+'</button>';
const switches=(list,key,selected)=>list.map((name,i)=>button(key,i,name,selected)).join('');
const img=(x,s)=>'samples/'+x.scene+'-'+s+'.jpg';
function strip(x,s,full=false){
 const [,y,,h]=x.rects[s],target=x.name==='通讯录入口卡片'&&!full?2*h:h;
 const height=full?Math.min(390,h+22):Math.min(166,Math.max(60,target+16));
 const top=Math.min(844-height,Math.max(0,y-(target>height?8:(height-target)/2)));
 const crop='<span class="crop" style="aspect-ratio:390/'+height+'"><img loading="lazy" alt="'+escape(styleName(s)+' · '+x.name)+'" style="top:-'+(100*top/height)+'%" src="'+img(x,s)+'"></span>';
 return full?crop:'<span class="stage">'+crop+'</span>';
}
function mark(x,large=false){
 const dark=x.svg?.includes('#fff')||x.file?.includes('back-filled');
 const current=x.pos?'<span class="sheeticon" style="background-position:'+escape(x.pos)+'"></span>':'<img alt="" src="'+(x.svg?'data:image/svg+xml;charset=UTF-8,'+encodeURIComponent(x.svg.replaceAll('currentColor','#21433e')):'../../'+escape(x.file))+'">';
 return '<span class="ico '+(large?'large ':'')+(dark?'dark':'')+'">'+current+'</span>';
}
function swatch(x,s){
 const v=x.values.find(v=>v.scope===s)||x.values.find(v=>v.scope==='classic');
 if(!v)return '<div class="sample"><small>'+styleName(s)+'</small>—</div>';
 const value=v.value, prop=x.name.includes('radius')?'border-radius':x.name.includes('shadow')?'box-shadow':'background';
 const visual=!value.includes('url(')&&!/[;"<>]/.test(value)&&CSS.supports(prop,value)&&!value.includes('var(');
 return '<div class="sample"><small>'+styleName(s)+(s!==v.scope?' · 继承':'')+'</small>'+(visual?'<div class="palette" style="'+prop+':'+escape(value)+'"></div>':'')+'<code>'+escape(value.startsWith('url("data:')?'内嵌图片':value)+'</code></div>';
}
function tile(x,i){
 const start='<button data-open="'+i+'" class="tile">';
 if(mode===0)return start+'<h3>'+x.name+'</h3>'+strip(x,skin)+'<div class="meta"><span>'+x.header+'</span><code>'+escape(x.keys[0])+'</code></div></button>';
 if(mode===1)return start+mark(x)+'<b>'+escape(x.name)+'</b><code>'+escape(x.key)+'</code></button>';
 if(mode===2)return start+'<h3>'+escape(x.name)+'</h3><div class="pair">'+swatch(x,'classic')+swatch(x,'waterdrop')+swatch(x,'moon')+'</div><div class="meta">'+titleOf(x)+' · '+x.uses.length+' 个引用位置</div></button>';
 return '<button class="item" data-open="'+i+'"><b>'+escape(x.title)+'</b><span class="hint">'+escape(x.body||x.fn)+'</span><code>'+escape(x.where)+'</code></button>';
}
function render(){
 const words=q.value.trim().toLowerCase().split(/\s+/).filter(Boolean);
 $('#release').textContent='v'+b.project+'  /  本地参考';
 $('#summary').textContent=b.components.length+' 个组件对照 · '+b.icons.filter(x=>x.kind==='应用图标').length+' 个应用图标 · '+b.tokens.length+' 个样式变量 · '+b.pages.length+' 个页面和入口';
 $('#tabs').innerHTML=switches(labels,'mode',mode);
 $('#find').hidden=mode===4;
 $('#start').hidden=mode===4;
 if(mode===4){$('#controls').innerHTML='';return studio()}
 const choices=[kinds,types,tags,groups][mode];
 const selected=choices[sub];
 items=(mode===3?dirs[sub]:data[mode]).filter(x=>{
   if(mode<3&&sub&&(mode===0?x.group:mode===1?x.kind:titleOf(x))!==selected)return false;
   if(mode===3&&sub===2&&route&&!x.routes.includes(route))return false;
   if(!words.length)return true;
   const str=[x.name,x.title,x.kind,x.key,x.group,x.header,x.note,x.route,x.keys,x.where,x.file,x.selector,x.pos,x.fn,x.body,x.id,x.routes?.map(r=>byRoute.get(r)||r),x.js,
     mode===0?x.css.map(z=>z.where+' '+z.selector):'',mode===2?titleOf(x)+x.values.map(v=>v.value+' '+v.where):''].join(' ').toLowerCase();
   return words.every(q=>str.includes(q));
 });
 if(q.value.trim())items.sort((a,b)=>Number((b.title||b.name)===q.value.trim())-Number((a.title||a.name)===q.value.trim()));
 const field=mode===0?'<select aria-label="查看皮肤" id="sampleSkin">'+['waterdrop','classic','moon'].map(s=>'<option value="'+s+'" '+(s===skin?'selected':'')+'>'+styleName(s)+'实样</option>').join('')+'</select>':
   mode===3&&sub===2?'<select id="scope" aria-label="按页面筛选"><option value="">所有候选页面</option>'+entries.map(e=>'<option '+(e.name===route?'selected':'')+' value="'+escape(e.name)+'">'+escape(e.label)+'</option>').join('')+'</select>':'';
 $('#controls').innerHTML='<div class="chips">'+switches(choices,'sub',sub)+'</div><div class="chips"><span class="hint" role="status">'+items.length+' 项</span>'+field+'</div>';
 const hint=mode===1?'应用图标按最终调用名展示。水滴合图按位置展开，资源文件可能被多个图标复用。':mode===3&&sub===2?'按源码调用关系列出候选页面。动态元素和共用函数可能匹配多个页面。':'';
 body.innerHTML=(hint?'<p class="hint">'+hint+'</p>':'')+(items.length?'<div id="results" class="'+(mode===3?'list':'grid')+(mode===1?' icons':'')+'">'+items.slice(0,limit).map(tile).join('')+'</div>'+(items.length>limit?'<button class="smallbtn more" id="more">再看 '+Math.min(48,items.length-limit)+' 项</button>':''):'<div class="empty panel"><p>当前分类没有匹配项。</p><button data-sub="0" id="reset">清除筛选</button> <button data-lookup="1">在源码中查找</button></div>');
}
function block(code){return '<pre>'+escape(code)+'</pre><button class="smallbtn" data-copy>复制</button>'}
const findLinks=term=>'<button data-lookup="1" data-term="'+escape(term)+'" class="smallbtn">检索相关源码</button>';
const ruleList=rules=>rules.map(r=>'<div class="hint">'+loc(r.where)+'　'+r.skin+(r.at?' · '+escape(r.at):'')+'<pre>'+escape(r.selector)+'\n'+escape(r.props)+'</pre></div>').join('');
function open(x){
 let heading=x.name||x.title,kind=x.kind||x.group||'样式变量',inner='';
 if(mode===0){
  inner='<p>'+escape(x.note)+'</p><div class="pair">'+['classic','waterdrop','moon'].map(s=>{
    const [left,top,w,h]=x.rects[s];return '<figure><figcaption>'+styleName(s)+' · '+w+' × '+h+' px</figcaption><a target="_blank" href="'+img(x,s)+'">'+strip(x,s,true)+'</a><small>距左 '+left+'，距上 '+top+'</small></figure>';
  }).join('')+'</div><p class="hint">390 × 844 视口，取主选择器的首个可见实例。点图查看整页。尺寸按控件外框测量。</p><h3>定位组件 · '+x.header+'</h3>'+block(x.keys.join('\n'))+refs(x.js)+findLinks(x.keys[0])+'<h3>关联样式</h3><p class="hint">按网页加载顺序列出匹配到的样式，父级、优先级和媒体条件仍会影响实际结果。</p>'+refs(x.css.map(a=>a.where.split(':')[0]))+'<details><summary>查看 '+x.css.length+' 条相关规则和行号</summary>'+ruleList(x.css)+'</details>';
 }else if(mode===1){
  inner=mark(x,true)+'<h3>'+escape(x.key)+'</h3>';
  if(x.pos)inner+='<p>每格 24 × 24，整张图 8 列 5 行。保持原占位和点击区域。</p>'+block(x.selector+' {\n  --wd-symbol-pos: '+x.pos+';\n}');
  else if(x.kind==='应用图标')inner+=block('Pipi.icons.'+x.key)+(x.svg?'<details><summary>查看内嵌 SVG</summary>'+block(x.svg)+'</details>':'');
  else inner+=block(x.file);
  inner+='<h3>定义与资源</h3>'+refs([x.where,x.file])+(x.refs?.length?'<h3>直接引用</h3>'+refs(x.refs):'')+'<p class="hint">这里列出可静态识别的引用。动态调用还要结合页面检查，外部图标沿用原署名。</p>'+findLinks(x.key);
 }else if(mode===2){
  inner='<div class="pair">'+swatch(x,'classic')+swatch(x,'waterdrop')+swatch(x,'moon')+'</div><h3>使用变量</h3>'+block('var('+x.name+')')+'<h3>实际定义</h3>'+x.values.map(v=>loc(v.where)+block((v.at?v.at+'\n':'')+v.selector+' {\n  '+x.name+': '+v.value+';\n}')).join('')+'<h3>引用位置</h3>'+refs(x.uses);
 }else{
  heading=x.title;
  inner=refs([x.where])+block(x.body||x.fn||x.title);
  if(x.routes)inner+='<p>候选页面　'+escape(x.routes.map(r=>byRoute.get(r)||r).join('、')||'共用或动态生成')+'</p>';
  if(x.kind==='页面与入口'){
   const cards=b.components.filter(c=>c.route===x.name);
   inner+='<button data-route="'+escape(x.name)+'" class="smallbtn">查看这一页的模板与调用</button>'+(cards.length?'<h3>对应实样</h3><div class="chips">'+cards.map(c=>'<button data-sample="'+b.components.indexOf(c)+'">'+c.name+'</button>').join('')+'</div>':'');
  }
 }
 $('#kind').textContent=kind;$('#detail').innerHTML='<h2>'+escape(heading)+'</h2>'+inner;
 if(!dialog.open)dialog.showModal();dialog.scrollTop=0;
}
const draft={id:'mist',canvas:'#e8efec',surface:'#ffffff',ink:'#18352e',accent:'#166555',radius:16};
function studio(){
  const field=(name,label,type='color')=>'<label>'+label+'<input data-field="'+name+'" type="'+type+'" '+(type==='range'?'min="0" max="28"':'')+' value="'+escape(draft[name])+'"></label>';
  body.innerHTML='<div class="studio"><div class="panel"><h2>配色与圆角</h2><p class="hint">这里只生成独立的 CSS 草稿，不会写入应用或更改已安装的皮肤。切换栏目时保留输入，刷新后重置。</p><div class="fields">'+field('id','皮肤标识','text')+field('canvas','页面底色')+field('surface','卡片底色')+field('ink','主要文字')+field('accent','主按钮')+field('radius','卡片圆角','range')+'</div><small id="ratio"></small><h3>接入顺序</h3><ol><li>先用未占用的英文标识保存独立 CSS。替换下面的示例名称，并为选择器预览单独配色。</li><li>在 public/skins.js 登记展示名和适用范围。同步处理 public/index.html 首屏配色、样式顺序、皮肤页预览、保存与恢复。</li><li>按组件目录检查卡片、按钮、图标与弹窗。共用规则优先，定位独有控件再补充选择器。</li><li>重建网页与安卓内置资源，按换肤指南核对窄屏、键盘、长内容、未开放和失败状态。</li></ol><a href="README.md">打开详细接入指南</a></div><div class="panel"><h3>局部效果示意</h3><p class="hint">这里用简化的控件比较颜色。已安装皮肤的真实截图在「组件实样」。</p><div class="preview"><h3>消息</h3><div class="stageCard"><div class="line"><b>小禾</b></div>傍晚在桥边见。</div><div class="stageCard"><b>新建笔记</b><div class="line">记录此刻的想法</div><div class="cta">保存</div></div></div><div id="output"></div></div></div>';
  function update(){
    const {id,canvas,surface,ink,accent,radius}=draft;
    const valid=/^[a-z][a-z0-9-]{1,39}$/.test(id)&&!['classic','waterdrop','moon'].includes(id);
    const example=$('.preview');
    for(const [k,v] of Object.entries({canvas,surface,ink2:ink,accent,rad:radius+'px'}))example.style.setProperty('--'+k,v);
    const luminance=c=>c.slice(1).match(/../g).map(x=>parseInt(x,16)/255).map(n=>n<=.04045?n/12.92:((n+.055)/1.055)**2.4).reduce((s,v,i)=>s+v*[.2126,.7152,.0722][i],0);
    const ratio=(a,b)=>(Math.max(a,b)+.05)/(Math.min(a,b)+.05);
    const text=ratio(luminance(ink),luminance(surface)),btn=ratio(1,luminance(accent));
    $('#ratio').textContent='圆角 '+radius+' px · 正文对比 '+text.toFixed(2)+' ∶ 1 · 按钮白字 '+btn.toFixed(2)+' ∶ 1'+(Math.min(text,btn)<4.5?' · 建议加大明暗差':'');
    $('#ratio').className=Math.min(text,btn)<4.5?'warn':'';
    const css=['/* '+id+' · draft */','html[data-skin="'+id+'"] {','  --bg-canvas: '+canvas+';','  --bg-surface: '+surface+';','  --bg-surface-panel: '+surface+';','  --ink-primary: '+ink+';','  --accent: '+accent+';','  --accent-btn: '+accent+';','  --accent-text: '+accent+';','  --accent-dark: '+accent+';','  --radius-card: '+radius+'px;','  --radius-section: '+radius+'px;','  --radius-control: '+Math.min(12,+radius)+'px;','}','html[data-skin="'+id+'"] .phone-shell {','  --bg: var(--bg-canvas);','  --ink: var(--ink-primary);','  --green: var(--accent);','  --green-dark: var(--accent-dark);','}','html[data-skin="'+id+'"] .section {','  background: var(--bg-surface-panel);','  border-radius: var(--radius-section);','}','[data-preview-skin="'+id+'"] {','  background-color: '+canvas+';','  color: '+ink+';','}'].join('\n');
    $('#output').innerHTML=valid?'<button id="save" class="primary">导出 '+id+'.css</button>'+block(css):'<p class="warn">用 2 到 40 个小写字母、数字或短横线，首位为字母。请避开现有皮肤标识。</p>';
    if(valid)$('#save').onclick=()=>{const link=document.createElement('a');link.download=id+'.css';link.href=URL.createObjectURL(new Blob([css],{type:'text/css'}));link.click();setTimeout(()=>URL.revokeObjectURL(link.href),1000)};
  }
  body.querySelectorAll('[data-field]').forEach(el=>el.oninput=()=>{draft[el.dataset.field]=el.value;update()});
  update();
}
function reset(m,s=0,search='',filter=''){
 mode=m;sub=s;limit=48;q.value=search;route=filter;if(dialog.open)dialog.close();render();window.scrollTo(0,0);
}
document.addEventListener('click',async event=>{
 const el=event.target.closest('button');
 if(!el)return;
 const d=el.dataset;
 if('mode' in d)return reset(+d.mode);
 if(el.id==='start')return reset(4);
 if(el.id==='reset')return reset(mode);
 if('sub' in d)return reset(mode,+d.sub,q.value);
 if('lookup' in d)return reset(3,2,d.term||q.value);
 if('route' in d)return reset(3,2,'',d.route);
 if('sample' in d){reset(0);return open(b.components[+d.sample])}
 if('open' in d)return open(items[+d.open]);
 if(el.id==='close')return dialog.close();
 if(el.id==='more'){limit+=48;return render()}
 if('copy' in d){
   const target=el.previousElementSibling;
   try{await navigator.clipboard.writeText(target.textContent);el.textContent='已复制'}
   catch{const s=getSelection(),r=document.createRange();r.selectNodeContents(target);s.removeAllRanges();s.addRange(r);el.textContent='已选中，请复制'}
   setTimeout(()=>el.textContent='复制',1800);
 }
});
document.addEventListener('change',e=>{
 if(e.target.id==='sampleSkin'){skin=e.target.value;render()}
 if(e.target.id==='scope'){route=e.target.value;limit=48;render()}
});
q.addEventListener('input',()=>{limit=48;render()});
dialog.addEventListener('click',e=>{if(e.target===dialog){const r=dialog.getBoundingClientRect();if(e.clientX<r.left||e.clientX>r.right||e.clientY<r.top||e.clientY>r.bottom)dialog.close()}});
render();
})();
