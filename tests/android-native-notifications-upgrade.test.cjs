'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const root = path.resolve(__dirname, '..');
const read = rel => fs.readFileSync(path.join(root, rel), 'utf8');

test('Android native notifications use crisp vector ic_notification + brand accent and remove legacy sym_action_chat & old brand titles', () => {
  const notif = read('android/app/src/main/java/com/pipiphone/app/PhoneNotifications.java');
  const service = read('android/app/src/main/java/com/pipiphone/app/PhoneNotificationsService.java');
  const icon = read('android/app/src/main/res/drawable/ic_notification.xml');
  const v33Launcher = read('android/app/src/main/res/drawable-v33/ic_launcher.xml');

  assert.equal(notif.includes('sym_action_chat'), false, 'PhoneNotifications must not use legacy sym_action_chat');
  assert.equal(service.includes('sym_action_chat'), false, 'PhoneNotificationsService must not use legacy sym_action_chat');
  assert.match(notif, /setSmallIcon\(R\.drawable\.ic_notification\)/);
  assert.match(service, /setSmallIcon\(R\.drawable\.ic_notification\)/);
  assert.match(notif, /setColor\(chatAccent\(context\)\)/);
  assert.match(service, /setColor\(PhoneNotifications\.chatAccent\(this\)\)/);
  assert.equal(notif.includes('.setContentTitle("小手机")'), false, 'Lockscreen publicVersion must use 屁屁机 instead of 小手机');
  assert.equal(service.includes('"小手机后台连接"'), false, 'Foreground connection notification must use 屁屁机 instead of 小手机');
  assert.match(icon, /<vector[\s\S]+#FFFFFFFF/);
  assert.match(v33Launcher, /<monochrome\s+android:drawable="@drawable\/ic_launcher_foreground"/);
});

test('Android native notifications support stacked MessagingStyle, fallback monogram avatar, group summary, quick actions, lockscreen toggle, and API 30+ Bubbles', () => {
  const notif = read('android/app/src/main/java/com/pipiphone/app/PhoneNotifications.java');
  const style = read('android/app/src/main/java/com/pipiphone/app/PhoneNotificationStyle.java');
  const avatar = read('android/app/src/main/java/com/pipiphone/app/PhoneNotificationAvatar.java');
  const receiver = read('android/app/src/main/java/com/pipiphone/app/PhoneNotificationActionReceiver.java');
  const bubbleAct = read('android/app/src/main/java/com/pipiphone/app/ChatBubbleActivity.java');
  const manifest = read('android/app/src/main/AndroidManifest.xml');
  const keepalive = read('android/app/src/main/java/com/pipiphone/app/KeepaliveSettings.java');
  const settingsUi = read('src/web/app/settings-pages.js');
  const androidCss = read('public/android-page.css');

  assert.match(notif, /RECENT_HISTORY/);
  assert.match(notif, /updateGroupSummary/);
  assert.match(notif, /RemoteInput\.Builder/);
  assert.match(notif, /PhoneNotificationActionReceiver\.ACTION_MARK_READ/);
  assert.match(notif, /pushDynamicShortcut/);
  assert.match(notif, /BubbleMetadata\.Builder/);
  assert.match(notif, /lockscreenDetailEnabled/);
  assert.match(notif, /bubblesEnabled/);
  assert.match(style, /VISIBILITY_PUBLIC/);
  assert.match(style, /List<MessageItem>/);
  assert.match(avatar, /static Bitmap fallback\(/);
  assert.match(avatar, /static Bitmap adaptive\(/);
  assert.match(receiver, /acceptIntent/);
  assert.match(receiver, /conversation\.read/);
  assert.match(receiver, /\/api\/chat/);
  assert.match(bubbleAct, /class ChatBubbleActivity extends MainActivity/);
  assert.match(manifest, /android:name="\.ChatBubbleActivity"[\s\S]*?android:allowEmbedded="true"[\s\S]*?android:resizeableActivity="true"[\s\S]*?android:documentLaunchMode="always"/);
  assert.match(manifest, /android:name="\.PhoneNotificationActionReceiver"\s+android:exported="false"/);
  assert.match(keepalive, /lockscreen_detail/);
  assert.match(keepalive, /bubblesSupported/);
  assert.doesNotMatch(settingsUi, /data-keepalive-lockscreen/);
  assert.match(settingsUi, /supportsNotificationDetails/);
  assert.match(settingsUi, /data-keepalive-bubbles/);
  assert.match(androidCss, /html\[data-skin="waterdrop"\] \.android-chat-notice[\s\S]*--notice-blur:blur/);
});

test('expanded bubble lifecycle keeps main foreground state and its associated notification', () => {
  const main = read('android/app/src/main/java/com/pipiphone/app/MainActivity.java');
  const bubble = read('android/app/src/main/java/com/pipiphone/app/ChatBubbleActivity.java');
  const notifications = read('android/app/src/main/java/com/pipiphone/app/PhoneNotifications.java');
  const dispatcher = main.slice(main.indexOf('    private void setNotificationVisibility('), main.indexOf('    @Override protected void onResume()'));
  const resume = main.slice(main.indexOf('    @Override protected void onResume()'), main.indexOf('    @Override protected void onPause()'));
  const pause = main.slice(main.indexOf('    @Override protected void onPause()'), main.indexOf('    @Override protected void onStop()'));
  const destroy = main.slice(main.indexOf('    @Override protected void onDestroy()'), main.indexOf('    @Override public void onRequestPermissionsResult('));
  assert.match(bubble, /protected boolean isBubbleHost\(\)\s*\{\s*return true;/);
  assert.match(dispatcher, /if \(isBubbleHost\(\)\) \{\s*PhoneNotifications\.setBubbleVisible[\s\S]*?\} else \{\s*PhoneNotifications\.setVisible[\s\S]*?FcmTransport\.setVisible/);
  assert.match(resume, /setNotificationVisibility\(true\)/);
  assert.match(pause, /setNotificationVisibility\(false\)/);
  assert.doesNotMatch(resume + pause, /PhoneNotifications\.setVisible|FcmTransport\.setVisible|clearMessages/);
  assert.match(destroy, /if \(isBubbleHost\(\)\) PhoneNotifications\.setBubbleVisible\(this, bubbleRoleId, false\)/);
  assert.match(notifications, /if \(Build\.VERSION\.SDK_INT < 30[^\n]*return;[\s\S]*Api30\.suppressBubbleNotification/);
  assert.match(notifications.slice(notifications.indexOf('    private static final class Api30 {')), /setSuppressNotification\(true\)/);
  const reconcile = notifications.slice(notifications.indexOf('private static boolean removeReadNotifications('), notifications.indexOf('private static boolean sameAccount('));
  assert.match(reconcile, /if \(bubbleVisible\(context, roleId\)\) continue;\s*manager\.cancel\(tag, item\.getId\(\)\);/);
});
