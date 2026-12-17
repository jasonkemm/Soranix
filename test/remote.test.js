// remote.js: the commands a remote control gives the player (the car with Android Auto now; the
// local API later): the services, Recent, Favorites, playing something (switching service first
// when it's another one's), the queue. And services.js: what kind of service each one is.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const { create } = require('../remote');
const { SERVICES, serviceInfo } = require('../services');

// services.js and remote.js as the page loads them (under their own file address: counted in the coverage)
const runPageFiles = sandbox => {
  for (const f of ['services.js', 'remote.js']) {
    const file = path.join(__dirname, '..', f);
    vm.runInContext(fs.readFileSync(file, 'utf8'), sandbox, { filename: require('url').pathToFileURL(file).href });
  }
};
const same = (a, b, msg) => assert.equal(JSON.stringify(a), JSON.stringify(b), msg);

// a player for the commands: its storage, clock, services, and what it was asked to do
function player({ current = 'rb', services = ['spotify', 'rb', 'ti', 'pd', 'ytm'], ready = true, lists = {}, stations = {} } = {}) {
  const store = new Map(), did = [];
  const p = {
    store, did, clock: 1000000, current, ready,
    deps: {
      ls: { get: (k, d) => (store.has(k) ? JSON.parse(store.get(k)) : d), set: (k, v) => store.set(k, JSON.stringify(v)), del: k => store.delete(k) },
      now: () => p.clock,
      current: () => p.current,
      services: () => services,
      ready: () => p.ready,
      load: async (svc, item) => { did.push(['load', svc, item.kind, item.id]); const l = lists[item.kind + ':' + item.id]; if (l instanceof Error) throw l; return l || []; },
      playRows: async (rows, i) => { did.push(['play', rows.map(r => r.id), i]); },
      switchTo: svc => { did.push(['switch', svc]); },
      queue: () => [{ name: 'Next one', artist: 'A', img: 'n.jpg' }],
      stations: async svc => stations[svc] || [],
      shuffle: rows => rows.slice().reverse(),
    },
  };
  p.remote = create(p.deps);
  p.cmd = (c, v) => p.remote.command(c, v);
  return p;
}
const station = (svc, id, name) => ({ svc, kind: 'station', id, name, img: name + '.png' });

// ======================================================================== services.js

test('every service has a kind, a name and its now-playing buttons', () => {
  for (const k of ['spotify', 'ytm', 'sc', 'lf', 'nd', 'px', 'rb', 'pd', 'ti']) {
    const s = SERVICES[k];
    assert.ok(s, k);
    assert.ok(['ondemand', 'library', 'live', 'stations'].includes(s.kind), k + ' kind');
    assert.ok(s.name && Array.isArray(s.buttons) && s.buttons.length >= 2, k);
  }
  same(SERVICES.pd.buttons.slice(0, 2), ['thumbsUp', 'thumbsDown'], 'Pandora: thumbs first');
  same(SERVICES.rb.buttons.slice(0, 1), ['favorite'], 'a live station: favourite');
  assert.equal(serviceInfo('nope'), null);
  assert.equal(serviceInfo('ti').kind, 'live');
});

// ======================================================================== services

test('services: the ones set up, which is playing, their kind', async () => {
  const p = player({ current: 'ti', services: ['spotify', 'ti'] });
  same(await p.cmd('services'), { services: [
    { key: 'spotify', name: 'Spotify', kind: 'ondemand', current: false },
    { key: 'ti', name: 'TuneIn', kind: 'live', current: true },
  ] });
});

// ======================================================================== Recent

test('Recent: newest first, the same thing moves up, where a list was kept', async () => {
  const p = player();
  p.remote.recentAdd({ svc: 'spotify', kind: 'playlist', id: 'p1', name: 'Road trip' }, 4);
  p.clock += 1000;
  p.remote.recentAdd(station('rb', 's1', 'Jazz FM'));
  p.clock += 1000;
  p.remote.recentAdd({ svc: 'spotify', kind: 'playlist', id: 'p1', name: 'Road trip' }, 9);
  const { items } = await p.cmd('recent');
  same(items.map(x => [x.svc, x.id, x.index]), [['spotify', 'p1', 9], ['rb', 's1', null]]);
  assert.equal(items[0].at, 1002000);
});

