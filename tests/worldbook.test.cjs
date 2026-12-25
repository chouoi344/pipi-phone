'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const S=require('../lib/state.cjs');
const WB=require('../lib/engine/worldbook.cjs');
const Pipeline=require('../lib/engine/pipeline.cjs');

test('initial state ships with zero prebuilt worldbooks and expected default settings',()=>{
  const s=S.initial();
  assert.deepEqual(s.worldbooks,[]);
  assert.deepEqual(s.settings.worldbook,{
    enabled:true,
    tokenBudget:1500,
    scanDepth:4,
    recursive:false,
    affectMoments:false,
  });
});

test('worldbook & entry CRUD, scope binding, role-level binding, and role.delete cleanup',()=>{
  const s=S.initial();
  S.apply(s,'role.save',{name:'小明',outreachEnabled:false});
  S.apply(s,'role.save',{name:'小红',outreachEnabled:false});
  const [r1,r2]=s.roles;

  S.apply(s,'worldbook.save',{name:'星海市设定',description:'现代滨海小城',scope:'global',accent:'#16A38A'});
  S.apply(s,'worldbook.save',{name:'社团日常',scope:'roles',roleIds:[r1.id],accent:'#7670E0'});
  assert.equal(s.worldbooks.length,2);
  const [bGlobal,bRoles]=s.worldbooks;

  // Adding constant and keyword entries
  S.apply(s,'worldbook.entry.save',{bookId:bGlobal.id,title:'城市基调',content:'海滨小城气候温和。',constant:true,position:'before_char',order:200});
  S.apply(s,'worldbook.entry.save',{bookId:bGlobal.id,title:'星海咖啡馆',content:'海滨路 18 号，二楼靠窗卡座能看灯塔。',constant:false,keys:['咖啡馆','星海咖啡馆'],secondaryMode:'not_any',secondaryKeys:['速溶'],position:'after_char',order:150});
  S.apply(s,'worldbook.entry.save',{bookId:bRoles.id,title:'摄影社',content:'每周六去海边外拍。',constant:false,keys:['摄影社','外拍'],position:'before_recent',order:120});
  assert.equal(bGlobal.entries.length,2);
  assert.equal(bRoles.entries.length,1);

  // Keyword mode without keys must fail
  assert.throws(()=>S.apply(s,'worldbook.entry.save',{bookId:bGlobal.id,title:'无词条',content:'内容',constant:false,keys:[]}),/触发关键词/);

  // Role-level bindRole updates custom-scope books cleanly
  S.apply(s,'worldbook.bindRole',{roleId:r2.id,bookIds:[bRoles.id]});
  assert.deepEqual(bRoles.roleIds,[r1.id,r2.id]);
  S.apply(s,'worldbook.bindRole',{roleId:r1.id,bookIds:[]});
  assert.deepEqual(bRoles.roleIds,[r2.id]);

  // Deleting a role removes it from book.roleIds
  S.apply(s,'role.delete',{id:r2.id});
  assert.deepEqual(bRoles.roleIds,[]);

  // Toggle & delete entry / book
  const entryId=bGlobal.entries[1].id;
  S.apply(s,'worldbook.entry.toggle',{bookId:bGlobal.id,entryId,enabled:false});
  assert.equal(bGlobal.entries[1].enabled,false);
  S.apply(s,'worldbook.entry.delete',{bookId:bGlobal.id,entryId});
  assert.equal(bGlobal.entries.length,1);
  S.apply(s,'worldbook.toggle',{id:bGlobal.id,enabled:false});
  assert.equal(bGlobal.enabled,false);
  S.apply(s,'worldbook.delete',{id:bGlobal.id});
  assert.equal(s.worldbooks.length,1);
});

