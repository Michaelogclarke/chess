// Play on Lichess, against a simulated lichess.org (every request to it is
// intercepted, so nothing here touches the real site).
const test = require('node:test');
const assert = require('node:assert/strict');
const h = require('./helpers');

let server, browser;
test.before(async () => { server = await h.startServer(); browser = await h.launch(); });
test.after(async () => { await browser?.close(); await server?.stop(); });

const CORS = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': '*' };
const json = (route, body, status = 200) => route.fulfill({ status, headers: CORS, contentType: 'application/json', body: JSON.stringify(body) });
const ndjson = (route, lines) => route.fulfill({ status: 200, headers: CORS, contentType: 'application/x-ndjson', body: lines.map((l) => JSON.stringify(l)).join('\n') + '\n' });

// A tiny fake Lichess: one account, one game against "bob".
function fakeLichess(page) {
  const lichess = { requests: [], paired: false, moves: [], status: 'started', winner: undefined, token: null };
  const player = (id, rating) => ({ id, name: id, rating });
  const state = () => ({ type: 'gameState', moves: lichess.moves.join(' '), wtime: 600000, btime: 600000, winc: 0, binc: 0, status: lichess.status, winner: lichess.winner });
  page.route('https://lichess.org/**', async (route) => {
    const req = route.request();
    const url = new URL(req.url());
    lichess.requests.push(req.method() + ' ' + url.pathname);
    if (req.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: { ...CORS, 'Access-Control-Allow-Methods': '*' } });
    const p = url.pathname;
    if (p === '/oauth') {
      // Pretend the user clicked "Authorize".
      const back = new URL(url.searchParams.get('redirect_uri'));
      back.searchParams.set('code', 'test-code');
      back.searchParams.set('state', url.searchParams.get('state'));
      lichess.oauth = Object.fromEntries(url.searchParams);
      return route.fulfill({ status: 302, headers: { Location: back.toString() } });
    }
    if (p === '/api/token' && req.method() === 'POST') {
      lichess.tokenForm = Object.fromEntries(new URLSearchParams(req.postData()));
      lichess.token = 'test-token';
      return json(route, { token_type: 'Bearer', access_token: 'test-token', expires_in: 31536000 });
    }
    if (req.headers().authorization !== 'Bearer ' + lichess.token) return json(route, { error: 'No such token' }, 401);
    if (p === '/api/account') return json(route, { id: 'alice', username: 'Alice', perfs: { rapid: { rating: 1612 }, blitz: { rating: 1550 } } });
    if (p === '/api/stream/event') {
      return ndjson(route, lichess.paired ? [{ type: 'gameStart', game: { gameId: 'g1', color: 'white', isMyTurn: true, opponent: { username: 'bob' }, speed: 'rapid', compat: { board: true } } }] : []);
    }
    if (p === '/api/board/seek') {
      lichess.seekForm = Object.fromEntries(new URLSearchParams(req.postData()));
      lichess.paired = true;
      return route.fulfill({ status: 200, headers: CORS, contentType: 'application/x-ndjson', body: '\n' });
    }
    if (p === '/api/board/game/stream/g1') {
      return ndjson(route, [{
        type: 'gameFull', id: 'g1', variant: { key: 'standard' }, speed: 'rapid', perf: { name: 'Rapid' }, rated: true, createdAt: 0,
        white: player('alice', 1612), black: player('bob', 1640), initialFen: 'startpos', clock: { initial: 600000, increment: 0 }, state: state(),
      }]);
    }
    if (p.startsWith('/api/board/game/g1/move/')) {
      lichess.moves.push(p.split('/').pop(), 'e7e5'); // bob answers 1...e5
      return json(route, { ok: true });
    }
    if (p === '/api/board/game/g1/resign') { lichess.status = 'resign'; lichess.winner = 'black'; return json(route, { ok: true }); }
    return json(route, { error: 'not found' }, 404);
  });
  return lichess;
}