test('Recent: a list keeps its first songs\' covers (up to 4, each once), and so does the same favorite', async () => {
  const p = player({ current: 'ytm' });
  p.deps.ls.set('sxFavFilled', true);
  await p.cmd('favorite', { svc: 'ytm', kind: 'liked', id: 'liked', name: 'Liked music' });
  const rows = ['a', 'a', 'b', null, 'c', 'd', 'e'].map(c => (c ? { imgLarge: c + '.jpg' } : {}));
  p.remote.noteFromView({ node: 'ytliked', title: 'Liked music' }, rows, 0);
  same(p.deps.ls.get('sxRecent')[0].covers, ['a.jpg', 'b.jpg', 'c.jpg', 'd.jpg']);
  same((await p.cmd('favorites')).items[0].covers, ['a.jpg', 'b.jpg', 'c.jpg', 'd.jpg']);
  p.remote.recentAdd(station('rb', 's1', 'Jazz'));
  assert.equal(p.deps.ls.get('sxRecent')[0].covers, undefined, 'a station: its own logo');
});

test('Recent: 30 kept, 12 shown', async () => {
  const p = player();
  for (let i = 0; i < 40; i++) { p.clock += 1; p.remote.recentAdd(station('rb', 's' + i, 'S' + i)); }
  assert.equal(p.deps.ls.get('sxRecent').length, 30);
  const { items } = await p.cmd('recent');
  assert.equal(items.length, 12);
  assert.equal(items[0].id, 's39');
});

test('Most played: counted per start, most first (a tie: the more recent), played at least twice', async () => {
  const p = player();
  const road = { svc: 'spotify', kind: 'playlist', id: 'p1', name: 'Road trip' };
  for (const [it, times] of [[road, 3], [station('rb', 's1', 'Jazz FM'), 2], [station('pd', 'a', 'Rock'), 2], [station('ti', 'once', 'Once'), 1]]) {
    for (let i = 0; i < times; i++) { p.clock += 1000; p.remote.recentAdd(it, i); }
  }
  const { items } = await p.cmd('mostPlayed');
  same(items.map(x => [x.id, x.plays]), [['p1', 3], ['a', 2], ['s1', 2]], 'Rock was played after Jazz FM; Once only once');
  same(Object.keys(items[0]).sort(), ['covers', 'id', 'img', 'key', 'kind', 'name', 'plays', 'sub', 'svc'].filter(k => k in items[0]).sort(), 'what an item is, plus its plays (no time or place in a list)');
  same((await p.cmd('mostPlayed', { svc: 'pd' })).items.map(x => x.id), ['a']);
  same((await p.cmd('mostPlayed', { limit: 1 })).items.map(x => x.id), ['p1']);
  await p.cmd('favorite', road);
  same((await p.cmd('mostPlayed', { unfavorited: true })).items.map(x => x.id), ['a', 's1'], 'a favorite is already at hand');
});

test('Most played: only the 200 most played are kept (the least, then the oldest, go)', async () => {
  const p = player();
  for (let i = 0; i < 205; i++) { p.clock += 1; p.remote.recentAdd(station('rb', 's' + i, 'S' + i)); }
  p.remote.recentAdd(station('rb', 's0', 'S0'));   // (played again: now twice)
  p.clock += 1; p.remote.recentAdd(station('rb', 's300', 'S300'));
  const plays = p.deps.ls.get('sxPlays');
  assert.equal(Object.keys(plays).length, 200);
  assert.ok(plays['rb:station:s0'], 'a more played one stays');
  assert.ok(!plays['rb:station:s1'], 'the oldest of the once-played goes');
  assert.ok(plays['rb:station:s300']);
});

test('Recent: something without a service, kind or id is not kept', () => {
  const p = player();
  p.remote.recentAdd({ svc: 'rb', kind: 'station' });
  p.remote.recentAdd(null);
  same(p.deps.ls.get('sxRecent', []), []);
});

test('Recent from the library: the list a song was played from', () => {
  const p = player({ current: 'ytm' });
  p.remote.noteFromView({ node: 'ytpl:PL9', title: 'Gym', img: 'g.jpg' }, [{ id: 'a' }, { id: 'b' }], 1);
  p.remote.noteFromView({ node: 'ytliked', title: 'Liked music' }, [{ id: 'a' }], 0);
  p.remote.noteFromView({ node: 'ytsearch', title: 'Search: x' }, [{ id: 'a' }], 0);   // (a search: not a list to go back to)
  same(p.deps.ls.get('sxRecent').map(x => [x.kind, x.id, x.name, x.index]), [['liked', 'liked', 'Liked music', 0], ['playlist', 'PL9', 'Gym', 1]]);
});

