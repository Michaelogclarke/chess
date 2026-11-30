// Stockfish in the browser: game review (incl. brilliant moves) and the analysis board.
const test = require('node:test');
const assert = require('node:assert/strict');
const h = require('./helpers');

let server, browser;
test.before(async () => { server = await h.startServer(); browser = await h.launch(); });
test.after(async () => { await browser?.close(); await server?.stop(); });

test("review finds the brilliant queen sacrifice in Légal's trap", async () => {
  const { a, b } = await h.startGame(browser, server.url);
  const seq = [['e2', 'e4'], ['e7', 'e5'], ['g1', 'f3'], ['d7', 'd6'], ['f1', 'c4'], ['c8', 'g4'], ['b1', 'c3'], ['g7', 'g6'], ['f3', 'e5'], ['g4', 'd1'], ['c4', 'f7'], ['e8', 'e7'], ['c3', 'd5']];
  await h.playMoves(seq.map(([f, t], i) => [i % 2 ? b : a, f, t]));
  await a.waitForSelector('.status.over');
  await a.click('#review-start');
  await a.waitForSelector('#review-summary:not([hidden])', { timeout: 90000 });
  assert.match(await a.textContent('#moves'), /Nxe5!!/);
  await a.click('.mv[data-ply="9"]');
  assert.match(await a.textContent('#comment'), /Brilliant move/);
});

test('analysis board shows live engine lines and finds mate in one', async () => {
  const p = await h.newPlayer(browser);
  await p.goto(server.url + '/analysis#fen=' + encodeURIComponent('6k1/5ppp/8/8/8/8/5PPP/3R2K1 w - - 0 1'));
  await p.waitForFunction(() => /#1/.test(document.querySelector('#lines li')?.textContent || ''), null, { timeout: 90000 });
  assert.match(await p.locator('#lines li').first().textContent(), /Rd8#/);
});

test('play against Stockfish: it replies to your move', async () => {
  const p = await h.newPlayer(browser);
  await p.goto(server.url + '/analysis#play');
  await p.click('#levels [data-l="0"]');
  await p.click('#vs-start');
  await p.click('[data-sq=e2]'); await p.click('[data-sq=e4]');
  await p.waitForFunction(() => document.querySelectorAll('#moves .mv').length === 2, null, { timeout: 30000 });
  await p.waitForFunction(() => document.getElementById('status').textContent === 'Your move');
  // Looking back shows which move you're viewing, not "Your move".
  await p.keyboard.press('ArrowLeft');
  assert.equal(await p.textContent('#status'), 'Viewing move 1 of 2');
  await p.keyboard.press('Home');
  assert.equal(await p.textContent('#status'), 'Viewing the starting position');
  await p.keyboard.press('End');
  assert.equal(await p.textContent('#status'), 'Your move');
});