test('off by default: no Lichess link, no requests to lichess.org', async () => {
  const p = await h.newPlayer(browser);
  const lichess = fakeLichess(p);
  await p.goto(server.url + '/lichess');
  await p.waitForSelector('#view-off:not([hidden])');
  assert.match(await p.textContent('#off-text'), /turned off/);
  assert.equal(await p.locator('.site-nav a[href="/lichess"]').count(), 0);
  assert.deepEqual(lichess.requests, []);
  // Turning it on in Settings shows the link and the connect button.
  await p.click('#open-settings');
  await p.check('input[data-key=lichess]');
  await p.waitForSelector('.site-nav a[href="/lichess"]');
  await p.waitForSelector('#li-connect:not([hidden])');
});

test('connect, find a random opponent, play, resign, review', async () => {
  const p = await h.newPlayer(browser, { settings: { lichess: true } });
  const lichess = fakeLichess(p);
  await p.goto(server.url + '/lichess');
  await p.click('#connect-btn');
  await p.waitForSelector('#li-main:not([hidden])');
  assert.equal(lichess.oauth.scope, 'board:play');
  assert.equal(lichess.oauth.code_challenge_method, 'S256');
  assert.equal(lichess.tokenForm.code, 'test-code');
  assert.ok(lichess.tokenForm.code_verifier.length >= 43);
  assert.equal(new URL(p.url()).search, '', 'code removed from the address bar');
  assert.match(await p.textContent('#li-user'), /Alice/);
  assert.match(await p.textContent('#li-ratings'), /Rapid 1612/);

  await p.click('#seek-times [data-t="15+10"]');
  await p.click('#seek-btn');
  await p.waitForURL(/#game\/g1/, { timeout: 15000 });
  assert.deepEqual(lichess.seekForm, { rated: 'true', time: '15', increment: '10' });
  await p.waitForFunction(() => document.getElementById('g-status').textContent === 'Your move');
  assert.match(await p.textContent('#top-player'), /bob.*1640/);
  assert.match(await p.textContent('#bottom-player'), /alice \(you\)/);

  await p.click('[data-sq=e2]'); await p.click('[data-sq=e4]');
  await p.waitForFunction(() => document.querySelectorAll('#moves li span')[1]?.textContent === 'e5', null, { timeout: 15000 });
  assert.ok(lichess.requests.includes('POST /api/board/game/g1/move/e2e4'));
  assert.equal(await p.textContent('#g-status'), 'Your move');

  await p.click('#g-resign');
  await p.waitForSelector('#g-after:not([hidden])', { timeout: 15000 });
  assert.match(await p.textContent('#g-status'), /You lost · Resignation/);
  assert.match(await p.getAttribute('#g-review', 'href'), /^\/analysis#moves=e4\+e5/);
  // No engine on this page during play.
  assert.equal(await p.evaluate(() => typeof Worker !== 'undefined' && performance.getEntriesByType('resource').some((r) => /stockfish/.test(r.name))), false);
});

test('a site-wide switch can remove Lichess for everyone', async () => {
  const off = await h.startServer({ LICHESS: 'off' });
  try {
    const p = await h.newPlayer(browser, { settings: { lichess: true } });
    const lichess = fakeLichess(p);
    await p.goto(off.url + '/lichess');
    await p.waitForSelector('#view-off:not([hidden])');
    assert.match(await p.textContent('#off-text'), /turned off on this site/);
    assert.equal(await p.locator('.site-nav a[href="/lichess"]').count(), 0);
    await p.evaluate(() => window.openSettings());
    assert.equal(await p.locator('input[data-key=lichess]').count(), 0);
    assert.deepEqual(lichess.requests, []);
  } finally { await off.stop(); }
});

test('when lichess.org is blocked, it says so instead of breaking', async () => {
  const p = await h.newPlayer(browser, { settings: { lichess: true } });
  await p.addInitScript(() => localStorage.setItem('lichess-token', 'test-token'));
  await p.route('https://lichess.org/**', (route) => route.abort('connectionrefused'));
  await p.goto(server.url + '/lichess');
  await p.waitForSelector('#li-error:not([hidden])');
  assert.match(await p.textContent('#li-error'), /Can't reach lichess.org/);
});
