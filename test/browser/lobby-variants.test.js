// Lobby, challenges, and each variant through the real UI.
const test = require('node:test');
const assert = require('node:assert/strict');
const h = require('./helpers');

let server, browser;
test.before(async () => { server = await h.startServer(); browser = await h.launch(); });
test.after(async () => { await browser?.close(); await server?.stop(); });

test('public games are listed live and joinable; private ones are not listed', async () => {
  const a = await h.newPlayer(browser, { name: 'Alice' }), b = await h.newPlayer(browser, { name: 'Bob' });
  await b.goto(server.url);
  await a.goto(server.url);
  await a.click('#visibility [data-v=private]');
  await a.click('button[type=submit]');
  await a.waitForSelector('.sq');
  await b.waitForTimeout(400);
  assert.equal(await b.locator('#open-list li').count(), 0);
  await a.goto(server.url);
  await a.click('#colors [data-c=w]');
  await a.click('button[type=submit]');
  await a.waitForSelector('.sq');
  await b.waitForSelector('#open-list li');
  assert.match(await b.textContent('#open-list li'), /Alice/);
  await b.click('#open-list a.btn');
  await h.waitYourMove(a);
});

test('quick game button creates a public game', async () => {
  const a = await h.newPlayer(browser);
  await a.goto(server.url);
  await a.click('#quick-game');
  await a.waitForURL(/\/g\//);
  await a.waitForSelector('#invite:not([hidden])');
});

test('challenge someone who is online and they accept', async () => {
  const a = await h.newPlayer(browser, { name: 'Carol' }), b = await h.newPlayer(browser, { name: 'Dave' });
  await a.goto(server.url); await b.goto(server.url);
  await a.locator('#online-list li', { hasText: 'Dave' }).locator('button').click();
  await a.click('#challenge-dialog [data-c=w]');
  await a.click('#challenge-dialog button[type=submit]');
  await b.waitForSelector('.toast >> text=challenges you');
  await b.click('.toast >> text=Accept');
  await a.waitForURL(/\/g\//); await b.waitForURL(/\/g\//);
  assert.equal(a.url(), b.url());
  await h.waitYourMove(a);
});

test('Hidden Queen: secret pick, pawn disguise, reveal', async () => {
  const { a, b } = await h.startGame(browser, server.url, { variant: 'hiddenqueen' });
  await a.waitForSelector('.sq.hq-pick'); await a.click('[data-sq=c2]');
  await b.waitForSelector('.sq.hq-pick'); await b.click('[data-sq=a7]');
  assert.equal(await h.pieceAt(b, 'c2'), 'wP');
  assert.equal(await h.pieceAt(a, 'd1'), 'wQ', 'the normal queen stays');
  await h.move(a, 'c2', 'c4'); await h.move(b, 'e7', 'e5');
  await h.move(a, 'c4', 'b5');
  await b.waitForFunction(() => document.querySelectorAll('#moves .mv').length === 3);
  assert.equal(await h.pieceAt(b, 'b5'), 'wQ');
});

test('Crazyhouse: drop a captured piece from the pocket', async () => {
  const { a, b } = await h.startGame(browser, server.url, { variant: 'crazyhouse' });
  await h.playMoves([[a, 'e2', 'e4'], [b, 'd7', 'd5'], [a, 'e4', 'd5'], [b, 'd8', 'd5']]);
  await h.waitYourMove(a);
  await a.click('#bottom-pocket .pocket-pc:not(:disabled)');
  const targets = await a.evaluate(() => [...document.querySelectorAll('.sq.target,.sq.capture')].map((e) => e.dataset.sq));
  assert.ok(targets.length > 0 && !targets.some((s) => /[18]$/.test(s)), 'no pawn drops on the back ranks');
  await a.click('[data-sq=e4]');
  await h.waitMoves(b, 5);
  assert.match(await b.textContent('#moves'), /P@e4/);
});

test('Hidden King (Swap): swap once, then the new king can be captured', async () => {
  const { a, b } = await h.startGame(browser, server.url, { variant: 'hiddenking_swap' });
  await a.waitForSelector('.sq.hq-pick'); await a.click('[data-sq=h1]');
  await b.waitForSelector('.sq.hq-pick'); await b.click('[data-sq=c8]');
  await h.playMoves([[a, 'e2', 'e4'], [b, 'd7', 'd5']]);
  await h.waitYourMove(a);
  await a.click('#swap-btn'); await a.click('[data-sq=f1]');
  await h.waitMoves(b, 3);
  assert.equal(await h.pieceAt(b, 'f1'), 'wK');
  await h.playMoves([[b, 'c8', 'g4'], [a, 'f1', 'e2'], [b, 'g4', 'e2']]);
  await a.waitForSelector('.status.over');
  assert.match(await h.status(a), /lost by hidden king capture/);
});

test('Fog of War: hidden squares and king capture', async () => {
  const { a, b } = await h.startGame(browser, server.url, { variant: 'fog' });
  await h.waitYourMove(a);
  assert.equal(await a.locator('.sq.fog').count(), 32);
  await h.playMoves([[a, 'e2', 'e4'], [b, 'f7', 'f6'], [a, 'd1', 'h5'], [b, 'a7', 'a6'], [a, 'h5', 'e8']]);
  await b.waitForSelector('.status.over');
  assert.match(await h.status(b), /lost by king capture/);
});

test('missing pages and games get a friendly message', async () => {
  const p = await h.newPlayer(browser);
  const res = await p.goto(server.url + '/no-such-page');
  assert.equal(res.status(), 404);
  assert.match(await p.title(), /not found/i);
  await p.goto(server.url + '/g/doesnotexist');
  await p.waitForSelector('#status a.btn');
});

test('there is no Lichess page, link or setting', async () => {
  const p = await h.newPlayer(browser);
  assert.equal((await p.goto(server.url + '/lichess')).status(), 404);
  await p.goto(server.url);
  await p.waitForSelector('.site-nav .nav-link');
  assert.equal(await p.locator('.site-nav a[href="/lichess"]').count(), 0);
  await p.evaluate(() => window.openSettings());
  assert.equal(await p.locator('input[data-key=lichess]').count(), 0);
});
