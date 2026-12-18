/* Soranix for Android: runs first, before the page's own scripts.
   With the page hidden (screen off, another app, the car) and nothing playing, Chromium holds the
   page's timers back, for up to a minute. Whatever Android asks of the page then (a media button,
   the car's tap) would stall on its first timer: the station never starts, a service switch never
   reloads. So for a while after Android asks something (sxAwake), a hidden page's short timers are
   also run by Android (SoranixNative.wake: Android calls back with the "wake" event, which isn't
   held back), whichever comes first; the other then does nothing. Visible, or not asked lately:
   the page's timers are left as they are (no battery cost).
   Spotify's player is a frame of its own (from sdk.scdn.co), whose timers this can't reach, and
   after about five minutes hidden with nothing playing Chromium runs them once a minute: a tap in
   the car then waited minutes for the player (and never started). A page that makes sound is
   exempt, so for the same while a hidden page hums: a tone far below hearing (-66 dBFS, 30 Hz;
   Chromium counts anything above -72 dBFS as sound). It stops when the while is over, or the page
   is seen again. */
(() => {
  const N = () => window.Capacitor?.Plugins?.SoranixNative;
  const KEY = 'sxAwakeUntil', LONGEST = 60000;
  const own = window.setTimeout, ownClear = window.clearTimeout;
  const waiting = new Map();   // id -> the callback, until it runs or is cleared
  let until = 0, listening = false;
  const awake = () => document.visibilityState === 'hidden' && Date.now() < until;
  function listen() {
    if (listening || !N()) return;
    listening = true;
    N().addListener('wake', e => { const f = waiting.get(e?.id); if (f) f(); });
  }
  // the hum: far below hearing, but sound to Chromium: no timer of the page (frames too) is held back
  let ctx = null, osc = null;
  function hum() {
    if (osc || !awake()) return;
    try {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return;
      ctx ||= new AC();
      const o = ctx.createOscillator(), g = ctx.createGain();
      o.frequency.value = 30; g.gain.value = 0.0005;
      o.connect(g); g.connect(ctx.destination); o.start();
      ctx.resume?.();
      osc = o;
      watch();
    } catch { osc = null; }
  }
  function watch() {   // (ends with the while, or when the page is seen again)
    own.call(window, () => {
      if (!osc) return;
      if (awake()) return watch();
      try { osc.stop(); ctx.suspend?.(); } catch {}
      osc = null;
    }, 1000);
  }
  // awake for ms from now (kept across a reload: a service switch reloads the page)
  window.sxAwake = ms => {
    until = Math.max(until, Date.now() + ms);
    try { localStorage.setItem(KEY, String(until)); } catch {}
    listen();
    hum();
  };
  window.sxAwakeResume = () => {
    const u = Number(localStorage.getItem(KEY)) || 0;
    if (u > Date.now()) { until = u; listen(); hum(); }
  };
  window.setTimeout = function (fn, ms, ...args) {
    if (typeof fn !== 'function') return own.call(window, fn, ms, ...args);
    let id = 0;
    const once = () => { if (!waiting.has(id)) return; waiting.delete(id); fn(...args); };
    id = own.call(window, once, ms);
    waiting.set(id, once);
    const d = Math.max(0, Number(ms) || 0);
    if (awake() && d < LONGEST) N()?.wake({ id, ms: d }).catch(() => {});
    return id;
  };
  window.clearTimeout = function (id) { waiting.delete(id); return ownClear.call(window, id); };
  window.sxAwakeResume();
})();
