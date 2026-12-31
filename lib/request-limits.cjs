// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
const {isIPv6}=require('node:net');
function clientKey(clientAddr){
  const addr=String(clientAddr||'').split('%')[0];
  if(!isIPv6(addr)||addr.includes('.'))return clientAddr;
  const [head,tail='']=addr.toLowerCase().split('::'),left=head?head.split(':'):[],right=addr.includes('::')&&tail?tail.split(':'):[];
  const groups=addr.includes('::')?[...left,...Array(8-left.length-right.length).fill('0'),...right]:left;
  return groups.slice(0,4).map(g=>parseInt(g,16).toString(16)).join(':')+'::/64';
}
// One account owns one installation today. Always use the authenticated
// principal, never an address, cookie, or a client-supplied identifier.
function tierFor(method,path,action,params){
  if(method==='GET'){
    if(['/api/sse','/api/events','/api/sse/ping'].includes(path))return 'T3';
    if(path==='/api/sync'||(path==='/api/messages'&&!params?.get('beforeId')&&!params?.get('afterId')&&!params?.get('aroundId')))return 'latest';
    if(path==='/api/messages')return 'history';
    if(path.startsWith('/api/messages/'))return 'T2';
  }
  if(method==='POST'){
    if(/^\/api\/chat\/runs\/[\w-]{8,100}\/cancel$/.test(path)||['/api/chat','/api/chat/send','/api/chat/retry','/api/chat/edit-retry','/api/engine/chat-cancel'].includes(path))return 'T1';
    if(path==='/api/action'&&action==='conversation.read')return 'read';
    if(path==='/api/media/upload')return 'T4';
  }
}
const tiers={
  T1:{burst:20,interval:1000},
  // Let the visible conversation and its read cursor each keep pace with
  // chat. Scrolling or searching older pages cannot spend either allowance.
  latest:{burst:20,interval:1000},
  read:{burst:20,interval:1000},
  // Short, indexed pages can be read in succession. Keep expensive searches
  // and exports on the original budget even during a long scroll.
  history:{burst:12,interval:500},
  T2:{burst:5,interval:3000},
  T3:{minute:15},
  // One photo may upload both an original and a preview. Match 0.16.3's
  // per-minute allowance without pacing the individual files in a batch.
  // The upload queue still bounds simultaneous decoding and disk writes.
  T4:{minute:180}
};
function create({now=Date.now}={}){
  const buckets=new Map(),active=new Map();
  function blocked(retryAfter){return Object.assign(new Error(`请求过多，请 ${retryAfter} 秒后重试`),{status:429,code:'RATE_LIMIT',retryAfter});}
  function current(key){
    const item=buckets.get(key);
    if(item&&item.until<=now()){buckets.delete(key);return;}
    return item;
  }
  function check(key,max){
    const item=current(key);
    if(item&&item.n>=max){
      const retryAfter=Math.max(1,Math.ceil((item.until-now())/1000));
      throw blocked(retryAfter);
    }
  }
  function record(key,window){
    const item=current(key);
    if(item){item.n++;return;}
    if(buckets.size>=5000){
      for(const [k,v]of buckets)if(v.until<=now())buckets.delete(k);
      if(buckets.size>=5000)buckets.delete(buckets.keys().next().value);
    }
    buckets.set(key,{n:1,until:now()+window});
  }
  function consume(key,max=15,window=60000){check(key,max);record(key,window);}
  async function attempt(key,max,operation){
    check(key,max);
    const running=active.get(key)||0;
    if((current(key)?.n||0)+running>=max)throw blocked(1);
    active.set(key,running+1);
    try{return await operation();}
    finally{const remaining=active.get(key)-1;if(remaining)active.set(key,remaining);else active.delete(key);}
  }
  const users=new Map();
  function consumeTier(userId,tier){
    const {burst,interval,minute}=tiers[tier],key=tier+':'+userId,at=now();
    const row=users.get(key)||{credit:burst*interval,at,times:[]};
    let wait=0;
    if(burst){
      // Keep credit in integer milliseconds so partial refills never lose a token.
      row.credit=Math.min(burst*interval,row.credit+Math.max(0,at-row.at));
      if(row.credit<interval)wait=interval-row.credit;
    }
    row.at=at;
    if(minute){
      while(row.times.length&&row.times[0]<=at-60000)row.times.shift();
      if(row.times.length>=minute)wait=Math.max(wait,row.times[0]+60000-at);
    }
    if(wait>0)throw Object.assign(blocked(Math.max(1,Math.ceil(wait/1000))),{tier});
    if(burst)row.credit-=interval;
    if(minute)row.times.push(at);
    if(users.size>=5000)for(const [k,v] of users)if(at-v.at>=60000)users.delete(k);
    users.set(key,row);
  }
  return {consumeTier,consume,check,record,attempt,clear:key=>buckets.delete(key)};
}
module.exports={create,clientKey,tierFor};
