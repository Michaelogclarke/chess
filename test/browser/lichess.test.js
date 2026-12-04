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
// Pass the same `lichess` object to several pages to share one fake account.
function fakeLichess(page, shared) {
  const lichess = shared || { requests: [], paired: false, moves: [], status: 'started', winner: undefined, token: null };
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
    if (p === '/api/token' && req.method() === 'DELETE') { lichess.token = null; return route.fulfill({ status: 204, headers: CORS }); }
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

// Needs a database for accounts: set TEST_DATABASE_URL (the GitHub workflow provides one).
const DB = process.env.TEST_DATABASE_URL;
test('logged in: the connection follows you to your other devices, and disconnecting ends it everywhere', { skip: !DB && 'set TEST_DATABASE_URL to run' }, async () => {
  const crypto = require('crypto');
  const { Pool } = require('pg');
  const pool = new Pool({ connectionString: DB });
  const srv = await h.startServer({ DATABASE_URL: DB, LICHESS_TOKEN_KEY: 'test-key-' + Date.now() });
  const name = 'lisync_' + Date.now().toString(36);
  try {
    // An account with two sessions: one per device.
    const { rows: [u] } = await pool.query('INSERT INTO users (username) VALUES ($1) RETURNING id', [name]);
    const device = async () => {
      const sid = crypto.randomBytes(24).toString('base64url');
      await pool.query("INSERT INTO sessions (token_hash, user_id, expires_at) VALUES ($1, $2, now() + interval '1 day')",
        [crypto.createHash('sha256').update(sid).digest('hex'), u.id]);
      const p = await h.newPlayer(browser, { settings: { lichess: true } });
      await p.context().addCookies([{ name: 'sid', value: sid, url: srv.url }]);
      return p;
    };
    const lichess = { requests: [], paired: false, moves: [], status: 'started', token: null };
    const phone = await device(), laptop = await device();
    fakeLichess(phone, lichess); fakeLichess(laptop, lichess);

    await phone.goto(srv.url + '/lichess');
    await phone.click('#connect-btn');
    await phone.waitForSelector('#li-main:not([hidden])');
    await phone.waitForFunction(() => /all your devices/.test(document.getElementById('li-sync').textContent));
    const { rows: [saved] } = await pool.query('SELECT token_enc FROM lichess_tokens WHERE user_id = $1', [u.id]);
    assert.ok(saved && !saved.token_enc.includes('test-token'), 'stored, and encrypted');

    // The laptop is connected without logging in to Lichess again.
    await laptop.goto(srv.url + '/lichess');
    await laptop.waitForSelector('#li-main:not([hidden])');
    assert.match(await laptop.textContent('#li-user'), /Alice/);
    assert.equal(lichess.requests.filter((r) => r === 'GET /oauth').length, 1, 'only the phone went through Lichess login');

    // Disconnect on the laptop: revoked at Lichess and removed from the account.
    await laptop.click('#disconnect-btn');
    await laptop.waitForSelector('#li-connect:not([hidden])');
    assert.equal(lichess.token, null, 'revoked at Lichess');
    const { rows: left } = await pool.query('SELECT 1 FROM lichess_tokens WHERE user_id = $1', [u.id]);
    assert.equal(left.length, 0);
    // The phone notices next time it opens the page.
    await phone.reload();
    await phone.waitForSelector('#li-connect:not([hidden])');
  } finally {
    await pool.query('DELETE FROM users WHERE username = $1', [name]).catch(() => {});
    await pool.end();
    await srv.stop();
  }
});