test('matching engine handles constant, keywords, exclusions, whole_word, recursion, budget, and moments',()=>{
  const s=S.initial();
  S.apply(s,'role.save',{name:'林晚',outreachEnabled:false});
  const role=s.roles[0];
  S.apply(s,'worldbook.save',{name:'综合测试',scope:'global'});
  const bookId=s.worldbooks[0].id;

  S.apply(s,'worldbook.entry.save',{bookId,title:'常驻基调',content:'两人住在同一座海滨城市。',constant:true,position:'before_char',order:300});
  S.apply(s,'worldbook.entry.save',{bookId,title:'星海咖啡馆',content:'店里养了一只橘猫叫团子。',constant:false,keys:['咖啡馆'],secondaryMode:'not_any',secondaryKeys:['速溶'],position:'after_char',order:200});
  S.apply(s,'worldbook.entry.save',{bookId,title:'橘猫团子',content:'团子最喜欢趴在二楼窗台晒太阳。',constant:false,keys:['团子'],position:'before_recent',order:150});
  S.apply(s,'worldbook.entry.save',{bookId,title:'生命值规则',content:'游戏角色 HP 归零需要回城休息。',constant:false,keys:['HP'],matchMode:'whole_word',position:'after_char',order:100});

  // 1. Exclusion prevents false trigger
  const rExcluded=WB.resolveForRole(s,role.id,{messages:[{type:'text',content:'咖啡馆的速溶咖啡'}],maxContextTokens:8000});
  assert.deepEqual(rExcluded.matched.map(x=>x.entry.title),['常驻基调']);

  // 2. Keyword hit without recursion does not wake 橘猫团子; whole_word avoids matching HTTP
  const rNoRec=WB.resolveForRole(s,role.id,{messages:[{type:'text',content:'今晚去咖啡馆，顺便查下 HTTP 协议'}],maxContextTokens:8000});
  assert.deepEqual(rNoRec.matched.map(x=>x.entry.title),['常驻基调','星海咖啡馆']);
  assert.match(rNoRec.beforeChar,/两人住在同一座海滨城市/);
  assert.doesNotMatch(rNoRec.beforeChar,/【常驻基调】/);
  assert.match(rNoRec.afterChar,/店里养了一只橘猫叫团子/);
  assert.equal(rNoRec.beforeRecent,'');

  // 3. Whole-word matches standalone HP
  const rWhole=WB.resolveForRole(s,role.id,{messages:[{type:'text',content:'我的 HP 只剩 10 了'}],maxContextTokens:8000});
  assert.ok(rWhole.matched.some(x=>x.entry.title==='生命值规则'));

  // 4. Recursion wakes 橘猫团子 from 星海咖啡馆's content
  S.apply(s,'worldbook.settings.save',{recursive:true});
  const rRec=WB.resolveForRole(s,role.id,{messages:[{type:'text',content:'去咖啡馆坐坐吧'}],maxContextTokens:8000});
  assert.deepEqual(rRec.matched.map(x=>x.entry.title),['常驻基调','星海咖啡馆','橘猫团子']);
  assert.equal(rRec.matched[2].reason,'recursive');
  assert.match(rRec.beforeRecent,/团子最喜欢趴在二楼窗台晒太阳/);

  // 5. Token budget drops lower-priority entries cleanly
  S.apply(s,'worldbook.entry.save',{bookId,title:'超长低优设定',content:'设定'.repeat(800),constant:false,keys:['咖啡馆'],position:'after_char',order:10});
  S.apply(s,'worldbook.settings.save',{tokenBudget:300});
  const rBudget=WB.resolveForRole(s,role.id,{messages:[{type:'text',content:'去咖啡馆'}],maxContextTokens:8000});
  assert.ok(rBudget.usedTokens<=300);
  assert.ok(rBudget.skippedCount>=1);
  assert.ok(rBudget.matched.some(x=>x.entry.title==='常驻基调'));

  // 6. Moments only injects constant entries when affectMoments is enabled
  assert.equal(WB.resolveForMoments(s,role.id),'');
  S.apply(s,'worldbook.settings.save',{affectMoments:true});
  const momentBlock=WB.resolveForMoments(s,role.id);
  assert.match(momentBlock,/两人住在同一座海滨城市/);
  assert.doesNotMatch(momentBlock,/店里养了一只橘猫叫团子/);
});

