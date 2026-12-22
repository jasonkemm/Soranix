// Small pieces of the page (app.js) and the desktop app's own server (main.js): taken from their
// files and run on their own (those files only run in the app's window and Electron).
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const source = JSON.parse(fs.readFileSync(path.join(ROOT, 'scripts', 'i18n-source-strings.json'), 'utf8'));
// a top-level function or constant from a file, by its name
function take(file, re, name, deps = {}) {
  const src = fs.readFileSync(path.join(ROOT, file), 'utf8');
  const m = re.exec(src);
  assert.ok(m, `${name} in ${file}`);
  return new Function(...Object.keys(deps), `${m[0]}\nreturn ${name};`)(...Object.values(deps));
}
const fmt = take('app.js', /^const fmt = ms => \{[\s\S]*?\n\};/m, 'fmt');
const fmtLen = take('app.js', /^const fmtLen = .*;$/m, 'fmtLen', { fmt });
const byteRange = take('main.js', /^function byteRange\(range, total\) \{[\s\S]*?\n\}/m, 'byteRange');
const winPos = take('app.js', /^function winPos\(el, before\) \{[\s\S]*?\n\}/m, 'winPos');

// a window as the page has it: drawn (open) or not (closed, display: none: offsetLeft / Top are 0)
const win = (open, left, top, style = {}) => ({
  getClientRects: () => (open ? [{}] : []),
  offsetLeft: open ? left : 0, offsetTop: open ? top : 0, style,
});

test('windows: an open window is saved where it is', () => {
  assert.deepEqual(winPos(win(true, 1920, 40, { left: '1920px', top: '40px' }), [5, 5]), [1920, 40]);
  assert.deepEqual(winPos(win(true, 0, 0, { left: '0px', top: '0px' }), [2400, 300]), [0, 0], 'open in the top left corner: there');
});

test('windows: a closed window keeps its place, not 0, 0', () => {
  assert.deepEqual(winPos(win(false, 1920, 40, { left: '1920px', top: '40px' }), [5, 5]), [1920, 40], 'the place it was given');
  assert.deepEqual(winPos(win(false, 0, 0, { left: '', top: '' }), [2400, 300]), [2400, 300], 'never placed this time: the one saved before');
  assert.equal(winPos(win(false, 0, 0, { left: '', top: '' }), undefined), undefined, 'never placed at all: nothing saved (placed fresh when opened)');
});

test('a length as the player shows it', () => {
  assert.equal(fmt(0), '0:00');
  assert.equal(fmt(215000), '3:35');
  assert.equal(fmt(3723000), '1:02:03');
  assert.equal(fmt(-5), '0:00');
  assert.equal(fmt(undefined), '0:00');
});

test('a radio station\'s length is "live"; a song\'s is its length', () => {
  assert.equal(fmtLen(0, 'rb:abc'), 'live');
  assert.equal(fmtLen(0, 'ti:s123'), 'live', 'TuneIn too');
  assert.equal(fmtLen(215000, 'rb:abc'), '3:35', 'a station with a length (a podcast episode): its length');
  assert.equal(fmtLen(0, 'spotify:track:x'), '0:00');
  assert.equal(fmtLen(0, undefined), '0:00');
});

test('the local songs\' server: the bytes a Range asks for', () => {
  assert.deepEqual(byteRange('bytes=100-199', 1000), [100, 199]);
  assert.deepEqual(byteRange('bytes=500-', 1000), [500, 999]);
  assert.deepEqual(byteRange('bytes=900-5000', 1000), [900, 999]);
  assert.deepEqual(byteRange('bytes=0-', 1000), [0, 999]);
});

test('the local songs\' server: the last N bytes are the last ones', () => {
  assert.deepEqual(byteRange('bytes=-500', 1000), [500, 999]);
  assert.deepEqual(byteRange('bytes=-5000', 1000), [0, 999], 'more than the file: all of it');
});

test('the local songs\' server: what can\'t be served (416)', () => {
  assert.equal(byteRange('bytes=-0', 1000), null);
  assert.equal(byteRange('bytes=1000-', 1000), null);
  assert.equal(byteRange('bytes=500-100', 1000), null);
});

// Plex (issue #91): the server's music libraries in the library window's list, to pick one
const pxLibraryNodes = take('plex.js', /^const pxLibraryNodes = [\s\S]*?\n\};/m, 'pxLibraryNodes');

test('Plex libraries: several music libraries are listed under "Libraries", the one in use ticked', () => {
  assert.deepEqual(pxLibraryNodes([{ id: '3', title: 'Music', on: true }, { id: '7', title: 'Classical', on: false }]), [
    ['grp', 'Libraries'],
    ['pxsec:3', '✓ Music', 1],
    ['pxsec:7', 'Classical', 1],
  ]);
});

test('Plex libraries: one library (or not known yet) shows no choice', () => {
  assert.deepEqual(pxLibraryNodes([{ id: '3', title: 'Music', on: true }]), []);
  assert.deepEqual(pxLibraryNodes([]), []);
  assert.deepEqual(pxLibraryNodes(undefined), []);
});

test('Plex libraries: a library with no name still has a line', () => {
  assert.deepEqual(pxLibraryNodes([{ id: '3', title: '', on: false }, { id: '7', title: 'Classical', on: true }])[1], ['pxsec:3', 'Music library 3', 1]);
});

// Spotify's sign-in pop-up (issue #80): a mistake in the developer app ends on a bare page of
// Spotify's, dark text on the pop-up's dark background, so nobody could read it
const spotifyLoginProblem = take('main.js', /^function spotifyLoginProblem\(text\) \{[\s\S]*?\n\}/m, 'spotifyLoginProblem');
const loginProblemText = take('app.js', /^const loginProblemText = [\s\S]*?\n\};/m, 'loginProblemText');

