// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
const fs=require('node:fs'),os=require('node:os'),path=require('node:path'),{execFileSync}=require('node:child_process');
const jdk=process.argv[2]||process.env.JAVA_HOME;if(!jdk)throw Error('Usage: node tests/android-notification-style.cjs <JDK directory>');
const output=fs.mkdtempSync(path.join(os.tmpdir(),'pipi-notification-style-')),classes=path.join(output,'classes');fs.mkdirSync(classes);
const sources={
 'android/os/Build.java':'package android.os;public class Build {public static class VERSION {public static int SDK_INT=35;}}',
 'android/graphics/Bitmap.java':'package android.graphics;public class Bitmap {}',
 'android/graphics/drawable/Icon.java':'package android.graphics.drawable;public class Icon {public android.graphics.Bitmap bitmap;public static Icon createWithBitmap(android.graphics.Bitmap value){Icon icon=new Icon();icon.bitmap=value;return icon;}}',
 'android/app/Person.java':`package android.app;public class Person {public String name;public android.graphics.drawable.Icon icon;public static class Builder {private final Person value=new Person();public Builder(){if(android.os.Build.VERSION.SDK_INT<28)throw new AssertionError("Person used below API28");}public Builder setName(String name){value.name=name;return this;}public Builder setIcon(android.graphics.drawable.Icon icon){value.icon=icon;return this;}public Person build(){return value;}}}`,
 'android/app/Notification.java':`package android.app;public class Notification {
 public static final int VISIBILITY_PRIVATE=0,VISIBILITY_PUBLIC=1;public String title,text;public int visibility=-100;public Notification publicVersion;public android.graphics.Bitmap largeIcon;public Object style;
 public static class Builder {private final Notification value=new Notification();public Builder setContentTitle(String v){value.title=v;return this;}public Builder setContentText(String v){value.text=v;return this;}public Builder setVisibility(int v){value.visibility=v;return this;}public Builder setPublicVersion(Notification v){value.publicVersion=v;return this;}public Builder setLargeIcon(android.graphics.Bitmap v){value.largeIcon=v;return this;}public Builder setStyle(Object v){value.style=v;return this;}public Notification build(){return value;}}
 public static class BigTextStyle {public String text;public BigTextStyle bigText(String value){text=value;return this;}}
 public static class MessagingStyle {public Person self,sender;public String title,text;public long at;public boolean group;public MessagingStyle(Person value){if(android.os.Build.VERSION.SDK_INT<28)throw new AssertionError("new MessagingStyle below28");self=value;}public MessagingStyle setConversationTitle(String value){title=value;return this;}public MessagingStyle setGroupConversation(boolean value){group=value;return this;}public MessagingStyle addMessage(String value,long time,Person person){text=value;at=time;sender=person;return this;}}
 }`
};
for(const [name,value]of Object.entries(sources)){const file=path.join(output,name);fs.mkdirSync(path.dirname(file),{recursive:true});fs.writeFileSync(file,value);}
execFileSync(path.join(jdk,'bin','javac'),['-encoding','UTF-8','-d',classes,...Object.keys(sources).map(name=>path.join(output,name)),path.resolve('android/app/src/main/java/com/pipiphone/app/PhoneNotificationStyle.java'),path.resolve('android/tests/PhoneNotificationStyleTest.java')],{stdio:'inherit'});
process.stdout.write(execFileSync(path.join(jdk,'bin','java'),['-cp',classes,'com.pipiphone.app.PhoneNotificationStyleTest'],{encoding:'utf8'}));console.log('Isolated notification styles: '+output);
