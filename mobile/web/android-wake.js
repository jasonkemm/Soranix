/* Soranix for Android: runs first, before the page's own scripts.
   With the page hidden (screen off, another app, the car) and nothing playing, Chromium holds the
   page's timers back, for up to a minute. Whatever Android asks of the page then (a media button,
   the car's tap) would stall on its first timer: the station never starts, a service switch never
   reloads. So for a while after Android asks something (sxAwake), a hidden page's short timers are
   also run by Android (SoranixNative.wake: Android calls back with the "wake" event, which isn't
   held back), whichever comes first; the other then does nothing. Visible, or not asked lately:
   the page's timers are left as they are (no battery cost). */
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
  // awake for ms from now (kept across a reload: a service switch reloads the page)
  window.sxAwake = ms => {
    until = Math.max(until, Date.now() + ms);
    try { localStorage.setItem(KEY, String(until)); } catch {}
    listen();
  };
  window.sxAwakeResume = () => {
    const u = Number(localStorage.getItem(KEY)) || 0;
    if (u > Date.now()) { until = u; listen(); }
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
