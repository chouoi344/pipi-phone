// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
const fs=require('node:fs'),path=require('node:path'),Media=require('./media-store.cjs');
const ImageProcessor=require('./image-processor.cjs');
const stores=new Map();
function create(dataDir,processor){
  const pending=new Map(),cache=new Map(),queue=[];let active=0;
  async function generate(file,size){
    const buffer=await ImageProcessor.makeThumbnail(await fs.promises.readFile(file.path),size,processor);
    if(!buffer)return null;
    if(!Media.describeMediaFile(dataDir,file.filename))return null;
    // Content-addressed derivatives use the existing orphan GC and are regenerated on demand.
    const url=Media.saveImage(dataDir,buffer);return url.slice('/api/media/'.length);
  }
  function drain(){
    while(active<2&&queue.length){
      const {file,size,key,resolve,reject}=queue.shift();active++;
      generate(file,size).then(filename=>{
        if(filename){cache.delete(key);cache.set(key,filename);if(cache.size>512)cache.delete(cache.keys().next().value);}
        resolve(filename?Media.describeMediaFile(dataDir,filename):null);
      },error=>{
        if(/corrupt|unsupported image|invalid image|bad seek|truncated|premature|unable to decode|Input buffer/i.test(error.message))resolve(null);
        else reject(error);
      }).finally(()=>{active--;pending.delete(key);drain();});
    }
  }
  function get(ref,size){
    if(processor===null||(!processor&&!ImageProcessor.hasThumbnailSupport())||!Media.isMediaUrl(ref))return Promise.resolve(null);
    const file=Media.describeMediaFile(dataDir,ref.slice('/api/media/'.length));
    if(!file||!['image/jpeg','image/png','image/webp'].includes(file.mime))return Promise.resolve(null);
    const key=file.filename+':'+size,cached=cache.get(key),ready=cached&&Media.describeMediaFile(dataDir,cached);
    if(ready)return Promise.resolve(ready);
    if(pending.has(key))return pending.get(key);
    if(pending.size>=32)return Promise.resolve(null);
    const work=new Promise((resolve,reject)=>queue.push({file,size,key,resolve,reject}));pending.set(key,work);drain();return work;
  }
  return {get,async close(){while(pending.size)await Promise.allSettled([...pending.values()]);cache.clear();}};
}
function get(dataDir,ref,size){const key=path.resolve(dataDir);if(!stores.has(key))stores.set(key,create(key));return stores.get(key).get(ref,size);}
async function close(dataDir){const key=path.resolve(dataDir),store=stores.get(key);if(store){await store.close();stores.delete(key);}}
module.exports={get available(){return ImageProcessor.hasThumbnailSupport();},create,get,close};
