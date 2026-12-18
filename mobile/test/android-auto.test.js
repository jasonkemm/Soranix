// android-auto.js: the car's lists, taps and buttons, answered from remote.js's commands.
const test = require('node:test');
const assert = require('node:assert/strict');
const { page } = require('./harness');
const { SERVICES, serviceInfo } = require('../../services');

const same = (a, b, msg) => assert.equal(JSON.stringify(a), JSON.stringify(b), msg);
const fav = (svc, kind, id, name, extra = {}) => ({ key: `${svc}:${kind}:${id}`, svc, kind, id, name, img: '', ...extra });

function carPage({ favorites = [], recent = [], services = [], answers = {}, svc = 'ytm', S = {} } = {}) {
  const asked = [];
  const did = [];
  const remoteCommand = async (name, value) => {
    asked.push([name, value]);
    if (name === 'favorites') return { items: favorites };
    if (name === 'recent') return { items: recent };
    if (name === 'services') return { services };
    return answers[name] || {};
  };
  const pageConsts = {
    YT: { on: svc !== 'spotify', svc },
    S: { now: [], plCur: 0, dur: 0, track: null, player: { seek: ms => did.push(['seek', ms]) }, ...S },
    T: { shuffle: () => did.push(['shuffle']) },
  };
  const p = page({ globals: {
    __consts: pageConsts,
    remoteCommand, SxServices: { SERVICES, serviceInfo },
    I18n: { t: s => (s === 'Recents' ? 'Senaste' : s) },
    WEB: { ti: { logoColor: '#14D8CC' } },
    pdRate: async (tracks, up) => did.push(['rate', tracks[0].id, up]),
    playIndex: i => did.push(['playIndex', i]),
    curPos: () => 60000,
    sxAwake: ms => did.push(['awake', ms]),
  } });
  // (as app.js and ytm.js declare them: consts, never on window)
  require('vm').runInContext('const YT = __consts.YT, S = __consts.S, T = __consts.T;', p.window);
  p.load('android-auto.js');
  p.fireWhere('load', 'carAsk');
  const ask = async (what, arg, req = 1) => { await new Promise(r => setTimeout(r)); await p.emit('carAsk', { req, what, arg }); await new Promise(r => setTimeout(r)); return p.called('carAnswer').pop(); };
  return { p, w: p.window, asked, did, ask };
}

test('the car\'s four tabs: Recents, Playlists, Favorites, Browse, in your language', async () => {
  const c = carPage();
  same((await c.ask('list', 'root')).data.items.map(x => [x.id, x.title, x.browsable, x.noIcon]), [['tab:recent', 'Senaste', true, true], ['tab:lists', 'Playlists', true, true], ['tab:favs', 'Favorites', true, true], ['tab:svcs', 'Browse', true, true]]);
  assert.equal(c.p.called('carReady').length, 1, 'the page says it\'s there');
});

test('Favorites and Recents as covers: name, service and what it is, covers', async () => {
  const c = carPage({ services: [{ key: 'ytm', name: 'YouTube Music', current: true }, { key: 'ti', name: 'TuneIn' }], favorites: [fav('ti', 'station', 's9', 'NRJ', { img: 'https://n.png' })], recent: [fav('ytm', 'liked', 'liked', 'Liked music', { covers: ['https://a'] })] });
  const f = (await c.ask('list', 'tab:favs')).data;
  assert.equal(f.style, 'grid');
  same(f.items, [{ id: 'item:ti:station:s9', title: 'NRJ', sub: 'Station', img: 'https://n.png', covers: [], svc: 'ti', tile: { name: 'TuneIn', color: '#14D8CC' } }]);
  const r = (await c.ask('list', 'tab:recent', 2)).data;
  assert.equal(r.style, 'grid');
  same(r.items[0].covers, ['https://a']);
  same(r.items[0].tile, { name: 'YouTube Music', color: '#33FF33' }, 'a service without a colour here: the player\'s green');
  assert.equal(r.items[0].sub, 'Liked list');
  assert.equal(r.items[0].svc, 'ytm', 'the service is the mark on the cover');
});

test('Browse: each service, the playing one said; inside: its liked list and main list as tiles, then its other folders (favorites are in Favorites)', async () => {
  const c = carPage({ services: [{ key: 'ytm', name: 'YouTube Music', current: true }, { key: 'pd', name: 'Pandora', current: false }],
    favorites: [fav('pd', 'playlist', 'st1', 'Tom Petty Radio')] });
  c.w.LS = { get: (k, d) => d, set() {} };
  same((await c.ask('list', 'tab:svcs')).data.items.map(x => [x.id, x.title, x.sub, x.browsable]), [['svc:ytm', 'YouTube Music', 'Playing now', true], ['svc:pd', 'Pandora', '', true]]);
  c.w.webCall = async (svc, fn) => (fn === 'playlists' ? [{ id: 'q', name: 'Shuffle', quickMix: true }, { id: 'st1', name: 'Tom Petty Radio' }, { id: 'st2', name: 'Zed Radio' }] : []);
  const r = (await c.ask('list', 'svc:pd', 2)).data;
  assert.equal(r.style, 'grid');
  same(r.items.map(x => [x.id, x.title, x.browsable || false]), [
    ['item:pd:liked:liked', 'Shuffle (all stations)', false], ['item:pd:playlist:st1', 'Tom Petty Radio', false], ['item:pd:playlist:st2', 'Zed Radio', false], ['lib:pd:genres', 'Your genres', true]]);
  same((await c.ask('list', 'nope', 3)).data.items, []);
});

test('Browse: a long main list shows its first twelve and a row to all of it', async () => {
  const c = carPage({ svc: 'pd', services: [{ key: 'pd', name: 'Pandora', current: true }] });
  c.w.LS = { get: (k, d) => d, set() {} };
  c.w.webCall = async (svc, fn) => (fn === 'playlists' ? Array.from({ length: 30 }, (_, i) => ({ id: 's' + i, name: 'Station ' + i })) : []);
  const r = (await c.ask('list', 'svc:pd')).data.items;
  assert.equal(r.filter(x => x.id.startsWith('item:pd:playlist')).length, 12);
  same(r.slice(-2).map(x => [x.id, x.title]), [['lib:pd:playlists', 'All 30 stations'], ['lib:pd:genres', 'Your genres']]);
});

test('Browse: Radio\'s favorite stations are one row, not a play row and a folder of the same name', async () => {
  const c = carPage({ svc: 'rb', services: [{ key: 'rb', name: 'Radio', current: true }] });
  c.w.LS = { get: (k, d) => d, set() {} };
  c.w.webCall = async () => [];
  same((await c.ask('list', 'svc:rb')).data.items.map(x => x.id), ['lib:rb:stations']);
});

