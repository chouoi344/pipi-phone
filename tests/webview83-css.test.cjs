// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {compile}=require('../lib/android-assets.cjs');
const {rules,split,flatten}=require('./helpers/css-rules.cjs');
let built;const production=()=>built||(built=compile(undefined,{dev:false}));
test('the final distribution uses one static stylesheet containing both skins',async()=>{
 const release=await production(),html=release.files.get('/index.html').bytes.toString();
 assert.deepEqual([...release.packaged.keys()].filter(name=>name.endsWith('.css')),['/dist/app.css']);
 assert.equal([...html.matchAll(/<link\b[^>]*\brel="stylesheet"/g)].length,1);
 assert.match(html,/<link\b[^>]*href="\/dist\/app\.css\?v=[a-f\d]{16}"/);
 const css=release.files.get('/dist/app.css').bytes.toString();
 for(const skin of ['classic','waterdrop'])assert.match(css,new RegExp('html\\[data-skin=(?:"'+skin+'"|'+skin+')\\]'));
 assert.doesNotMatch(html,/webview83|PipiSkinAssets|document\.write\s*\(/);
});
test('final app.css contains no syntax unavailable to Chromium 83 and Safari 14',async()=>{
 const css=(await production()).files.get('/dist/app.css').bytes.toString();
 assert.doesNotMatch(css,/:(?:is|has)\s*\(|\bcolor-mix\s*\(/i);
 assert.doesNotMatch(css,/(?:^|[;{])\s*(?:inset(?:-(?:inline|block)(?:-(?:start|end))?)?|aspect-ratio)\s*:/i);
 assert.doesNotMatch(css,/(?:\d|\.)\s*(?:dvh|lh)\b/i);
 assert.doesNotMatch(css,/body\.wechat-classic\b/);
 const all=flatten(css),displays=new Map();
 for(const rule of all){
  const display=/(?:^|;)\s*display\s*:\s*(inline-flex|flex|inline-grid|grid)\b/.exec(rule.body)?.[1];
  if(display)for(const selector of split(rule.selector,','))displays.set(selector,display);
 }
 const unsupportedGaps=[];
 for(const rule of all)if(/(?:^|;)\s*(?:column-|row-)?gap\s*:/.test(rule.body)){
  for(const selector of split(rule.selector,','))if(!/grid/.test(displays.get(selector)||''))unsupportedGaps.push(selector);
 }
 assert.deepEqual(unsupportedGaps,[],'Only explicitly established Grid layouts can use gaps; Flexbox spacing must use child margins');
});
test('worldbook preview keeps 8px between adjacent report items in the shipped stylesheet',async()=>{
 const all=flatten((await production()).files.get('/dist/app.css').bytes.toString());
 assert.ok(all.some(({selector,body})=>selector.replace(/\s/g,'')==='.wb-report-list>div>*+*'&&/(?:^|;)margin-left:8px(?:;|$)/.test(body)));
});
test('CSS inspection preserves quoted data, calc values and nested cascade order',()=>{
 const css='.icon{background:url("data:image/svg+xml,<svg>{x;y}</svg>");content:"/*keep*/a;b"}.field{padding:calc(10vh + 4px);color:red}@media(min-width:650px){.field{color:blue}}';
 const parsed=flatten(css);assert.equal(parsed.length,3);
 assert.match(parsed[0].body,/content:"\/\*keep\*\/a;b"/);
 assert.deepEqual(split(parsed[0].body,';').filter(Boolean),['background:url("data:image/svg+xml,<svg>{x;y}</svg>")','content:"/*keep*/a;b"']);
 assert.match(parsed[1].body,/calc\(10vh \+ 4px\)/);assert.equal(parsed[2].body,'color:blue');
 assert.throws(()=>rules('.broken{color:red'),/Unclosed CSS rule/);
});
