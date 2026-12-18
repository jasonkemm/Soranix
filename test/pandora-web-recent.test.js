// pandora-core.js: your recent stations from Pandora's own record (its web sign-in, then its GraphQL), and the
// half hour of quiet after Pandora's web sign-in refuses (a 403): it isn't asked again meanwhile.
//   npm test
const test = require('node:test');
const assert = require('node:assert/strict');
const { create } = require('../pandora-core.js');

const make = login => {
  const calls = [];
  const http = async req => {
    calls.push(req.url);
    if (req.method === 'GET') return { status: 200, data: null, setCookie: 'mweb=1; Path=/, csrftoken=abc123; Path=/' };
    if (req.url.endsWith('/api/v1/auth/login')) return login(req);
    return { status: 200, data: { data: { recentlyPlayedSources: { items: [{ sourceEntity: { id: 'ST:0:111' } }, { sourceEntity: { id: 'ST:0:222' } }, {}] } } } };
  };
  const store = { canLock: () => true, load: () => ({ user: 'me@example.com', pass: 'pw' }), save() {}, forget() {} };
  const pd = create({ post: async () => ({ stat: 'fail' }), blowfish: async b => b, store, http });
  return { pd, calls };
};

test('recent stations: signed in as you on the web, newest first, the stations\' own ids', async () => {
  const { pd, calls } = make(req => ({ status: 200, data: { authToken: 'tok' }, req }));
  assert.deepEqual(await pd('recent', []), ['111', '222']);
  await pd('recent', []);
  assert.equal(calls.filter(u => u.endsWith('/auth/login')).length, 1, 'the web sign-in is kept');
});

test('recent stations: a refused web sign-in (403) is not asked again for a while', async () => {
  const { pd, calls } = make(() => ({ status: 403, data: { message: 'Invalid request' } }));
  await assert.rejects(pd('recent', []), /refused the web sign-in/);
  const n = calls.length;
  await assert.rejects(pd('recent', []), /paused/);
  assert.equal(calls.length, n, 'no request while it waits');
});