test('SillyTavern World Info, V2 character_book, and Pipi native JSON import/export',()=>{
  const s=S.initial();
  // SillyTavern standard entries object
  const stJson={
    name:'酒馆奇幻世界',
    entries:{
      '0':{uid:0,comment:'世界法则',key:[],constant:true,content:'星辰魔力驱动所有浮空艇。',position:0,order:500,disable:false},
      '1':{uid:1,comment:'白银港',key:['白银港','港口'],keysecondary:['假消息'],selective:true,selectiveLogic:1,content:'大陆南端最大的贸易港。',position:1,order:120,matchWholeWords:false},
      '2':{uid:2,comment:'已禁用词条',key:['禁区'],content:'不应启用。',disable:true,position:4,order:50},
    },
  };
  S.apply(s,'worldbook.import',{raw:JSON.stringify(stJson),fallbackName:'默认名'});
  assert.equal(s.worldbooks.length,1);
  const imported=s.worldbooks[0];
  assert.equal(imported.name,'酒馆奇幻世界');
  assert.equal(imported.entries.length,3);
  assert.equal(imported.entries[0].constant,true);
  assert.equal(imported.entries[0].position,'before_char');
  assert.equal(imported.entries[1].secondaryMode,'not_all');
  assert.equal(imported.entries[1].position,'before_recent');
  assert.deepEqual(imported.entries[1].secondaryKeys,['假消息']);
  assert.equal(imported.entries[2].enabled,false);
  assert.equal(imported.entries[2].position,'before_recent');

  // V2 character_book import
  const cardV2={
    spec:'chara_card_v2',
    data:{
      name:'艾琳',
      character_book:{
        name:'学院设定集',
        entries:[{name:'钟楼',keys:['钟楼'],content:'午夜会敲响十二下。',enabled:true,insertion_order:90}],
      },
    },
  };
  S.apply(s,'worldbook.import',{raw:cardV2});
  assert.equal(s.worldbooks.length,2);
  assert.equal(s.worldbooks[1].name,'学院设定集');
  assert.equal(s.worldbooks[1].entries[0].title,'钟楼');

  // Pipi native export -> import roundtrip
  const exported=WB.exportBook(imported);
  assert.equal(exported.format,'pipi-worldbook');
  S.apply(s,'worldbook.import',{raw:JSON.stringify(exported),name:'副本世界书'});
  assert.equal(s.worldbooks.length,3);
  assert.equal(s.worldbooks[2].name,'副本世界书');
  assert.equal(s.worldbooks[2].entries.length,3);
});

test('backup/restore preserves worldbooks and stays compatible with legacy backups lacking worldbooks',()=>{
  const s=S.initial();
  S.apply(s,'role.save',{name:'阿哲',outreachEnabled:false});
  const roleId=s.roles[0].id;
  S.apply(s,'worldbook.save',{name:'都市背景',scope:'roles',roleIds:[roleId]});
  S.apply(s,'worldbook.entry.save',{bookId:s.worldbooks[0].id,title:'老书店',content:'转角旧书店。',keys:['书店']});
  S.apply(s,'worldbook.settings.save',{tokenBudget:2200,scanDepth:6,recursive:true,affectMoments:true});

  const snap=S.backupState(s);
  const restored=S.validateBackup({format:'pipi-phone',version:1,state:snap},S.initial());
  assert.equal(restored.worldbooks.length,1);
  assert.equal(restored.worldbooks[0].name,'都市背景');
  assert.deepEqual(restored.worldbooks[0].roleIds,[roleId]);
  assert.equal(restored.worldbooks[0].entries[0].title,'老书店');
  assert.deepEqual(restored.settings.worldbook,{enabled:true,tokenBudget:2200,scanDepth:6,recursive:true,affectMoments:true});

  // Legacy backup without worldbooks fields
  const legacy=structuredClone(snap);
  delete legacy.worldbooks;
  delete legacy.settings.worldbook;
  const restoredLegacy=S.validateBackup({format:'pipi-phone',version:1,state:legacy},S.initial());
  assert.deepEqual(restoredLegacy.worldbooks,[]);
  assert.deepEqual(restoredLegacy.settings.worldbook,WB.defaultSettings());
});

