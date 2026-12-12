// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
const fs = require('node:fs/promises');
const path = require('node:path');
const {createHash} = require('node:crypto');
const os=require('node:os'),{execFile}=require('node:child_process'),{promisify}=require('node:util');
const execute=promisify(execFile);
const unbrotli=promisify(require('node:zlib').brotliDecompress);

const root = path.join(__dirname, '..', 'public');
const webRoot = path.join(__dirname, '..', 'src', 'web');
const textAsset = /\.(?:css|js|html|json|md|svg|txt|webmanifest)$|(?:^|[-/])LICENSE$/i;
async function filesUnder(directory, prefix = '') {
  const entries = await fs.readdir(directory, {withFileTypes: true});
  const files = await Promise.all(entries.map(entry => {
    const name = prefix + entry.name;
    if (entry.isDirectory()) return filesUnder(path.join(directory, entry.name), name + '/');
    return entry.isFile() ? [name] : [];
  }));
  return files.flat();
}

async function fingerprint(directory = root, visit) {
  const hash = createHash('sha256');
  for (const name of (await filesUnder(directory)).sort()) {
    hash.update(name + '\n');
    const bytes = await fs.readFile(path.join(directory, name));
    if (visit) visit(name, bytes);
    // Git can check the same web source out with CRLF on Windows and LF on Linux.
    // latin1 maps each byte to one character, so only those newline pairs change.
    if (textAsset.test(name) && bytes.includes(13)) hash.update(bytes.toString('latin1').replace(/\r\n/g, '\n'), 'latin1');
    else hash.update(bytes);
    hash.update('\n');
  }
  return {sha256: hash.digest('hex')};
}

// Freeze the public files for this process so immutable URLs always serve the bytes they identify.
function asset(bytes) {
  return {bytes, version: createHash('sha256').update(bytes).digest('hex').slice(0, 16)};
}