test('Recent from the library: a radio station is the station, not its list', () => {
  const p = player({ current: 'ti' });
  p.remote.noteFromView({ node: 'ytliked', title: 'Favorite stations' }, [{ id: 's1', name: 'NRJ', imgLarge: 'n.png' }, { id: 's2', name: 'Jazz' }], 0);
  same(p.deps.ls.get('sxRecent').map(x => [x.svc, x.kind, x.id, x.name, x.img]), [['ti', 'station', 's1', 'NRJ', 'n.png']]);
});

test('Recent from the library: Spotify\'s Liked Songs and playlists', () => {
  const p = player({ current: 'spotify' });
  p.remote.noteFromView({ node: 'pl:37i9', title: 'Daily Mix 1' }, [{ id: 'a' }], 0);
  p.remote.noteFromView({ node: 'liked', title: 'Liked Songs' }, [{ id: 'a' }], 0);
  same(p.deps.ls.get('sxRecent').map(x => [x.kind, x.id]), [['liked', 'liked'], ['playlist', '37i9']]);
});

// ======================================================================== Favorites

test('Favorites: added at the end, once; moved; removed', async () => {
  const p = player();
  p.deps.ls.set('sxFavFilled', true);
  await p.cmd('favorite', station('rb', 's1', 'Jazz FM'));
  await p.cmd('favorite', { svc: 'spotify', kind: 'playlist', id: 'p1', name: 'Road trip' });
  await p.cmd('favorite', station('rb', 's1', 'Jazz FM'));
  same((await p.cmd('favorites')).items.map(x => x.id), ['s1', 'p1']);
  await p.cmd('moveFavorite', { key: 'spotify:playlist:p1', to: 0 });
  same((await p.cmd('favorites')).items.map(x => x.id), ['p1', 's1']);
  await p.cmd('unfavorite', { key: 'rb:station:s1' });
  same((await p.cmd('favorites')).items.map(x => x.key), ['spotify:playlist:p1']);
});

test('Favorites: a bad item is refused', async () => {
  const p = player();
  same(await p.cmd('favorite', { svc: 'rb' }), { error: 'bad_item' });
  same(await p.cmd('favorite', { svc: 'nope', kind: 'station', id: 'x' }), { error: 'bad_item' });
});

test('Favorites: filled once at first, from the services set up', async () => {
  const p = player({ services: ['spotify', 'rb', 'ti', 'pd'], stations: { rb: [{ videoId: 'r1', title: 'Jazz FM', img: 'j.png' }], ti: [{ videoId: 's9', title: 'NRJ' }] } });
  const { items } = await p.cmd('favorites');
  same(items.map(x => [x.svc, x.kind, x.id, x.name]), [
    ['spotify', 'liked', 'liked', 'Liked Songs'],
    ['rb', 'station', 'r1', 'Jazz FM'],
    ['ti', 'station', 's9', 'NRJ'],
    ['pd', 'liked', 'liked', 'Shuffle (all stations)'],
  ]);
  await p.cmd('unfavorite', { key: 'spotify:liked:liked' });
  assert.equal((await p.cmd('favorites')).items.length, 3, 'not filled again');
});

test('Favorites: a service whose stations can\'t be read still fills the rest', async () => {
  const p = player({ services: ['rb', 'ytm'] });
  p.deps.stations = async () => { throw new Error('offline'); };
  p.remote = create(p.deps);
  same((await p.remote.command('favorites')).items.map(x => x.svc), ['ytm']);
});

test('Favorites: export, then import into another phone (replace or add)', async () => {
  const a = player();
  a.deps.ls.set('sxFavFilled', true);
  await a.cmd('favorite', station('rb', 's1', 'Jazz FM'));
  await a.cmd('favorite', { svc: 'spotify', kind: 'playlist', id: 'p1', name: 'Road trip' });
  const { text } = await a.cmd('exportFavorites');
  const b = player();
  b.deps.ls.set('sxFavFilled', true);
  await b.cmd('favorite', station('ti', 's9', 'NRJ'));
  same(await b.cmd('importFavorites', { text }), { count: 3 });
  same((await b.cmd('favorites')).items.map(x => x.id), ['s9', 's1', 'p1'], 'added after what was there');
  same(await b.cmd('importFavorites', { text, replace: true }), { count: 2 });
  same((await b.cmd('favorites')).items.map(x => x.id), ['s1', 'p1']);
});

