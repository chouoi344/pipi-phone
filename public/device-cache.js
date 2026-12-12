// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
(() => {
  const loopback=location.protocol==='http:'&&/^(?:localhost|[^.]+\.localhost|127(?:\.\d{1,3}){3}|\[::1\])$/.test(location.hostname);
  if(!window.isSecureContext||location.protocol!=='https:'&&!loopback||/PipiPhoneAndroid\/|; wv\)/.test(navigator.userAgent))return;
  const worker=navigator.serviceWorker;
  if(!worker)return;
  let scope='';
  function send(type,value){
    const target=worker.controller;
    if(target)target.postMessage({type,scope:value});
  }
  function acknowledged(type,value){
    const target=worker.controller;
    if(!target)return Promise.resolve(false);
    const channel=new MessageChannel();
    return new Promise(resolve=>{
      // Previous workers can remain in control while the new version installs.
      const finish=ok=>{clearTimeout(timer);channel.port1.close();resolve(ok);};
      const timer=setTimeout(()=>finish(false),type==='pipi-clear'?5000:250);
      channel.port1.onmessage=event=>finish(event.data===true);
      target.postMessage({type,scope:value},[channel.port2]);
    });
  }
  function loadedPrograms(){
    const target=worker.controller;
    if(!target)return;
    const urls=[...document.querySelectorAll('script[src],link[rel="stylesheet"][href]')]
      .filter(node=>!node.disabled&&(!node.media||matchMedia(node.media).matches))
      .map(node=>node.src||node.href).filter(url=>{
        const path=new URL(url).pathname;
        return path.startsWith('/dist/')||path==='/local-cache.js';
      });
    if(urls.length){
      // A first visit may stop at the conversation list. Include the compose
      // icons from this build as well as graphics loaded before worker control.
      const visuals=new Set();
      for(const key of ['voice','smile','add','keyboard']){
        const asset=window.Pipi?.icons?.[key]?.match(/\/icons\/ui\/[\w-]+\.svg\?v=\d+\.\d+\.\d+/)?.[0];
        if(asset)visuals.add(location.origin+asset);
      }
      try{
        for(const {name} of window.performance?.getEntriesByType?.('resource')||[]){
          if(!name.startsWith(location.origin+'/'))continue;
          const url=new URL(name);
          if(/^\/(?:icons|skins\/moon|vendor\/native-icons)\/[\w/-]+\.(?:webp|svg)$/.test(url.pathname)&&
             /^\?v=(?:[a-f0-9]{16}|\d{1,4}\.\d{1,4}\.\d{1,4})$/.test(url.search))visuals.add(url.href);
        }
      }catch{/* Resource timing is optional. Always send the program manifest. */}
      target.postMessage({type:'pipi-programs',urls,visuals:[...visuals].slice(0,48)});
    }
  }
  window.PipiDeviceCache={
    bind(value){
      if(!/^[a-f0-9]{64}$/.test(value))return Promise.resolve(false);
      scope=value;
      return acknowledged('pipi-bind',value);
    },
    clear(){
      const old=scope;scope='';
      return old?acknowledged('pipi-clear',old):Promise.resolve(true);
    }
  };
  worker.addEventListener('controllerchange',()=>{if(scope)send('pipi-bind',scope);loadedPrograms();});
  if(document.readyState==='complete')loadedPrograms();else window.addEventListener('load',loadedPrograms,{once:true});
  worker.register('/sw.js',{scope:'/'}).catch(error=>console.warn('浏览器本机缓存未启用',error));
})();
