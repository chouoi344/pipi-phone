// SPDX-License-Identifier: AGPL-3.0-only
'use strict';

// The key belongs only to this request closure, never to a saved weather object.
function service(get, env=process.env) {
  const mode=env.PIPI_WEATHER_MODE?.trim().toLowerCase()||'metno';
  const key=(env.PIPI_OPEN_METEO_API_KEY||'').trim();
  if(mode==='offline')return {disabled:'已设置为离线天气'};
  if(['metno','personal'].includes(mode)&&!key)return {mode:'metno'};
  if(mode!=='commercial')return {disabled:'天气服务配置不一致，已暂停联网'};
  if(!/^[\x21-\x7e]{1,512}$/.test(key))return {disabled:'商用天气服务未配置有效密钥'};
  function request(endpoint,params){
    return get('https://'+endpoint+'?'+params+'&apikey='+encodeURIComponent(key));
  }
  return {
    mode,
    cached(entry){return entry?.mode===mode?entry:undefined;},
    geocode(city,count=8){
      return request('customer-geocoding-api.open-meteo.com/v1/search',
        'name='+encodeURIComponent(city)+'&count='+count+'&language=zh&format=json');
    },
    forecast(lat,lon,hourly=true){
      const hours=hourly?'&hourly=temperature_2m,weather_code,precipitation_probability':'';
      return request('customer-api.open-meteo.com/v1/forecast',
        'latitude='+encodeURIComponent(lat)+'&longitude='+encodeURIComponent(lon)+
        '&current=temperature_2m,weather_code'+hours+
        '&daily=weather_code,temperature_2m_max,temperature_2m_min,precipitation_probability_max'+
        '&timezone=auto&forecast_days='+(hourly?2:1));
    }
  };
}
module.exports={service};