test('Favorites: a file that isn\'t Soranix\'s favorites is refused, nothing changes', async () => {
  const p = player();
  p.deps.ls.set('sxFavFilled', true);
  await p.cmd('favorite', station('rb', 's1', 'Jazz FM'));
  for (const text of ['not json', '{"x":1}', JSON.stringify({ soranixFavorites: 1, items: 'no' })]) {
    same(await p.cmd('importFavorites', { text }), { error: 'bad_file' }, text);
  }
  same(await p.cmd('importFavorites', { text: JSON.stringify({ soranixFavorites: 1, items: [{ svc: 'rb' }, station('rb', 's2', 'B')] }) }), { count: 2 }, 'bad items left out');
});

// ======================================================================== play_item

test('play: the playing service\'s list, fresh, from where asked; kept in Recent', async () => {
  const p = player({ current: 'ytm', lists: { 'playlist:PL1': [{ id: 'a' }, { id: 'b' }, { id: 'c' }] } });
  same(await p.cmd('play_item', { item: { svc: 'ytm', kind: 'playlist', id: 'PL1', name: 'Gym' }, start: 1 }), {});
  same(p.did, [['load', 'ytm', 'playlist', 'PL1'], ['play', ['a', 'b', 'c'], 1]]);
  same(p.deps.ls.get('sxRecent').map(x => [x.id, x.index]), [['PL1', 1]]);
});

test('play: a Spotify playlist whose songs can\'t be listed (Spotify\'s own) is played by the list itself, and kept in Recent', async () => {
  const p = player({ current: 'spotify', lists: {} });
  p.deps.playContext = async uri => { p.did.push(['context', uri]); };
  p.remote = create(p.deps);
  same(await p.cmd('play_item', { item: { svc: 'spotify', kind: 'playlist', id: '37i9dQZF1DZ06evO4bEkUM', name: 'This Is Paramore' } }), {});
  same(p.did, [['load', 'spotify', 'playlist', '37i9dQZF1DZ06evO4bEkUM'], ['context', 'spotify:playlist:37i9dQZF1DZ06evO4bEkUM']]);
  same(p.deps.ls.get('sxRecent').map(x => x.id), ['37i9dQZF1DZ06evO4bEkUM']);
  same(await p.cmd('play_item', { item: { svc: 'spotify', kind: 'album', id: 'AL1', name: 'A' } }), {});
  same(p.did.at(-1), ['context', 'spotify:album:AL1']);
});

test('play: an empty list of another kind (not a Spotify playlist) is still nothing to play', async () => {
  const p = player({ current: 'spotify', lists: {} });
  p.deps.playContext = async () => { p.did.push(['context']); };
  p.remote = create(p.deps);
  same(await p.cmd('play_item', { item: { svc: 'spotify', kind: 'liked', id: 'liked' } }), { error: 'nothing_to_play' });
  assert.ok(!p.did.some(x => x[0] === 'context'));
});

test('play: shuffled', async () => {
  const p = player({ current: 'ytm', lists: { 'liked:liked': [{ id: 'a' }, { id: 'b' }] } });
  await p.cmd('play_item', { item: { svc: 'ytm', kind: 'liked', id: 'liked' }, shuffle: true });
  same(p.did[1], ['play', ['b', 'a'], 0]);
});

test('play: another service\'s: switch first, then play it once that service is ready', async () => {
  const p = player({ current: 'rb', lists: { 'station:s9': [{ id: 's9' }] } });
  same(await p.cmd('play_item', { item: station('ti', 's9', 'NRJ') }), { switching: 'ti' });
  same(p.did, [['switch', 'ti']]);
  // (the page reloads in TuneIn; when it's ready:)
  p.current = 'ti';
  const again = create(p.deps);
  await again.resume();
  same(p.did.slice(1), [['load', 'ti', 'station', 's9'], ['play', ['s9'], 0]]);
  await again.resume();
  assert.equal(p.did.length, 3, 'played once');
});

test('play: a switch that took over a minute isn\'t played after all (you moved on)', async () => {
  const p = player({ current: 'rb' });
  await p.cmd('play_item', { item: station('ti', 's9', 'NRJ') });
  p.current = 'ti'; p.clock += 61000;
  await create(p.deps).resume();
  same(p.did, [['switch', 'ti']]);
});

test('play: the answers when it can\'t', async () => {
  const p = player({ current: 'ytm', services: ['ytm', 'rb'], lists: { 'playlist:bad': new Error('gone'), 'playlist:empty': [] } });
  same(await p.cmd('play_item', { item: { svc: 'ti', kind: 'station', id: 's1' } }), { error: 'not_set_up' });
  same(await p.cmd('play_item', { item: { svc: 'ytm' } }), { error: 'bad_item' });
  same(await p.cmd('play_item', { item: { svc: 'ytm', kind: 'playlist', id: 'empty' } }), { error: 'nothing_to_play' });
  same(await p.cmd('play_item', { item: { svc: 'ytm', kind: 'playlist', id: 'bad' } }), { error: 'could_not_load', message: 'gone' });
  p.ready = false;
  same(await p.cmd('play_item', { item: { svc: 'ytm', kind: 'playlist', id: 'empty' } }), { error: 'player_not_ready' });
});