test('Recents: only the services chosen in Soranix; Soranix\'s plays first, then what Spotify\'s history adds, each once', async () => {
  const c = carPage({ svc: 'spotify', services: [{ key: 'spotify', name: 'Spotify', current: true }, { key: 'pd', name: 'Pandora' }],
    recent: [fav('pd', 'playlist', 'st1', 'Luke Radio'), fav('rb', 'station', 'r1', 'Gone FM'), fav('spotify', 'view', 'search:gary', 'Search Spotify: gary'), fav('spotify', 'playlist', 'p1', 'Road trip')] });
  c.w.api = async () => ({ items: [{ context: { type: 'playlist', uri: 'spotify:playlist:p1' }, track: {} }, { context: { type: 'album', uri: 'spotify:album:a1' }, track: { album: { id: 'a1', name: 'Takk', artists: [{ name: 'Sigur Rós' }] } } }] });
  require('vm').runInContext("S.playlists = [{ id: 'p1', name: 'Road trip', owner: 'me' }];", c.w);
  c.w.LS = { get: (k, d) => d, set() {} };
  const r = (await c.ask('list', 'tab:recent')).data;
  assert.equal(r.style, 'grid');
  same(r.items.map(x => x.id), ['item:pd:playlist:st1', 'item:spotify:playlist:p1', 'item:spotify:album:a1'], 'Radio is not chosen and a search is not a place to return to: not shown');
  const off = carPage({ svc: 'pd', services: [{ key: 'pd', name: 'Pandora', current: true }], recent: [fav('spotify', 'playlist', 'p1', 'Road trip')] });
  off.w.api = async () => { throw new Error('never asked'); };
  same((await off.ask('list', 'tab:recent')).data.items, [], 'Spotify not chosen: nothing of it, and not asked');
});

test('Recents: Pandora\'s own recent stations, in its order (plays in its app too), each once; its kept answer when it cannot be reached', async () => {
  const mk = recent => {
    const c = carPage({ svc: 'spotify', services: [{ key: 'pd', name: 'Pandora', current: false }], recent });
    c.w.LS = { get: (k, d) => (k === 'carPandoraRecent' ? ['z'] : d), set() {} };
    return c;
  };
  const c = mk([fav('pd', 'playlist', 'a', 'Abba Radio')]);
  c.w.webCall = async (svc, fn) => (fn === 'recent' ? ['z', 'a', 'gone'] : fn === 'playlists' ? [{ id: 'a', name: 'Abba Radio' }, { id: 'z', name: 'Zed Radio' }] : []);
  same((await c.ask('list', 'tab:recent')).data.items.map(x => x.id), ['item:pd:playlist:a', 'item:pd:playlist:z'], 'Soranix\'s play first, then Pandora\'s others; a station it no longer has is skipped');
  const down = mk([]);
  down.w.webCall = async (svc, fn) => { if (fn === 'recent') throw new Error('offline'); return fn === 'playlists' ? [{ id: 'z', name: 'Zed Radio' }] : []; };
  same((await down.ask('list', 'tab:recent')).data.items.map(x => x.id), ['item:pd:playlist:z'], 'the kept list when Pandora does not answer');
});

test('Recents: Pandora\'s web list refused: the last one it gave, then the stations Soranix saw you start; Spotify\'s long history takes turns with it', async () => {
  const c = carPage({ svc: 'spotify', services: [{ key: 'spotify', name: 'Spotify', current: true }, { key: 'pd', name: 'Pandora' }], recent: [] });
  c.w.api = async () => ({ items: ['p1', 'p2', 'p3', 'p4'].map(id => ({ context: { type: 'playlist', uri: 'spotify:playlist:' + id }, track: {} })) });
  require('vm').runInContext("S.playlists = [{ id: 'p1', name: 'One' }, { id: 'p2', name: 'Two' }, { id: 'p3', name: 'Three' }, { id: 'p4', name: 'Four' }];", c.w);
  c.w.LS = { get: (k, d) => (k === 'carPandoraRecent' ? ['k1'] : k === 'pdPlayedAt' ? { s1: 50, s2: 90 } : d), set() {} };
  c.w.webCall = async (svc, fn) => { if (fn === 'recent') throw new Error('Pandora refused the web sign-in.'); return fn === 'playlists' ? ['k1', 's1', 's2'].map(id => ({ id, name: 'Station ' + id })) : []; };
  const ids = (await c.ask('list', 'tab:recent')).data.items.map(x => x.id);
  same(ids.filter(x => x.startsWith('item:pd')), ['item:pd:playlist:k1', 'item:pd:playlist:s2', 'item:pd:playlist:s1']);
  assert.ok(ids.indexOf('item:pd:playlist:k1') < ids.indexOf('item:spotify:playlist:p2'), 'taking turns: Pandora\'s first is not after Spotify\'s second');
});

test('Playlists: each chosen service\'s lists under its name (the playing one first), a row to all of a long one', async () => {
  const many = Array.from({ length: 15 }, (_, i) => ({ id: 'q' + i, name: 'Mix ' + i }));
  const c = carPage({ svc: 'pd', services: [{ key: 'pd', name: 'Pandora', current: true }, { key: 'sc', name: 'SoundCloud' }, { key: 'rb', name: 'Radio' }] });
  c.w.LS = { get: (k, d) => d, set() {} };
  c.w.webCall = async (s, fn) => (fn === 'playlists' ? (s === 'sc' ? many : s === 'pd' ? [{ id: 's1', name: 'Zed' }] : []) : []);
  const r = (await c.ask('list', 'tab:lists')).data;
    assert.equal(r.style, 'grid');
  same([...new Set(r.items.map(x => x.group))], ['Pandora', 'SoundCloud'], 'the playing one first; Radio has no playlists and is not chosen as one');
  same(r.items.filter(x => x.group === 'SoundCloud').slice(-1)[0], { id: 'lib:sc:playlists', title: 'All 16 playlists', sub: '', browsable: true, noIcon: true, style: 'list', group: 'SoundCloud' });
  assert.equal(r.items.filter(x => x.group === 'SoundCloud').length, 13);
  same(r.items.filter(x => x.group === 'SoundCloud')[0].id, 'item:sc:liked:liked', 'its liked list first');
  const sp = carPage({ svc: 'pd', services: [{ key: 'pd', name: 'Pandora', current: true }, { key: 'spotify', name: 'Spotify' }] });
  sp.w.LS = { get: (k, d) => (k === 'token' ? { access: 'x' } : d), set() {} };
  sp.w.webCall = async () => [];
  same((await sp.ask('list', 'tab:lists')).data.items.map(x => [x.group, x.id]), [['Spotify', 'item:spotify:liked:liked'], ['Spotify', 'lib:spotify:artists']], 'Spotify with a login and no playlists: Liked Songs and its Artists (and Pandora, with none, is left out)');
  const out = carPage({ svc: 'pd', services: [{ key: 'spotify', name: 'Spotify' }] });
  out.w.LS = { get: (k, d) => d, set() {} };
  same((await out.ask('list', 'tab:lists')).data.items.map(x => x.id), ['open'], 'not signed in to Spotify: nothing of it');
  const none = carPage({ svc: 'pd', services: [{ key: 'pd', name: 'Pandora', current: true }] });
  none.w.LS = c.w.LS;
  none.w.webCall = async () => [];
  same((await none.ask('list', 'tab:lists')).data.items.map(x => x.id), ['open']);
});

