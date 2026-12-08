'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const root = path.resolve(__dirname, '..');
const jdk = process.env.JAVA_HOME;
if (!jdk) throw new Error('JAVA_HOME is required to run FilePickerPolicyTest');
const output = path.join(root, 'android', 'build', '016-file-picker-test');
const classes = path.join(output, 'classes');
fs.mkdirSync(classes, { recursive: true });
const production = path.join(root, 'android/app/src/main/java/com/pipiphone/app/FilePickerPolicy.java');
const test = path.join(root, 'android/tests/FilePickerPolicyTest.java');
execFileSync(path.join(jdk, 'bin', 'javac' + (process.platform === 'win32' ? '.exe' : '')),
  ['-encoding', 'UTF-8', '-d', classes, production, test], { stdio: 'inherit' });
execFileSync(path.join(jdk, 'bin', 'java' + (process.platform === 'win32' ? '.exe' : '')),
  ['-cp', classes, 'com.pipiphone.app.FilePickerPolicyTest'], { stdio: 'inherit' });
