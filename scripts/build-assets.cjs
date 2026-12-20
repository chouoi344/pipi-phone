// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
const fs = require('node:fs/promises');
const path = require('node:path');
const {createHash} = require('node:crypto');
const target = ['chrome74', 'safari14'];
const normalize = text => text.replace(/\r\n/g, '\n');
const digest = bytes => createHash('sha256').update(bytes).digest('hex').slice(0, 16);
const stylesheet = /<link\b[^>]*\brel="stylesheet"[^>]*>/gi;

function sourceManifest(html) {
  const styles = [...html.matchAll(stylesheet)]
    .map(([tag]) => /\shref="([^"?]+)(?:\?[^"\s]*)?"/.exec(tag)?.[1]).filter(Boolean);
  const scripts = [...html.matchAll(/<script\b([^>]*)\ssrc="([^"?]+)(?:\?[^"\s]*)?"[^>]*><\/script>/gi)]
    .map(([tag, attributes, file]) => ({tag, file, defer: /\bdefer\b/.test(attributes)}));
  return {styles, scripts};
}

const {inlineScriptHashes}=require('../lib/android-assets.cjs');

function resolveStyleUrls(css, source, input) {
  return css.replace(/url\(\s*(["']?)([^"')]+)\1\s*\)/gi, (original, quote, value) => {
    if (/^(?:[a-z][a-z\d+.-]*:|#)/i.test(value)) return original;
    const url = new URL(value, 'http://localhost' + source);
    const bytes = input?.get(url.pathname);
    // Moon uses small SVG masks in place of the underlying icons. Package them
    // with their CSS so a slow WebView does not paint empty navigation buttons.
    if (bytes && bytes.length <= 512 && /^\/skins\/moon\/[a-z-]+\.svg$/.test(url.pathname) && !url.hash && !url.search) {
      return 'url("data:image/svg+xml;base64,' + bytes.toString('base64') + '")';
    }
    if (bytes && !url.pathname.endsWith('.html')) url.searchParams.set('v', digest(bytes));
    return 'url(' + quote + url.pathname + url.search + url.hash + quote + ')';
  });
}

function bundle(input) {
  const read = name => {
    if (!input.has(name)) throw Error('Missing static build source: ' + name);
    return normalize(input.get(name).toString('utf8'));
  };
  const template = read('/index.html');
  const sources = sourceManifest(template);
  // Custom publicDir fixtures without a build marker keep their source entry.
  if (!template.includes('<!-- pipi:bundle -->')) {
    return {files: new Map(input), packaged: new Map(input), scriptHashes: inlineScriptHashes(template), sources, bundled: false};
  }

  const {transformSync} = require('esbuild');
  const generated = new Map();
  function add(name, code) {
    const bytes = Buffer.from(code);
    generated.set(name, bytes);
    return name + '?v=' + digest(bytes);
  }
  const css = sources.styles.map(file => resolveStyleUrls(read(file), file, input)).join('\n');
  const appCss = add('/dist/app.css', transformSync(css, {
    loader: 'css', target, charset: 'utf8', minifyWhitespace: true, legalComments: 'inline'
  }).code);

  // The early IndexedDB reader keeps its own URL so it can start before the UI.
  // WebView 74 parses these files before or independently of the main bundle.
  // Preserve their root URLs for existing service-worker scopes and cache keys.
  for (const name of ['/local-cache.js', '/sw.js']) {
    if (!input.has(name)) continue;
    const dexie = name === '/local-cache.js'
      ? require('node:fs').readFileSync(require.resolve('dexie'), 'utf8') + '\n;'
      : '';
    add(name, transformSync(dexie + read(name), {
      loader:'js', target, charset:'utf8', minifyWhitespace:true, legalComments:'inline'
    }).code);
  }
  const appScripts = sources.scripts.filter(({file}) => file !== '/local-cache.js');
  // Compile the browser entry as ESM so dual-use source modules use their browser branches.
  const js = appScripts.map(({file}) => ';(function(){\n' + read(file) + '\n})();').join('\n') + '\nexport {};';
  const app = add('/dist/app.bundle.js', transformSync(js, {
    loader: 'js', format: 'iife', target, charset: 'utf8', minify: true, legalComments: 'inline',
    define: {module: 'undefined'},
    banner: '/*! Pipi Phone · SPDX-License-Identifier: AGPL-3.0-only */'
  }).code);

  let firstSheet = true;
  let html = template.replace('<!-- pipi:bundle -->', '')
    .replace(stylesheet, () => {
      if (!firstSheet) return '';
      firstSheet = false;
      return '<link rel="stylesheet" href="' + appCss + '">';
    });
  for (const {tag} of appScripts) html = html.replace(tag, '');
  html = html.replace('</body>', '  <script defer src="' + app + '"></script>\n</body>');
  generated.set('/index.html', Buffer.from(html));

  const files = new Map([...input, ...generated]);
  const consumed = new Set([...sources.styles, ...appScripts.map(({file}) => file), '/life-preview.html']);
  const packaged = new Map([...files].filter(([name]) => !consumed.has(name)));
  return {files, packaged, scriptHashes: inlineScriptHashes(html), sources, bundled: true};
}

async function writeRelease(output,{dev=false,source}={}){
  const release=await require('../lib/android-assets.cjs').compile(source,{dev});
  let previous;
  try{previous=JSON.parse(await fs.readFile(path.join(output,'bundle.json'),'utf8'));}catch(error){if(error.code!=='ENOENT')throw error;}
  // Only retire files owned by the previous generated manifest. This lets a
  // debug/release rebuild switch back without shipping obsolete source files.
  for(const name of Object.keys(previous?.assets||{}))if(!release.packaged.has(name)){
    const target=path.resolve(output,name.slice(1));
    if(!target.startsWith(path.resolve(output)+path.sep))throw Error('Invalid generated asset path: '+name);
    await fs.rm(target,{force:true});
  }
  for(const [name,item]of release.packaged){const target=path.join(output,name.slice(1));await fs.mkdir(path.dirname(target),{recursive:true});await fs.writeFile(target,item.bytes);}
  await fs.writeFile(path.join(output,'bundle.json'),JSON.stringify(release.android)+'\n');
  return release;
}
async function writePrebuilt(output,{source}={}){
  const release=await require('../lib/android-assets.cjs').compile(source,{dev:false}),generated={},precompressed={format:1,quality:10,files:{}},zlib=require('node:zlib');
  for(const [name,item]of release.files)if(name==='/index.html'||name==='/local-cache.js'||name==='/sw.js'||name.startsWith('/dist/')){
    const target=path.join(output,name.slice(1));await fs.mkdir(path.dirname(target),{recursive:true});await fs.writeFile(target,item.bytes);generated[name]=item.version;
    if(item.bytes.length>1024){
      // One encoder at a time, before serving. Android writeRelease never writes sidecars.
      const bytes=zlib.brotliCompressSync(item.bytes,{params:{[zlib.constants.BROTLI_PARAM_QUALITY]:precompressed.quality,[zlib.constants.BROTLI_PARAM_SIZE_HINT]:item.bytes.length}});
      if(bytes.length<item.bytes.length){await fs.writeFile(target+'.br',bytes);precompressed.files[name]={sourceVersion:item.version,sha256:createHash('sha256').update(bytes).digest('hex'),bytes:bytes.length};}
    }
  }
  await fs.writeFile(path.join(output,'release.json'),JSON.stringify({format:1,sourceHash:release.sourceHash,buildHash:release.buildHash,scriptHashes:release.scriptHashes,packaged:[...release.packaged.keys()],generated,precompressed})+'\n');
  return release;
}
if(require.main===module){
  const args=process.argv.slice(2),at=args.indexOf('--out'),from=args.indexOf('--source'),prebuild=args.includes('--prebuild'),output=at<0?path.resolve(__dirname,prebuild?'../build/web-assets':'../android/app/src/main/assets/phone'):path.resolve(args[at+1]);
  (prebuild?writePrebuilt:writeRelease)(output,{dev:process.env.PIPI_DEV_UNBUNDLED==='1',source:from<0?undefined:path.resolve(args[from+1])}).then(result=>console.log(JSON.stringify({output,bundled:result.bundled,sha256:result.android.sha256,files:result.packaged.size}))).catch(error=>{console.error(error);process.exitCode=1;});
}
module.exports={bundle,writeRelease,writePrebuilt,sourceManifest,inlineScriptHashes};