test('a tap: the favorite or recent item it was, played from where it was', async () => {
  const c = carPage({ recent: [fav('ytm', 'playlist', 'p1', 'Gym', { index: 4 })] });
  same((await c.ask('play', 'item:ytm:playlist:p1')).data, {});
  same(c.asked.find(a => a[0] === 'play_item')[1], { item: fav('ytm', 'playlist', 'p1', 'Gym', { index: 4 }), start: 4 });
  same(c.did[0], ['awake', 30000], 'the hidden page kept awake for what the tap sets off');
});

test('a tap on another service\'s: "Switching to …"; one that can\'t play: why', async () => {
  const sw = carPage({ answers: { play_item: { switching: 'ti' } } });
  same((await sw.ask('play', 'item:ti:liked:liked')).data, { switching: 'Switching to TuneIn…' });
  same(sw.asked.find(a => a[0] === 'play_item')[1].item, { key: 'ti:liked:liked', svc: 'ti', kind: 'liked', id: 'liked', name: 'Favorite stations' }, 'a service\'s liked list: known without a favorite');
  const no = carPage({ answers: { play_item: { error: 'not_set_up' } } });
  same((await no.ask('play', 'item:rb:station:a:b')).data, { error: 'not_set_up', message: 'Radio is not set up here' });
  same(no.asked.find(a => a[0] === 'play_item')[1].item, { svc: 'rb', kind: 'station', id: 'a:b' }, 'an id with ":" kept whole');
  for (const [error, text] of [['nothing_to_play', 'Nothing to play there'], ['player_not_ready', 'The player is still starting - try again in a second'], ['could_not_load', 'Could not load : gone'], ['odd', 'Could not play it']]) {
    const c = carPage({ answers: { play_item: { error, message: 'gone' } } });
    assert.equal((await c.ask('play', 'item:x:y:z')).data.message, text);
  }
});

test('our buttons for what plays: Pandora\'s thumbs, a station\'s favourite, a podcast\'s skips', () => {
  same(carPage({ svc: 'pd' }).w.sxCarButtons().map(b => b.id), ['thumbsUp', 'thumbsDown', 'favorite', 'radio']);
  same(carPage({ svc: 'ti' }).w.sxCarButtons().map(b => b.id), ['favorite'], 'a live station: no skips');
  same(carPage({ svc: 'ti', S: { dur: 3600000 } }).w.sxCarButtons().map(b => b.id), ['favorite', 'back15', 'forward30'], 'an episode: its skips');
  same(carPage({ svc: 'spotify' }).w.sxCarButtons().slice(0, 3), [{ id: 'favorite', label: 'Add to Favorites', icon: 'favorite' }, { id: 'radio', label: 'Start radio', icon: 'radio' }, { id: 'shuffle', label: 'Shuffle', icon: 'shuffle' }]);
});

test('the buttons do their work', async () => {
  const c = carPage({ svc: 'pd', S: { track: { id: 't1', name: 'Song' } } });
  await c.ask('button', 'thumbsDown'); await c.ask('button', 'shuffle', 2); await c.ask('button', 'back15', 3); await c.ask('button', 'forward30', 4);
  same(c.did.filter(d => d[0] !== 'awake'), [['rate', 't1', false], ['shuffle'], ['seek', 45000], ['seek', 90000]]);
  same((await c.ask('button', 'warp', 5)).data, { error: 'unknown_button' });
  same((await carPage({ svc: 'pd' }).ask('button', 'thumbsUp')).data, { error: 'nothing_playing' });
});

test('★ in the car: the station playing, or the list it plays from', async () => {
  const st = carPage({ svc: 'ti', S: { track: { id: 's9' } } });
  st.w.nowTrack = () => ({ uri: 'ti:s9', id: 's9', name: 'NRJ' });
  st.w.sxItemOf = r => ({ svc: 'ti', kind: 'station', id: r.id, name: r.name });
  await st.ask('button', 'favorite');
  same(st.asked.find(a => a[0] === 'favorite')[1], { svc: 'ti', kind: 'station', id: 's9', name: 'NRJ' });
  const list = carPage({ svc: 'ytm', S: { track: { id: 'v' } } });
  list.w.nowTrack = () => ({ uri: 'ytm:v', id: 'v' });
  list.w.sxItemOf = () => null;
  list.w.sxPlaying = () => fav('ytm', 'playlist', 'p', 'Gym');
  await list.ask('button', 'favorite');
  assert.equal(list.asked.find(a => a[0] === 'favorite')[1].key, 'ytm:playlist:p');
  same((await carPage().ask('button', 'favorite')).data, { error: 'nothing_playing' });
});

test('Up Next: the next songs of the list, a tap plays from there', async () => {
  const c = carPage({ S: { now: [{ name: 'A' }, { name: 'B', artist: 'X' }, { name: 'C' }], plCur: 0 } });
  same(c.w.sxCarQueue(), [{ id: 1, title: 'B', sub: 'X' }, { id: 2, title: 'C', sub: '' }]);
  await c.ask('queue', '2'); await c.ask('queue', '9', 2);
  same(c.did.filter(d => d[0] === 'playIndex'), [['playIndex', 2]]);
});

test('a question it doesn\'t know, and one that fails, are answered anyway', async () => {
  const c = carPage();
  same((await c.ask('fly', '')).data, { error: 'unknown' });
  require('vm').runInContext('YT.on = true; YT.svc = undefined;', c.w);   // (the page half-gone)
  const bad = await c.ask('play', 'item:x:y:z', 2);
  assert.equal(bad.req, 2);
});

test('Favorites changed, here or in the library: the car\'s lists again', async () => {
  const c = carPage();
  await c.w.remoteCommand('favorite', fav('rb', 'station', 's', 'S'));
  await c.w.remoteCommand('recent');
  assert.equal(c.p.called('carChanged').length, 1);
});

// ---------------------------------------------------------------- each service's library

