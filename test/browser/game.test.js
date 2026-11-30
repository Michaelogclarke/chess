// Core online play: joining, moves, game end, rematch, reconnecting, clocks,
// promotion, premoves, draw limits, chat, claims, captured pieces.
const test = require('node:test');
const assert = require('node:assert/strict');
const h = require('./helpers');

let server, browser;
test.before(async () => { server = await h.startServer({ LEAVE_CLAIM_MS: '1500' }); browser = await h.launch(); });
test.after(async () => { await browser?.close(); await server?.stop(); });

test('two players play to checkmate, then rematch with colours swapped', async () => {
  const { a, b } = await h.startGame(browser, server.url);
  await h.playMoves([[a, 'e2', 'e4'], [b, 'e7', 'e5'], [a, 'f1', 'c4'], [b, 'b8', 'c6'], [a, 'd1', 'h5'], [b, 'g8', 'f6'], [a, 'h5', 'f7']]);
  await b.waitForSelector('.status.over');
  assert.match(await h.status(a), /You won by checkmate/);
  assert.match(await h.status(b), /You lost by checkmate/);
  await a.click('#rematch');
  await b.waitForSelector('#offer:not([hidden])');
  await b.click('#offer-yes');
  await h.waitYourMove(b);
  assert.match(await b.textContent('#bottom-player .color'), /White/);
  assert.deepEqual([...a.errors, ...b.errors], []);
});

test('reloading keeps your seat, and extra visitors spectate', async () => {
  const { a, b, gameUrl } = await h.startGame(browser, server.url);
  await h.move(a, 'd2', 'd4');
  await h.waitMoves(b, 1);
  await b.reload();
  await h.waitYourMove(b);
  const c = await h.newPlayer(browser);
  await c.goto(gameUrl);
  await c.waitForFunction(() => document.getElementById('status').textContent.startsWith('Spectating'));
});

test('promotion picker and running out of time', async () => {
  const { a, b } = await h.startGame(browser, server.url, { minutes: 0.05 });
  await h.playMoves([[a, 'h2', 'h4'], [b, 'g7', 'g5'], [a, 'h4', 'g5'], [b, 'a7', 'a6'], [a, 'g5', 'g6'], [b, 'a6', 'a5'], [a, 'g6', 'h7'], [b, 'a5', 'a4']]);
  await h.move(a, 'h7', 'g8');
  await a.waitForSelector('#promo:not([hidden])');
  await a.click('#promo button:nth-child(4)'); // knight
  await b.waitForFunction(() => document.getElementById('moves').textContent.includes('=N'));
  await b.waitForSelector('.status.over', { timeout: 10000 });
  assert.match(await h.status(b), /lost by timeout/);
});

test('premove plays as soon as it is legal', async () => {
  const { a, b } = await h.startGame(browser, server.url, {}, { a: { settings: { premoves: true } } });
  await h.move(a, 'e2', 'e4');
  await a.waitForFunction(() => document.getElementById('status').textContent.startsWith("Opponent"));
  await a.click('[data-sq=d2]'); await a.click('[data-sq=d4]');
  assert.equal(await a.locator('.sq.premove').count(), 2);
  await h.move(b, 'e7', 'e5');
  await h.waitMoves(b, 3);
  assert.match(await b.textContent('#moves'), /d4/);
});

test('a declined draw offer blocks another for 10 moves', async () => {
  const { a, b } = await h.startGame(browser, server.url);
  await h.move(a, 'e2', 'e4');
  await a.click('#draw');
  await b.waitForSelector('#offer:not([hidden])');
  await b.click('#offer-no');
  await a.waitForFunction(() => document.getElementById('draw').disabled);
  assert.match(await a.textContent('#draw'), /in 10/);
});

test('captured pieces and material lead', async () => {
  const { a, b } = await h.startGame(browser, server.url);
  await h.playMoves([[a, 'e2', 'e4'], [b, 'd7', 'd5'], [a, 'e4', 'd5']]);
  await h.waitMoves(a, 3);
  const taken = await a.evaluate(() => [...document.querySelectorAll('#bottom-player .captured img')].length);
  assert.equal(taken, 1);
  assert.equal(await a.textContent('#bottom-player .captured .lead'), '+1');
});

