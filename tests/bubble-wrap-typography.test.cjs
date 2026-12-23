'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');

const publicDir=path.join(__dirname,'../public');
const cssFiles=fs.readdirSync(publicDir).filter(f=>f.endsWith('.css'));

test('no premature CJK line breaks outside the narrow schedule heading and model sheet details (line-break:strict, text-wrap:pretty/balance, word-break:keep-all)',()=>{
  const violations=[];
  for(const file of cssFiles){
    let text=fs.readFileSync(path.join(publicDir,file),'utf8');
    if(file==='life-ui.css'){
      const title='.life-card-heading[data-life-scope="schedule"] h3{word-break:keep-all;overflow-wrap:anywhere;text-wrap:balance}';
      assert.ok(text.includes(title));
      text=text.replace(title,'');
    }
    if(file==='model-settings.css'){
      // Prefer whole short labels between separators. This exception requires
      // narrow-screen fallback and excludes other sheets, titles and chat.
      const details='#overlay .model-sheet .choice-row small[data-choice-detail],#overlay .model-sheet .provider-choice small{word-break:keep-all;overflow-wrap:anywhere}';
      const css=text.replace(/\/\*[\s\S]*?\*\//g,'');
      assert.ok(css.split('}').some(rule=>rule.trim()+'}'===details));
      text=text.replace(details,'');
    }
    const patterns=[
      ['line-break:strict',/line-break\s*:\s*strict\b/i],
      ['text-wrap:pretty',/text-wrap\s*:\s*pretty\b/i],
      ['text-wrap:balance',/text-wrap\s*:\s*balance\b/i],
      ['word-break:keep-all',/word-break\s*:\s*keep-all\b/i],
    ];
    for(const [label,re] of patterns){
      if(re.test(text))violations.push(file+': '+label);
    }
  }
  assert.deepEqual(violations,[]);
});

test('chat renderer includes tight multi-line bubble shrink-wrap logic for native WeChat edge fit',()=>{
  const appJs=fs.readFileSync(path.join(publicDir,'app.js'),'utf8');
  assert.match(appJs,/function shrinkWrapBubbles\(/);
  assert.match(appJs,/range\.getClientRects\(\)/);
  assert.match(appJs,/shrinkWrapBubbles\(list\)/);
});