// ======================================================================== the rest

test('queue: what plays next', async () => {
  same(await player().cmd('queue'), { items: [{ name: 'Next one', artist: 'A', img: 'n.jpg' }] });
});

test('an unknown command, and one that fails, answer with a reason (nothing pops up)', async () => {
  const p = player();
  same(await p.cmd('fly'), { error: 'unknown_command' });
  p.deps.queue = () => { throw new Error('boom'); };
  same(await create(p.deps).command('queue'), { error: 'failed', message: 'boom' });
});

// ======================================================================== in the page (remote.js's own glue)

test('in the page: the commands use the player\'s own functions', async () => {
  const did = [], store = {};
  const sandbox = {
    localStorage: { getItem: k => store[k] ?? null, setItem: (k, v) => { store[k] = String(v); }, removeItem: k => { delete store[k]; } },
    YT: { on: true, svc: 'ytm', ready: true }, S: { now: [{ id: 'a' }, { id: 'b', name: 'B', artist: 'X', imgLarge: 'b.jpg' }], plCur: 0 }, QU: { items: [] },
    L: { view: { node: 'ytpl:SHOWN', title: 'What the phone shows' } },
    svcShown: () => ['ytm', 'rb', 'spotify'],
    webCall: async (svc, fn, id) => { did.push(['web', svc, fn, id]); return [{ videoId: 'v1', title: 'T' }]; },
    ytRow: s => ({ id: s.videoId, name: s.title }),
    // (as app.js's playList: it tells remote.js what the library played)
    playList: (rows, i) => { did.push(['play', rows.map(r => r.id), i]); sandbox.remoteNote(rows, i); },
    switchService: s => did.push(['switch', s]),
    Date,
  };
  sandbox.window = sandbox;
  vm.createContext(sandbox);
  runPageFiles(sandbox);
  const w = sandbox.window;
  same(await w.remoteCommand('services'), { services: [
    { key: 'ytm', name: 'YouTube Music', kind: 'ondemand', current: true },
    { key: 'rb', name: 'Radio', kind: 'live', current: false },
    { key: 'spotify', name: 'Spotify', kind: 'ondemand', current: false },
  ] });
  await w.remoteCommand('play_item', { item: { svc: 'ytm', kind: 'playlist', id: 'P1' } });
  await w.remoteCommand('play_item', { item: { svc: 'rb', kind: 'station', id: 's1' } });
  same(did, [['web', 'ytm', 'playlist', 'P1'], ['play', ['v1'], 0], ['switch', 'rb']]);
  same(await w.remoteCommand('queue'), { items: [{ name: 'B', artist: 'X', img: 'b.jpg' }] });
  same(JSON.parse(store.sxRecent).map(x => x.id), ['P1'], 'the car\'s play is in Recent, not what the phone\'s library shows');
  w.remoteNote([{ id: 'a' }], 0);
  same(JSON.parse(store.sxRecent).map(x => x.id), ['SHOWN', 'P1'], 'a play from the library itself');
});

// the page with remote.js and services.js, the player's functions being stand-ins that record calls
function inPage(globals) {
  const did = [], store = {};
  const sandbox = {
    localStorage: { getItem: k => store[k] ?? null, setItem: (k, v) => { store[k] = String(v); }, removeItem: k => { delete store[k]; } },
    YT: { on: true, svc: 'ytm', ready: true }, S: { now: [], plCur: 0 }, QU: { items: [] }, L: { view: null },
    svcShown: () => ['spotify', 'ytm', 'rb', 'ti', 'pd'],
    webCall: async (svc, fn, ...a) => { did.push(['web', svc, fn, ...a]); return [{ videoId: 'v1', title: 'T' }]; },
    ytRow: s => ({ id: s.videoId, name: s.title, live: s.live }),
    playList: (rows, i) => { did.push(['play', rows.map(r => r.id), i]); },
    switchService: s => did.push(['switch', s]),
    Date, Math,
    ...globals,
  };
  sandbox.window = sandbox;
  vm.createContext(sandbox);
  runPageFiles(sandbox);
  return { w: sandbox, did, store };
}

