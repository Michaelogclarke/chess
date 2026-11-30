// Opening trainer: learn a line, practise it, wrong moves, your own lines.
const test = require('node:test');
const assert = require('node:assert/strict');
const h = require('./helpers');

let server, browser;
test.before(async () => { server = await h.startServer(); browser = await h.launch(); });
test.after(async () => { await browser?.close(); await server?.stop(); });

const click = (p, from, to) => p.click(`[data-sq=${from}]`).then(() => p.click(`[data-sq=${to}]`));
const plies = (p, n) => p.waitForFunction((n) => {
  const li = [...document.querySelectorAll('#moves li span')].filter((s) => s.textContent);
  return li.length === n;
}, n);

test('course list shows all courses with progress', async () => {
  const p = await h.newPlayer(browser);
  await p.goto(server.url + '/openings');
  await p.waitForSelector('.course-card');
  assert.equal(await p.locator('.course-card').count(), 8); // 7 built-in + My repertoire
  assert.match(await p.textContent('#course-groups'), /Caro-Kann/);
});

test('learn a line with arrows, then practise it; wrong moves are caught', async () => {
  const p = await h.newPlayer(browser);
  await p.goto(server.url + '/openings#train/sicilian-test'); // unknown course → list
  await p.waitForSelector('.course-card');
  await p.goto(server.url + '/openings#train/najdorf/sicilian-alapin');
  // Black: White plays 1.e4 by itself, and the arrow shows ...c5.
  await plies(p, 1);
  await p.waitForSelector('.hint-arrow');
  assert.match(await p.textContent('#train-prompt'), /Learn/);
  const line = ['c7', 'c5', 'g8', 'f6', 'f6', 'd5', 'c5', 'd4', 'b8', 'c6', 'd7', 'd6'];
  for (let i = 0, n = 2; i < line.length; i += 2, n += 2) {
    await p.waitForFunction(() => /Learn/.test(document.getElementById('train-prompt').textContent));
    await click(p, line[i], line[i + 1]);
    await plies(p, Math.min(n + 1, 12));
  }
  await p.waitForSelector('#next-btn:not([hidden])');
  assert.match(await p.textContent('#train-feedback'), /learned/);

  // Now from memory: a wrong move is rejected.
  await p.click('#next-btn');
  await p.waitForFunction(() => /What does your repertoire/.test(document.getElementById('train-prompt').textContent));
  await click(p, 'e7', 'e5');
  await p.waitForSelector('.train-feedback.bad');
  assert.match(await p.textContent('#train-feedback'), /isn't in your repertoire/);
  assert.equal(await p.locator('.hint-arrow').count(), 0, 'no arrow after one miss');
  await click(p, 'e7', 'e6');
  await p.waitForSelector('.hint-arrow');
  for (let i = 0, n = 2; i < line.length; i += 2, n += 2) {
    await p.waitForFunction(() => /What does/.test(document.getElementById('train-prompt').textContent));
    await click(p, line[i], line[i + 1]);
    await plies(p, Math.min(n + 1, 12));
  }
  await p.waitForSelector('#next-btn:not([hidden])');
  assert.match(await p.textContent('#train-feedback'), /come back tomorrow/);
  await p.click('#next-btn');
  await p.waitForSelector('#train-done:not([hidden])');

  // Progress is saved: the line now shows as learning.
  await p.goto(server.url + '/openings#course/najdorf');
  await p.waitForSelector('#line-list li');
  const row = p.locator('#line-list li', { hasText: 'Alapin' });
  assert.match(await row.textContent(), /Learning/);
});

test('build and save your own line', async () => {
  const p = await h.newPlayer(browser);
  await p.goto(server.url + '/openings#build');
  await p.waitForSelector('#build-panel:not([hidden])');
  await p.fill('#build-name', 'My Scotch');
  for (const [a, b] of [['e2', 'e4'], ['e7', 'e5'], ['g1', 'f3'], ['b8', 'c6'], ['d2', 'd4'], ['e5', 'd4']]) await click(p, a, b);
  await p.click('#build-save');
  await p.waitForSelector('#view-course:not([hidden]) #line-list li');
  const text = await p.textContent('#line-list');
  assert.match(text, /My Scotch/);
  assert.match(text, /1\. e4 e5 2\. Nf3 Nc6 3\. d4/);
  assert.doesNotMatch(text, /exd4/, 'trailing opponent move dropped');
});

test('progress API needs an account', async () => {
  const get = await fetch(server.url + '/api/reps');
  assert.equal(get.status, 401);
  const put = await fetch(server.url + '/api/reps', {
    method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ progress: {}, custom: [] }),
  });
  assert.equal(put.status, 401);
});

test('opening library: search, practise any line, add it to your repertoire', async () => {
  const p = await h.newPlayer(browser);
  await p.goto(server.url + '/openings#library');
  await p.waitForSelector('#lib-families button');
  await p.fill('#lib-search', 'caro-kann advance');
  await p.waitForSelector('#lib-results li');
  const first = p.locator('#lib-results li').first();
  assert.match(await first.textContent(), /B12.*Caro-Kann Defense: Advance Variation.*1\. e4 c6 2\. d4 d5 3\. e5/s);
  await p.fill('#lib-search', '1.e4 c6 2.d4 d5 3.e5 Bf5 4.g4');
  await p.waitForFunction(() => /Bayonet/.test(document.querySelector('#lib-results li')?.textContent));

  // Practise it as White: the arrow guides you, and the board names the opening.
  await p.click('#lib-results li >> text=Practise');
  await p.waitForSelector('.hint-arrow');
  for (const [i, [a, b]] of [['e2', 'e4'], ['d2', 'd4'], ['e4', 'e5'], ['g2', 'g4']].entries()) {
    await p.waitForFunction(() => /Learn/.test(document.getElementById('train-prompt').textContent));
    await click(p, a, b);
    await plies(p, Math.min(2 * i + 2, 7));
  }
  await p.waitForSelector('#next-btn:not([hidden])');
  assert.match(await p.textContent('#opening-name'), /B12 · Caro-Kann Defense: Advance Variation, Bayonet Attack/);

  // Add to repertoire as Black.
  await p.goto(server.url + '/openings#library');
  await p.click('#lib-color [data-c=b]');
  await p.fill('#lib-search', 'Bayonet Attack caro');
  await p.waitForFunction(() => /Bayonet/.test(document.querySelector('#lib-results li')?.textContent));
  await p.click('#lib-results li >> text=Add to repertoire');
  await p.waitForSelector('#lib-results li >> text=In repertoire');
  await p.goto(server.url + '/openings#course/mine');
  await p.waitForSelector('#line-list li');
  assert.match(await p.textContent('#line-list'), /Bayonet Attack \(B12\)/);
});

test('/openings is served without a redirect', async () => {
  const res = await fetch(server.url + '/openings', { redirect: 'manual' });
  assert.equal(res.status, 200);
});
