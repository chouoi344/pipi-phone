// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
// Explicit public allowlist. Never copy an arbitrary working tree or runtime data.
const fs = require('node:fs');
const path = require('node:path');
const base = path.resolve(__dirname, '..');
const file = 'public/license-notices.json';
const entries = [
  ['屁屁机 · AGPLv3', 'LICENSE'],
  ['早期代码 · MIT', 'LICENSE-MIT.txt'],
  ['第三方来源与改动', 'THIRD_PARTY_NOTICES.md'],
  ['界面 · WeUI 及 WeUI 图标', 'public/vendor/WeUI-LICENSE.txt'],
  ['图标 · Lucide', 'public/icons/ui/LUCIDE-LICENSE.txt'],
  ['图标 · Feather', 'legal/common/Feather-MIT.txt'],
  ['图标 · Material Design Icons', 'public/vendor/native-icons/MDI-LICENSE','public/vendor/native-icons/APACHE-2.0.txt'],
  ['经典表情 · Noto Emoji', 'public/icons/EMOJI-NOTO-APACHE-2.0.txt'],
  ['水滴表情 · Fluent Emoji', 'public/icons/EMOJI-FLUENT-MIT.txt'],
  ['界面 · fake-world', 'legal/common/fake-world-GPL-3.0.txt'],
  ['参考 · WeChatSwift', 'public/vendor/wechat-swift/LICENSE'],
  ['参考 · WeChat', 'public/vendor/mike-wechat/LICENSE'],
  ['离线缓存 · Dexie', 'legal/common/dexie-4.4.7-NOTICE','legal/common/dexie-4.4.7-LICENSE'],
  ['数据 · Models.dev', 'legal/common/models.dev-MIT.txt'],
  ['数据 · Astronomy Engine', 'legal/common/astronomy-engine-MIT.txt'],
  ['天气 · MET Norway', 'legal/common/met-norway-CC-BY-4.0.txt'],
  ['数据 · 城市坐标', 'legal/common/pyecharts-coordinates-MIT.txt'],
  ['数据 · 行政区划', 'legal/common/modood-WTFPL-2.0.txt'],
  ['生活引擎 · 拟人生活', 'legal/common/life-NOTICE.txt','legal/common/astrbot_plugin_life-GPL-3.0.txt'],
  ['生活引擎 · 照片', 'legal/common/life-photo-NOTICE.md'],
  ['生活引擎 · 日程', 'legal/common/life-schedule-NOTICES.md'],
  ['生活引擎 · 语音', 'legal/common/life-voice-MIT.txt'],
  ['生活引擎 · 空间', 'legal/common/life-qzone-NOTICES.md','legal/common/life-qzone-GPL-3.0.txt'],
  ['安卓 · Javet', 'legal/android/javet-5.0.11/LICENSE'],
  ['安卓 · Node.js', 'legal/android/javet-5.0.11/LICENSE.node'],
  ['安卓 · V8', 'legal/android/javet-5.0.11/LICENSE.v8'],
  ['服务器 · Caddy', 'legal/server/caddy-2.11.9-LICENSE'],
  ['服务器 · Go 运行时', 'legal/server/Go-LICENSE','legal/server/Go-PATENTS'],
  ['服务器 · Caddy 依赖', 'legal/server/caddy-2.11.9-MODULE-NOTICES.txt'],
  ['服务器 · web-push', 'legal/server/web-push-3.6.7-LICENSE'],
  ['服务器 · web-push 依赖', 'legal/server/web-push-3.6.7-DEPENDENCY-NOTICES.txt'],
  ['服务器 · sharp', 'legal/server/sharp-0.35.5-LICENSE'],
  ['服务器 · libvips 及编解码器', 'legal/server/sharp-libvips-1.3.4-THIRD-PARTY-NOTICES.md'],
  ['服务器 · 图片库来源及许可', 'legal/server/sharp-libvips-1.3.4-SOURCES-AND-LICENSES.txt'],
  ['服务器 · LGPLv3', 'legal/server/LGPL-3.0.txt'],
  ['服务器 · GPLv3', 'legal/server/GPL-3.0.txt'],
  ['服务器 · @img/colour', 'legal/server/@img-colour-1.1.0-LICENSE.md'],
  ['服务器 · detect-libc', 'legal/server/detect-libc-2.1.2-LICENSE'],
  ['服务器 · semver', 'legal/server/semver-7.8.6-LICENSE']
];
function generate(root=base){
  function read(name){
    const fp=path.join(root,name);
    const rel=path.relative(fs.realpathSync(root),fs.realpathSync(fp));
    if(rel.startsWith('..')||path.isAbsolute(rel))throw Error('Unexpected license path: '+name);
    const text=fs.readFileSync(fp,'utf8').replace(/\r\n/g,'\n');
    if(!text.trim()||text.includes('\u0000'))throw Error('Invalid license: '+name);
    return text;
  }
  const notices=entries.map(([name,...paths])=>{
    let text=paths.map(read).join('\n\n');
    if(paths[0]==='public/vendor/WeUI-LICENSE.txt')text='weui-icon v1.0.2\nCopyright 2021 Tencent, Inc.\nMIT\n\n'+text;
    return {name,text};
  });
  return JSON.stringify({notices})+'\n';
}
function check(root=base){
  if(fs.readFileSync(path.join(root,file),'utf8').replace(/\r\n/g,'\n')!==generate(root)){
    throw Error('声明与当前源码不一致，请运行 node scripts/build-license-notices.cjs');
  }
}
if(require.main===module){
  if(process.argv.includes('--check'))check();
  else fs.writeFileSync(path.join(base,file),generate());
  console.log(entries.length+' 组许可 · '+file);
}
module.exports={entries,generate,check,file};
