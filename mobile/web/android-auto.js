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
  // (YT, S, T: the page's own consts, never on window: looked up by name)
  const pageS = () => (typeof S === 'object' && S) || null;
  const current = () => (typeof YT === 'object' && YT?.on ? YT.svc : 'spotify');

  // (a list with no cover nor songs' covers yet: a tile with the service's name in its colour)
  const color = svc => (svc === 'spotify' ? '#1DB954' : (typeof WEB === 'object' && WEB[svc]?.logoColor) || '#33FF33');
  // (Favorites and Recent, which mix services: "service · what it is"; a service's own lists: the
  //  item's own detail, an album's artist and date, a playlist's owner)
  // (the service is the mark in the cover's corner, "svc": not its name in the text)
  const kindText = k => { const x = t(KIND[k] || k); return x.charAt(0).toUpperCase() + x.slice(1); };
  const row = (it, own = false) => ({ id: 'item:' + it.key, title: it.name || svcName(it.svc), sub: own && it.sub ? it.sub : kindText(it.kind), img: it.img || '', covers: it.covers || [], svc: it.svc,
    tile: { name: svcName(it.svc), color: color(it.svc) } });
  const likedOf = svc => ({ key: `${svc}:liked:liked`, svc, kind: 'liked', id: 'liked', name: info(svc)?.liked || '' });

  // ---- each service's library in the car (Services › a service): its lists, loaded as the library does
  const seen = new Map();   // key -> item shown in the car lately (a tap plays it with its name and cover)
  const item = it => { const x = { ...it, key: `${it.svc}:${it.kind}:${it.id}` }; seen.set(x.key, x); if (seen.size > 2000) seen.delete(seen.keys().next().value); return x; };
  // (a folder: a text row, also among covers: with no picture, Android Auto would draw a warning triangle)
  const folder = (id, title, sub = '') => ({ id, title: t(title), sub, browsable: true, noIcon: true, style: 'list' });
  const MAX = 100;   // (Android Auto shows long lists poorly: the first 100)
  const FOLDERS = {
    spotify: [['playlists', 'Playlists'], ['artists', 'Artists'], ['albums', 'Saved albums'], ['new', 'New releases']],
    pd: [['playlists', 'Stations'], ['genres', 'Your genres']],
    ti: [['stations', 'Favorite stations'], ['browse', 'Browse TuneIn']],
    rb: [['stations', 'Favorite stations']],
    ytm: [['playlists', 'Playlists']], sc: [['playlists', 'Playlists']], nd: [['playlists', 'Playlists']], px: [['playlists', 'Playlists']],
  };
  // a service's lists to play right away, after its liked list (Spotify: your top songs, Discover's mix)
  const EXTRAS = { spotify: [['top', 'Your Top Songs'], ['discover', 'Discover mix']] };
  let pdHome = null;   // (Pandora's Discover, for its genres: asked once per page)
  // Spotify's lists asked only while it plays (Soranix asks Spotify nothing otherwise), kept for then
  async function spotifyKept(key, load, maxAge = 0) {
    const kept = LS.get(key, null);
    if (current() !== 'spotify') return kept ? kept.list : null;
    if (kept && maxAge && Date.now() - kept.at < maxAge) return kept.list;
    const list = await load();
    LS.set(key, { at: Date.now(), list });
    return list;
  }
  // Jump back in: your recently played albums and playlists (the recently played songs, by what each was played from)
  async function spotifyRecent() {
    const out = [], have = new Set();
    for (const x of (await api('/me/player/recently-played?limit=50')).items || []) {
      const c = x.context, a = x.track?.album;
      let it = null;
      if (c?.type === 'playlist') {
        const id = String(c.uri || '').split(':').pop(), p = (pageS()?.playlists || []).find(q => q.id === id);
        if (p) it = { kind: 'playlist', id, name: p.name, sub: p.owner || '', img: p.imgLarge || p.img || '' };
      } else if (a && (!c || c.type === 'album')) it = { kind: 'album', id: a.id, name: a.name, sub: (a.artists || []).map(z => z.name).join(', '), img: spImg(a) };
      if (it && !have.has(it.kind + it.id)) { have.add(it.kind + it.id); out.push(it); }
    }
    return out;
  }
  // New releases: the newest albums and singles of artists you follow (else your top artists), newest first
  async function spotifyNew() {
    let artists = ((await api('/me/following?type=artist&limit=50')).artists?.items || []);
    if (!artists.length) artists = (await api('/me/top/artists?limit=50&time_range=medium_term')).items || [];
    const lists = await Promise.all(artists.slice(0, 20).map(a => api(`/artists/${a.id}/albums?include_groups=album,single&limit=5`).then(r => r.items || [], () => [])));
    const have = new Set();
    return lists.flat().filter(a => a?.id && !have.has(a.id) && have.add(a.id))
      .sort((x, y) => String(y.release_date || '').localeCompare(String(x.release_date || ''))).slice(0, 40)
      .map(a => ({ kind: 'album', id: a.id, name: a.name, sub: [(a.artists || []).map(z => z.name).join(', '), a.release_date].filter(Boolean).join(' · '), img: spImg(a) }));
  }
  const spImg = x => x?.images?.[0]?.url || '';
  // (Soranix asks Spotify nothing while another service plays: the library's saved copies then)
  async function playlistsOf(svc) {
    if (svc === 'spotify') {
      // the library's own list: all of them, in Spotify's order, kept in step and saved (not just the first page)
      const saved = (pageS()?.playlists?.length ? pageS().playlists : LS.get('playlistsCache', []) || []).filter(Boolean);
      if (saved.length || current() !== 'spotify') return saved.map(p => item({ svc, kind: 'playlist', id: String(p.id), name: p.name, sub: p.owner || '', img: p.imgLarge || p.img || '' }));
      const all = [];
      for (let off = 0; off < 400; off += 50) {   // (Spotify's pages of 50)
        const j = await api(`/me/playlists?limit=50&offset=${off}`);
        all.push(...(j.items || []).filter(Boolean));
        if (!j.next) break;
      }
      return all.map(p => item({ svc, kind: 'playlist', id: p.id, name: p.name, sub: p.owner?.display_name || '', img: spImg(p) }));
    }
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
    if (what === 'playlists') return { style: 'grid', items: (await playlistsOf(svc)).slice(0, MAX).map(r => row(r, true)) };
    if (what === 'albums') {
      // (asked of Spotify while it plays, and kept for when another service does)
      let albums;
      if (current() === 'spotify') {
        albums = ((await api('/me/albums?limit=50')).items || []).map(x => x.album).filter(Boolean)
          .map(a => ({ id: a.id, name: a.name, sub: (a.artists || []).map(x => x.name).join(', '), img: spImg(a) }));
        LS.set('carSpotifyAlbums', albums);
      } else albums = LS.get('carSpotifyAlbums', null);
      if (!albums) return { items: [{ id: 'open', title: t('Play something from Spotify once'), sub: t('Then your saved albums show here'), noIcon: true, style: 'list' }] };
      return { style: 'grid', items: albums.slice(0, MAX).map(a => row(item({ svc, kind: 'album', ...a }), true)) };
    }
    if (what === 'artists') {
      // the artists you follow (asked of Spotify while it plays, and kept for when another service does): a tap plays their songs
      let artists;
      if (current() === 'spotify') {
        artists = [];
        let url = '/me/following?type=artist&limit=50';
        for (let n = 0; url && n < 4; n++) {   // (50 at a time)
          const j = (await api(url)).artists || {};
          artists.push(...(j.items || []).filter(Boolean).map(a => ({ id: a.id, name: a.name, img: spImg(a) })));
          url = j.next;
        }
        LS.set('carSpotifyArtists', artists);
      } else artists = LS.get('carSpotifyArtists', null);
      if (!artists) return { items: [{ id: 'open', title: t('Play something from Spotify once'), sub: t('Then your artists show here'), noIcon: true, style: 'list' }] };
      if (!artists.length) return { items: [{ id: 'open', title: t('You follow no artists yet'), sub: t('Follow one in Spotify and it shows here'), noIcon: true, style: 'list' }] };
      return { style: 'grid', items: artists.slice(0, MAX).map(a => row(item({ svc, kind: 'artist', ...a }), true)) };
    }
    if (svc === 'spotify' && (what === 'recent' || what === 'new')) {
      const list = await spotifyKept(what === 'recent' ? 'carSpotifyRecent' : 'carSpotifyNew', what === 'recent' ? spotifyRecent : spotifyNew, what === 'new' ? 864e5 : 0);
      if (!list) return { items: [{ id: 'open', title: t('Play something from Spotify once'), sub: t('Then this shows here'), noIcon: true, style: 'list' }] };
      return { style: 'grid', items: list.slice(0, MAX).map(x => row(item({ svc, ...x }), true)) };
    }
    if (what === 'stations') return { style: 'grid', items: ((await webCall(svc, 'liked')) || []).slice(0, MAX).map(s => row(station(svc, s), true)) };
    if (what === 'genres') {
      pdHome = pdHome || await webCall('pd', 'home');
      return { style: 'list', items: pdHome.slice(1).map((s, i) => folder(`lib:pd:genre:${i}`, s.title)) };
    }
    if (what === 'genre') {
      pdHome = pdHome || await webCall('pd', 'home');
      return { style: 'grid', items: (pdHome[Number(arg) + 1]?.items || []).slice(0, MAX).map(g => row(item({ svc, kind: 'playlist', id: String(g.id), name: g.name, sub: t('Genre station'), img: g.img || '' }), true)) };
    }
    // TuneIn's directory: its folders, then a folder's stations, podcasts and further folders
    if (what === 'browse') return { style: 'list', items: (typeof TI_BROWSE !== 'undefined' ? TI_BROWSE : []).map(([k, label]) => folder('lib:ti:dir:' + k.replace(/^tib:/, ''), label)) };
    if (what === 'dir') {
      const out = [];
      for (const x of ((await webCall('ti', 'browse', arg)) || []).slice(0, MAX)) {
        if (x.kind === 'track') out.push(row(station('ti', x), true));
        else if (x.type === 'album') out.push(row(item({ svc: 'ti', kind: 'album', id: String(x.id), name: x.name, sub: t('Podcast'), img: x.img || '' }), true));
        else if (x.type === 'playlist') out.push(folder('lib:ti:dir:' + x.id, x.name));
      }
      return { style: 'grid', items: out };
    }
    return { items: [] };
  }

  // ---- search: what you type or say, asked of every service that can be asked now. Each service
  // shows your own matching playlists and stations first (from what Soranix already has, so also
  // for services that don't play now), then the service's search: the playing service's songs,
  // albums and playlists (a song plays with the results after it), the others' stations, albums
  // and playlists (a tap switches to that service). Spotify and YouTube Music are only asked while
  // they play (Soranix asks Spotify nothing otherwise; YouTube Music's page is hidden then): they
  // get one row, "Search <service> for ...", which switches to it and plays what it finds.
  const PER = 6, SEARCH_MS = 6000;
  const ASKS = { pd: ['playlists'], rb: [''], ti: ['', 'albums'], nd: ['albums'], px: ['albums'], sc: ['albums'] };
  const OWN_ASKS = { ...ASKS, nd: ['', 'albums'], px: ['', 'albums'], sc: ['', 'albums'], ytm: ['', 'albums', 'playlists'] };
  const songs = new Map();   // 'song:N' -> { rows, index }: the songs a search found, for a tap to play
  let songN = 0;
  const within = (p, ms) => Promise.race([p, new Promise((_, no) => setTimeout(() => no(new Error('slow')), ms))]);
  const artistsOf = r => r.artist || (r.artists || []).map(a => a?.name || a).join(', ');
  const words = q => String(q).normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().split(/[^a-z0-9]+/).filter(Boolean);
  // your own playlists / stations of a service whose name has all the words
  async function mineOf(svc, q) {
    if (info(svc)?.kind === 'live' || svc === 'lf') return [];
    const w = words(q);
    if (!w.length) return [];
    const mine = await playlistsOf(svc);   // (Spotify's: the library's saved list, no request for a search)
    return mine.filter(it => { const n = words(it.name).join(' '); return w.every(x => n.includes(x)); })
      .map(it => ({ ...it, sub: t(svc === 'pd' ? 'Your station' : 'Your playlist') }));
  }
  // Spotify's Web API with your login, whichever service plays (search only; Soranix's other reads keep its rule)
  async function spotifyDirect(path) {
    const r = await fetch(API + path, { headers: { Authorization: 'Bearer ' + await getToken() } });
    if (!r.ok) throw new Error('Spotify ' + r.status);
    return r.json();
  }
  // { songs, lists, offer }: what it found; offer: it can't be asked now (the car offers to switch)
  async function searchSvc(svc, q, mine) {
    const own = svc === current(), live = info(svc)?.kind === 'live';
    const out = { mine, songs: [], picks: [], albums: [], lists: [], offer: false };
    const add = (kind, x, sub) => (kind === 'album' ? out.albums : out.lists).push(item({ svc, kind, id: String(x.id), name: x.name || x.title || '', sub: sub ?? x.sub ?? '', img: x.imgLarge || x.img || '' }));
    if (svc === 'spotify') {
      // (Spotify Free has no login token to ask with: the car offers to switch to it, as for YouTube Music)
      if (!own && (LS.get('spFree', false) || !LS.get('token', null))) return { ...out, offer: true };
      const ask = typeof SEARCHCMD === 'object' && SEARCHCMD.forSpotify ? SEARCHCMD.forSpotify(q) : q;
      // (Spotify's own answer first: the hidden web session is slow to start, and a slow search was dropped)
      const path = `/search?q=${encodeURIComponent(ask)}&type=track,album,playlist&limit=${PER}`;
      // (while another service plays, Soranix's own rule is to ask Spotify nothing: but a search is the one thing the car
      //  asks it anyway, with your login, so Spotify's answer sits with the others'; its songs then switch to it when tapped)
      const j = own ? await api(path, { webApi: true }).catch(() => api(path)) : await spotifyDirect(path);
      if (own) for (const x of j.tracks?.items || []) { const r = x && mapTrack(x); if (r) out.songs.push(r); }
      else for (const x of (j.tracks?.items || []).filter(Boolean).slice(0, PER)) {
        const by = (x.artists || []).map(z => z.name).join(', ');
        out.picks.push(item({ svc, kind: 'view', id: 'search:' + [x.name, (x.artists || [])[0]?.name].filter(Boolean).join(' '), name: x.name || '', sub: by, img: spImg(x.album) }));
      }
      for (const a of j.albums?.items || []) if (a?.id) add('album', { id: a.id, name: a.name, img: spImg(a) }, (a.artists || []).map(z => z.name).join(', '));
      for (const p of j.playlists?.items || []) if (p?.id) add('playlist', { id: p.id, name: p.name, img: spImg(p) }, p.owner?.display_name || '');
      return out;
    }
    if (svc === 'ytm' && !own) return { ...out, offer: true };
    const asks = (own ? OWN_ASKS : ASKS)[svc] || [];
    const pages = await Promise.all(asks.map(f => webCall(svc, 'findPage', q, f).catch(() => ({ items: [] }))));
    for (const it of pages.flatMap(r => r?.items || [])) {
      if (it.kind === 'track') {
        if (live) { if (it.videoId) add('station', { id: it.videoId, name: it.title, img: it.imgLarge || it.img }, ''); }
        else if (own) { const r = ytItem(it); if (r) out.songs.push(r); }
      } else if (it.type === 'album') add('album', it, it.sub);
      else if (it.type === 'playlist') add('playlist', it, it.sub);
    }
    return out;
  }
  const PER_SVC = 3;   // (a service can't fill a group alone: Radio finds dozens)
  async function search(q) {
    q = String(q || '').trim();
    if (!q) return { items: [] };
    const svcs = (await cmd('services')).services.map(s => s.key).sort((a, b) => (b === current()) - (a === current()));
    // (a service that is slow or fails keeps what you already have of it: only its search is missing, and the car says so)
    const got = await Promise.all(svcs.map(async s => {
      const mine = await within(mineOf(s, q), SEARCH_MS).catch(() => []);
      return within(searchSvc(s, q, mine), SEARCH_MS).catch(() => ({ mine, songs: [], albums: [], lists: [], offer: false, failed: true }));
    }));
    songs.clear();
    // your library first: your own matching playlists and stations, and your favorites, of any service
    const w = words(q), have = new Set();
    const mine = [];
    const own = it => { if (!have.has(it.key)) { have.add(it.key); mine.push(it); } };
    got.forEach(r => (r?.mine || []).forEach(own));
    for (const f of (await cmd('favorites')).items) { const n = words(f.name).join(' '); if (w.length && w.every(x => n.includes(x))) own(item(f)); }
    const items = [];
    const put = (group, list, text) => list.forEach(it => items.push({ ...row(it, true), sub: text(it), group, style: 'list' }));
    put(t('In your library'), mine.slice(0, 8), it => kindText(it.kind));
    // songs: the playing service's, played from the tapped one
    got.forEach((r, i) => {
      if (!r?.songs.length) return;
      const all = r.songs.slice(0, PER + 2), svc = svcs[i];
      all.forEach((s, j) => {
        const id = 'song:' + (++songN);
        songs.set(id, { rows: all, index: j });
        items.push({ id, title: s.name || '', sub: artistsOf(s), img: s.imgLarge || s.img || '', svc, group: t('Songs'), style: 'list', tile: { name: svcName(svc), color: color(svc) } });
      });
    });
    // (a service that isn't playing: its songs, each a tap that switches to it and plays that song)
    got.forEach(r => put(t('Songs'), r?.picks || [], it => it.sub));
    const some = (key, n) => got.flatMap(r => (r?.[key] || []).filter(x => !have.has(x.key)).slice(0, PER_SVC)).slice(0, n);
    put(t('Albums'), some('albums', 6), it => it.sub || kindText(it.kind));
    put(t('Playlists and stations'), some('lists', 9), it => it.sub && it.sub !== svcName(it.svc) ? it.sub : kindText(it.kind));
    // (not asked now: one row each that switches to it and plays what it finds)
    got.forEach((r, i) => {
      if (r?.offer) put(t('Search other services'), [item({ svc: svcs[i], kind: 'view', id: 'search:' + q, name: `${t('Search')} ${svcName(svcs[i])}: ${q}` })], () => t('Switches to it and plays the first results'));
    });
    // (asked and no answer: say so, rather than look as if it had nothing)
    got.forEach((r, i) => {
      if (r?.failed && svcs[i] === 'spotify') items.push({ id: 'open', title: `${svcName('spotify')} ${t('did not answer')}`, sub: t('Search again in a moment'), noIcon: true, group: t('Not answered'), style: 'list' });
    });
    if (!items.length) items.push({ id: 'open', title: t('Nothing found'), sub: q, noIcon: true, style: 'list' });
    return { style: 'list', items };
  }
  // "play <words>" by voice: the first result (what you already have first, else the playing service's first song, else the first list)
  async function playSearch(q) {
    const first = (await search(q)).items.find(x => x.id !== 'open' && !x.id.includes(':view:search:'));
    if (!first) return { error: 'nothing_to_play', message: `${t('Nothing found for')} ${q}` };
    return play(first.id);
  }

  // ---- the car's four tabs: Recents (what you played lately, as tiles), Playlists (all your services' lists),
  // Favorites, Browse (a service's own library). Playing anything is two taps from the first screen.
  const TABS = [['tab:recent', 'Recents'], ['tab:lists', 'Playlists'], ['tab:favs', 'Favorites'], ['tab:svcs', 'Browse']];
  // Recents: the lists, albums and stations you played lately, newest first, each once: Soranix's plays, then what
  // Spotify's own history adds (plays from its app too; only asked while Spotify plays, else the copy kept)
  async function recents() {
    const on = new Set((await cmd('services')).services.map(x => x.key));   // (only the services you chose in Soranix)
    const mine = (await cmd('recent')).items.filter(x => on.has(x.svc) && !(x.kind === 'view' && /^search:/.test(x.id)));   // (a search you ran is not something to go back to)
    const spot = on.has('spotify') ? await spotifyKept('carSpotifyRecent', spotifyRecent).catch(() => null) : null;
    mine.forEach(x => seen.set(x.key, x));   // (so the app's Recents can find them too)
    const have = new Set(mine.map(x => x.key));
    // (each service's other recents take turns: Spotify's long history must not push the others off the end)
    const lanes = [(spot || []).map(x => item({ svc: 'spotify', ...x })), await pandoraRecent()].map(l => l.filter(x => !have.has(x.key)));
    const extra = [];
    for (let i = 0; lanes.some(l => i < l.length); i++) for (const l of lanes) if (i < l.length) extra.push(l[i]);
    return { style: 'grid', items: [...mine.map(row), ...extra.map(x => row(x, true))].slice(0, MAX) };
  }
  // Pandora's own recent stations (its app's My Collection > Recent: plays there count too), newest first;
  // the last answer is kept for when Pandora can't be reached
  async function pandoraRecent() {
    if (!(await cmd('services')).services.some(x => x.key === 'pd')) return [];
    let ids;
    try { ids = await within(webCall('pd', 'recent'), SEARCH_MS); if (ids?.length) LS.set('carPandoraRecent', ids); }
    catch {
      // (Pandora's own list not there, e.g. its web sign-in refused: the last one it gave, then the stations Soranix saw you start, newest first)
      const kept = (() => { try { return LS.get('carPandoraRecent', []) || []; } catch { return []; } })();
      const seenAt = (() => { try { return LS.get('pdPlayedAt', {}) || {}; } catch { return {}; } })();
      const own = Object.keys(seenAt).sort((a, b) => seenAt[b] - seenAt[a]);
      ids = [...new Set([...kept, ...own])];
    }
    if (!ids?.length) return [];
    const mineByKey = new Map((await playlistsOf('pd').catch(() => [])).map(x => [x.id, x]));
    return ids.map(id => mineByKey.get(String(id))).filter(Boolean);
  }
  // Playlists: every service's own lists (a heading each, the playing one first, most recent first), and a row to all of a long one
  const SHOWN = 12;
  async function allPlaylists() {
    const now = current();
    const svcs = (await cmd('services')).services.map(s => s.key).filter(k => FOLDERS[k]?.some(f => f[0] === 'playlists'))
      .sort((a, b) => (b === now) - (a === now));
    const one = async svc => recentFirst((await libraryList(`${svc}:playlists`)).items);
    const got = await Promise.all(svcs.map(svc => within(one(svc), SEARCH_MS).catch(() => [])));
    const out = [];
    got.forEach((list, i) => {
      let rows = list;
      const svc = svcs[i], group = svcName(svc), label = FOLDERS[svc].find(f => f[0] === 'playlists')[1];
      // its liked list first (Spotify doesn't list Liked Songs among your playlists, nor Pandora its Shuffle); only for a service
      // that is connected: it has lists, or it is Spotify with a login
      if (rows.length || (svc === 'spotify' && LS.get('token', null))) rows = [row(likedOf(svc)), ...rows];
      rows.slice(0, SHOWN).forEach(r => out.push({ ...r, group }));
      // (Spotify's other things you keep: the artists you follow, one tap away)
      if (svc === 'spotify' && rows.length) out.push({ ...folder('lib:spotify:artists', 'Artists'), group });
      if (rows.length > SHOWN) out.push({ ...folder(`lib:${svc}:playlists`, `${t('All')} ${rows.length} ${t(label).toLowerCase()}`), group });
    });
    if (!out.length) out.push({ id: 'open', title: t('No playlists yet'), sub: t('Play something once and your lists show here'), noIcon: true, style: 'list' });
    return { style: 'grid', items: out };
  }

  // the app's "Across your services > Playlists": the same lists, as items (the folders stay in the car)
  window.sxAllRecents = async () => (await recents()).items.map(r => seen.get(String(r.id).replace(/^item:/, ''))).filter(Boolean);
  window.sxAllPlaylists = async () => (await allPlaylists()).items.filter(r => /^item:/.test(r.id)).map(r => ({ ...seen.get(r.id.slice(5)), group: r.group })).filter(x => x.key);
  // a service's page (Browse > a service): its liked list and quick plays and its main list as tiles (a long one: the first few, and a row
  // to all of it), then its other folders as rows (Pandora: its stations, then Your genres). Its favorites and most played are in Favorites.
  async function servicePage(svc) {
    const folders = FOLDERS[svc] || [];
    // (Radio and TuneIn: the liked list is the folder of favorite stations: one row, not two)
    const same = folders.some(([, label]) => t(label) === info(svc)?.liked);
    const out = [...(same ? [] : [row(likedOf(svc))]), ...(EXTRAS[svc] || []).map(([id, name]) => row(item({ svc, kind: 'view', id, name: t(name) })))];
    const [main, ...rest] = folders;
    if (main) {
      const rows = await within(recentFirst((await libraryList(`${svc}:${main[0]}`)).items.filter(r => !r.browsable)), SEARCH_MS).catch(() => []);
      out.push(...rows.slice(0, SHOWN));
      if (rows.length > SHOWN) out.push(folder(`lib:${svc}:${main[0]}`, `${t('All')} ${rows.length} ${t(main[1]).toLowerCase()}`));
      else if (!rows.length) out.push(folder(`lib:${svc}:${main[0]}`, main[1]));   // (nothing to show yet: the folder says why)
    }
    out.push(...rest.map(([k, label]) => folder(`lib:${svc}:${k}`, label)));
    return { style: 'grid', items: out };
  }

  async function list(id) {
    if (id === 'root') return { items: TABS.map(([i, l]) => ({ id: i, title: t(l), browsable: true, noIcon: true })) };
    if (id === 'tab:recent') return recents();
    if (id === 'tab:lists') return allPlaylists();
    if (id === 'tab:favs') {
      // your favorites, then what you play a lot that isn't one yet (a tap plays; the now-playing button adds it)
      const favs = (await cmd('favorites')).items, most = ((await cmd('mostPlayed', { unfavorited: true })).items || []);
      if (!most.length) return { style: 'grid', items: favs.map(row) };
      return { style: 'grid', items: [...favs.map(f => ({ ...row(f), group: t('Your favorites') })), ...most.map(m => ({ ...row(m), sub: `${row(m).sub} · ${m.plays}×`, group: t('Most played') }))] };
    }
    if (id === 'tab:svcs') return { style: 'list', items: (await cmd('services')).services.map(s => ({ id: 'svc:' + s.key, title: s.name, sub: s.current ? t('Playing now') : '', browsable: true, noIcon: true })) };
    if (id.startsWith('svc:')) return servicePage(id.slice(4));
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
    if (String(id).startsWith('song:')) {
      const s = songs.get(id);
      if (!s) return { error: 'not_found', message: t('Search again') };
      await playList(s.rows, s.index);
      return {};
    }
    const it = await itemOf(String(id).replace(/^item:/, ''));
    const r = await cmd('play_item', { item: it, start: it.index || 0 });
    if (r.switching) return { switching: `${t('Switching to')} ${svcName(r.switching)}…` };
    if (r.error) return { error: r.error, message: why(r, it) };
    return {};
  }

  // our now-playing buttons for what plays (services.js's order: the car shows what fits)
  const LABEL = { favorite: 'Add to Favorites', radio: 'Start radio', shuffle: 'Shuffle', thumbsUp: 'Thumbs up', thumbsDown: 'Thumbs down', back15: 'Back 15 seconds', forward30: 'Forward 30 seconds' };
  window.sxCarButtons = () => (info(current())?.buttons || [])
    .filter(b => LABEL[b] && (!/^(back15|forward30)$/.test(b) || (pageS()?.dur || 0) > 0))   // (a live station: nothing to skip in)
    .map(b => ({ id: b, label: t(LABEL[b]), icon: b }));
  // Up Next: the playing list's next songs (their place in it: a tap plays from there)
  window.sxCarQueue = () => { const s = pageS(); return s ? (s.now || []).slice(s.plCur + 1, s.plCur + 21).map((x, i) => ({ id: s.plCur + 1 + i, title: x.name || '', sub: x.artist || '' })) : []; };

  async function button(b) {
    if (b === 'favorite') {
      const t0 = S.track ? (typeof nowTrack === 'function' ? nowTrack() : null) : null;
      const it = (t0 && typeof sxItemOf === 'function' && sxItemOf({ ...t0, type: 'track' })) || (typeof sxPlaying === 'function' && sxPlaying());
      return it ? cmd('favorite', it) : { error: 'nothing_playing' };
    }
    if (b === 'radio') { const r = await window.sxStartRadio(); return r.error ? { error: r.error, message: t(r.message) } : {}; }
    if (b === 'shuffle') return T.shuffle(), {};
    if (b === 'thumbsUp' || b === 'thumbsDown') return S.track ? (await pdRate([{ id: S.track.id, name: S.track.name || '' }], b === 'thumbsUp'), {}) : { error: 'nothing_playing' };
    if (b === 'back15' || b === 'forward30') return S.player?.seek(Math.max(0, curPos() + (b === 'back15' ? -15000 : 30000))), {};
    return { error: 'unknown_button' };
  }

  window.sxCarSearch = search;   // (the car's search, also for a check from outside)
  window.sxCarAsk = answer;
  async function answer(what, arg) {
    if (what === 'list') return list(arg);
    if (what === 'play') return play(arg);
    if (what === 'button') return button(arg);
    if (what === 'search') return search(arg);
    if (what === 'playSearch') return playSearch(arg);
    if (what === 'queue') { const i = Number(arg); if (pageS()?.now?.[i]) playIndex(i); return {}; }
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
