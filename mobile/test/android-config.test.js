// The Android app's own settings (AndroidManifest.xml, build.gradle): what it may do, and what
// Android keeps of it.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');

const MANIFEST = fs.readFileSync(path.join(__dirname, '..', 'android', 'app', 'src', 'main', 'AndroidManifest.xml'), 'utf8');

// (Android's cloud backups once copied the page's storage, sign-ins included)
test('the app\'s data (sign-ins) isn\'t copied into Android\'s cloud backups', () => {
  assert.match(MANIFEST, /android:allowBackup="false"/);
});

// (open to other apps: the player, media buttons, and for the car (Android Auto) the playback
//  service and the collages of covers; nothing else)
test('only the player, media buttons and the car\'s parts are open to other apps', () => {
  const exported = [...MANIFEST.matchAll(/<(activity|service|receiver|provider)\b[^>]*android:name="([^"]+)"[^>]*android:exported="true"/g)].map(m => m[2]);
  assert.deepEqual(exported.sort(), ['.CarArt', '.MainActivity', '.PlaybackService', 'androidx.media.session.MediaButtonReceiver'].sort());
});

test('Soranix is a music app in the car (Android Auto)', () => {
  assert.match(MANIFEST, /android\.media\.browse\.MediaBrowserService/);
  assert.match(MANIFEST, /com\.google\.android\.gms\.car\.application[\s\S]*@xml\/automotive_app_desc/);
  const desc = fs.readFileSync(path.join(__dirname, '..', 'android', 'app', 'src', 'main', 'res', 'xml', 'automotive_app_desc.xml'), 'utf8');
  assert.match(desc, /<uses name="media"/);
});

// (it was once always version 1, "1.0", whatever Soranix's version)
test('the app\'s version is Soranix\'s (package.json), not a fixed 1.0', () => {
  const gradle = fs.readFileSync(path.join(__dirname, '..', 'android', 'app', 'build.gradle'), 'utf8');
  assert.doesNotMatch(gradle, /versionCode\s+1\s*$/m, 'not a fixed version code');
  assert.doesNotMatch(gradle, /versionName\s+"1\.0"/, 'not a fixed version name');
  assert.match(gradle, /package\.json/, 'read from Soranix\'s package.json');
});

// (with the page hidden and nothing playing, Chromium held back Capacitor's newer way of answering
//  the page, postMessage: a media button or the car's tap never reached it; the legacy bridge runs
//  the answer in the page directly, which a hidden page still does at once)
test('Android\'s answers reach the page even while it\'s hidden (Capacitor\'s legacy bridge)', () => {
  const config = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'capacitor.config.json'), 'utf8'));
  assert.equal(config.android.useLegacyBridge, true);
});
