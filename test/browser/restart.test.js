// Games in progress survive a server restart. Needs a Postgres database:
// set TEST_DATABASE_URL (the GitHub workflow provides one); skipped otherwise.
const test = require('node:test');
const assert = require('node:assert/strict');
const h = require('./helpers');

const DB = process.env.TEST_DATABASE_URL;

test('a game in progress survives a restart, clocks and all', { skip: !DB && 'set TEST_DATABASE_URL to run' }, async () => {
  let server = await h.startServer({ DATABASE_URL: DB });
  const browser = await h.launch();
  try {
    const { a, b } = await h.startGame(browser, server.url, { minutes: 5, variant: 'crazyhouse' });
    // The restarted server uses the same port, so the pages reconnect by themselves.
    const port = server.port;
    await h.playMoves([[a, 'e2', 'e4'], [b, 'd7', 'd5'], [a, 'e4', 'd5']]);
    await h.waitMoves(b, 3);
    await b.waitForTimeout(2500); // let the save loop write it
    await server.stop('SIGTERM');
    server = await h.startServer({ DATABASE_URL: DB, PORT: String(port) });
    assert.match(server.output, /Restored \d+ game/);
    await h.waitYourMove(b, 30000);
    assert.match(await b.textContent('#moves'), /exd5/);
    await h.move(b, 'd8', 'd5');
    await h.waitMoves(a, 4);
    // Undo still works after a restart (the saved positions came back too).
    await b.waitForFunction(() => !document.getElementById('undo').disabled);
    await b.click('#undo');
    await a.waitForSelector('#offer:not([hidden])');
    await a.click('#offer-yes');
    await a.waitForFunction(() => document.querySelectorAll('#moves .mv').length === 3);
  } finally {
    await browser.close();
    await server.stop();
  }
});
