// Shared helpers for the browser tests: start the app on a free port, open
// players in separate browser contexts, and play moves by clicking.
const { spawn } = require('child_process');
const net = require('net');
const path = require('path');
const { chromium } = require('playwright');

const ROOT = path.join(__dirname, '..', '..');

function freePort() {
  return new Promise((resolve) => {
    const srv = net.createServer();
    srv.listen(0, () => { const { port } = srv.address(); srv.close(() => resolve(port)); });
  });
}

// Start server.js. Neon/AWS settings are removed unless passed in `env`, so
// tests run in guest mode (or against a local Postgres if DATABASE_URL is given).
async function startServer(env = {}) {
  const port = await freePort();
  const clean = { ...process.env };
  for (const k of Object.keys(clean)) if (/^(DATABASE_URL|NEON_|AWS_)/.test(k)) delete clean[k];
  const child = spawn(process.execPath, ['server.js'], {
    cwd: ROOT, env: { ...clean, PORT: String(port), ...env }, stdio: ['ignore', 'pipe', 'pipe'],
  });
  let output = '';
  await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('server did not start:\n' + output)), 20000);
    const onData = (d) => {
      output += d;
      if (output.includes('Chess server running')) { clearTimeout(timer); resolve(); }
    };
    child.stdout.on('data', onData);
    child.stderr.on('data', onData);
    child.on('exit', (code) => reject(new Error(`server exited (${code}):\n${output}`)));
  });
  return {
    url: `http://localhost:${port}`,
    port,
    get output() { return output; },
    stop: (signal = 'SIGTERM') => new Promise((resolve) => {
      if (child.exitCode !== null) return resolve();
      child.once('exit', resolve);
      child.kill(signal);
    }),
  };
}

const launch = () => chromium.launch();

// A player in their own browser context (own cookies and saved settings).
async function newPlayer(browser, { settings, name } = {}) {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  await ctx.addInitScript(({ settings, name }) => {
    try {
      if (settings) localStorage.setItem('chess-settings', JSON.stringify(settings));
      if (name) localStorage.setItem('chess-name', name);
    } catch {}
  }, { settings: { premoves: false, animation: 'none', sounds: false, ...settings }, name });
  const page = await ctx.newPage();
  page.errors = [];
  page.on('pageerror', (e) => page.errors.push(e.message));
  page.on('dialog', (d) => d.accept());
  return page;
}

// Create a game over the API and seat two players (a = creator).
async function startGame(browser, url, options = {}, playerOpts = {}) {
  const a = await newPlayer(browser, playerOpts.a), b = await newPlayer(browser, playerOpts.b);
  const res = await a.request.post(url + '/api/games', { data: { minutes: 10, increment: 0, color: 'w', ...options } });
  const { id, token } = await res.json();
  await a.goto(`${url}/g/${id}#t=${token}`);
  await a.waitForSelector('.sq');
  await b.goto(`${url}/g/${id}`);
  await b.waitForSelector('.sq');
  return { a, b, id, gameUrl: `${url}/g/${id}` };
}

const status = (p) => p.textContent('#status');
const waitYourMove = (p, timeout = 20000) =>
  p.waitForFunction(() => document.getElementById('status').textContent.startsWith('Your move'), null, { timeout });
const moveCount = (p) => p.locator('#moves .mv').count();
const waitMoves = (p, n) => p.waitForFunction((n) => document.querySelectorAll('#moves .mv').length >= n, n);

async function move(p, from, to) {
  await waitYourMove(p);
  await p.click(`[data-sq=${from}]`);
  await p.click(`[data-sq=${to}]`);
}

// Play alternating moves: [[player, from, to], ...]
async function playMoves(list) {
  for (const [p, from, to] of list) await move(p, from, to);
}

const pieceAt = (p, sq) => p.evaluate((sq) => {
  const e = document.querySelector(`[data-sq=${sq}] .pc`);
  return e ? e.style.backgroundImage.match(/\/(\w\w)\.svg/)[1] : null;
}, sq);

module.exports = { startServer, launch, newPlayer, startGame, status, waitYourMove, moveCount, waitMoves, move, playMoves, pieceAt };