test('pipeline injects matched worldbook entries into chat prompts cleanly',()=>{
  const s=S.initial();
  S.apply(s,'role.save',{name:'苏木',prompt:'温柔的咖啡师',outreachEnabled:false});
  const r=s.roles[0];
  const baseSystem=Pipeline.system(s,r);
  assert.doesNotMatch(baseSystem.content,/世界背景设定|世界观与补充设定/);

  S.apply(s,'worldbook.save',{name:'街区设定',scope:'global'});
  S.apply(s,'worldbook.entry.save',{bookId:s.worldbooks[0].id,title:'世界总纲',content:'复古蒸汽街区。',constant:true,position:'before_char'});
  S.apply(s,'worldbook.entry.save',{bookId:s.worldbooks[0].id,title:'街角咖啡馆',content:'木质招牌。',keys:['咖啡馆'],position:'after_char'});
  S.apply(s,'worldbook.entry.save',{bookId:s.worldbooks[0].id,title:'今日特调',content:'桂花燕麦拿铁。',keys:['特调'],position:'before_recent'});

  const resolved=WB.resolveForRole(s,r.id,{messages:[{type:'text',content:'咖啡馆今天有特调吗'}],maxContextTokens:8000});
  const sys=Pipeline.system(s,r,{worldbook:resolved});
  assert.ok(sys.content.indexOf('复古蒸汽街区。')<sys.content.indexOf('# 角色设定'));
  assert.ok(sys.content.indexOf('木质招牌。')>sys.content.indexOf('# 角色设定'));
  assert.ok(sys.content.indexOf('木质招牌。')<sys.content.indexOf('# 用户与关系'));
  assert.doesNotMatch(sys.content,/【世界总纲】|【街角咖啡馆】/);
  const tc=Pipeline.turnContext(s,r,Date.now(),{worldbook:resolved.beforeRecent});
  assert.match(tc,/桂花燕麦拿铁。/);
  assert.doesNotMatch(tc,/【今日特调】/);
});

