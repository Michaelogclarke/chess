// Hologram, Invisible King (+ Watchtower), Doorman, Teleport and Grapple,
// played through the real UI.
const test = require('node:test');
const assert = require('node:assert/strict');
const h = require('./helpers');

let server, browser;
test.before(async () => { server = await h.startServer(); browser = await h.launch(); });
test.after(async () => { await browser?.close(); await server?.stop(); });

const lastMove = (p) => p.evaluate(() => [...document.querySelectorAll('#moves .mv')].at(-1)?.textContent.trim());
const noErrors = (...pages) => assert.deepEqual(pages.flatMap((p) => p.errors), []);

test('Doorman: a rook leaves the a-file and comes back on the h-file', async () => {
  const { a, b } = await h.startGame(browser, server.url, { variant: 'doorman' });
  await h.playMoves([[a, 'a2', 'a4'], [b, 'h7', 'h5'], [a, 'a1', 'a3'], [b, 'h8', 'h6']]);
  await h.waitYourMove(a);
  await a.click('[data-sq=a3]');
  assert.equal(await a.locator('[data-sq=h3].target').count(), 1, 'h3 is next to a3 across the edge');
  await a.click('[data-sq=h3]');
  await h.waitMoves(b, 5);
  assert.equal(await h.pieceAt(b, 'h3'), 'wR');
  assert.match(await h.status(a), /a- and h-files are joined/);
  noErrors(a, b);
});

test('Teleport: after 10 moves the king jumps to any empty square', async () => {
  const { a, b } = await h.startGame(browser, server.url, { variant: 'teleport' });
  const shuffle = [[a, 'g1', 'f3'], [b, 'g8', 'f6'], [a, 'f3', 'g1'], [b, 'f6', 'g8']];
  await h.waitYourMove(a);
  assert.match(await h.status(a), /Teleport ready in 10 moves/);
  for (let i = 0; i < 5; i++) await h.playMoves(shuffle);
  await h.waitYourMove(a);
  assert.match(await h.status(a), /Teleport ready: your king can jump/);
  await h.move(a, 'e1', 'e5');
  await h.waitMoves(b, 21);
  assert.equal(await h.pieceAt(b, 'e5'), 'wK');
  assert.equal(await lastMove(b), 'K→e5');
  // No check: Black's pawn takes the king and wins.
  await h.move(b, 'd7', 'd6');
  await h.waitYourMove(a);
  await h.move(a, 'h2', 'h3');
  await h.move(b, 'd6', 'e5');
  await a.waitForSelector('.status.over');
  assert.match(await h.status(a), /You lost by king capture/);
  noErrors(a, b);
});

test('Grapple: move in and throw the captured piece on', async () => {
  const { a, b } = await h.startGame(browser, server.url, { variant: 'grapple_3' });
  await h.playMoves([[a, 'e2', 'e4'], [b, 'd7', 'd5']]);
  await h.waitYourMove(a);
  await a.click('[data-sq=e4]');
  await a.click('[data-sq=d5]');
  await a.waitForSelector('.sq.throw-at[data-sq=d5]');
  assert.match(await h.status(a), /click a highlighted square to throw/);
  assert.deepEqual((await a.$$eval('.sq.target', (els) => els.map((e) => e.dataset.sq))).sort(), ['c6', 'd6', 'e6']);
  await a.click('[data-sq=d6]');
  await h.waitMoves(b, 3);
  assert.equal(await h.pieceAt(b, 'd5'), 'wP');
  assert.equal(await h.pieceAt(b, 'd6'), 'bP', 'the black pawn was thrown on to d6');
  assert.equal(await lastMove(b), 'exd5>d6');
  await h.move(b, 'a7', 'a6');
  await h.waitYourMove(a);
  assert.match(await h.status(a), /Throw ready in 3 moves/, '3 of your own moves before the next throw');
  noErrors(a, b);
});

test('Invisible King: you can\'t see the enemy king, and landing on it wins', async () => {
  const { a, b } = await h.startGame(browser, server.url, { variant: 'invisibleking' });
  await h.waitYourMove(a);
  assert.equal(await h.pieceAt(a, 'e1'), 'wK', 'you see your own king');
  assert.equal(await h.pieceAt(a, 'e8'), null, 'but not your opponent\'s');
  assert.equal(await h.pieceAt(b, 'e1'), null);
  await h.playMoves([[a, 'e2', 'e4'], [b, 'f7', 'f6'], [a, 'd1', 'h5'], [b, 'a7', 'a6']]);
  await h.waitYourMove(a);
  await a.click('[data-sq=h5]');
  assert.equal(await a.locator('[data-sq=e8].target').count(), 1, 'e8 looks empty to White');
  await a.click('[data-sq=e8]');
  await b.waitForSelector('.status.over');
  assert.match(await h.status(b), /You lost by king capture/);
  noErrors(a, b);
});

