// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const {audit,inspect,compare,checkEmoji,checkPackage}=require('../scripts/check-visual-rights.cjs');

function fixture(t){
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'pipi-visual-'));
  t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
  for(const dir of ['public','src/web','android/app/src/main/res/drawable','docs/license-audit'])fs.mkdirSync(path.join(root,dir),{recursive:true});
  return root;
}

test('reviewed image inventory survives both web outputs with the notices and emoji mappings intact',async()=>{
  const result=await audit({bundle:true});
  assert.equal(result.emoji,218);
  assert.equal(result.originals,16);
  assert.ok(result.web>=117);
  assert.equal(result.web,result.androidWeb);
});

test('new assets and changed SVG are flagged without treating ordinary edits or CRLF as new artwork',t=>{
  const root=fixture(t);
  const save=(name,data)=>fs.writeFileSync(path.join(root,name),data);
  save('public/mark.svg','<svg>\n</svg>');
  save('public/test.js','const icon="<svg><path/></svg>"; const tag="A"');
  const initial=inspect(root);
  const expected={sources:{owned:'test'},files:{'public/mark.svg':{source:'owned',sha256:initial.files['public/mark.svg']}},
    embedded:{'public/test.js':{source:'owned',...initial.embedded['public/test.js']}}};
  save('public/mark.svg','<svg>\r\n</svg>');
  save('public/test.js','const icon="<svg><path/></svg>"; const tag="B"');
  assert.deepEqual(compare(inspect(root),expected),[]);
  assert.equal(compare(inspect(root),{...expected,sources:{owned:null}}).length,2);
  save('public/test.js','const icon="<svg><rect/></svg>";');
  save('src/web/brand.woff2','bytes');
  save('src/web/a.css','@font-face{src:url(theme.otf)}');
  save('android/app/src/main/res/drawable/new.xml','<vector/>');
  const issues=compare(inspect(root),expected);
  assert.equal(issues.length,4);
  assert.ok(issues.includes('内容变更 public/test.js'));
  assert.ok(issues.includes('未登记 src/web/brand.woff2'));
  assert.ok(issues.includes('未登记 src/web/a.css'));
  assert.ok(issues.includes('未登记 android/app/src/main/res/drawable/new.xml'));
});

test('a changed emoji offset fails even when all labels and files are present',t=>{
  const root=fixture(t);
  for(const rel of ['public/emoji.js','docs/license-audit/表情来源.csv']){
    const data=fs.readFileSync(path.join(__dirname,'..',rel),'utf8');
    fs.writeFileSync(path.join(root,rel),rel.endsWith('.js')?data.replace('"x": 0','"x": -24'):data);
  }
  assert.throws(()=>checkEmoji(root),/表情映射/);
});

test('a missing packaged license or changed bitmap fails the same check used on extracted APK assets',t=>{
  const root=fixture(t),manifest={files:{'public/a.webp':{}},notices:{'public/NOTICE.txt':'hash'}};
  fs.writeFileSync(path.join(root,'public/a.webp'),'image');
  fs.writeFileSync(path.join(root,'public/NOTICE.txt'),'credit');
  assert.throws(()=>checkPackage(root,manifest,name=>name==='/a.webp'?Buffer.from('image'):null),/NOTICE\.txt/);
  assert.throws(()=>checkPackage(root,manifest,()=>Buffer.from('other')),/a\.webp/);
});