test('worldbook v2 architecture: cache-safe defaults, {{char}}/{{user}} macros, ST extensions, 4 secondary modes, bidirectional recursion, and depth/order placement',()=>{
  const s=S.initial();
  s.profile.name='未绑定的资料名';
  S.apply(s,'rolePersona.save',{name:'林晚',prompt:'海边书店老板',userIdentity:'小鱼'});
  S.apply(s,'role.save',{name:'林晚',rolePersonaId:s.rolePersonas[0].id,outreachEnabled:false});
  const role=s.roles[0];
  S.apply(s,'worldbook.save',{name:'缓存与宏测试',scope:'global'});
  const bookId=s.worldbooks[0].id;

  // Smart default positions: constant -> after_char, keyword -> before_recent (KV-cache frozen!)
  S.apply(s,'worldbook.entry.save',{bookId,title:'常驻底色',content:'{{char}}和{{user}}住在海边。',constant:true});
  S.apply(s,'worldbook.entry.save',{bookId,title:'私密备注(勿发AI)',content:'{{char}}在老街开了书店，常给{{user}}留热可可。',constant:false,keys:['{{char}}的书店']});
  assert.equal(s.worldbooks[0].entries[0].position,'after_char');
  assert.equal(s.worldbooks[0].entries[1].position,'before_recent');

  const wbIdle=WB.resolveForRole(s,role.id,{messages:[{type:'text',content:'今天天气真好'}],maxContextTokens:8000});
  const wbHit=WB.resolveForRole(s,role.id,{messages:[{type:'text',content:'晚上去林晚的书店坐坐'}],maxContextTokens:8000});
  // Triggering a default keyword entry MUST keep messages[0] byte-identical for KV prefix caching!
  assert.equal(Pipeline.system(s,role,{worldbook:wbIdle}).content,Pipeline.system(s,role,{worldbook:wbHit}).content);
  assert.match(wbHit.afterChar,/林晚和用户住在海边。/);
  assert.match(wbHit.beforeRecent,/林晚在老街开了书店，常给用户留热可可。/);
  assert.doesNotMatch(wbHit.beforeRecent,/私密备注/);

  // Moments also expands {{char}}/{{user}}
  S.apply(s,'worldbook.settings.save',{affectMoments:true});
  assert.match(WB.resolveForMoments(s,role.id),/林晚和用户住在海边。/);

  // Bidirectional recursion: preventRecursion blocks outbound, excludeRecursion blocks inbound, titles never trigger
  S.apply(s,'worldbook.settings.save',{recursive:true});
  S.apply(s,'worldbook.entry.save',{bookId,title:'触发源含禁止传出',content:'提到暗巷秘密',keys:['触发源'],preventRecursion:true});
  S.apply(s,'worldbook.entry.save',{bookId,title:'灯塔',content:'海边有旧港口',keys:['港口']});
  S.apply(s,'worldbook.entry.save',{bookId,title:'被阻断的下游',content:'暗巷细节',keys:['暗巷']});
  S.apply(s,'worldbook.entry.save',{bookId,title:'不接受被动唤醒',content:'港口传说',keys:['旧港口'],excludeRecursion:true});
  S.apply(s,'worldbook.entry.save',{bookId,title:'标题不该触发',content:'灯塔光束',keys:['灯塔']});
  const recRes=WB.resolveForRole(s,role.id,{messages:[{type:'text',content:'触发源 港口'}],maxContextTokens:8000});
  assert.ok(!recRes.matched.some(x=>x.entry.title==='被阻断的下游'),'preventRecursion must block outbound trigger');
  assert.ok(!recRes.matched.some(x=>x.entry.title==='不接受被动唤醒'),'excludeRecursion must block inbound trigger');
  assert.ok(!recRes.matched.some(x=>x.entry.title==='标题不该触发'),'entry titles must not trigger recursion');

  // SillyTavern V2 extensions import: depth ordering, 4 selectiveLogic modes, g-flag strip, plain-word use_regex fallback
  const stV2={
    spec:'chara_card_v2',
    data:{
      name:'导入角色',
      character_book:{
        name:'酒馆深度书',
        entries:[
          {name:'浅层高优',keys:['密室'],content:'深度0最强提醒',use_regex:true,order:200,extensions:{position:4,depth:0,selectiveLogic:3,match_whole_words:false,prevent_recursion:true,exclude_recursion:true},secondary_keys:['钥匙','蜡烛']},
          {name:'深层先放',keys:['/密室|地窖/gi'],content:'深度4较早提醒',use_regex:true,order:100,extensions:{position:4,depth:4,selectiveLogic:2},secondary_keys:['假货']},
        ],
      },
    },
  };
  S.apply(s,'worldbook.import',{raw:stV2,scope:'global'});
  const stBook=s.worldbooks[1];
  assert.equal(stBook.entries[0].matchMode,'contains','plain words with ST use_regex:true stay literal');
  assert.equal(stBook.entries[0].secondaryMode,'and_all');
  assert.equal(stBook.entries[0].depth,0);
  assert.equal(stBook.entries[0].preventRecursion,true);
  assert.equal(stBook.entries[0].excludeRecursion,true);
  assert.equal(stBook.entries[1].matchMode,'regex');
  assert.equal(stBook.entries[1].keys[0],'/密室|地窖/i');
  assert.equal(stBook.entries[1].secondaryMode,'not_any');
  assert.equal(stBook.entries[1].depth,4);

  // and_all requires BOTH secondary keys; depth 4 placed before depth 0 inside before_recent
  const missAll=WB.resolveForRole(s,role.id,{messages:[{type:'text',content:'密室里有钥匙'}],maxContextTokens:8000});
  assert.ok(!missAll.matched.some(x=>x.entry.title==='浅层高优'));
  const hitAll=WB.resolveForRole(s,role.id,{messages:[{type:'forward',meta:{entries:[{content:'密室里有钥匙和蜡烛'}]}}],maxContextTokens:8000});
  assert.ok(hitAll.matched.some(x=>x.entry.title==='浅层高优'));
  assert.ok(hitAll.beforeRecent.indexOf('深度4较早提醒')<hitAll.beforeRecent.indexOf('深度0最强提醒'));

  // Null order/depth/extensions.position, >20 plain keys + {{char}} under ST use_regex:true, and /{{char}}|咖啡馆/iu + slash role name
  const stNullAndMany={
    name:'边界导入测试',
    entries:[
      {comment:'空值与超长词',constant:false,use_regex:true,position:0,order:null,depth:null,extensions:{position:null,depth:null,selectiveLogic:null},keys:['{{char}}的家',null,...Array.from({length:24},(_,i)=>'词'+i)],content:'安全导入成功'},
      {comment:'常驻保留顶部',constant:true,position:0,order:'',extensions:{position:null},content:'常驻在角色设定前'},
      {comment:'带宏的正则',constant:false,use_regex:true,keys:['/{{char}}|甜品/iu'],content:'宏正则命中'},
    ],
  };
  S.apply(s,'worldbook.import',{raw:stNullAndMany,scope:'global'});
  const edgeBook=s.worldbooks[2];
  assert.equal(edgeBook.entries[0].matchMode,'contains','{{char}} must not trigger regex classification');
  assert.equal(edgeBook.entries[0].keys.length,20,'ST >20 keys clamped cleanly');
  assert.equal(edgeBook.entries[0].order,100,'null order keeps default 100');
  assert.equal(edgeBook.entries[0].depth,null,'null depth stays null');
  assert.equal(edgeBook.entries[1].position,'before_char','null extensions.position falls back to top-level position');
  assert.equal(edgeBook.entries[1].order,100,'empty string order keeps default 100');
  assert.equal(edgeBook.entries[2].matchMode,'regex','/{{char}}|甜品/iu passes /u validation');
  S.apply(s,'role.save',{name:'/A/i',outreachEnabled:false});
  const slashRole=s.roles[1];
  const slashHit=WB.resolveForRole(s,slashRole.id,{messages:[{type:'text',content:'今天见到 /A/i 了'}],maxContextTokens:8000});
  assert.ok(slashHit.matched.some(x=>x.entry.title==='带宏的正则'),'escaped slash in role name matches safely');
});

