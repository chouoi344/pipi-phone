'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),{split}=require('../lib/engine/delivery.cjs');
test('自然分泡保护列表、网址、配对引号',()=>{
  const groups=[['1. 第一个。\n2. 第二个！\n- 第三个。'],['1、西湖。\n2、灵隐寺。\n3、河坊街。'],['好呀。','推荐三个地方：\n1. 西湖，很美。\n2. 灵隐寺\n3. 河坊街！','去之前记得看天气。'],['她说：“到了吗？”','我回：“到了。”'],['他说：「前天『真的？』也来过。」','下一句。'],['“前一句。”这句是引用。'],['他说“等等……我马上来。”','然后就走了。'],['走吧。','"A。 B？"','收到。'],['地址 https://host.test/~me/a?q=1。','下一句。']];
  for(const parts of groups)assert.deepEqual(split(parts.join('').replace('街！去','街！\n去')),parts);
  const list=Array.from({length:13},(_,i)=>`${i+1}. 第${i+1}张牌代表一种可能。`).join('\n');assert.equal(split('今天帮你抽了十三张牌：\n'+list+'\n\n总之别担心。').length,1);assert.equal(split('今天帮你抽了十三张牌：\n'+list+'\n\n总之别担心。',{noSplitAbove:300}).length,2);
});
test('短句、单条列表、小数、未闭合引号和数字范围仍按原规则分',()=>{
  for(const parts of [['第一行\n第二行。','下一句！'],['1. 先这样。','然后再说。'],['她说：“第一句。','第二句还没说完'],['气温10~','20度。']])assert.deepEqual(split(parts.join('')),parts);
  assert.equal(split('一。二。三。四。五。六。七。').length,5);
  assert.deepEqual(split('一。二。三。四。五。六。七。',{maxSegments:8}),['一。','二。','三。','四。','五。','六。','七。']);
  for(const text of ['1.5公斤够吗？\n2.5公斤吧。','1. 西湖。\n\n2. 灵隐寺。','过去：权杖。\n现在：月亮？\n未来：太阳！'])assert.deepEqual(split(text),text.split(/\n+/));
});

test('超长列表项在可读边界切分，且网址不被切开',()=>{
  const prose='这一条写得很长，'.repeat(22)+'结束。';
  const parts=split('推荐：\n1. '+prose+'\n2. 第二条。');
  assert.ok(parts.every(part=>!part.startsWith('，')));
  assert.ok(parts.some(part=>part.includes('2. 第二条。')));
  const url='1. 看 https://example.com/'+ 'a'.repeat(160)+'\n2. 第二条。';
  const urlParts=split(url);
  assert.equal(urlParts.filter(part=>part.includes('https://example.com/')).length,1);
  assert.ok(urlParts.some(part=>part.includes('a'.repeat(160))));
});

test('A6 只对断句规则按 Unicode 码点计数，超限整条清理，分段词仍拆开',()=>{
  const words={splitMode:'words',splitWords:'。',cleanupPattern:'，。'};
  const first='🧡'.repeat(147),text=first+'。好。';
  assert.deepEqual(split(text,words),[first,'好']);
  assert.deepEqual(split(text+'，',words),[first,'好']);
  for(const opts of [{cleanupPattern:'，。'},{cleanupPattern:'，。',sentencePattern:'.*?。'}]){
    assert.deepEqual(split(text+'，',opts),[first+'好']);
  }
  assert.deepEqual(split(text+'，'),[text+'，']);
  assert.deepEqual(split(text+'，',{cleanupPattern:'。$'}),[text+'，']);
});
test('A6 长文仍遵守气泡数上限，保留引号内标点，分段词按原样匹配',()=>{
  const first='甲'.repeat(160),opts={splitMode:'words',splitWords:'[+]\n。',maxSegments:3};
  assert.deepEqual(split(first+'[+]“别急。等我”。快到了。',opts),[first,'“别急。等我”','快到了']);
  const parts=split(first+'[+]乙。丙。丁。戊。己。',opts);
  assert.equal(parts.length,3);assert.equal(parts.join(''),first+'乙丙丁戊己');
  assert.deepEqual(split(first+'[+]乙。',{...opts,enabled:false}),[first+'[+]乙。']);
});
test('完整代码块独立成泡，内部空行、中文注释和引号保持原样',()=>{
  const block='\x60\x60\x60js\n// 不断句。下一句！\n\nconst text="你好。";\n\x60\x60\x60';
  assert.deepEqual(split('看这里。很简单。\n'+block+'\n\n然后试试。好了！'),['看这里。','很简单。',block,'然后试试。','好了！']);
});
test('标点分段词跳过引号内部，句末分隔符移除后闭引号随前句',()=>{
  const opts={splitMode:'words',splitWords:'。\n？\n!\n||'};
  for(const [a,b] of ['“”','「」','『』','""','‘’',"''"]){
    assert.deepEqual(split('她说'+a+'别急。等我？'+b+'来了。',opts),['她说'+a+'别急。等我'+b,'来了']);
    assert.deepEqual(split(a+'别急。等我'+b+'。来了。',opts),[a+'别急。等我'+b,'来了']);
  }
  assert.deepEqual(split('“别急。\n\n等我。”来了。\n\n一起走。',opts),['“别急。\n\n等我”','来了','一起走']);
  assert.deepEqual(split('「她说“等等。好吗？”」行!再见||好',opts),['「她说“等等。好吗”」','行','再见','好']);
});
