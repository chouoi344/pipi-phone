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

test('Android can still embed and resize the portrait chat bubble',()=>{
  const bubble=activities.find(activity=>activity.name==='.ChatBubbleActivity');
  assert.ok(bubble);
  assert.equal(bubble.exported,'false');
  assert.equal(bubble.allowEmbedded,'true');
  assert.equal(bubble.resizeableActivity,'true');
});
