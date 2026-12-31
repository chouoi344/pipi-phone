// SPDX-License-Identifier: AGPL-3.0-only
'use strict';

const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');

const src=path.resolve(__dirname,'../android/app/src');
const activities=fs.readdirSync(src).flatMap(flavor=>{
  const file=path.join(src,flavor,'AndroidManifest.xml');
  if(!fs.existsSync(file))return [];
  const xml=fs.readFileSync(file,'utf8').replace(/<!--[\s\S]*?-->/g,'');
  return [...xml.matchAll(/<activity\s+[^>]*>/g)].map(([tag])=>Object.fromEntries(
    [...tag.matchAll(/android:(\w+)="([^"]*)"/g)].map(([,key,value])=>[key,value])
  ));
});

test('Android launcher and notification hosts request upright portrait at startup',()=>{
  assert.ok(activities.some(activity=>activity.name==='.MainActivity'));
  for(const activity of activities){
    assert.equal(activity.screenOrientation,'portrait',activity.name);
    assert.equal(activity.windowSoftInputMode,'adjustResize',activity.name);
    assert.ok(activity.configChanges.split('|').includes('screenSize'),activity.name);
  }
});

test('Android conversation bubble is an internal resizable document',()=>{
  const host=activities.find(activity=>activity.name==='.ChatBubbleActivity');
  assert.ok(host);
  assert.equal(host.exported,'false');
  assert.equal(host.allowEmbedded,'true');
  assert.equal(host.resizeableActivity,'true');
  assert.equal(host.documentLaunchMode,'always');
});