test('in the page: Android offers only the services the app has', async () => {
  const { w } = inPage({ desktop: { services: ['ytm', 'ti'] } });
  same((await w.remoteCommand('services')).services.map(s => s.key), ['ytm', 'ti']);
});

test('in the page: liked lists, albums and stations of the playing service', async () => {
  const { w, did } = inPage({ YT: { on: true, svc: 'ti', ready: true } });
  await w.remoteCommand('play_item', { item: { svc: 'ti', kind: 'liked', id: 'liked' } });
  await w.remoteCommand('play_item', { item: { svc: 'ti', kind: 'album', id: 'p1' } });
  await w.remoteCommand('play_item', { item: { svc: 'ti', kind: 'station', id: 's9', name: 'NRJ', img: 'n.png' } });
  same(did, [['web', 'ti', 'liked'], ['play', ['v1'], 0], ['web', 'ti', 'album', 'p1'], ['play', ['v1'], 0], ['play', ['s9'], 0]]);
});

test('in the page: Spotify\'s Liked Songs, albums and playlists', async () => {
  const asked = [];
  const { w, did } = inPage({
    YT: { on: false }, S: { now: [], plCur: 0, deviceId: 'dev' },
    api: async url => { asked.push(url); return { items: [{ track: { id: 'l1' } }] }; },
    mapTrack: t => ({ id: t.id }),
    tracksOf: async r => { asked.push([r.type, r.id, r.owner || '']); return [{ id: r.type[0] + '1' }]; },
    plById: id => (id === 'p1' ? { owner: 'me' } : null),
  });
  await w.remoteCommand('play_item', { item: { svc: 'spotify', kind: 'liked', id: 'liked' } });
  await w.remoteCommand('play_item', { item: { svc: 'spotify', kind: 'album', id: 'a1' } });
  await w.remoteCommand('play_item', { item: { svc: 'spotify', kind: 'playlist', id: 'p1' } });
  same(asked, ['/me/tracks?limit=50', ['album', 'a1', ''], ['playlist', 'p1', 'me']]);
  same(did.map(x => x[1]), [['l1'], ['a1'], ['p1']]);
});

test('in the page: Spotify not started yet (no player): not ready', async () => {
  const { w } = inPage({ YT: { on: false }, S: { now: [], plCur: 0 } });
  same(await w.remoteCommand('play_item', { item: { svc: 'spotify', kind: 'liked', id: 'liked' } }), { error: 'player_not_ready' });
});

test('in the page: shuffled, every song still there; Favorites filled from the stations', async () => {
  const { w, did } = inPage({ webCall: async (svc, fn) => (fn === 'liked' && svc === 'ytm' ? ['a', 'b', 'c', 'd'].map(v => ({ videoId: v })) : [{ videoId: 's1', title: 'Jazz' }]) });
  await w.remoteCommand('play_item', { item: { svc: 'ytm', kind: 'liked', id: 'liked' }, shuffle: true });
  same(did[0][1].slice().sort(), ['a', 'b', 'c', 'd']);
  same((await w.remoteCommand('favorites')).items.map(x => x.key), ['spotify:liked:liked', 'ytm:liked:liked', 'rb:station:s1', 'ti:station:s1', 'pd:liked:liked']);
});

test('in the page: switched for the car, then played once the service is ready', async () => {
  const { w, did, store } = inPage({});
  await w.remoteCommand('play_item', { item: { svc: 'ti', kind: 'station', id: 's9' } });
  // (the page reloads in TuneIn: a new page with the same storage)
  const again = inPage({ YT: { on: true, svc: 'ti', ready: true } });
  Object.assign(again.store, store);
  await again.w.remoteResume();
  same(did, [['switch', 'ti']]);
  same(again.did, [['play', ['s9'], 0]]);
});

test('in the page: a switch from the library\'s Favorites comes back to Favorites, not the service\'s start page', async () => {
  const opened = [];
  const { w, did, store } = inPage({ L: undefined });
  vm.runInContext("const L = { view: { node: 'sxfav' } };", w);   // (as app.js: a const, not on window)
  assert.equal(w.L, undefined);
  await w.remoteCommand('play_item', { item: { svc: 'ti', kind: 'station', id: 's9' } });
  same(did, [['switch', 'ti']]);
  const again = inPage({ YT: { on: true, svc: 'ti', ready: true }, openNode: id => opened.push(id) });
  Object.assign(again.store, store);
  await again.w.remoteResume();
  same(opened, ['sxfav']);
  await again.w.remoteResume();
  same(opened, ['sxfav'], 'once');
  // (from elsewhere, the car: the library left as the service opens it)
  const car = inPage({ L: { view: { node: 'ythome' } } });
  await car.w.remoteCommand('play_item', { item: { svc: 'ti', kind: 'station', id: 's9' } });
  assert.equal(car.store.sxReturnTo, undefined);
});