async function readSource(directory){
  const source = new Map();
  const normalized = (name, bytes) => textAsset.test(name)
    ? Buffer.from(bytes.toString('utf8').replace(/\r\n/g,'\n')) : bytes;
  const publicStamp = await fingerprint(directory, (name, bytes) => source.set('/' + name, normalized(name, bytes)));
  if (directory !== root && !source.get('/index.html')?.includes('href="/tokens.css"')) {
    return {source, sourceHash:publicStamp.sha256};
  }
  const webStamp = await fingerprint(webRoot, (name, bytes) => {
    if (name === 'styles/tokens.css') source.set('/tokens.css', normalized(name, bytes));
    if (/^(?:core|app)\/[\w-]+\.js$/.test(name)) source.set('/' + name, normalized(name, bytes));
  });
  const sourceHash = createHash('sha256').update(publicStamp.sha256 + '\n' + webStamp.sha256).digest('hex');
  return {source, sourceHash};
}
async function buildHash(){
  const hash=createHash('sha256');
  for(const file of [__filename,path.join(__dirname,'../scripts/build-assets.cjs'),path.join(__dirname,'../package-lock.json')])hash.update((await fs.readFile(file,'utf8')).replace(/\r\n/g,'\n'));
  return hash.digest('hex');
}
function finish(built){
  const files = new Map([...built.files].map(([name,bytes])=>[name,asset(bytes)]));
  const template = files.get('/index.html').bytes.toString('utf8');
  const page = template.replace(/(\s(?:data-href|href|src)\s*=\s*)(["'])([^"']+)\2/gi, (original, attribute, quote, value) => {
    if (/^(?:[a-z][a-z0-9+.-]*:|\/\/|#|\?)/i.test(value)) return original;
    const url = new URL(value.replaceAll('&amp;', '&'), 'http://localhost');
    const target = files.get(url.pathname);
    if (!target) return original;
    url.searchParams.set('v', target.version);
    return attribute + quote + url.pathname + url.search.replaceAll('&', '&amp;') + url.hash + quote;
  });
  files.set('/index.html', asset(Buffer.from(page)));
  // The isolated workbench needs exactly the same modules, styles and CSP
  // hashes as the real shell. It stays outside the production asset list.
  if (files.has('/life-preview.html')) {
    const preview = page.replace('<body>', '<body data-initial-view="life-workbench">')
      .replace('<title>屁屁机</title>', '<title>屁屁机 · 生活隔离验收</title>');
    files.set('/life-preview.html', asset(Buffer.from(preview)));
  }
  const packaged=new Map([...built.packaged.keys()].map(name=>[name,files.get(name)]));
  const hash=createHash('sha256');
  for(const [name,item]of [...packaged].sort(([a],[b])=>a.localeCompare(b,'en'))){hash.update(name.slice(1)+'\n');hash.update(item.bytes);hash.update('\n');}
  const android={sha256:hash.digest('hex'),assets:Object.fromEntries([...packaged].map(([name,item])=>[name,item.version]))};
  return {android, files,packaged,scriptHashes:built.scriptHashes,bundled:built.bundled};
}
// Build tools call this in their own short-lived process. A live server never
// parses the CSS AST or retains that compiler's allocation high-water mark.
async function compile(directory=root,{dev=false}={}){
  const {source,sourceHash}=await readSource(directory);
  const {bundle, inlineScriptHashes} = require('../scripts/build-assets.cjs');
  const built=dev?{files:source,packaged:source,scriptHashes:inlineScriptHashes(source.get('/index.html').toString()),bundled:false}:bundle(source);
  return {...finish(built),sourceHash,buildHash:await buildHash()};
}
const defaultBuildDir=path.join(__dirname,'../build/web-assets');
async function prepared(buildDir,sourceHash,compilerHash){
  let info;
  try{info=JSON.parse(await fs.readFile(path.join(buildDir,'release.json'),'utf8'));}
  catch(error){if(error.code==='ENOENT'||error instanceof SyntaxError)return null;throw error;}
  if(info.format!==1||info.sourceHash!==sourceHash||info.buildHash!==compilerHash)return null;
  if(!Array.isArray(info.packaged)||!Array.isArray(info.scriptHashes)||!info.generated||typeof info.generated!=='object')return null;
  const generated=new Map();
  for(const [name,version]of Object.entries(info.generated)){
    if(!/^\/(?:index\.html|local-cache\.js|sw\.js|dist\/[a-z0-9.-]+\.(?:css|js))$/.test(name)||!/^[a-f0-9]{16}$/.test(version))return null;
    let bytes;
    try{bytes=await fs.readFile(path.join(buildDir,name.slice(1)));}catch(error){if(error.code==='ENOENT')return null;throw error;}
    if(asset(bytes).version!==version)return null;
    generated.set(name,bytes);
  }
  if(!generated.has('/index.html'))return null;
  const compressed=new Map(),precompressed=info.precompressed;
  // Sidecars are optional web-server representations. Old manifests and damaged
  // sidecars retain the verified source snapshot and its ordinary compression.
  if(precompressed?.format===1&&precompressed.files&&typeof precompressed.files==='object')for(const [name,entry]of Object.entries(precompressed.files)){
    const original=generated.get(name);
    if(!original||entry?.sourceVersion!==asset(original).version||!Number.isSafeInteger(entry.bytes)||entry.bytes<=0||entry.bytes>=original.length||typeof entry.sha256!=='string'||!/^[a-f0-9]{64}$/.test(entry.sha256))continue;
    let bytes;
    try{bytes=await fs.readFile(path.join(buildDir,name.slice(1)+'.br'));}catch(error){if(error.code==='ENOENT')continue;throw error;}
    if(bytes.length!==entry.bytes||createHash('sha256').update(bytes).digest('hex')!==entry.sha256)continue;
    let decoded;
    try{decoded=await unbrotli(bytes,{maxOutputLength:original.length});}catch{continue;}
    if(!decoded.equals(original))continue;
    compressed.set(name,{bytes,version:entry.sha256.slice(0,16),sourceVersion:entry.sourceVersion});
  }
  return {...info,generated,compressed};
}
async function isolated(directory,sourceHash,compilerHash){
  const temporary=await fs.mkdtemp(path.join(os.tmpdir(),'pipi-static-build-'));
  try{
    await execute(process.execPath,[path.join(__dirname,'../scripts/build-assets.cjs'),'--prebuild','--source',directory,'--out',temporary],{windowsHide:true,maxBuffer:1024*1024,env:{...process.env,PIPI_DEV_UNBUNDLED:'0'}});
    return await prepared(temporary,sourceHash,compilerHash);
  }finally{await fs.rm(temporary,{recursive:true,force:true});}
}
async function loadRelease(directory,dev,buildDir){
  for(let attempt=0;attempt<3;attempt++){
    const {source,sourceHash}=await readSource(directory);
    if(dev||!source.get('/index.html').includes('<!-- pipi:bundle -->')){
      const scriptHashes = require('../scripts/build-assets.cjs').inlineScriptHashes(source.get('/index.html').toString());
      return {...finish({files:source,packaged:source,scriptHashes,bundled:false}),buildSource:'source'};
    }
    const compilerHash=await buildHash();
    let built=await prepared(buildDir,sourceHash,compilerHash),buildSource='prebuilt';
    if(!built){built=await isolated(directory,sourceHash,compilerHash);buildSource='worker';}
    if(!built)continue; // Source changed while the compiler was reading it.
    const files=new Map([...source,...built.generated]);
    if(built.packaged.some(name=>!files.has(name)))throw Error('Invalid generated asset manifest');
    const result=finish({files,packaged:new Map(built.packaged.map(name=>[name,files.get(name)])),scriptHashes:built.scriptHashes,bundled:true});
    for(const [name,encoded]of built.compressed){const item=result.files.get(name);if(item?.version===encoded.sourceVersion)item.encodings={br:encoded};}
    return {...result,buildSource};
  }
  throw Error('Static sources changed repeatedly during startup; retry after the edit completes');
}

const cached=new Map();
function release(directory = root,{dev=process.env.PIPI_DEV_UNBUNDLED==='1',buildDir=defaultBuildDir}={}) {
  if (directory !== root) return loadRelease(directory,dev,buildDir);
  const key=dev+'\n'+buildDir;
  if (!cached.has(key)) {
    cached.set(key,loadRelease(root,dev,buildDir).catch(error => {
      cached.delete(key);
      throw error;
    }));
  }
  return cached.get(key);
}

function inlineScriptHashes(html) {
  return [...html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/gi)]
    .filter(([, attributes, code]) => code.trim() && !/\bsrc\s*=/.test(attributes))
    .map(([, , code]) => "'sha256-" + createHash('sha256').update(code).digest('base64') + "'");
}
async function localRelease(directory){
  const android=JSON.parse(await fs.readFile(path.join(directory,'bundle.json'),'utf8'));
  const entries=await Promise.all(Object.entries(android.assets).map(async ([name,version])=>{
    const bytes=await fs.readFile(path.join(directory,name.slice(1)));
    return [name,{bytes,version}];
  }));
  const files=new Map(entries),scriptHashes=inlineScriptHashes(files.get('/index.html').bytes.toString('utf8'));
  return {android,files,scriptHashes,bundled:true};
}
async function manifest() {
  return (await release()).android;
}
module.exports = {fingerprint, manifest, release,compile,localRelease,inlineScriptHashes};
