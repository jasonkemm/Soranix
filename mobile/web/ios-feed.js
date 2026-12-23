/* Soranix for iOS: runs in the hidden YouTube Music page (android-hidden.js puts it in, before the site's own scripts).
   iOS gives a page's Web Audio nothing of a player fed in pieces (as YouTube's is: ManagedMediaSource), so the visualizers can't
   listen to it in the page. Instead:
   - YouTube is asked for AAC in MP4 rather than Opus in WebM (it plays either): one format for the app to decode;
   - the pieces its player is given (appendBuffer), for the stream the player is on, are passed to the app as they come
     ({ feed, seg }: base64), with where the player is, four times a second ({ pos, playing }). The app decodes them and measures
     the sound at that place (Fmp4.swift, Meter.swift). Nothing else plays, and the player is left as it is. */
(() => {
  if (window.__sxFeed) return;
  window.__sxFeed = 1;
  const Src = window.ManagedMediaSource || window.MediaSource, SB = window.ManagedSourceBuffer || window.SourceBuffer;
  if (!Src || !SB) return;
  for (const C of [window.ManagedMediaSource, window.MediaSource]) {
    if (!C || !C.isTypeSupported) continue;
    const yes = C.isTypeSupported.bind(C);
    C.isTypeSupported = t => (/webm|opus|vp9|vp09|av01/i.test(String(t)) ? false : yes(t));
  }
  const post = m => { try { window.webkit.messageHandlers.sxh.postMessage(Object.assign({ n: 'ytm' }, m)); } catch (e) { /* not in the app */ } };
  const b64 = u => { let s = ''; for (let i = 0; i < u.length; i += 32768) s += String.fromCharCode.apply(null, u.subarray(i, i + 32768)); return btoa(s); };
  const urlMs = new Map(), logOfMs = new WeakMap(), logOfSb = new WeakMap();
  let ids = 0, cur = null;
  const cou = URL.createObjectURL;
  URL.createObjectURL = function (o) { const u = cou.call(this, o); if (o instanceof Src) urlMs.set(u, o); return u; };
  const add = Src.prototype.addSourceBuffer;
  Src.prototype.addSourceBuffer = function (type) {
    const sb = add.call(this, type);
    try { if (/^audio\/mp4/i.test(type)) { const l = { id: 'f' + (++ids), early: [], bytes: 0 }; logOfSb.set(sb, l); logOfMs.set(this, l); } } catch (e) { /* (never in YouTube's way) */ }
    return sb;
  };
  const append = SB.prototype.appendBuffer;
  SB.prototype.appendBuffer = function (d) {
    try {
      const l = logOfSb.get(this);
      if (l) {
        const u = ArrayBuffer.isView(d) ? new Uint8Array(d.buffer, d.byteOffset, d.byteLength) : new Uint8Array(d);
        if (l === cur) post({ feed: l.id, seg: b64(u) });
        else if (l.bytes < 8e6) { l.early.push(u.slice()); l.bytes += u.length; }   // (kept until the player is on this stream)
      }
    } catch (e) { /* (never in YouTube's way) */ }
    return append.apply(this, arguments);
  };
  setInterval(() => {
    const v = document.querySelector('video');
    const ms = v && (urlMs.get(v.currentSrc) || v.srcObject), l = ms && logOfMs.get(ms);
    if (l && l !== cur) { cur = l; for (const u of l.early) post({ feed: l.id, seg: b64(u) }); l.early = []; l.bytes = 0; }
    post({ pos: v ? v.currentTime : 0, playing: !!(v && l && !v.paused && !v.seeking && v.readyState >= 3) });
  }, 250);
})();
