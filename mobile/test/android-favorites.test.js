// android-favorites.js: Favorites you can see: a tap adds or removes, a star's item is what the cover is.
const test = require('node:test');
const assert = require('node:assert/strict');
const { page } = require('./harness');

function favPage({ have = [], view = { node: 'pl', rows: [] }, playing = null } = {}) {
  const asked = [], shown = [], store = new Set(have);
  const p = page({ globals: {
    L: { view },
    sxOn: () => true,
    sxItemOf: r => (r.type === 'playlist' ? { svc: 'spotify', kind: 'playlist', id: r.id, name: r.name } : null),
    sxPlaying: () => playing,
    sxFavorite: async it => { asked.push(['favorite', it.id]); store.add(`${it.svc}:${it.kind}:${it.id}`); },
    openSxList: () => asked.push(['reopen']),
    showMsg: m => shown.push(m),
    MutationObserver: class { observe() {} },
    document: { body: {}, querySelector: () => null, querySelectorAll: () => [] },
  } });
  p.window.remoteCommand = async (name, value) => {
    if (name === 'favorites') return { items: [...store].map(key => ({ key })) };
    if (name === 'unfavorite') { asked.push(['unfavorite', value.key]); store.delete(value.key); }
    return {};
  };
  p.load('android-favorites.js');
  return { p, w: p.window, asked, shown };
}

test('a library cover\'s favorite: its own in Favorites and Recent, else what the library makes of the row; a song has none', () => {
  const c = favPage();
  assert.deepEqual(c.w.sxFavItemOf({ node: 'pl' }, { type: 'playlist', id: 'p1', name: 'Gym' }), { svc: 'spotify', kind: 'playlist', id: 'p1', name: 'Gym' });
  assert.equal(c.w.sxFavItemOf({ node: 'pl' }, { type: 'track' }), null);
  assert.deepEqual(c.w.sxFavItemOf({ node: 'sxfav' }, { sx: { svc: 'pd', kind: 'playlist', id: 's1' } }), { svc: 'pd', kind: 'playlist', id: 's1' });
  assert.equal(c.w.sxFavItemOf({ node: 'pl' }, undefined), null);
});

test('the star: adds a list that is not a favorite yet, takes off one that is, and says which', async () => {
  const it = { svc: 'spotify', kind: 'playlist', id: 'p1', name: 'Gym' };
  const c = favPage();
  assert.equal(await c.w.sxFavToggle(it), true);
  assert.deepEqual(c.asked, [['favorite', 'p1']]);
  assert.equal(await c.w.sxFavToggle(it), false, 'now it is one: off');
  assert.deepEqual(c.asked.slice(1), [['unfavorite', 'spotify:playlist:p1']]);
  assert.deepEqual(c.shown, ['REMOVED GYM FROM FAVORITES']);
  assert.equal(await c.w.sxFavToggle(null), null, 'nothing playing, nothing to add');
});

test('taking one off while Favorites is open shows the list again', async () => {
  const c = favPage({ have: ['spotify:playlist:p1'], view: { node: 'sxfav', rows: [] } });
  await c.w.sxFavToggle({ svc: 'spotify', kind: 'playlist', id: 'p1', name: 'Gym' });
  assert.ok(c.asked.some(a => a[0] === 'reopen'));
});
