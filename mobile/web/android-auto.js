/* Soranix for Android: the car (Android Auto). The car asks for its lists and its buttons' work
   (PlaybackService / CarBridge: the "carAsk" event); this answers from remote.js's commands, in
   your language, and tells Android which buttons and Up Next go with what plays (android.js's
   news for the lock screen carries them). Its lists: Recent, Favorites, Services (each with its
   liked list and its favorites). A tap plays it, switching service first when it's another
   one's; Android shows "Loading…" / "Switching to …" meanwhile. Loaded after remote.js. */
(() => {
  const N = () => window.Capacitor?.Plugins?.SoranixNative;
  const t = s => window.I18n?.t?.(s) ?? s;
  const info = k => window.SxServices?.serviceInfo(k) || null;
  const svcName = k => info(k)?.name || k;
  const KIND = { liked: 'liked list', playlist: 'playlist', album: 'album', station: 'station', artist: 'artist', podcast: 'podcast', view: 'list' };
  const cmd = (name, value) => window.remoteCommand(name, value);
  const current = () => (window.YT?.on ? YT.svc : 'spotify');

  // (a list with no cover nor songs' covers yet: a tile with the service's name in its colour)
  const color = svc => (svc === 'spotify' ? '#1DB954' : (typeof WEB === 'object' && WEB[svc]?.logoColor) || '#33FF33');
  const row = it => ({ id: 'item:' + it.key, title: it.name || svcName(it.svc), sub: svcName(it.svc) + ' · ' + t(KIND[it.kind] || it.kind), img: it.img || '', covers: it.covers || [],
    tile: { name: svcName(it.svc), color: color(it.svc) } });
  const likedOf = svc => ({ key: `${svc}:liked:liked`, svc, kind: 'liked', id: 'liked', name: info(svc)?.liked || '' });

  async function list(id) {
    if (id === 'root') return { items: [['tab:recent', 'Recent'], ['tab:favs', 'Favorites'], ['tab:svcs', 'Services']].map(([i, l]) => ({ id: i, title: t(l), browsable: true, noIcon: true })) };
    if (id === 'tab:recent') return { style: 'list', items: (await cmd('recent')).items.map(row) };
    if (id === 'tab:favs') return { style: 'grid', items: (await cmd('favorites')).items.map(row) };
    if (id === 'tab:svcs') return { style: 'list', items: (await cmd('services')).services.map(s => ({ id: 'svc:' + s.key, title: s.name, sub: s.current ? t('Playing now') : '', browsable: true, noIcon: true })) };
    if (id.startsWith('svc:')) {
      const svc = id.slice(4), liked = likedOf(svc);
      const favs = (await cmd('favorites')).items.filter(x => x.svc === svc && x.key !== liked.key);
      return { style: 'list', items: [liked, ...favs].map(row) };
    }
    return { items: [] };
  }

  // what the car showed, by its key: among Favorites and Recent, or a service's liked list
  async function itemOf(key) {
    const all = [...(await cmd('favorites')).items, ...(await cmd('recent')).items];
    const found = all.find(x => x.key === key);
    if (found) return found;
    const [svc, kind, ...rest] = key.split(':');
    return kind === 'liked' ? likedOf(svc) : { svc, kind, id: rest.join(':') };
  }
  const why = (r, it) => ({
    not_set_up: `${svcName(it.svc)} ${t('is not set up here')}`, nothing_to_play: t('Nothing to play there'),
    player_not_ready: t('The player is still starting - try again in a second'), could_not_load: `${t('Could not load')} ${it.name || ''}: ${r.message || ''}`,
  }[r.error] || t('Could not play it'));
  async function play(id) {
    const it = await itemOf(String(id).replace(/^item:/, ''));
    const r = await cmd('play_item', { item: it, start: it.index || 0 });
    if (r.switching) return { switching: `${t('Switching to')} ${svcName(r.switching)}…` };
    if (r.error) return { error: r.error, message: why(r, it) };
    return {};
  }

  // our now-playing buttons for what plays (services.js's order: the car shows what fits)
  const LABEL = { favorite: 'Add to Favorites', shuffle: 'Shuffle', thumbsUp: 'Thumbs up', thumbsDown: 'Thumbs down', back15: 'Back 15 seconds', forward30: 'Forward 30 seconds' };
  window.sxCarButtons = () => (info(current())?.buttons || [])
    .filter(b => LABEL[b] && (!/^(back15|forward30)$/.test(b) || (window.S?.dur || 0) > 0))   // (a live station: nothing to skip in)
    .map(b => ({ id: b, label: t(LABEL[b]), icon: b }));
  // Up Next: the playing list's next songs (their place in it: a tap plays from there)
  window.sxCarQueue = () => (window.S?.now || []).slice(S.plCur + 1, S.plCur + 21).map((x, i) => ({ id: S.plCur + 1 + i, title: x.name || '', sub: x.artist || '' }));

  async function button(b) {
    if (b === 'favorite') {
      const t0 = S.track ? (typeof nowTrack === 'function' ? nowTrack() : null) : null;
      const it = (t0 && typeof sxItemOf === 'function' && sxItemOf({ ...t0, type: 'track' })) || (typeof sxPlaying === 'function' && sxPlaying());
      return it ? cmd('favorite', it) : { error: 'nothing_playing' };
    }
    if (b === 'shuffle') return T.shuffle(), {};
    if (b === 'thumbsUp' || b === 'thumbsDown') return S.track ? (await pdRate([{ id: S.track.id, name: S.track.name || '' }], b === 'thumbsUp'), {}) : { error: 'nothing_playing' };
    if (b === 'back15' || b === 'forward30') return S.player?.seek(Math.max(0, curPos() + (b === 'back15' ? -15000 : 30000))), {};
    return { error: 'unknown_button' };
  }

  async function answer(what, arg) {
    if (what === 'list') return list(arg);
    if (what === 'play') return play(arg);
    if (what === 'button') return button(arg);
    if (what === 'queue') { const i = Number(arg); if (window.S?.now?.[i]) playIndex(i); return {}; }
    return { error: 'unknown' };
  }
  addEventListener('load', () => {
    const n = N(); if (!n) return;
    n.addListener('carAsk', async e => {
      window.sxAwake?.(30000);   // (android-wake.js: what the car sets off isn't held back)
      let data;
      try { data = await answer(e.what, e.arg); } catch (err) { data = { error: 'failed', message: String(err?.message || err) }; }
      n.carAnswer({ req: e.req, data }).catch(() => {});
    });
    n.carReady().catch(() => {});
  });
  // Favorites changed (here or in the library): the car's lists again
  const changes = new Set(['favorite', 'unfavorite', 'moveFavorite', 'importFavorites']);
  const own = window.remoteCommand;
  if (typeof own === 'function') window.remoteCommand = async (name, value) => { const r = await own(name, value); if (changes.has(name)) N()?.carChanged().catch(() => {}); return r; };
})();