function libPage(extra = {}) {
  const c = carPage({ svc: extra.svc || 'ytm' });
  Object.assign(c.w, {
    api: async url => (url.startsWith('/me/playlists') ? { items: [{ id: 'p1', name: 'Road trip', owner: { display_name: 'me' }, images: [{ url: 'https://p1.jpg' }] }, null] }
      : { items: [{ album: { id: 'a1', name: 'Takk', artists: [{ name: 'Sigur Rós' }], images: [{ url: 'https://a1.jpg' }] } }] }),
    webCall: async (svc, fn, arg) => {
      if (fn === 'playlists') return [{ id: 'q', name: 'QuickMix', quickMix: true }, { id: 'z', name: 'Zed Radio' }, { id: 'a', name: 'Abba Radio', img: 'https://a.png' }];
      if (fn === 'liked') return [{ videoId: 's9', title: 'NRJ', img: 'https://n.png' }];
      if (fn === 'home') return [{ title: 'Your stations', items: [] }, { title: 'Rock', items: [{ id: 'new:g1', name: 'Classic Rock' }] }];
      if (fn === 'browse') return [{ kind: 'track', videoId: 's1', title: 'Jazz FM' }, { type: 'album', id: 'p7', name: 'A podcast' }, { type: 'playlist', id: 'c=jazz', name: 'Jazz' }];
      return [];
    },
    DB: { get: async k => (k === 'ytm:playlists' ? { v: [{ id: 'old', name: 'Kept playlist' }] } : null) },
    LS: { get: (k, d) => d },
    TI_BROWSE: [['tib:c=music', 'Music']],
    ...extra,
  });
  return c;
}

test('Spotify in the car: its playlists and saved albums, with covers', async () => {
  const store = {};
  const c = libPage({ svc: 'spotify' });
  c.w.LS = { get: (k, d) => (k in store ? store[k] : d), set: (k, v) => { store[k] = v; } };
  same((await c.ask('list', 'lib:spotify:playlists')).data.items, [{ id: 'item:spotify:playlist:p1', title: 'Road trip', sub: 'me', img: 'https://p1.jpg', covers: [], svc: 'spotify', tile: { name: 'Spotify', color: '#1DB954' } }], 'a library row: its own detail (the owner)');
  same((await c.ask('list', 'lib:spotify:albums', 2)).data.items.map(x => [x.id, x.title, x.img]), [['item:spotify:album:a1', 'Takk', 'https://a1.jpg']]);
});

test('Pandora in the car: your stations (no Shuffle, sorted as chosen), your genres and their stations', async () => {
  const c = libPage({ pdSorted: (l, how) => l.slice().sort((a, b) => a.name.localeCompare(b.name)), pdSortNow: () => 'az' });
  same((await c.ask('list', 'lib:pd:playlists')).data.items.map(x => x.title), ['Abba Radio', 'Zed Radio']);
  same((await c.ask('list', 'lib:pd:genres', 2)).data.items.map(x => [x.id, x.title]), [['lib:pd:genre:0', 'Rock']]);
  same((await c.ask('list', 'lib:pd:genre:0', 3)).data.items.map(x => x.id), ['item:pd:playlist:new:g1']);
});

test('Radio and TuneIn in the car: favourite stations one by one; TuneIn\'s directory, folder by folder', async () => {
  const c = libPage();
  same((await c.ask('list', 'lib:rb:stations')).data.items.map(x => [x.id, x.title]), [['item:rb:station:s9', 'NRJ']]);
  same((await c.ask('list', 'lib:ti:browse', 2)).data.items.map(x => [x.id, x.title, x.browsable]), [['lib:ti:dir:c=music', 'Music', true]]);
  same((await c.ask('list', 'lib:ti:dir:c=music', 3)).data.items.map(x => [x.id, x.browsable || false]), [['item:ti:station:s1', false], ['item:ti:album:p7', false], ['lib:ti:dir:c=jazz', true]]);
});

test('YouTube Music not playing: its playlists from the saved copy (its hidden page isn\'t running)', async () => {
  const c = libPage({ svc: 'pd' });
  same((await c.ask('list', 'lib:ytm:playlists')).data.items.map(x => x.title), ['Kept playlist']);
  const live = libPage({ svc: 'ytm' });
  same((await live.ask('list', 'lib:ytm:playlists')).data.items.map(x => x.title), ['QuickMix', 'Zed Radio', 'Abba Radio'], 'playing: asked live');
});

test('a tap on something from a library: played with its name and cover', async () => {
  const c = libPage({ svc: 'spotify' });
  await c.ask('list', 'lib:spotify:playlists');
  await c.ask('play', 'item:spotify:playlist:p1', 2);
  same(c.asked.find(a => a[0] === 'play_item')[1].item, { svc: 'spotify', kind: 'playlist', id: 'p1', name: 'Road trip', sub: 'me', img: 'https://p1.jpg', key: 'spotify:playlist:p1' });
  same((await c.ask('list', 'lib:nope:what', 3)).data.items, []);
});

test('a library list: most recently played first, then the service\'s order', async () => {
  const c = libPage();
  c.w.webCall = async () => [{ id: 'a', name: 'Alpha' }, { id: 'b', name: 'Bravo' }, { id: 'c', name: 'Charlie' }];
  const recent = carPage({ recent: [{ key: 'nd:playlist:c', at: 200 }, { key: 'nd:playlist:b', at: 100 }] });
  Object.assign(recent.w, { webCall: c.w.webCall, LS: { get: (k, d) => d }, DB: c.w.DB });
  same((await recent.ask('list', 'lib:nd:playlists')).data.items.map(x => x.title), ['Charlie', 'Bravo', 'Alpha']);
  // (Pandora: its own record of each station's last play)
  const pd = carPage({ svc: 'pd' });
  Object.assign(pd.w, { webCall: c.w.webCall, LS: { get: (k, d) => (k === 'pdPlayedAt' ? { a: 50 } : d) }, DB: c.w.DB });
  same((await pd.ask('list', 'lib:pd:playlists')).data.items.map(x => x.title), ['Alpha', 'Bravo', 'Charlie']);
});

test('a longer list starts with A–Z: only the letters there are, then a letter\'s items A to Z', async () => {
  const names = ['Zed', 'zulu', 'Alpha', 'Ápple', 'Bravo', '90s Hits', 'Charlie', 'Delta', 'Echo', 'Foxtrot', 'Golf', 'Hotel', 'India'];
  const c = libPage();
  c.w.webCall = async () => names.map((n, i) => ({ id: 'p' + i, name: n }));
  const list = (await c.ask('list', 'lib:nd:playlists')).data.items;
  same([list[0].id, list[0].title, list[0].browsable, list[0].style], ['lib:az:nd:playlists', 'A–Z', true, 'list'], 'a text row, not a cover without a picture');
  assert.equal(list.length, names.length + 1);
  same((await c.ask('list', 'lib:az:nd:playlists', 2)).data.items.map(x => x.title), ['A (2)', 'B (1)', 'C (1)', 'D (1)', 'E (1)', 'F (1)', 'G (1)', 'H (1)', 'I (1)', 'Z (2)', '# (1)']);
  same((await c.ask('list', 'lib:az=Z:nd:playlists', 3)).data.items.map(x => x.title), ['Zed', 'zulu']);
  same((await c.ask('list', 'lib:az=A:nd:playlists', 4)).data.items.map(x => x.title), ['Alpha', 'Ápple'], 'accents: their letter');
  same((await c.ask('list', 'lib:az=#:nd:playlists', 5)).data.items.map(x => x.title), ['90s Hits']);
  const short = libPage();
  short.w.webCall = async () => names.slice(0, 5).map((n, i) => ({ id: 'p' + i, name: n }));
  assert.ok(!(await short.ask('list', 'lib:nd:playlists')).data.items.some(x => x.title === 'A–Z'), 'a short list: no A–Z');
});