test('Invisible King + Watchtower: either player moves the neutral tower', async () => {
  const { a, b } = await h.startGame(browser, server.url, { variant: 'invisibleking_tower' });
  await h.waitYourMove(a);
  const start = await a.$eval('.pc.tower', (e) => e.parentElement.dataset.sq);
  assert.ok(['d4', 'e4', 'd5', 'e5'].includes(start));
  await a.click(`[data-sq=${start}]`);
  const to = await a.$eval('.sq.target', (e) => e.dataset.sq);
  await a.click(`[data-sq=${to}]`);
  await h.waitMoves(b, 1);
  assert.equal(await b.$eval('.pc.tower', (e) => e.parentElement.dataset.sq), to);
  assert.equal(await lastMove(b), 'T' + to);
  // Black can move it back.
  await h.waitYourMove(b);
  await b.click(`[data-sq=${to}]`);
  await b.click(`[data-sq=${start}]`);
  await h.waitMoves(a, 2);
  assert.equal(await a.$eval('.pc.tower', (e) => e.parentElement.dataset.sq), start);
  noErrors(a, b);
});

test('Hologram: capturing the decoy king reveals the real one', async () => {
  const { a, b } = await h.startGame(browser, server.url, { variant: 'hologram' });
  await a.waitForSelector('.sq.hq-pick');
  assert.equal(await a.locator('[data-sq=e1].hq-pick').count(), 0, 'the visible king can\'t be picked');
  await a.click('[data-sq=b1]');
  await b.waitForSelector('.sq.hq-pick'); await b.click('[data-sq=g8]');
  await h.playMoves([[a, 'e2', 'e4'], [b, 'e7', 'e5'], [a, 'f1', 'c4'], [b, 'a7', 'a6'], [a, 'd1', 'h5'],
    [b, 'a6', 'a5'], [a, 'h5', 'f7'], [b, 'a5', 'a4'], [a, 'f7', 'e8']]);
  await h.waitMoves(b, 9);
  await h.waitYourMove(b);
  assert.equal(await h.pieceAt(b, 'g8'), 'bK', 'the real king (the g8 knight) is now a king');
  assert.match(await h.status(b), /real king has been revealed/);
  // Taking the real king wins.
  await h.playMoves([[b, 'a4', 'a3'], [a, 'e8', 'f8'], [b, 'a3', 'b2'], [a, 'f8', 'g8']]);
  await b.waitForSelector('.status.over');
  assert.match(await h.status(b), /You lost by hidden king capture/);
  noErrors(a, b);
});

test('Invisible King: a king move does not give away where the king went', async () => {
  const { a, b } = await h.startGame(browser, server.url, { variant: 'invisibleking' });
  await h.playMoves([[a, 'e2', 'e4'], [b, 'e7', 'e5'], [a, 'e1', 'e2']]);
  await h.waitMoves(b, 3);
  assert.equal(await lastMove(b), 'K?');
  assert.equal(await b.locator('.sq.last').count(), 0, 'no from/to highlight');
  assert.equal(await h.pieceAt(b, 'e2'), null);
  await h.waitMoves(a, 3);
  assert.equal(await lastMove(a), 'Ke2', 'the mover sees their own move');
  noErrors(a, b);
});

test('Undo works on the new boards (Grapple throw taken back)', async () => {
  const { a, b } = await h.startGame(browser, server.url, { variant: 'grapple' });
  await h.playMoves([[a, 'e2', 'e4'], [b, 'd7', 'd5']]);
  await h.waitYourMove(a);
  await a.click('[data-sq=e4]'); await a.click('[data-sq=d5]');
  await a.waitForSelector('.sq.throw-at');
  await a.click('[data-sq=e6]');
  await h.waitMoves(b, 3);
  await a.click('#undo');
  await b.waitForSelector('#offer:not([hidden])');
  await b.click('#offer-yes');
  await a.waitForFunction(() => document.querySelectorAll('#moves .mv').length === 2);
  await h.waitYourMove(a);
  assert.equal(await h.pieceAt(a, 'd5'), 'bP');
  assert.equal(await h.pieceAt(a, 'e4'), 'wP');
  assert.equal(await h.pieceAt(a, 'e6'), null);
  noErrors(a, b);
});