test('in the page: storage that can\'t be read or written is no news', async () => {
  const { w } = inPage({ localStorage: { getItem: () => '{broken', setItem: () => { throw new Error('full'); }, removeItem: () => { throw new Error('no'); } } });
  same(await w.remoteCommand('recent'), { items: [] });
  same(await w.remoteCommand('favorite', { svc: 'rb', kind: 'station', id: 's1' }), {});
  await w.remoteResume();
});

test('in the page: Spotify\'s top songs and Discover\'s mix play as lists', async () => {
  const asked = [];
  const { w, did } = inPage({
    YT: { on: false }, S: { now: [], plCur: 0, deviceId: 'dev' },
    api: async url => { asked.push(url); return { items: [{ id: 't1' }, { id: 't2' }] }; },
    mapTrack: t => ({ id: t.id }),
    DB: { get: async k => (k === 'discoverMix' ? { rows: [{ id: 'd1' }] } : null) },
  });
  await w.remoteCommand('play_item', { item: { svc: 'spotify', kind: 'view', id: 'top' } });
  await w.remoteCommand('play_item', { item: { svc: 'spotify', kind: 'view', id: 'discover' } });
  same(asked, ['/me/top/tracks?limit=50&time_range=medium_term']);
  same(did.map(x => x[1]), [['t1', 't2'], ['d1']]);
});

test('in the page: an artist you follow plays their songs (a search for the artist)', async () => {
  const asked = [];
  const { w, did } = inPage({
    YT: { on: false }, S: { now: [], plCur: 0, deviceId: 'dev' },
    api: async url => { asked.push(url); return { tracks: { items: [{ id: 't1' }, { id: 't2' }] } }; },
    mapTrack: t => ({ id: t.id }),
  });
  await w.remoteCommand('play_item', { item: { svc: 'spotify', kind: 'artist', id: 'a1', name: 'Cody "CJ" Johnson' } });
  same(asked, ['/search?q=artist%3A%22Cody%20CJ%20Johnson%22&type=track&limit=10']);
  same(did.map(x => x[1]), [['t1', 't2']]);
});

test('in the page: "Search <service>" from the car plays the songs that service finds (Spotify, and the others by their own search)', async () => {
  const asked = [];
  const sp = inPage({
    YT: { on: false }, S: { now: [], plCur: 0, deviceId: 'dev' },
    api: async url => { asked.push(url); return { tracks: { items: [{ id: 't1' }, { id: 't2' }] } }; },
    mapTrack: t => ({ id: t.id }),
    SEARCHCMD: { forSpotify: q => q + ' (cmd)' },
  });
  await sp.w.remoteCommand('play_item', { item: { svc: 'spotify', kind: 'view', id: 'search:luke combs' } });
  same(asked, ['/search?q=luke%20combs%20(cmd)&type=track&limit=10']);
  same(sp.did.map(x => x[1]), [['t1', 't2']]);
  // (without the search commands: the words as they are)
  const bare = inPage({ YT: { on: false }, S: { now: [], plCur: 0, deviceId: 'dev' }, api: async url => { asked.push(url); return {}; }, mapTrack: t => t });
  await bare.w.remoteCommand('play_item', { item: { svc: 'spotify', kind: 'view', id: 'search:abba' } });
  assert.equal(asked.at(-1), '/search?q=abba&type=track&limit=10');
  const yt = inPage({ YT: { on: true, svc: 'ytm', ready: true }, ytItem: x => ({ id: x.videoId, name: x.title }),
    webCall: async (svc, fn, q, f) => ({ items: [{ kind: 'track', videoId: 'v1', title: 'A' }, { type: 'album', id: 'al' }, { kind: 'track', videoId: 'v2', title: 'B' }] }) });
  await yt.w.remoteCommand('play_item', { item: { svc: 'ytm', kind: 'view', id: 'search:abba' } });
  same(yt.did, [['play', ['v1', 'v2'], 0]]);
});