test('Discover UI leaves Worldbook right-side blank when empty (never shows 未添加)',()=>{
  const appJs=fs.readFileSync(path.join(__dirname,'../public/app.js'),'utf8');
  assert.match(appJs,/cell\('世界书','discoverWorldbook','worldbooks',wbCount\?'已启用 '\+wbCount\+' 本':'','#16A38A'\)/);
  assert.doesNotMatch(appJs,/世界书[^\n]*未添加/);
});

test('friend worldbook actions apply only the choices changed in that picker',()=>{
  const s=S.initial();
  S.apply(s,'role.save',{name:'林晚'});
  const {id:roleId}=s.roles[0];
  for(const name of ['A','B','C']) S.apply(s,'worldbook.save',{name,scope:'roles'});
  const [a,b,c]=s.worldbooks;
  S.apply(s,'worldbook.bindRole',{roleId,bookIds:[a.id]});
  S.apply(s,'worldbook.bindRole',{roleId,addBookIds:[b.id]});
  S.apply(s,'worldbook.bindRole',{roleId,addBookIds:[c.id],removeBookIds:[]});
  assert.deepEqual(s.worldbooks.filter(book=>book.roleIds.includes(roleId)).map(book=>book.name),['A','B','C']);
  assert.throws(()=>S.apply(s,'worldbook.bindRole',{roleId,addBookIds:[a.id],removeBookIds:[a.id]}),/同时添加和移除/);
  assert.throws(()=>S.apply(s,'worldbook.bindRole',{roleId,addBookIds:null}),/列表无效/);
  assert.deepEqual(s.worldbooks.filter(book=>book.roleIds.includes(roleId)).map(book=>book.name),['A','B','C']);
  S.apply(s,'worldbook.bindRole',{roleId,removeBookIds:[a.id]});
  assert.deepEqual(s.worldbooks.filter(book=>book.roleIds.includes(roleId)).map(book=>book.name),['B','C']);
});