test('TuneIn\'s folders keep their place after the stations', async () => {
  const c = libPage();
  same((await c.ask('list', 'lib:ti:dir:c=music')).data.items.map(x => x.id), ['item:ti:station:s1', 'item:ti:album:p7', 'lib:ti:dir:c=jazz']);
});

test('Spotify while another service plays: its saved playlists and albums (Soranix asks Spotify nothing then)', async () => {
  const store = { playlistsCache: [{ id: 'p9', name: 'Kept list', owner: 'me', img: 'https://k.jpg' }] };
  const c = libPage({ svc: 'pd' });
  c.w.LS = { get: (k, d) => (k in store ? store[k] : d), set: (k, v) => { store[k] = v; } };
  c.w.api = async () => { throw new Error('not available with YouTube Music'); };
  same((await c.ask('list', 'lib:spotify:playlists')).data.items.map(x => [x.id, x.title, x.img]), [['item:spotify:playlist:p9', 'Kept list', 'https://k.jpg']]);
  same((await c.ask('list', 'lib:spotify:albums', 2)).data.items.map(x => [x.id, x.title]), [['open', 'Play something from Spotify once']], 'no saved albums yet: says so');
  store.carSpotifyAlbums = [{ id: 'a1', name: 'Takk', sub: 'Sigur Rós', img: 'https://a1.jpg' }];
  same((await c.ask('list', 'lib:spotify:albums', 3)).data.items.map(x => [x.id, x.title]), [['item:spotify:album:a1', 'Takk']]);
});

test('Spotify playing: its saved albums are kept for later', async () => {
  const store = {};
  const c = libPage({ svc: 'spotify' });
  c.w.LS = { get: (k, d) => (k in store ? store[k] : d), set: (k, v) => { store[k] = v; } };
  await c.ask('list', 'lib:spotify:albums');
  same(store.carSpotifyAlbums, [{ id: 'a1', name: 'Takk', sub: 'Sigur Rós', img: 'https://a1.jpg' }]);
});

// ---------------------------------------------------------------- Spotify's extra lists in the car

function spotifyPage(svc = 'spotify') {
  const store = {}, asked = [];
  const c = libPage({ svc });
  c.w.LS = { get: (k, d) => (k in store ? store[k] : d), set: (k, v) => { store[k] = v; } };
  c.w.api = async url => {
    asked.push(url);
    if (url.startsWith('/me/player/recently-played')) return { items: [
      { context: { type: 'playlist', uri: 'spotify:playlist:p1' }, track: { album: { id: 'x' } } },
      { context: { type: 'album', uri: 'spotify:album:a1' }, track: { album: { id: 'a1', name: 'Takk', artists: [{ name: 'Sigur Rós' }], images: [{ url: 'https://a1.jpg' }] } } },
      { context: null, track: { album: { id: 'a2', name: 'Golden Hour', artists: [{ name: 'Kacey Musgraves' }] } } },
      { context: { type: 'album', uri: 'spotify:album:a1' }, track: { album: { id: 'a1', name: 'Takk' } } },
      { context: { type: 'playlist', uri: 'spotify:playlist:gone' }, track: {} },
    ] };
    if (url.startsWith('/me/following')) return { artists: { items: [{ id: 'r1' }, { id: 'r2' }] } };
    if (url.startsWith('/artists/r1/albums')) return { items: [{ id: 'n1', name: 'Old one', release_date: '2019-01-01', artists: [{ name: 'A' }] }, { id: 'n2', name: 'Newest', release_date: '2026-11-30', artists: [{ name: 'A' }] }] };
    if (url.startsWith('/artists/r2/albums')) return { items: [{ id: 'n2', name: 'Newest', release_date: '2026-11-30' }, { id: 'n3', name: 'Middle', release_date: '2023-05-05' }] };
    return { items: [] };
  };
  require('vm').runInContext("S.playlists = [{ id: 'p1', name: 'Road trip', owner: 'me', img: 'https://p1.jpg' }];", c.w);
  return { c, store, asked };
}

test('Spotify in the car: your top songs and Discover\'s mix, your playlists as tiles, then artists, albums, new releases (Jump back in is in Recents)', async () => {
  const { c } = spotifyPage();
  same((await c.ask('list', 'svc:spotify')).data.items.map(x => [x.id, x.title, x.browsable || false]), [
    ['item:spotify:liked:liked', 'Liked Songs', false], ['item:spotify:view:top', 'Your Top Songs', false], ['item:spotify:view:discover', 'Discover mix', false],
    ['item:spotify:playlist:p1', 'Road trip', false], ['lib:spotify:artists', 'Artists', true], ['lib:spotify:albums', 'Saved albums', true], ['lib:spotify:new', 'New releases', true]]);
});

test('Artists: the ones you follow, as covers (every page of 50), kept for when another service plays; a tap plays their songs', async () => {
  const { c, store } = spotifyPage();
  const pages = [];
  c.w.api = async url => {
    pages.push(url);
    return url.includes('after=') ? { artists: { items: [{ id: 'a3', name: 'Cody Johnson', images: [] }], next: null } }
      : { artists: { items: [{ id: 'a1', name: 'Kansas', images: [{ url: 'https://k.jpg' }] }, { id: 'a2', name: 'Boston', images: [] }, null], next: '/me/following?type=artist&limit=50&after=a2' } };
  };
  const r = (await c.ask('list', 'lib:spotify:artists')).data;
  assert.equal(r.style, 'grid');
  same(r.items.map(x => [x.id, x.title, x.sub, x.img]), [['item:spotify:artist:a1', 'Kansas', 'Artist', 'https://k.jpg'], ['item:spotify:artist:a2', 'Boston', 'Artist', ''], ['item:spotify:artist:a3', 'Cody Johnson', 'Artist', '']]);
  assert.equal(pages.length, 2, 'both pages');
  assert.equal(store.carSpotifyArtists.length, 3, 'kept');
  const other = spotifyPage('pd');
  same((await other.c.ask('list', 'lib:spotify:artists')).data.items.map(x => x.id), ['open'], 'nothing kept yet: says so');
  other.store.carSpotifyArtists = store.carSpotifyArtists;
  assert.equal((await other.c.ask('list', 'lib:spotify:artists', 2)).data.items.length, 3);
  assert.equal(other.asked.length, 0, 'Spotify not asked while another service plays');
  const none = spotifyPage();
  none.c.w.api = async () => ({ artists: { items: [], next: null } });
  same((await none.c.ask('list', 'lib:spotify:artists')).data.items.map(x => x.id), ['open'], 'none followed: says so');
});

