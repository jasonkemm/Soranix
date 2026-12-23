// ios-feed.js: in the hidden YouTube Music page on iOS, YouTube is asked for AAC, and the pieces its player is given (for the
// stream it is on) are passed to the app with where the player is, for the visualizers (Fmp4.swift, Meter.swift).
const test = require('node:test');
const assert = require('node:assert/strict');
const { page } = require('./harness');

// a hidden YouTube page, as much as ios-feed.js sees of it: ManagedMediaSource and its buffers, blob addresses, the video
function youtube() {
  const sent = [], ticks = [], appended = [];
  class ManagedSourceBuffer { appendBuffer(d) { appended.push(d); } }
  class ManagedMediaSource {
    static isTypeSupported() { return true; }
    addSourceBuffer(type) { const b = new ManagedSourceBuffer(); b.type = type; return b; }
  }
  let n = 0;
  const video = { currentSrc: '', currentTime: 0, paused: false, seeking: false, readyState: 4, srcObject: null };
  const p = page({ globals: {
    ManagedMediaSource, ManagedSourceBuffer,
    URL: { createObjectURL: () => 'blob:https://music.youtube.com/' + (++n) },
    document: { querySelector: s => (s === 'video' ? video : null) },
    webkit: { messageHandlers: { sxh: { postMessage: m => sent.push(m) } } },
    setInterval: f => { ticks.push(f); return ticks.length; },
    btoa: s => Buffer.from(s, 'binary').toString('base64'),
  } }).load('ios-feed.js');
  const w = p.window;
  return { w, sent, appended, video, tick: () => ticks.forEach(f => f()) };
}
const bytes = (...a) => new Uint8Array(a);
const b64 = (...a) => Buffer.from(a).toString('base64');

test('iOS feed: YouTube is told Opus/WebM (and VP9, AV1) cannot play here, so it picks AAC in MP4', () => {
  const { w } = youtube();
  assert.equal(w.ManagedMediaSource.isTypeSupported('audio/webm; codecs="opus"'), false);
  assert.equal(w.ManagedMediaSource.isTypeSupported('video/webm; codecs="vp9"'), false);
  assert.equal(w.ManagedMediaSource.isTypeSupported('audio/mp4; codecs="mp4a.40.2"'), true);
});

test('iOS feed: the stream the player is on is passed to the app, the pieces given before it played first, then each as it comes', () => {
  const { w, sent, appended, video, tick } = youtube();
  const other = new w.ManagedMediaSource();   // (a player YouTube made and never used)
  other.addSourceBuffer('audio/mp4; codecs="mp4a.40.2"').appendBuffer(bytes(9));
  const ms = new w.ManagedMediaSource();
  const sb = ms.addSourceBuffer('audio/mp4; codecs="mp4a.40.2"');
  sb.appendBuffer(bytes(1, 2, 3).buffer);                         // (the header, before the player is on it)
  assert.equal(appended.length, 2, 'YouTube\'s own buffers still get every piece');
  assert.equal(sent.length, 0, 'nothing passed on before the player is on this stream');
  video.currentSrc = w.URL.createObjectURL(ms); video.currentTime = 1.5;
  tick();
  assert.deepEqual(JSON.parse(JSON.stringify(sent)), [{ n: 'ytm', feed: 'f2', seg: b64(1, 2, 3) }, { n: 'ytm', pos: 1.5, playing: true }]);
  sb.appendBuffer(new Uint8Array([0, 4, 5, 0]).subarray(1, 3));   // (a view on part of a buffer)
  assert.deepEqual(JSON.parse(JSON.stringify(sent.at(-1))), { n: 'ytm', feed: 'f2', seg: b64(4, 5) });
  assert.ok(!sent.some(m => m.seg === b64(9)), 'the unused player\'s pieces are never sent');
});

test('iOS feed: not playing while paused, seeking or buffering; video tracks and other buffers are left alone', () => {
  const { w, sent, video, tick } = youtube();
  const ms = new w.ManagedMediaSource();
  ms.addSourceBuffer('video/mp4; codecs="avc1"').appendBuffer(bytes(7));
  ms.addSourceBuffer('audio/mp4; codecs="mp4a.40.2"');
  video.currentSrc = w.URL.createObjectURL(ms);
  for (const [k, v] of [['paused', true], ['seeking', true], ['readyState', 2]]) {
    const was = video[k]; video[k] = v; tick();
    assert.equal(sent.at(-1).playing, false, k);
    video[k] = was;
  }
  assert.ok(!sent.some(m => m.seg), 'the video\'s pieces are not passed on');
  video.currentSrc = 'blob:somewhere-else'; tick();
  assert.equal(sent.at(-1).playing, false, 'a stream it did not see made');
});