test('in the page: Start radio on Spotify: its own song radio, saved in your library; else songs by artists like this one\'s', async () => {
  const spw = [];
  const row = { id: 'a', uri: 'spotify:track:a', name: 'Fast Car', artist: 'Luke Combs' };
  const mk = (extra = {}) => inPage({
    YT: { on: false }, S: { track: { uri: 'spotify:track:a', id: 'a' }, now: [row], plCur: 0 },
    setTimeout, window: undefined, primaryArtist: r => r.artist, relatedArtists: async () => [], songsBy: async () => [], shuffleArr: a => a, spreadArtists: l => l,
    discoverFromArtists: async (names, deps, seeds, artists, each) => ({ rows: [{ uri: 'spotify:track:x', name: 'X' }, { uri: 'spotify:track:a', name: 'Fast Car' }], asked: [names, seeds, artists, each] }),
    tracksOf: async r => [{ uri: 'spotify:track:r1', name: 'R1' }, { uri: 'spotify:track:a', name: 'Fast Car' }, { uri: 'spotify:track:r2', name: 'R2' }],
    ...extra,
  });
  // Spotify's own: the seed's playlist, its songs (the seed once, first), saved to the library
  const a = mk();
  a.w.desktop = { spw: async (fn, args) => { spw.push(args); return args[0] === 'GET' ? { mediaItems: [{ uri: 'spotify:playlist:37i9radio' }] } : null; } };
  same(await a.w.sxStartRadio(), { ok: true, name: 'Fast Car', saved: true });
  same(a.did, [['play', ['a', undefined, undefined], 0]].map(x => x), 'played');
  same(spw[0], ['GET', 'https://spclient.wg.spotify.com/inspiredby-mix/v2/seed_to_playlist/spotify:track:a?response-format=json']);
  same(spw[1], ['PUT', 'https://api.spotify.com/v1/playlists/37i9radio/followers', { public: false }]);
  // Spotify won't give it: artists like this one's (the seed first, once)
  const b = mk({ tracksOf: async () => [] });
  b.w.desktop = { spw: async () => ({ mediaItems: [] }) };
  same(await b.w.sxStartRadio(), { ok: true, name: 'Fast Car', saved: false });
  same(b.did.length, 1);
  const c = mk({ discoverFromArtists: async () => ({ rows: [] }) });
  c.w.desktop = { spw: async () => { throw new Error('no web player'); } };
  same(await c.w.sxStartRadio(), { error: 'nothing_to_play', message: 'No songs found for a radio from Luke Combs' });
  // nothing playing; another service
  const d = mk({ S: { track: null, now: [], plCur: 0 } });
  same(await d.w.sxStartRadio(), { error: 'nothing_playing', message: 'Nothing is playing' });
  const e = mk({ YT: { on: true, svc: 'ytm' } });
  same(await e.w.sxStartRadio(), { error: 'no_radio', message: 'This service has no song radio' });
  const f = mk({ tracksOf: async () => { throw new Error('x'); } });
  f.w.desktop = { spw: async () => { throw new Error('boom'); } };
  same((await f.w.sxStartRadio()).ok, true, 'a failed Spotify radio falls back, nothing thrown');
  // (no answer in time: the same)
  const g = mk({ setTimeout: (fn, ms) => setTimeout(fn, ms > 1000 ? 5 : ms) });
  g.w.desktop = { spw: () => new Promise(() => {}) };
  same((await g.w.sxStartRadio()).saved, false, 'a web player that never answers: the other way, not a wait');
});

test('in the page: Start radio on Pandora: a station from the playing song', async () => {
  const asked = [];
  const row = { id: 'trk9', name: 'Song', artist: 'A' };
  const p = inPage({ YT: { on: true, svc: 'pd' }, S: { track: { id: 'trk9' }, now: [row], plCur: 0 },
    webCall: async (svc, fn, id) => { asked.push([svc, fn, id]); return id === 'song:none' ? [] : [{ videoId: 'v1', title: 'T' }]; } });
  same(await p.w.sxStartRadio(), { ok: true, name: 'Song' });
  same(asked, [['pd', 'playlist', 'song:trk9']]);
  same(p.did, [['play', ['v1'], 0]]);
  const none = inPage({ YT: { on: true, svc: 'pd' }, S: { track: { id: 'none' }, now: [{ id: 'none' }], plCur: 0 }, webCall: async () => [] });
  same(await none.w.sxStartRadio(), { error: 'nothing_to_play', message: 'Pandora made no station from this song' });
  const boom = inPage({ YT: { on: true, svc: 'pd' }, S: { track: { id: 'x' }, now: [{ id: 'x' }], plCur: 0 }, webCall: async () => { throw new Error('Pandora is down'); } });
  same(await boom.w.sxStartRadio(), { error: 'failed', message: 'Pandora is down' });
});