test('Jump back in: the albums and playlists your recent songs came from, newest first, each once', async () => {
  const { c, store } = spotifyPage();
  same((await c.ask('list', 'lib:spotify:recent')).data.items.map(x => [x.id, x.title]), [['item:spotify:playlist:p1', 'Road trip'], ['item:spotify:album:a1', 'Takk'], ['item:spotify:album:a2', 'Golden Hour']]);
  assert.equal(store.carSpotifyRecent.list.length, 3, 'kept for when another service plays');
  const other = spotifyPage('pd');
  same((await other.c.ask('list', 'lib:spotify:recent')).data.items.map(x => x.id), ['open'], 'nothing kept yet: says so');
  assert.equal(other.asked.length, 0, 'Spotify not asked while another service plays');
  other.store.carSpotifyRecent = store.carSpotifyRecent;
  same((await other.c.ask('list', 'lib:spotify:recent', 2)).data.items.length, 3);
});

test('New releases: the newest of the artists you follow, newest first, each once; kept a day', async () => {
  const { c, store, asked } = spotifyPage();
  same((await c.ask('list', 'lib:spotify:new')).data.items.map(x => [x.title, x.sub]), [['Newest', 'A · 2026-11-30'], ['Middle', '2023-05-05'], ['Old one', 'A · 2019-01-01']]);
  const n = asked.length;
  await c.ask('list', 'lib:spotify:new', 2);
  assert.equal(asked.length, n, 'within a day: the kept list');
  assert.ok(store.carSpotifyNew.at > 0);
});

test('New releases: no artists followed: your top artists\' instead', async () => {
  const { c, asked } = spotifyPage();
  const own = c.w.api;
  c.w.api = async url => (url.startsWith('/me/following') ? { artists: { items: [] } } : url.startsWith('/me/top/artists') ? { items: [{ id: 'r2' }] } : own(url));
  same((await c.ask('list', 'lib:spotify:new')).data.items.map(x => x.title), ['Newest', 'Middle']);
});

// ---------------------------------------------------------------- search

function searchPage({ svc = 'ytm', services, answers, S, ...extra } = {}) {
  const sv = k => ({ key: k, name: SERVICES[k].name, current: k === svc });
  const c = carPage({ svc, answers, S, services: (services || ['ytm', 'pd', 'rb', 'ti', 'spotify']).map(sv) });
  const asked = [], played = [];
  Object.assign(c.w, {
    webCall: async (s, fn, q, f) => {
      asked.push([s, fn, q, f]);
      if (fn === 'playlists') return s === 'pd' ? [{ id: 'q', name: 'Shuffle', quickMix: true }, { id: 'st1', name: 'Gary Allan Radio' }, { id: 'st2', name: 'Zed' }] : [];
      if (s === 'pd') return { items: [{ type: 'playlist', id: 'new:R1', name: 'Gary Allan', sub: 'New station • from the artist' }] };
      if (s === 'rb') return { items: [{ kind: 'track', videoId: 'r1', title: 'Gary FM', img: 'https://r1.png' }, { kind: 'track', title: 'no id' }] };
      if (s === 'ti') return f === 'albums' ? { items: [{ type: 'album', id: 'p7', name: 'Gary Talks', sub: 'Podcast' }] } : { items: [{ kind: 'track', videoId: 't1', title: 'Gary Radio' }] };
      if (s === 'ytm') return f === 'albums' ? { items: [{ type: 'album', id: 'al', name: 'Ruins', sub: 'Gary Allan • 2013' }, { type: 'artist', id: 'ar', name: 'Gary Allan' }] }
        : f === 'playlists' ? { items: [{ type: 'playlist', id: 'pl', name: 'Gary mix', sub: 'YouTube Music' }] }
        : { items: [{ kind: 'track', title: 'Smoke Rings', artists: ['Gary Allan'], videoId: 'v1' }, { kind: 'track', title: 'Songs', artists: ['Gary Allan', 'Friend'], videoId: 'v2' }, { kind: 'track', title: '', videoId: 'bad' }] };
      throw new Error('not asked: ' + s);
    },
    ytItem: it => (it.kind === 'track' && it.title ? { name: it.title, artist: it.artists.join(', '), img: it.img || '' } : null),
    mapTrack: t => (t ? { name: t.name, artist: t.artists.map(a => a.name).join(', '), img: t.album?.images?.[0]?.url } : null),
    playList: async (rows, i) => played.push([rows.map(r => r.name), i]),
    SEARCHCMD: { forSpotify: q => q + ' (spotify)' },
    LS: { get: (k, d) => (k === 'playlistsCache' ? [{ id: 'sp1', name: 'Gary\'s road trip', owner: 'me', img: 'https://sp1.jpg' }, null] : k === 'token' ? { access: 't' } : d) },
    DB: { get: async () => ({ v: [{ id: 'old', name: 'Old gary mix' }] }) },
    ...extra,
  });
  return { ...c, searched: asked, played };
}

const spotifyFinds = w => Object.assign(w, { API: 'https://sp', getToken: async () => 'tok',
  fetch: async () => ({ ok: true, json: async () => ({ tracks: { items: [{ name: 'Gary Song', artists: [{ name: 'Gary Allan' }], album: { images: [{ url: 'https://a.jpg' }] } }, null] }, albums: { items: [] }, playlists: { items: [] } }) }) });

test('search: by what you look for: your library first, then songs, albums, playlists and stations; the service in each row', async () => {
  const c = searchPage();
  spotifyFinds(c.w);
  const r = (await c.ask('search', 'gary allan')).data;
  assert.equal(r.style, 'list');
  same(r.items.map(x => [x.group, x.id, x.title, x.sub]), [
    ['In your library', 'item:pd:playlist:st1', 'Gary Allan Radio', 'Playlist'],
    ['Songs', 'song:1', 'Smoke Rings', 'Gary Allan'], ['Songs', 'song:2', 'Songs', 'Gary Allan, Friend'],
    ['Songs', 'item:spotify:view:search:Gary Song Gary Allan', 'Gary Song', 'Gary Allan'],   // (Spotify isn't playing: its song switches to it when tapped)
    ['Albums', 'item:ytm:album:al', 'Ruins', 'Gary Allan • 2013'], ['Albums', 'item:ti:album:p7', 'Gary Talks', 'Podcast'],
    ['Playlists and stations', 'item:ytm:playlist:pl', 'Gary mix', 'Playlist'], ['Playlists and stations', 'item:pd:playlist:new:R1', 'Gary Allan', 'New station • from the artist'],
    ['Playlists and stations', 'item:rb:station:r1', 'Gary FM', 'Station'], ['Playlists and stations', 'item:ti:station:t1', 'Gary Radio', 'Station']]);
  assert.ok(r.items.every(x => x.style === 'list'));
  same(c.searched.filter(a => a[0] === 'pd' && a[1] === 'findPage'), [['pd', 'findPage', 'gary allan', 'playlists']], 'Pandora: stations from an artist, song or genre');
  same(c.searched.filter(a => a[0] === 'ytm' && a[1] === 'findPage').map(a => a[3]), ['', 'albums', 'playlists']);
});

