// android-wake.js: a hidden page's timers (with nothing playing, Chromium holds them back for up to
// a minute), run by Android for a while after Android asks something of the page (a media button,
// the car), so what that sets off isn't held up.
const test = require('node:test');
const assert = require('node:assert/strict');
const { page } = require('./harness');

const tick = (ms = 0) => new Promise(r => setTimeout(r, ms));

// the page: android-wake.js; its timers are stand-ins that only run when the test says so (a hidden
// page's timers, held back), so a callback that runs came from Android's wake-up event
function wakePage({ hidden = true, now = 1000, audio = true } = {}) {
  const held = new Map(); let n = 0;
  const sound = { made: [], started: 0, stopped: 0, suspended: 0, resumed: 0 };
  const doc = { visibilityState: hidden ? 'hidden' : 'visible' };
  const clock = { now };
  const p = page({ globals: {
    document: doc,
    setTimeout: (fn, ms, ...a) => { held.set(++n, () => fn(...a)); return n; },
    clearTimeout: id => { held.delete(id); },
    Date: class extends Date { static now() { return clock.now; } },
    ...(audio ? { AudioContext: class {
      constructor() { sound.made.push(this); this.destination = {}; }
      createOscillator() { return { frequency: {}, connect() {}, start() { sound.started++; }, stop() { sound.stopped++; } }; }
      createGain() { const g = { gain: {}, connect() {} }; sound.gain = g; return g; }
      resume() { sound.resumed++; } suspend() { sound.suspended++; }
    } } : {}),
  } }).load('android-wake.js');
  // the held-back timers finally run (as Chromium does, later)
  const release = () => { for (const [id, f] of [...held]) { held.delete(id); f(); } };
  return { p, w: p.window, doc, clock, held, release, sound };
}
// Android's Handler: the wake-up events the page asked for, sent now
async function androidAnswers(t) {
  await tick();
  for (const c of t.p.called('wake')) await t.p.emit('wake', { id: c.id });
}

test('hidden, nothing asked by Android lately: timers are left as they are (no battery cost)', async () => {
  const t = wakePage();
  let ran = 0;
  t.w.setTimeout(() => ran++, 1000);
  await tick();
  assert.equal(t.p.called('wake').length, 0);
  assert.equal(ran, 0);
  t.release();
  assert.equal(ran, 1);
});

test('hidden, after Android asked something: Android runs the timer, once', async () => {
  const t = wakePage({ audio: false });   // (the hum's own check timer would take the first number)
  t.w.sxAwake(30000);
  const got = [];
  t.w.setTimeout((a, b) => got.push([a, b]), 300, 'x', 2);
  await tick();
  assert.deepEqual(JSON.parse(JSON.stringify(t.p.called('wake'))), [{ id: 1, ms: 300 }]);
  await androidAnswers(t);
  assert.equal(JSON.stringify(got), '[["x",2]]', 'run by the wake-up, with its arguments');
  t.release();
  await androidAnswers(t);
  assert.equal(got.length, 1, 'the held-back timer, when it finally runs, does nothing');
});

test('the held-back timer first: it runs, the wake-up later does nothing', async () => {
  const t = wakePage();
  t.w.sxAwake(30000);
  let ran = 0;
  t.w.setTimeout(() => ran++, 10);
  t.release();
  await androidAnswers(t);
  assert.equal(ran, 1);
});

test('clearTimeout: neither runs it', async () => {
  const t = wakePage();
  t.w.sxAwake(30000);
  let ran = 0;
  const id = t.w.setTimeout(() => ran++, 10);
  t.w.clearTimeout(id);
  await androidAnswers(t);
  t.release();
  assert.equal(ran, 0);
});

test('visible: no wake-ups (the page\'s own timers run on time)', async () => {
  const t = wakePage({ hidden: false });
  t.w.sxAwake(30000);
  t.w.setTimeout(() => {}, 10);
  await tick();
  assert.equal(t.p.called('wake').length, 0);
});

test('the awake time ends: later timers are left as they are again', async () => {
  const t = wakePage();
  t.w.sxAwake(30000);
  t.clock.now += 30001;
  t.w.setTimeout(() => {}, 10);
  await tick();
  assert.equal(t.p.called('wake').length, 0);
});

test('a page reloaded while awake (a service switch) stays awake for the rest of the time', async () => {
  const t = wakePage();
  t.w.sxAwake(30000);
  const again = wakePage({ now: 1000 + 5000 });
  again.w.localStorage.setItem('sxAwakeUntil', t.w.localStorage.getItem('sxAwakeUntil'));
  again.w.sxAwakeResume();
  again.w.setTimeout(() => {}, 10);
  await tick();
  assert.equal(again.p.called('wake').length, 1);
});

test('long timers (a minute or more) are left to the page: nothing waits on them right away', async () => {
  const t = wakePage();
  t.w.sxAwake(30000);
  t.w.setTimeout(() => {}, 60000);
  await tick();
  assert.equal(t.p.called('wake').length, 0);
});

test('a timer given as text, or a non-function, is passed on as it is', async () => {
  const t = wakePage();
  t.w.sxAwake(30000);
  assert.doesNotThrow(() => t.w.setTimeout('1+1', 10));
  await tick();
  assert.equal(t.p.called('wake').length, 0);
});

// ---------------------------------------------------------------- the hum (Spotify's player frame)

test('hidden and asked something: the page hums, far below hearing (so Chromium doesn\'t hold back its frames)', () => {
  const t = wakePage();
  t.w.sxAwake(30000);
  assert.equal(t.sound.started, 1);
  assert.equal(t.sound.resumed, 1);
  assert.ok(t.sound.gain.gain.value > 0 && t.sound.gain.gain.value <= 0.001, 'a few thousandths of full scale at most');
  t.w.sxAwake(30000);
  assert.equal(t.sound.started, 1, 'one hum, however many asks');
});

test('visible: no hum', () => {
  const t = wakePage({ hidden: false });
  t.w.sxAwake(30000);
  assert.equal(t.sound.started, 0);
});

test('the hum ends with the awake time, and when the page is seen again', () => {
  const t = wakePage();
  t.w.sxAwake(30000);
  t.clock.now += 5000; t.release();
  assert.equal(t.sound.stopped, 0, 'still awake: it goes on (and checks again)');
  t.clock.now += 30000; t.release();
  assert.equal(t.sound.stopped, 1);
  assert.equal(t.sound.suspended, 1);
  t.w.sxAwake(30000);   // (asked again later: it hums again, with the same sound context)
  assert.equal(t.sound.started, 2);
  assert.equal(t.sound.made.length, 1);
  t.doc.visibilityState = 'visible'; t.release();
  assert.equal(t.sound.stopped, 2, 'seen again: not needed');
  t.release();   // (nothing left to check)
  assert.equal(t.sound.stopped, 2);
});

test('a page reloaded while awake hums again for the rest of the time', () => {
  const t = wakePage();
  t.w.sxAwake(30000);
  const again = wakePage({ now: 6000 });
  again.w.localStorage.setItem('sxAwakeUntil', t.w.localStorage.getItem('sxAwakeUntil'));
  again.w.sxAwakeResume();
  assert.equal(again.sound.started, 1);
});

test('no sound support, or one that refuses: the timers still work, no error', () => {
  const none = wakePage({ audio: false });
  assert.doesNotThrow(() => none.w.sxAwake(30000));
  const bad = wakePage();
  bad.w.AudioContext = class { constructor() { throw new Error('no'); } };
  assert.doesNotThrow(() => bad.w.sxAwake(30000));
  assert.equal(bad.sound.started, 0);
});