test('worldbook depth counts empty image slots and appends the current instruction',()=>{
  const s=S.initial();
  S.apply(s,'role.save',{name:'林晚'});
  const {id:roleId}=s.roles[0];
  S.apply(s,'worldbook.save',{name:'街角',scope:'global'});
  const {id:bookId}=s.worldbooks[0];
  for(const scanDepth of [1,2]){
    S.apply(s,'worldbook.entry.save',{bookId,title:'深度 '+scanDepth,content:'街角有咖啡馆',keys:['咖啡馆'],scanDepth});
  }
  const messages=[{type:'text',content:'去咖啡馆'},{type:'image',content:''}];
  const matched=instruction=>WB.resolveForRole(s,roleId,{messages,instruction}).matched.map(x=>x.entry.title);
  assert.deepEqual(matched(),['深度 2']);
  assert.deepEqual(matched('现在想去咖啡馆'),['深度 1','深度 2']);
});

test('bounded worldbook patterns match alternatives and flags and reject unsafe syntax before saving or importing',()=>{
  const s=S.initial();
  S.apply(s,'role.save',{name:'林晚'});
  const {id:roleId}=s.roles[0];
  S.apply(s,'worldbook.import',{scope:'roles',manualRoleIds:[roleId],raw:{name:'街角',entries:[
    {comment:'店名',key:['/caf[eé]|拿铁/iu'],keysecondary:['/速溶/'],selectiveLogic:1,use_regex:true,content:'街角有咖啡馆'},
    {comment:'杯数',key:['[A-Z]{2,3} 杯'],use_regex:true,content:'记住杯数'},
  ]}});
  const book=s.worldbooks[0];
  assert.equal(book.entries[0].matchMode,'regex');
  const titles=content=>WB.resolveForRole(s,roleId,{messages:[{type:'text',content}]}).matched.map(x=>x.entry.title);
  assert.deepEqual(titles('明天去 CAFÉ'),['店名']);
  assert.deepEqual(titles('去买速溶拿铁'),[]);
  assert.deepEqual(titles('订两份 ab 杯'),['杯数']);
  assert.deepEqual(titles('只有甜点'),[]);
  const payload={bookId:book.id,title:'候选词',content:'内容',matchMode:'regex'};
  assert.throws(()=>S.apply(s,'worldbook.entry.save',{...payload,keys:['/[ /']}),/正则格式无效/);
  assert.throws(()=>S.apply(s,'worldbook.entry.save',{...payload,keys:['/(木椅?)+/']}),/嵌套量词/);
  assert.throws(()=>S.apply(s,'worldbook.entry.save',{...payload,keys:['/湖边/g']}),/正则标志/);
  assert.throws(()=>S.apply(s,'worldbook.import',{raw:{entries:[{key:['[未闭合'],content:'内容',use_regex:true}]}}),/正则格式无效/);
  assert.equal(s.worldbooks.length,1);
  assert.equal(book.entries.length,2);
  const portable=WB.exportBook(book);
  S.apply(s,'worldbook.import',{raw:portable});
  assert.deepEqual(s.worldbooks[1].entries.map(e=>e.matchMode),['regex','regex']);
  assert.equal(s.worldbooks[1].entries[1].keys[0],'[A-Z]{2,3} 杯');
});

