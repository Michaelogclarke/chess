// Undo (takebacks): one player asks, the other accepts or declines.
const test = require('node:test');
const assert = require('node:assert/strict');
const h = require('./helpers');

let server, browser;
test.before(async () => { server = await h.startServer(); browser = await h.launch(); });
test.after(async () => { await browser?.close(); await server?.stop(); });

const movesExactly = (p, n) => p.waitForFunction((n) => document.querySelectorAll('#moves .mv').length === n, n);
const offerShown = (p) => p.waitForSelector('#offer:not([hidden])');

test('take back your own last move when the opponent accepts', async () => {
  const { a, b } = await h.startGame(browser, server.url);
  await h.playMoves([[a, 'e2', 'e4'], [b, 'e7', 'e5']]);
  await h.waitYourMove(a);
  // Black just moved, so black's undo takes back one move.
  assert.equal(await b.isDisabled('#undo'), false);
  await b.click('#undo');
  await b.waitForFunction(() => document.getElementById('undo').textContent === 'Cancel undo request');
  await offerShown(a);
  assert.match(await a.textContent('#offer-text'), /take back their last move/);
  await a.click('#offer-yes');
  await movesExactly(a, 1);
  await movesExactly(b, 1);
  await h.waitYourMove(b);
  assert.equal(await h.pieceAt(b, 'e7'), 'bP');
  assert.equal(await h.pieceAt(b, 'e5'), null);
  await b.waitForSelector('.toast >> text=taken back');
  // Play on normally afterwards.
  await h.move(b, 'c7', 'c5');
  await movesExactly(a, 2);
  assert.deepEqual([...a.errors, ...b.errors], []);
});

test('after the opponent replied, undo takes back both moves; a decline blocks asking again until a move', async () => {
  const { a, b } = await h.startGame(browser, server.url);
  await h.playMoves([[a, 'e2', 'e4'], [b, 'e7', 'e5'], [a, 'g1', 'f3'], [b, 'b8', 'c6']]);
  await h.waitYourMove(a);
  // It's White's turn: White's undo takes back Black's reply and White's move.
  await a.click('#undo');
  await offerShown(b);
  assert.match(await b.textContent('#offer-text'), /Their last move and yours will be taken back/);
  await b.click('#offer-no');
  await a.waitForSelector('.toast >> text=declined the undo');
  await a.waitForFunction(() => document.getElementById('undo').disabled);
  assert.equal(await h.moveCount(a), 4, 'nothing changed');

  // After another move, White may ask again; this time it's accepted.
  await h.playMoves([[a, 'f1', 'c4'], [b, 'g8', 'f6']]);
  await h.waitYourMove(a);
  await a.waitForFunction(() => !document.getElementById('undo').disabled);
  await a.click('#undo');
  await offerShown(b);
  await b.click('#offer-yes');
  await movesExactly(a, 4);
  await h.waitYourMove(a);
  assert.equal(await h.pieceAt(a, 'c4'), null);
  assert.equal(await h.pieceAt(a, 'f1'), 'wB');
  assert.equal(await h.pieceAt(a, 'g8'), 'bN');
});

test('moving instead of answering declines; nothing to undo before your first move', async () => {
  const { a, b } = await h.startGame(browser, server.url, { minutes: 5 });
  await h.waitYourMove(a);
  assert.equal(await b.isDisabled('#undo'), true, 'Black has not moved yet');
  await h.move(a, 'd2', 'd4');
  await h.waitYourMove(b);
  await a.click('#undo');
  await offerShown(b);
  await h.move(b, 'd7', 'd5'); // ignore the request and play on
  await a.waitForFunction(() => document.getElementById('undo').textContent === 'Undo');
  await b.waitForSelector('#offer', { state: 'hidden' });
  assert.equal(await h.moveCount(a), 2);
});

test('Crazyhouse: undoing a capture gives the piece back and empties the pocket', async () => {
  const { a, b } = await h.startGame(browser, server.url, { variant: 'crazyhouse' });
  await h.playMoves([[a, 'e2', 'e4'], [b, 'd7', 'd5'], [a, 'e4', 'd5']]);
  await h.waitMoves(b, 3);
  await a.waitForSelector('#bottom-pocket .pocket-pc:not(.none)'); // white pocketed a pawn
  await a.click('#undo');
  await offerShown(b);
  await b.click('#offer-yes');
  await movesExactly(a, 2);
  await h.waitYourMove(a);
  assert.equal(await h.pieceAt(a, 'd5'), 'bP');
  assert.equal(await h.pieceAt(a, 'e4'), 'wP');
  assert.equal(await a.locator('#bottom-pocket .pocket-pc:not(.none)').count(), 0);
});

test('Fog of War: undo works and the view stays fogged', async () => {
  const { a, b } = await h.startGame(browser, server.url, { variant: 'fog' });
  await h.move(a, 'e2', 'e4');
  await h.waitYourMove(b);
  await a.click('#undo');
  await offerShown(b);
  await b.click('#offer-yes');
  await h.waitYourMove(a);
  assert.equal(await h.pieceAt(a, 'e2'), 'wP');
  assert.equal(await a.locator('.sq.fog').count(), 32);
  await h.move(a, 'd2', 'd4');
  await h.waitYourMove(b);
});

test('Hidden King (Swap): undoing the swap gives the one-time swap back', async () => {
  const { a, b } = await h.startGame(browser, server.url, { variant: 'hiddenking_swap' });
  await a.waitForSelector('.sq.hq-pick'); await a.click('[data-sq=h1]');
  await b.waitForSelector('.sq.hq-pick'); await b.click('[data-sq=c8]');
  await h.playMoves([[a, 'e2', 'e4'], [b, 'd7', 'd5']]);
  await h.waitYourMove(a);
  await a.click('#swap-btn'); await a.click('[data-sq=f1]');
  await h.waitMoves(b, 3);
  assert.equal(await h.pieceAt(b, 'f1'), 'wK');
  await a.waitForSelector('#swap-btn', { state: 'hidden' });
  await a.click('#undo');
  await offerShown(b);
  await b.click('#offer-yes');
  await movesExactly(a, 2);
  await h.waitYourMove(a);
  assert.equal(await h.pieceAt(a, 'f1'), 'wB', 'the bishop is a bishop again');
  await a.waitForSelector('#swap-btn:not([hidden])');
});