test('chat: quick phrases, text only, spectators read but cannot write', async () => {
  const { a, b, gameUrl } = await h.startGame(browser, server.url);
  await a.waitForSelector('#chat:not([hidden])');
  await a.click('#quick-chat button:has-text("Good luck!")');
  await b.waitForSelector('#chat-log li');
  await b.fill('#chat-input', '<img src=x onerror=alert(1)> hi');
  await b.press('#chat-input', 'Enter');
  await a.waitForFunction(() => document.querySelectorAll('#chat-log li').length === 2);
  assert.equal(await a.locator('#chat-log img').count(), 0);
  const c = await h.newPlayer(browser);
  await c.goto(gameUrl);
  await c.waitForSelector('#chat-log li');
  assert.equal(await c.isVisible('#chat-form'), false);
});

test('claim victory after the opponent has been gone', async () => {
  const { a, b } = await h.startGame(browser, server.url, { minutes: 0 });
  await h.move(a, 'e2', 'e4');
  await h.waitMoves(b, 1);
  await b.context().close();
  await a.waitForSelector('#claim:not([hidden])', { timeout: 10000 });
  await a.click('#claim [data-k=win]');
  await a.waitForSelector('.status.over');
  assert.match(await h.status(a), /You won by opponent leaving/);
});

test('board colours: a1 dark, h1 light, queens on their own colour', async () => {
  const { a } = await h.startGame(browser, server.url);
  const shade = (sq) => a.evaluate((sq) => (document.querySelector(`[data-sq=${sq}]`).classList.contains('dark') ? 'dark' : 'light'), sq);
  assert.equal(await shade('a1'), 'dark');
  assert.equal(await shade('h1'), 'light');
  assert.equal(await shade('d1'), 'light');
  assert.equal(await shade('d8'), 'dark');
});

test('pieces animate unless animation is off', async () => {
  const { a, b } = await h.startGame(browser, server.url, {}, { a: { settings: { animation: 'slow' } } });
  await h.move(a, 'e2', 'e4');
  const running = () => a.evaluate(() => document.getAnimations().filter((x) => x.effect?.target?.classList?.contains('pc')).length);
  assert.ok((await running()) >= 1);
  // Still sliding after the server has confirmed the move and the board was redrawn.
  await a.waitForTimeout(120);
  assert.ok((await running()) >= 1, 'animation survives the redraw');
  await h.waitMoves(b, 1);
  assert.equal(await b.evaluate(() => document.getAnimations().filter((x) => x.effect?.target?.classList?.contains('pc')).length), 0);
});

test('GIF reactions: only GIPHY/Tenor links, shown to the opponent', async () => {
  const { a, b } = await h.startGame(browser, server.url);
  await h.move(a, 'e2', 'e4');
  await a.waitForSelector('#gif-btn:not([hidden])');
  await a.click('#gif-btn');
  await a.fill('#gif-url', 'https://example.com/x.gif'); await a.click('#gif-add button');
  assert.match(await a.textContent('#gif-err'), /GIPHY or Tenor/);
  await a.fill('#gif-url', 'https://giphy.com/gifs/cat-funny-JIX9t2j0ZTN9S'); await a.click('#gif-add button');
  await a.click('.gif-cell img');
  await b.waitForSelector('#gif-pop-top:not([hidden]) img');
  assert.equal(await b.getAttribute('#gif-pop-top img', 'src'), 'https://media.giphy.com/media/JIX9t2j0ZTN9S/giphy.gif');
});

test('looking back through moves says whose turn it is in the live game', async () => {
  const { a, b } = await h.startGame(browser, server.url);
  await h.playMoves([[a, 'e2', 'e4'], [b, 'e7', 'e5']]);
  await h.waitMoves(a, 2);
  await a.keyboard.press('ArrowLeft');
  assert.equal(await a.textContent('#nav-live'), 'Your move — back to the game ▸');
  assert.match(await h.status(a), /^Viewing move 1 of 2/, 'status box no longer says "Your move"');
  await h.waitMoves(b, 2);
  await b.keyboard.press('ArrowLeft');
  assert.equal(await b.textContent('#nav-live'), "Opponent's move — back to the game ▸");
  await b.keyboard.press('ArrowRight');
  assert.equal(await b.isHidden('#nav-live'), true, 'hidden again on the live position');
  assert.match(await h.status(b), /^Opponent's move/);
});
