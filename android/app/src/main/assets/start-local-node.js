// Runs on the owning NodeRuntime thread before application modules are loaded.
process.on('unhandledRejection',error=>console.error('Unhandled local rejection:',error?.stack||String(error)));
(async function start(config) {
  process.env.TMPDIR=config.cache;
  process.env.TZ=config.zone;
  process.env.PIPI_LOCAL_MODE='1';
  process.env.PIPI_WEATHER_MODE=['metno','personal'].includes(config.weatherMode??'metno')?'metno':'offline';
  delete process.env.PIPI_OPEN_METEO_API_KEY;
  process.env.DATA_DIR=config.data;
  const tmpdir=()=>config.cache;
  tmpdir[Symbol.toPrimitive]=tmpdir;
  process.getBuiltinModule('node:os').tmpdir=tmpdir;
  const load=process.getBuiltinModule('node:module').createRequire(config.app+'/server.cjs');
  const app=load('./server.cjs').createApp({localMode:true,localGateSecret:config.secret,phoneProfile:config.phoneProfile,dataDir:config.data,host:'127.0.0.1',publicDir:config.app+'/phone'});
  try {
    for(const port of [28766,28767,28768,28769,28770,0]){
      try {const address=await app.listen(port,'127.0.0.1');pipiNodeReady(address.port);return;}
      catch(error){if(error.code!=='EADDRINUSE'||port===0)throw error;}
    }
  }catch(error){await app.close();throw error;}
})(pipiNodeConfig).catch(error=>pipiNodeFailed(error?.code==='PHONE_LEGACY_LIMIT'?'PHONE_LEGACY_LIMIT':String(error.stack||error)));