test('worldbook regex preview and engine both preserve whitespace in a chat sample',()=>{
  const s=S.initial();
  S.apply(s,'role.save',{name:'林晚'});
  S.apply(s,'worldbook.save',{name:'街角',scope:'global'});
  S.apply(s,'worldbook.entry.save',{bookId:s.worldbooks[0].id,title:'带前导空格的词条',content:'咖啡地图',matchMode:'regex',keys:['/^ 咖啡$/']});
  const input={value:' 咖啡'},output={};
  const selector={'[data-wb-test-input]':input,'[data-wb-test-out]':output};
  const tester={dataset:{wbAction:'tester'}};
  const view={classList:{add(){}},querySelector:key=>selector[key]||null,querySelectorAll:key=>key==='[data-wb-action]'?[tester]:[]};
  const window={PipiPicker:{select:()=>''},Pipi:{openModal(){},getState:()=>s,esc:value=>String(value)},PipiWorldbookPatterns:require('../public/worldbook-patterns.js')};
  require('node:vm').runInNewContext(fs.readFileSync(path.join(__dirname,'../public/worldbooks.js'),'utf8'),{window,document:{querySelector:()=>view}});
  window.PipiWorldbooks.bind('worldbooks');tester.onclick();
  input.oninput();
  assert.match(output.innerHTML,/命中 · 带前导空格的词条/);
  const matched=WB.resolveForRole(s,s.roles[0].id,{messages:[{type:'text',content:input.value}]}).matched;
  assert.equal(matched[0].entry.title,'带前导空格的词条');
  input.value='咖啡';
  input.oninput();
  assert.doesNotMatch(output.innerHTML,/命中 · 带前导空格的词条/);
});

test('worldbook changes use metadata-only writes and publish a delta without chat changes',async t=>{
  const {createApp}=require('../server.cjs');
  const MessageStore=require('../lib/message-store.cjs');
  const dir=fs.mkdtempSync(path.join(require('node:os').tmpdir(),'pipi-worldbook-sync-'));
  const scopes=[];
  const create=MessageStore.create;
  MessageStore.create=options=>{
    const store=create(options),draft=store.draft;
    store.draft=(state,scope)=>{scopes.push(scope);return draft(state,scope);};
    return store;
  };
  let app;
  try{
    app=createApp({dataDir:dir,host:'127.0.0.1',port:0,mediaTimers:false,initialState:()=>{
      const s=S.initial();
      for(const module of require('../lib/engine/registry.cjs').modules){
        if(module.settings.some(field=>field.key==='enabled'))s.settings.modules[module.id]={enabled:false};
      }
      S.apply(s,'role.save',{name:'林晚',outreachEnabled:false});
      S.message(s,s.roles[0],'user','留在聊天里的内容');
      return s;
    }});
  }finally{
    MessageStore.create=create;
    t.after(async()=>{if(app)await app.close();fs.rmSync(dir,{recursive:true,force:true});assert.equal(fs.existsSync(dir),false);console.log('Removed',dir);});
  }
  await app.listen();
  const origin='http://127.0.0.1:'+app.server.address().port;
  const fixture=await fetch(origin+'/api/setup',{method:'POST',headers:{Origin:origin,'Content-Type':'application/json'},body:JSON.stringify({password:'worldbook-local-test'})});
  assert.equal(fixture.status,200);
  const cookie=fixture.headers.get('set-cookie').split(';')[0],{csrfToken}=await fixture.json();
  const before=await (await fetch(origin+'/api/sync',{headers:{Cookie:cookie}})).json();
  assert.equal(before.mode,'reset');
  scopes.length=0;
  const save=await fetch(origin+'/api/action',{method:'POST',headers:{Origin:origin,Cookie:cookie,'Content-Type':'application/json','X-CSRF-Token':csrfToken,
    'X-Pipi-State-Mode':'delta','X-Pipi-Sync-Cursor':before.cursor},body:JSON.stringify({type:'worldbook.save',payload:{name:'街角',scope:'global'}})});
  assert.equal(save.status,200);
  assert.deepEqual(scopes,[false]);
  const {sync}=await save.json();
  assert.equal(sync.mode,'delta');
  assert.ok(sync.revision>before.revision);
  assert.equal(sync.changes.replace.worldbooks[0].name,'街角');
  assert.deepEqual(sync.changes.upsertMessages,[]);
  assert.deepEqual(sync.changes.deleteMessageIds,[]);
  const refreshed=await (await fetch(origin+'/api/sync?cursor='+encodeURIComponent(before.cursor),{headers:{Cookie:cookie}})).json();
  assert.equal(refreshed.changes.replace.worldbooks[0].name,'街角');
  assert.equal(MessageStore.readState(app.db).messages[0].content,'留在聊天里的内容');
});