test('search: your favorites that match are in your library too (each once, even if also a playlist)', async () => {
  const d = searchPage({ svc: 'pd', services: ['pd'], webCall: async (s, fn) => (fn === 'playlists' ? [{ id: 'st1', name: 'Gary Allan Radio' }] : { items: [] }) });
  d.w.remoteCommand = async (name) => (name === 'favorites' ? { items: [fav('pd', 'playlist', 'st1', 'Gary Allan Radio'), fav('rb', 'station', 'r9', 'Gary FM', { img: 'https://g.png' }), fav('rb', 'station', 'x', 'Other')] }
    : name === 'services' ? { services: [{ key: 'pd', name: 'Pandora', current: true }] } : {});
  same((await d.ask('search', 'gary')).data.items.map(x => [x.group, x.id, x.sub]), [['In your library', 'item:pd:playlist:st1', 'Playlist'], ['In your library', 'item:rb:station:r9', 'Station']]);
});

test('search: a tapped song plays with the songs found after it', async () => {
  const c = searchPage();
  await c.ask('search', 'gary');
  same((await c.ask('play', 'song:2', 2)).data, {});
  same(c.played, [[['Smoke Rings', 'Songs'], 1]]);
  same((await c.ask('play', 'song:999', 3)).data, { error: 'not_found', message: 'Search again' }, 'an old search\'s song: asked again');
});

test('search: a list or station of another service plays like any tap (switching to it)', async () => {
  const c = searchPage();
  await c.ask('search', 'gary');
  same((await c.ask('play', 'item:pd:playlist:new:R1', 2)).data, {});
  same(c.asked.find(a => a[0] === 'play_item')[1].item, { svc: 'pd', kind: 'playlist', id: 'new:R1', name: 'Gary Allan', sub: 'New station • from the artist', img: '', key: 'pd:playlist:new:R1' });
});

test('search in Spotify while it plays: songs, albums and playlists, with the search commands; YouTube Music offered, not asked', async () => {
  const c = searchPage({ svc: 'spotify', services: ['spotify', 'pd', 'ytm'] });
  c.w.api = async url => {
    c.searched.push(['api', url]);
    return { tracks: { items: [{ name: 'Smoke Rings', artists: [{ name: 'Gary Allan' }], album: { images: [{ url: 'https://s.jpg' }] } }, null] },
      albums: { items: [{ id: 'a1', name: 'Ruins', artists: [{ name: 'Gary Allan' }], images: [{ url: 'https://a.jpg' }] }, null] },
      playlists: { items: [{ id: 'p1', name: 'Country', owner: { display_name: 'Spotify' }, images: [] }, null] } };
  };
  const r = (await c.ask('search', 'gary')).data;
  same(r.items.map(x => [x.group, x.id, x.title, x.sub]), [
    ['In your library', 'item:spotify:playlist:sp1', 'Gary\'s road trip', 'Playlist'], ['In your library', 'item:pd:playlist:st1', 'Gary Allan Radio', 'Playlist'],
    ['In your library', 'item:ytm:playlist:old', 'Old gary mix', 'Playlist'],
    ['Songs', 'song:1', 'Smoke Rings', 'Gary Allan'], ['Albums', 'item:spotify:album:a1', 'Ruins', 'Gary Allan'],
    ['Playlists and stations', 'item:spotify:playlist:p1', 'Country', 'Playlist'], ['Playlists and stations', 'item:pd:playlist:new:R1', 'Gary Allan', 'New station • from the artist'],
    ['Search other services', 'item:ytm:view:search:gary', 'Search YouTube Music: gary', 'Switches to it and plays the first results']]);
  assert.equal(r.items.find(x => x.id === 'song:1').img, 'https://s.jpg');
  same(c.searched.find(a => a[0] === 'api'), ['api', '/search?q=gary%20(spotify)&type=track,album,playlist&limit=6']);
  assert.equal(c.searched.filter(a => a[0] === 'ytm' && a[1] === 'findPage').length, 0, 'YouTube Music not asked while another service plays');
});

test('search in Spotify: if Spotify does not answer, your own matching playlists stay and the car says so; Spotify\'s own answer is asked first', async () => {
  const c = searchPage({ svc: 'spotify', services: ['spotify'] });
  const asked = [];
  c.w.api = async (url, o) => { asked.push(o?.webApi ? 'web' : 'session'); throw new Error('offline'); };
  same((await c.ask('search', 'gary')).data.items.map(x => [x.group, x.id, x.title]), [
    ['In your library', 'item:spotify:playlist:sp1', 'Gary\'s road trip'], ['Not answered', 'open', 'Spotify did not answer']]);
  same(asked, ['web', 'session'], 'the Web API first, then the hidden web session');
  c.w.api = async (url, o) => { if (o?.webApi) throw new Error('429'); return { tracks: { items: [{ name: 'Smoke Rings', artists: [{ name: 'Gary Allan' }] }] } }; };
  same((await c.ask('search', 'gary', 2)).data.items.map(x => [x.group, x.title]), [['In your library', 'Gary\'s road trip'], ['Songs', 'Smoke Rings']], 'the session answers when the Web API will not');
  c.w.api = async () => { throw new Error('offline'); };
  same((await c.ask('playSearch', 'gary', 3)).data, {}, 'by voice: your own playlist plays, never the "did not answer" row');
  same(c.asked.find(a => a[0] === 'play_item')[1].item.id, 'sp1');
});

test('Spotify playlists in the car: the library\'s whole list (not Spotify\'s first page), and every page when it has none', async () => {
  const many = Array.from({ length: 130 }, (_, i) => ({ id: 'q' + i, name: 'List ' + i, owner: 'me' }));
  const c = searchPage({ svc: 'spotify', services: ['spotify'], S: { playlists: many } });
  const r = (await c.ask('list', 'lib:spotify:playlists')).data;
  assert.equal(r.items.filter(x => !x.browsable).length, 100, 'as many as the car shows well, from the whole list');
  assert.equal(r.items[0].title, 'A–Z');
  assert.equal(r.items[1].title, 'List 0');
  const d = searchPage({ svc: 'spotify', services: ['spotify'], S: { playlists: [] }, LS: { get: (k, def) => def } });
  const pages = [];
  d.w.api = async url => { pages.push(url); const off = +/offset=(\d+)/.exec(url)[1]; return { items: Array.from({ length: 50 }, (_, i) => ({ id: 'z' + (off + i), name: 'Z ' + (off + i), owner: { display_name: 'me' }, images: [] })), next: off < 100 ? 'more' : null }; };
  assert.equal((await d.ask('list', 'lib:spotify:playlists')).data.items.filter(x => !x.browsable).length, 100);
  assert.equal(pages.length, 3, 'three pages of 50');
});

