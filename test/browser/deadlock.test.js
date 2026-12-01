// Deadlock chess through the real UI: king choice, Lash throw, Dynamo carry.
const test = require('node:test');
const assert = require('node:assert/strict');
const h = require('./helpers');

let server, browser;
test.before(async () => { server = await h.startServer(); browser = await h.launch(); });
test.after(async () => { await browser?.close(); await server?.stop(); });

const lastMove = (p) => p.evaluate(() => [...document.querySelectorAll('#moves .mv')].at(-1)?.textContent.trim());

test('pick kings, then Lash throws and Dynamo carries', async () => {
  const { a, b } = await h.startGame(browser, server.url, { variant: 'deadlock' });
  await a.waitForSelector('#dl-pick:not([hidden])');
  assert.match(await h.status(a), /Choose your king/);
  await a.click('#dl-pick [data-k=mirage]');
  await a.waitForSelector('#dl-pick', { state: 'hidden' });
  await b.waitForSelector('#dl-pick:not([hidden])');
  await b.click('#dl-pick [data-k=holiday]');
  await h.waitYourMove(a);
  assert.match(await h.status(a), /Kings: White Mirage · Black Holiday/);
  assert.match(await h.status(a), /Your king is Mirage: teleport ready in 7 moves/);

  // Lash: Bc1xh6, then grab the g7 pawn next to it and throw it to f4.
  await h.playMoves([[a, 'a2', 'a3'], [b, 'a7', 'a6'], [a, 'd2', 'd3'], [b, 'h7', 'h6']]);
  await h.waitYourMove(a);
  await a.click('[data-sq=c1]'); await a.click('[data-sq=h6]');
  await a.waitForSelector('.sq.throw-at[data-sq=h6]');
  assert.match(await h.status(a), /Lash: click an enemy piece next to h6/);
  await a.click('[data-sq=g7]');
  await a.waitForSelector('.sq.grabbed[data-sq=g7]');
  assert.deepEqual((await a.$$eval('.sq.target', (els) => els.map((e) => e.dataset.sq))).sort(), ['e3', 'f4', 'g5']);
  await a.click('[data-sq=f4]');
  await h.waitMoves(b, 5);
  assert.equal(await h.pieceAt(b, 'h6'), 'wB');
  assert.equal(await h.pieceAt(b, 'f4'), 'bP');
  assert.equal(await h.pieceAt(b, 'g7'), null);
  assert.equal(await lastMove(b), 'Bxh6(g7>f4)');

  // Dynamo: Ng1-f3 brings the h1 rook along the same jump, to g3.
  await h.move(b, 'b7', 'b6');
  await h.waitYourMove(a);
  await a.click('[data-sq=g1]'); await a.click('[data-sq=f3]');
  await a.waitForSelector('.sq.throw-at[data-sq=f3]');
  assert.match(await h.status(a), /Dynamo: click one of your highlighted pieces/);
  assert.equal(await a.locator('.sq.carry-land[data-sq=g3]').count(), 1, 'shows where the rook would land');
  await a.click('[data-sq=h1]');
  await h.waitMoves(b, 7);
  assert.equal(await h.pieceAt(b, 'f3'), 'wN');
  assert.equal(await h.pieceAt(b, 'g3'), 'wR');
  assert.equal(await lastMove(b), 'Nf3&Rg3');
  assert.deepEqual([...a.errors, ...b.errors], []);
});

test('Abrams charges through the UI', async () => {
  const { a, b } = await h.startGame(browser, server.url, { variant: 'deadlock' });
  await a.click('#dl-pick [data-k=mirage]'); await b.click('#dl-pick [data-k=mirage]');
  // 1. Nc3 d6 2. h3 Bxh3 (Lash could grab a pawn next to h3; clicking h3 again just captures).
  // A knight move offers a Dynamo carry first: click c3 again to jump alone.
  await h.waitYourMove(a);
  await a.click('[data-sq=b1]'); await a.click('[data-sq=c3]');
  await a.waitForSelector('.sq.throw-at[data-sq=c3]');
  await a.click('[data-sq=c3]');
  await h.playMoves([[b, 'd7', 'd6'], [a, 'h2', 'h3']]);
  await h.waitYourMove(b);
  await b.click('[data-sq=c8]'); await b.click('[data-sq=h3]');
  await b.waitForSelector('.sq.throw-at[data-sq=h3]');
  await b.click('[data-sq=h3]');
  await h.waitMoves(a, 4);
  await h.waitYourMove(a);
  // Rh1 charges the bishop on h3 and shoves it to h4, where nothing protects it.
  await a.click('[data-sq=h1]'); await a.click('[data-sq=h3]');
  await a.waitForSelector('.sq.throw-at[data-sq=h3]');
  assert.match(await h.status(a), /Abrams charge/);
  await a.click('[data-sq=h4]');
  await h.waitMoves(b, 5);
  assert.equal(await h.pieceAt(b, 'h4'), 'bB', 'the bishop was shoved to h4');
  assert.equal(await h.pieceAt(b, 'h3'), 'wR');
  assert.equal(await lastMove(b), 'Rh3»h4');
  assert.deepEqual([...a.errors, ...b.errors], []);
});