test('Spotify sign-in: a Redirect URI that does not match the one Soranix sends', () => {
  assert.equal(spotifyLoginProblem('redirect_uri: Not matching configuration'), 'redirect');
  assert.equal(spotifyLoginProblem('INVALID_CLIENT: Invalid redirect URI'), 'redirect');
  assert.equal(spotifyLoginProblem('  INVALID_CLIENT: Insecure redirect URI\n'), 'redirect');
});

test('Spotify sign-in: a Client ID Spotify does not know', () => {
  assert.equal(spotifyLoginProblem('INVALID_CLIENT: Invalid client'), 'client');
  assert.equal(spotifyLoginProblem('INVALID_CLIENT: Failed to get client'), 'client');
});

test('Spotify sign-in: its real pages are left alone', () => {
  assert.equal(spotifyLoginProblem(''), null);
  assert.equal(spotifyLoginProblem(undefined), null);
  assert.equal(spotifyLoginProblem('Log in to Spotify\nEmail or username\nPassword\nLog In\nDon\'t have an account? Sign up for Spotify'), null);
  assert.equal(spotifyLoginProblem('Soranix would like to: View your Spotify account data ... You can remove this access at any time ... Agree Cancel'), null);
  // a long page that happens to name the redirect (help text): not the bare error page
  assert.equal(spotifyLoginProblem('Help: redirect URI '.repeat(40)), null);
});

test('Spotify sign-in: what the library window says for each problem', () => {
  assert.match(loginProblemText('redirect'), /http:\/\/127\.0\.0\.1:8888\//, 'the exact address, with the / at the end');
  assert.match(loginProblemText('client'), /Client ID/);
  for (const k of ['redirect', 'client']) {
    assert.ok(source.includes(loginProblemText(k)), `"${k}" is in the strings to translate`);
  }
});

// (switching from Spotify to another service pauses Spotify first; with nothing loaded Spotify
//  answers "no list was loaded", which was shown as a playback error during the switch)
test('Spotify\'s "no list was loaded" (a pause with nothing loaded) is no error to show', () => {
  const app = fs.readFileSync(path.join(ROOT, 'app.js'), 'utf8');
  const handler = /p\.addListener\('playback_error', \(\{ message \}\) => \{[\s\S]*?\n  \}\);/.exec(app)[0];
  let shown = 0;
  const p = { addListener: (ev, fn) => { if (ev === 'playback_error') p.fn = fn; }, pause: async () => {} };
  new Function('p', 'showMsg', 'libStatus', 'console', `let errs = []; ${handler}`)(p, () => shown++, () => {}, { log() {} });
  p.fn({ message: 'Cannot perform operation; no list was loaded.' });
  p.fn({ message: 'Cannot perform operation; no list was loaded.' });
  assert.equal(shown, 0, 'nothing shown, and not counted as a refusal');
  p.fn({ message: 'Playback error' });
  assert.equal(shown, 1, 'a real refusal is still shown');
});

// Spotify forgets the player after a long sleep ("Device not found"): playBody connects it again and asks once more
const reconnectPlayerSrc = /^function reconnectPlayer\(\) \{[\s\S]*?\n\}/m.exec(fs.readFileSync(path.join(ROOT, 'app.js'), 'utf8'))[0];
const playBodySrc = /^async function playBody\(body, retried\) \{[\s\S]*?\n\}/m.exec(fs.readFileSync(path.join(ROOT, 'app.js'), 'utf8'))[0];
function playRig({ failures = 1, readyAfterConnect = true } = {}) {
  const log = [], S = { deviceId: 'd1', stopped: true };
  const handlers = {};
  S.player = {
    addListener: (e, f) => { handlers[e] = f; }, removeListener: e => { delete handlers[e]; },
    disconnect: () => log.push('disconnect'),
    connect: () => { log.push('connect'); if (readyAfterConnect) setTimeout(() => handlers.ready?.({ device_id: 'd1' }), 0); },
  };
  let calls = 0;
  const api = async () => { calls++; log.push('play'); if (calls <= failures) throw new Error('Device not found'); };
  const run = new Function('S', 'api', 'ready', 'showMsg', 'libStatus', 'setTimeout', 'clearTimeout',
    `${reconnectPlayerSrc}\n${playBodySrc}\nreturn playBody;`)(S, api, () => true, m => log.push('msg:' + m), m => log.push('status:' + m), (f, ms) => setTimeout(f, ms === 1000 ? 5 : ms === 10000 ? 500 : ms), clearTimeout);
  return { run, log, S };
}
test('play: "Device not found" (Spotify forgot the player): connected again, then played', async () => {
  const r = playRig();
  await r.run({ context_uri: 'spotify:playlist:x' });
  assert.deepEqual(r.log, ['play', 'disconnect', 'connect', 'play']);
  assert.equal(r.S.stopped, false);
});
test('play: still "Device not found" after connecting again: said, not asked over and over', async () => {
  const r = playRig({ failures: 9 });
  await r.run({ context_uri: 'spotify:playlist:x' });
  assert.equal(r.log.filter(x => x === 'play').length, 2);
  assert.ok(r.log.some(x => x.startsWith('msg:ERROR: DEVICE NOT FOUND')));
});
test('play: another error is shown at once, without connecting again', async () => {
  const log = [];
  const run = new Function('S', 'api', 'ready', 'showMsg', 'libStatus',
    `${reconnectPlayerSrc}\n${playBodySrc}\nreturn playBody;`)({ deviceId: 'd1', player: { disconnect: () => log.push('disconnect') } }, async () => { throw new Error('Forbidden'); }, () => true, m => log.push(m), () => {});
  await run({});
  assert.deepEqual(log, ['ERROR: FORBIDDEN']);
});