test('search: a failing or slow service is left out; the Local player has nothing to search', async () => {
  const c = searchPage({ svc: 'pd', services: ['pd', 'rb', 'lf'],
    webCall: async (s, fn) => { if (s === 'rb') throw new Error('offline'); return fn === 'playlists' ? [] : { items: [{ type: 'playlist', id: 'new:R1', name: 'Gary Allan', sub: '' }] }; } });
  same((await c.ask('search', 'gary')).data.items.map(x => [x.group, x.id, x.sub]), [['Playlists and stations', 'item:pd:playlist:new:R1', 'Playlist']]);
  const slow = searchPage({ svc: 'pd', services: ['pd'], webCall: () => new Promise(() => {}) });
  slow.w.setTimeout = (f, ms) => setTimeout(f, ms === 6000 ? 5 : ms);
  same((await slow.ask('search', 'gary')).data.items.map(x => [x.id, x.title, x.sub]), [['open', 'Nothing found', 'gary']]);
});

test('search: a Spotify song found while another service plays switches to Spotify and plays it (a view the page opens like a list)', async () => {
  const c = searchPage({ svc: 'pd', services: ['pd', 'spotify'], answers: { play_item: { switching: 'spotify' } } });
  spotifyFinds(c.w);
  await c.ask('search', 'gary');
  same((await c.ask('play', 'item:spotify:view:search:Gary Song Gary Allan', 2)).data, { switching: 'Switching to Spotify…' });
  same(c.asked.find(a => a[0] === 'play_item')[1].item, { svc: 'spotify', kind: 'view', id: 'search:Gary Song Gary Allan', name: 'Gary Song', sub: 'Gary Allan', img: 'https://a.jpg', key: 'spotify:view:search:Gary Song Gary Allan' });
});

test('search: Spotify Free (no login token) while another service plays: one row that switches to it and plays what it finds', async () => {
  const c = searchPage({ svc: 'pd', services: ['pd', 'spotify'], LS: { get: (k, d) => (k === 'spFree' ? true : d) } });
  spotifyFinds(c.w);
  const r = (await c.ask('search', 'gary')).data;
  same(r.items.filter(x => x.group === 'Search other services').map(x => [x.id, x.title]), [['item:spotify:view:search:gary', 'Search Spotify: gary']]);
  assert.ok(!r.items.some(x => x.id.startsWith('item:spotify:view:search:Gary')), 'no songs: Free cannot ask');
});

test('search: nothing typed: nothing; nothing found: said', async () => {
  const c = searchPage({ services: ['rb'] });
  same((await c.ask('search', '  ')).data.items, []);
  c.w.webCall = async () => ({ items: [] });
  same((await c.ask('search', 'zzz', 2)).data.items.map(x => [x.id, x.title]), [['open', 'Nothing found']]);
});

test('"play Gary Allan" by voice: what you already have first, else the playing service\'s first song; nothing found: why', async () => {
  const mine = searchPage();
  same((await mine.ask('playSearch', 'gary allan')).data, {});
  same(mine.asked.find(a => a[0] === 'play_item')[1].item.id, 'st1', 'your own Gary Allan Radio');
  const c = searchPage({ services: ['ytm', 'rb'] });
  same((await c.ask('playSearch', 'gary allan')).data, {});
  same(c.played, [[['Smoke Rings', 'Songs'], 0]]);
  const live = searchPage({ svc: 'ytm', services: ['ytm', 'pd'], webCall: async (s, fn, q, f) => (fn === 'playlists' ? [] : s === 'ytm' ? { items: [] } : { items: [{ type: 'playlist', id: 'new:R1', name: 'Gary Allan', sub: '' }] }), answers: { play_item: { switching: 'pd' } } });
  same((await live.ask('playSearch', 'gary')).data, { switching: 'Switching to Pandora…' });
  const skip = searchPage({ svc: 'pd', services: ['pd', 'spotify'], webCall: async (s, fn) => (fn === 'playlists' ? [] : { items: [{ type: 'playlist', id: 'new:R1', name: 'Gary', sub: '' }] }) });
  same((await skip.ask('playSearch', 'gary')).data, {}, 'the first result, not the offer to switch');
  const none = searchPage({ services: ['rb'], webCall: async () => ({ items: [] }) });
  same((await none.ask('playSearch', 'zzz')).data, { error: 'nothing_to_play', message: 'Nothing found for zzz' });
});

// ---------------------------------------------------------------- what you play a lot

test('Favorites: yours first, then what you play a lot that isn\'t one yet, with how often', async () => {
  const most = [{ ...fav('pd', 'playlist', 'st1', 'Luke Combs Radio'), plays: 14 }, { ...fav('spotify', 'playlist', 'p1', 'Road trip'), plays: 3 }];
  const c = carPage({ favorites: [fav('rb', 'station', 's1', 'Jazz FM')], answers: { mostPlayed: { items: most } } });
  const r = (await c.ask('list', 'tab:favs')).data;
  assert.equal(r.style, 'grid');
  same(r.items.map(x => [x.group, x.id, x.sub]), [['Your favorites', 'item:rb:station:s1', 'Station'], ['Most played', 'item:pd:playlist:st1', 'Playlist · 14×'], ['Most played', 'item:spotify:playlist:p1', 'Playlist · 3×']]);
  same(c.asked.find(a => a[0] === 'mostPlayed')[1], { unfavorited: true }, 'not what is already a favorite');
  const none = carPage({ favorites: [fav('rb', 'station', 's1', 'Jazz FM')] });
  same((await none.ask('list', 'tab:favs')).data.items.map(x => x.group), [undefined], 'nothing played a lot yet: just the favorites, no headings');
});

test('the radio button: starts a radio from what plays; why when it can\'t (in your language)', async () => {
  const c = carPage({ svc: 'spotify' });
  c.w.sxStartRadio = async () => ({ ok: true, name: 'Fast Car' });
  same((await c.ask('button', 'radio')).data, {});
  c.w.sxStartRadio = async () => ({ error: 'no_radio', message: 'This service has no song radio' });
  same((await c.ask('button', 'radio', 2)).data, { error: 'no_radio', message: 'This service has no song radio' });
});
