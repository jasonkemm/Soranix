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

  // ---- each service's library in the car (Services › a service): its lists, loaded as the library does
  const seen = new Map();   // key -> item shown in the car lately (a tap plays it with its name and cover)
  const item = it => { const x = { ...it, key: `${it.svc}:${it.kind}:${it.id}` }; seen.set(x.key, x); if (seen.size > 2000) seen.delete(seen.keys().next().value); return x; };
  // (a folder: a text row, also among covers: with no picture, Android Auto would draw a warning triangle)
  const folder = (id, title, sub = '') => ({ id, title: t(title), sub, browsable: true, noIcon: true, style: 'list' });
  const MAX = 100;   // (Android Auto shows long lists poorly: the first 100)
  const FOLDERS = {
    spotify: [['playlists', 'Playlists'], ['albums', 'Saved albums']],
    pd: [['playlists', 'Stations'], ['genres', 'Your genres']],
    ti: [['stations', 'Favorite stations'], ['browse', 'Browse TuneIn']],
    rb: [['stations', 'Favorite stations']],
    ytm: [['playlists', 'Playlists']], sc: [['playlists', 'Playlists']], nd: [['playlists', 'Playlists']], px: [['playlists', 'Playlists']],
  };
  let pdHome = null;   // (Pandora's Discover, for its genres: asked once per page)
  const spImg = x => x?.images?.[0]?.url || '';
  // (Soranix asks Spotify nothing while another service plays: the library's saved copies then)
  async function playlistsOf(svc) {
    if (svc === 'spotify' && current() !== 'spotify') return (LS.get('playlistsCache', []) || []).filter(Boolean)
      .map(p => item({ svc, kind: 'playlist', id: String(p.id), name: p.name, sub: p.owner || '', img: p.imgLarge || p.img || '' }));
    if (svc === 'spotify') return ((await api('/me/playlists?limit=50')).items || []).filter(Boolean)
      .map(p => item({ svc, kind: 'playlist', id: p.id, name: p.name, sub: p.owner?.display_name || '', img: spImg(p) }));
    // (YouTube Music's lists come through its hidden page, there only while it plays: its saved copy otherwise)
    let list = svc === 'ytm' && current() !== 'ytm' ? (await DB.get('ytm:playlists'))?.v || [] : await webCall(svc, 'playlists');
    if (svc === 'pd') {
      list = (list || []).filter(p => !p.quickMix);
      if (typeof pdSorted === 'function') list = pdSorted(list, pdSortNow(), LS.get('pdPlayedAt', {}));
    }
    return (list || []).map(p => item({ svc, kind: 'playlist', id: String(p.id), name: p.name, sub: p.sub || '', img: p.imgLarge || p.img || '' }));
  }
  const station = (svc, s) => item({ svc, kind: 'station', id: String(s.videoId), name: s.title, img: s.imgLarge || s.img || '' });
  // a library list: most recently played first (Recent's times, Pandora's own record of its stations),
  // the rest in the service's order; longer lists start with A–Z (only the letters there are)
  const MANY = 12;
  const letterOf = name => { const c = String(name || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').trim().charAt(0).toUpperCase(); return /[A-Z]/.test(c) ? c : '#'; };
  async function recentFirst(rows) {
    const at = new Map((await cmd('recent')).items.map(x => [x.key, x.at]));
    const pd = LS.get('pdPlayedAt', {});
    const when = r => { const key = String(r.id).replace(/^item:/, ''); return at.get(key) || (key.startsWith('pd:playlist:') ? pd[key.slice(12)] : 0) || 0; };
    return rows.map((r, i) => [r, i]).sort((a, b) => when(b[0]) - when(a[0]) || a[1] - b[1]).map(x => x[0]);
  }
  async function library(path) {
    // A–Z: the letters, then a letter's items (A to Z)
    const az = /^az(?:=([A-Z#]))?:(.*)$/.exec(path);
    if (az) {
      const all = (await library(az[2])).items.filter(r => !r.browsable);
      if (!az[1]) {
        const count = new Map(); for (const r of all) count.set(letterOf(r.title), (count.get(letterOf(r.title)) || 0) + 1);
        return { style: 'list', items: [...count.keys()].sort((a, b) => (a === '#') - (b === '#') || a.localeCompare(b)).map(L => folder(`lib:az=${L}:${az[2]}`, `${L} (${count.get(L)})`)) };
      }
      return { style: 'grid', items: all.filter(r => letterOf(r.title) === az[1]).sort((a, b) => a.title.localeCompare(b.title, undefined, { sensitivity: 'base', numeric: true })) };
    }
    const got = await libraryList(path);
    const rows = await recentFirst(got.items.filter(r => !r.browsable));
    const dirs = got.items.filter(r => r.browsable);
    return { ...got, items: [...(rows.length > MANY ? [folder('lib:az:' + path, 'A–Z')] : []), ...rows, ...dirs] };
  }
  async function libraryList(path) {
    const [svc, what, ...rest] = path.split(':'), arg = rest.join(':');
    if (what === 'playlists') return { style: 'grid', items: (await playlistsOf(svc)).slice(0, MAX).map(row) };
    if (what === 'albums') {
      // (asked of Spotify while it plays, and kept for when another service does)
      let albums;
      if (current() === 'spotify') {
        albums = ((await api('/me/albums?limit=50')).items || []).map(x => x.album).filter(Boolean)
          .map(a => ({ id: a.id, name: a.name, sub: (a.artists || []).map(x => x.name).join(', '), img: spImg(a) }));
        LS.set('carSpotifyAlbums', albums);
      } else albums = LS.get('carSpotifyAlbums', null);
      if (!albums) return { items: [{ id: 'open', title: t('Play something from Spotify once'), sub: t('Then your saved albums show here'), noIcon: true, style: 'list' }] };
      return { style: 'grid', items: albums.slice(0, MAX).map(a => row(item({ svc, kind: 'album', ...a }))) };
    }
    if (what === 'stations') return { style: 'grid', items: ((await webCall(svc, 'liked')) || []).slice(0, MAX).map(s => row(station(svc, s))) };
    if (what === 'genres') {
      pdHome = pdHome || await webCall('pd', 'home');
      return { style: 'list', items: pdHome.slice(1).map((s, i) => folder(`lib:pd:genre:${i}`, s.title)) };
    }
    if (what === 'genre') {
      pdHome = pdHome || await webCall('pd', 'home');
      return { style: 'grid', items: (pdHome[Number(arg) + 1]?.items || []).slice(0, MAX).map(g => row(item({ svc, kind: 'playlist', id: String(g.id), name: g.name, sub: t('Genre station'), img: g.img || '' }))) };
    }
    // TuneIn's directory: its folders, then a folder's stations, podcasts and further folders
    if (what === 'browse') return { style: 'list', items: (typeof TI_BROWSE !== 'undefined' ? TI_BROWSE : []).map(([k, label]) => folder('lib:ti:dir:' + k.replace(/^tib:/, ''), label)) };
    if (what === 'dir') {
      const out = [];
      for (const x of ((await webCall('ti', 'browse', arg)) || []).slice(0, MAX)) {
        if (x.kind === 'track') out.push(row(station('ti', x)));
        else if (x.type === 'album') out.push(row(item({ svc: 'ti', kind: 'album', id: String(x.id), name: x.name, sub: t('Podcast'), img: x.img || '' })));
        else if (x.type === 'playlist') out.push(folder('lib:ti:dir:' + x.id, x.name));
      }
      return { style: 'grid', items: out };
    }
    return { items: [] };
  }

  async function list(id) {
    if (id === 'root') return { items: [['tab:recent', 'Recent'], ['tab:favs', 'Favorites'], ['tab:svcs', 'Services']].map(([i, l]) => ({ id: i, title: t(l), browsable: true, noIcon: true })) };
    if (id === 'tab:recent') return { style: 'list', items: (await cmd('recent')).items.map(row) };
    if (id === 'tab:favs') return { style: 'grid', items: (await cmd('favorites')).items.map(row) };
    if (id === 'tab:svcs') return { style: 'list', items: (await cmd('services')).services.map(s => ({ id: 'svc:' + s.key, title: s.name, sub: s.current ? t('Playing now') : '', browsable: true, noIcon: true })) };
    if (id.startsWith('svc:')) {
      // a service: its liked list, its library's folders, then your favorites from it
      const svc = id.slice(4), liked = likedOf(svc);
      const favs = (await cmd('favorites')).items.filter(x => x.svc === svc && x.key !== liked.key);
      return { style: 'list', items: [row(liked), ...(FOLDERS[svc] || []).map(([k, label]) => folder(`lib:${svc}:${k}`, label)),
        ...favs.map(f => ({ ...row(f), group: t('Your favorites') }))] };
    }
    if (id.startsWith('lib:')) return library(id.slice(4));
    return { items: [] };
  }

  // what the car showed, by its key: among Favorites and Recent, or a service's liked list
  async function itemOf(key) {
    if (seen.has(key)) return seen.get(key);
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
