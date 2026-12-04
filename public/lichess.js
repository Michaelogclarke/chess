// Play on Lichess with the Board API, on this site's board.
// The browser talks to lichess.org directly (no relay through our server), so
// where lichess.org is blocked this simply can't connect. Everything is off
// unless the "Play on Lichess" setting is turned on.
import { Chess } from '/vendor/chess.js';
import { animateMove, snapshotPieces, continueAnimation } from '/anim.js';

const LI = 'https://lichess.org';
const TOKEN_KEY = 'lichess-token';
const $ = (id) => document.getElementById(id);
const pieceUrl = (c, t) => window.settings.pieceUrl(c, t);
const sound = (k) => window.playSound?.(k);

let token = null;
try { token = localStorage.getItem(TOKEN_KEY); } catch {}
let me = null; // Lichess account
let eventCtl = null; // AbortController for the event stream
let seekCtl = null;
let expecting = false; // a seek/challenge/accept of ours should open the next game
const games = new Map(); // ongoing games from the event stream
const incoming = new Map();
const outgoing = new Map();

// ---------- Lichess API ----------
function api(path, { method = 'GET', form, signal, auth = true } = {}) {
  const headers = {};
  if (auth && token) headers.Authorization = 'Bearer ' + token;
  if (form) headers['Content-Type'] = 'application/x-www-form-urlencoded';
  return fetch(LI + path, { method, headers, body: form ? new URLSearchParams(form) : undefined, signal });
}
// Read an ndjson stream line by line.
async function readStream(res, onLine) {
  const reader = res.body.getReader();
  const dec = new TextDecoder();
  let buf = '';
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    buf += dec.decode(value, { stream: true });
    let i;
    while ((i = buf.indexOf('\n')) >= 0) {
      const line = buf.slice(0, i).trim();
      buf = buf.slice(i + 1);
      if (line) { try { onLine(JSON.parse(line)); } catch (e) { console.error(e); } }
    }
  }
  if (buf.trim()) { try { onLine(JSON.parse(buf)); } catch {} }
}
function netError(err) {
  if (err?.name === 'AbortError') return;
  showError("Can't reach lichess.org from here. It may be blocked on this network.");
}
function showError(text) {
  $('li-error').textContent = text;
  $('li-error').hidden = !text;
}

// ---------- enabled? ----------
const siteAllows = () => window.mePromise.then((m) => m.lichess !== false);
const enabled = () => !!window.settings.get('lichess');

// ---------- keeping the connection on your account ----------
// Logged-in players' tokens are saved (encrypted) with their account, so every
// device is connected. Games still go straight from this browser to lichess.org.
const syncOn = () => window.mePromise.then((m) => !!(m.user && m.lichessSync));
async function accountToken(method = 'GET', value) {
  if (!(await syncOn())) return null;
  try {
    const res = await fetch('/api/lichess/token', {
      method, credentials: 'same-origin',
      headers: value ? { 'Content-Type': 'application/json' } : {},
      body: value ? JSON.stringify({ token: value }) : undefined,
    });
    return res.ok ? (await res.json()).token ?? null : null;
  } catch { return null; }
}
function setToken(t) {
  token = t;
  try { if (t) localStorage.setItem(TOKEN_KEY, t); else localStorage.removeItem(TOKEN_KEY); } catch {}
}
// On page load: pick up the account's connection, or save this browser's to it.
async function syncToken() {
  if (!(await syncOn())) return;
  const saved = await accountToken('GET');
  if (!token && saved) setToken(saved);
  else if (token && saved !== token) await accountToken('PUT', token);
}

// ---------- OAuth (PKCE, all in the browser) ----------
const b64url = (buf) => btoa(String.fromCharCode(...new Uint8Array(buf))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const redirectUri = () => location.origin + '/lichess';

async function connect() {
  const verifier = b64url(crypto.getRandomValues(new Uint8Array(32)));
  const state = b64url(crypto.getRandomValues(new Uint8Array(16)));
  sessionStorage.setItem('lichess-oauth', JSON.stringify({ verifier, state }));
  const challenge = b64url(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier)));
  location.href = LI + '/oauth?' + new URLSearchParams({
    response_type: 'code', client_id: location.host, redirect_uri: redirectUri(),
    code_challenge_method: 'S256', code_challenge: challenge, scope: 'board:play', state,
  });
}

// Back from lichess.org with ?code=...&state=...
async function finishConnect() {
  const q = new URLSearchParams(location.search);
  if (!q.has('code') && !q.has('error')) return;
  history.replaceState(null, '', '/lichess');
  let saved = {};
  try { saved = JSON.parse(sessionStorage.getItem('lichess-oauth') || '{}'); } catch {}
  sessionStorage.removeItem('lichess-oauth');
  if (q.get('error')) return showError(q.get('error') === 'access_denied' ? 'Lichess connection was cancelled.' : 'Lichess connection failed.');
  if (!saved.state || q.get('state') !== saved.state) return showError('Lichess connection failed (state mismatch). Please try again.');
  try {
    const res = await api('/api/token', {
      method: 'POST', auth: false,
      form: { grant_type: 'authorization_code', code: q.get('code'), code_verifier: saved.verifier, redirect_uri: redirectUri(), client_id: location.host },
    });
    if (!res.ok) return showError('Lichess connection failed. Please try again.');
    setToken((await res.json()).access_token);
    await accountToken('PUT', token);
  } catch (err) { netError(err); }
}

async function disconnect() {
  stopAll();
  if (token) api('/api/token', { method: 'DELETE' }).catch(() => {}); // revoke it at Lichess
  await accountToken('DELETE'); // and forget it on every device
  setToken(null);
  me = null;
  renderLobby();
}

// ---------- lobby ----------
function show(id) {
  for (const v of ['view-off', 'view-lobby', 'view-game']) $(v).hidden = v !== id;
}

async function renderLobby() {
  show('view-lobby');
  $('li-connect').hidden = !!token;
  $('li-main').hidden = !token;
  if (!token) return;
  if (!me) {
    try {
      const res = await api('/api/account');
      if (res.status === 401) {
        // This token was revoked or expired. Another device may have saved a newer one.
        const bad = token;
        setToken(null);
        const saved = await accountToken('GET');
        if (saved && saved !== bad) setToken(saved);
        else if (saved) await accountToken('DELETE');
        return renderLobby();
      }
      if (!res.ok) return showError('Lichess is not responding. Try again in a moment.');
      me = await res.json();
      showError('');
    } catch (err) { $('li-main').hidden = true; return netError(err); }
  }
  $('li-user').textContent = me.username;
  const m = await window.mePromise;
  $('li-sync').textContent = m.user && m.lichessSync ? 'Connected on all your devices (saved with your account).'
    : m.accounts && m.lichessSync ? 'Connected in this browser only. Log in to stay connected on all your devices.'
    : 'Connected in this browser.';
  const p = me.perfs || {};
  $('li-ratings').textContent = ['blitz', 'rapid', 'classical']
    .filter((k) => p[k]?.rating).map((k) => `${k[0].toUpperCase() + k.slice(1)} ${p[k].rating}${p[k].prov ? '?' : ''}`).join(' · ');
  startEvents();
  renderLists();
}

function renderLists() {
  const list = (ulId, cardId, items, build) => {
    const ul = $(ulId);
    ul.innerHTML = '';
    for (const it of items) ul.appendChild(build(it));
    if (cardId) $(cardId).hidden = !items.length;
  };
  list('li-games', 'li-games-card', [...games.values()], (g) => {
    const li = document.createElement('li');
    li.innerHTML = '<div class="line-info"><strong></strong><span class="muted small"></span></div><a class="btn small-btn primary">Resume</a>';
    li.querySelector('strong').textContent = 'vs ' + (g.opponent?.username || 'opponent');
    li.querySelector('span').textContent = (g.isMyTurn ? 'Your move' : "Opponent's move") + (g.speed ? ' · ' + g.speed : '');
    li.querySelector('a').href = '#game/' + g.gameId;
    return li;
  });
  list('li-incoming', 'li-incoming-card', [...incoming.values()], (c) => {
    const li = document.createElement('li');
    li.innerHTML = '<div class="line-info"><strong></strong><span class="muted small"></span></div><button class="small-btn primary">Accept</button><button class="small-btn">Decline</button>';
    li.querySelector('strong').textContent = `${c.challenger?.name || 'Someone'} ${c.challenger?.rating ? `(${c.challenger.rating})` : ''}`;
    li.querySelector('span').textContent = `${c.timeControl?.show || ''} ${c.rated ? 'rated' : 'casual'}`;
    const [acc, dec] = li.querySelectorAll('button');
    acc.onclick = async () => {
      expecting = true;
      try { const r = await api(`/api/challenge/${c.id}/accept`, { method: 'POST' }); if (!r.ok) showError('Could not accept that challenge.'); } catch (e) { netError(e); }
    };
    dec.onclick = () => { incoming.delete(c.id); renderLists(); api(`/api/challenge/${c.id}/decline`, { method: 'POST' }).catch(netError); };
    return li;
  });
  list('li-outgoing', null, [...outgoing.values()], (c) => {
    const li = document.createElement('li');
    li.innerHTML = '<div class="line-info"><span></span></div><button class="small-btn">Cancel</button>';
    li.querySelector('span').textContent = `Waiting for ${c.destUser?.name || c.destUser?.id || 'them'} to accept (${c.timeControl?.show || ''})…`;
    li.querySelector('button').onclick = () => { outgoing.delete(c.id); renderLists(); api(`/api/challenge/${c.id}/cancel`, { method: 'POST' }).catch(netError); };
    return li;
  });
}

// The account's event stream: games starting and ending, challenges.
async function startEvents() {
  if (eventCtl || !token || !enabled()) return;
  const ctl = (eventCtl = new AbortController());
  try {
    const res = await api('/api/stream/event', { signal: ctl.signal });
    if (!res.ok) throw new Error('event stream ' + res.status);
    await readStream(res, onEvent);
  } catch (err) { netError(err); }
  if (eventCtl === ctl) {
    eventCtl = null;
    if (!ctl.signal.aborted) setTimeout(startEvents, 3000); // reconnect
  }
}

function onEvent(e) {
  if (e.type === 'gameStart') {
    const g = e.game;
    if (g.compat && g.compat.board === false) return;
    games.set(g.gameId, g);
    if (expecting) {
      expecting = false;
      stopSeek();
      location.hash = '#game/' + g.gameId;
      return;
    }
  } else if (e.type === 'gameFinish') {
    games.delete(e.game.gameId);
  } else if (e.type === 'challenge') {
    const c = e.challenge;
    if (me && c.destUser?.id === me.id) incoming.set(c.id, c);
    else outgoing.set(c.id, c);
  } else if (e.type === 'challengeCanceled') {
    incoming.delete(e.challenge.id); outgoing.delete(e.challenge.id);
  } else if (e.type === 'challengeDeclined') {
    outgoing.delete(e.challenge.id);
    showError(`${e.challenge.destUser?.name || 'They'} declined: ${e.challenge.declineReason || 'no reason given'}.`);
  }
  if (!$('view-lobby').hidden) renderLists();
}

// ---------- seeking a random opponent ----------
const parseTime = (t) => t.split('+').map(Number);
function chipValue(id) { return $(id).querySelector('.on').dataset.t; }
for (const id of ['seek-times', 'ch-times']) {
  $(id).addEventListener('click', (e) => {
    const b = e.target.closest('button'); if (!b) return;
    $(id).querySelectorAll('button').forEach((x) => x.classList.toggle('on', x === b));
  });
}

async function seek() {
  if (seekCtl) return;
  showError('');
  const [time, increment] = parseTime(chipValue('seek-times'));
  const ctl = (seekCtl = new AbortController());
  expecting = true;
  $('seek-btn').hidden = true; $('seek-cancel').hidden = false;
  const started = Date.now();
  const tick = setInterval(() => {
    const s = Math.round((Date.now() - started) / 1000);
    $('seek-status').textContent = `Looking for an opponent… ${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
  }, 500);
  $('seek-status').hidden = false;
  $('seek-status').textContent = 'Looking for an opponent…';
  startEvents(); // must be open to hear about the game
  try {
    const res = await api('/api/board/seek', { method: 'POST', signal: ctl.signal, form: { rated: $('seek-rated').checked, time, increment } });
    if (!res.ok) {
      const body = await res.json().catch(() => ({}));
      showError('Lichess refused the seek: ' + (body.error || res.status));
    } else {
      await readStream(res, () => {}); // stays open until paired
    }
  } catch (err) { netError(err); }
  clearInterval(tick);
  if (seekCtl === ctl) stopSeek();
}
function stopSeek() {
  seekCtl?.abort();
  seekCtl = null;
  $('seek-btn').hidden = false; $('seek-cancel').hidden = true; $('seek-status').hidden = true;
}

async function challenge(e) {
  e.preventDefault();
  showError('');
  const user = $('ch-user').value.trim();
  if (!/^[\w-]{2,30}$/.test(user)) return showError('Enter a valid Lichess username.');
  const [min, inc] = parseTime(chipValue('ch-times'));
  expecting = true;
  startEvents();
  try {
    const res = await api('/api/challenge/' + encodeURIComponent(user), {
      method: 'POST', form: { rated: $('ch-rated').checked, 'clock.limit': min * 60, 'clock.increment': inc },
    });
    const body = await res.json().catch(() => ({}));
    if (!res.ok) return showError('Challenge failed: ' + (body.error || res.status));
    const c = body.challenge || body;
    if (c?.id) outgoing.set(c.id, c);
    $('ch-user').value = '';
    renderLists();
  } catch (err) { netError(err); }
}

// ---------- the game ----------
let game = null; // { id, color, white, black, initialFen, chess, uci[], wtime, btime, status, winner, wdraw, bdraw, at }
let gameCtl = null;
let selected = null;
let animKey = null;
let pendingAnim = null;
let clockTimer = null;

const OVER_TEXT = {
  aborted: 'Game aborted', mate: 'Checkmate', resign: 'Resignation', stalemate: 'Stalemate', timeout: 'Opponent left',
  draw: 'Draw', outoftime: 'Time out', cheat: 'Cheat detected', noStart: 'Game did not start', unknownFinish: 'Game over',
  insufficientMaterialClaim: 'Insufficient material', variantEnd: 'Game over',
};
const isOver = () => game && !['created', 'started'].includes(game.status);

async function openGame(id) {
  stopGame();
  show('view-game');
  game = { id, chess: new Chess(), uci: [], status: 'created' };
  $('chat-log').innerHTML = '';
  $('g-notice').hidden = true;
  renderGame();
  const ctl = (gameCtl = new AbortController());
  clockTimer = setInterval(renderClocks, 100);
  for (;;) {
    try {
      const res = await api('/api/board/game/stream/' + id, { signal: ctl.signal });
      if (!res.ok) { $('g-status').textContent = 'Could not open this game.'; break; }
      await readStream(res, onGameLine);
    } catch (err) { netError(err); }
    if (ctl.signal.aborted || isOver()) break;
    await new Promise((r) => setTimeout(r, 1500)); // stream dropped mid-game: reconnect
    if (ctl.signal.aborted) break;
  }
}
function stopGame() {
  gameCtl?.abort();
  gameCtl = null;
  clearInterval(clockTimer);
  game = null;
}

// Lichess may send castling as king-takes-rook (e1h1); chess.js wants e1g1.
function fixCastle(chess, uci) {
  const from = uci.slice(0, 2), to = uci.slice(2, 4);
  const p = chess.get(from), t = chess.get(to);
  if (p?.type === 'k' && t?.type === 'r' && t.color === p.color) return from + (to[0] === 'h' ? 'g' : 'c') + to[1];
  return uci;
}

function onGameLine(e) {
  if (e.type === 'gameFull') {
    Object.assign(game, {
      white: e.white, black: e.black, rated: e.rated, speed: e.speed, clockInfo: e.clock,
      initialFen: e.initialFen && e.initialFen !== 'startpos' ? e.initialFen : undefined,
    });
    game.color = me && e.black?.id === me.id ? 'b' : 'w';
    applyState(e.state, true);
  } else if (e.type === 'gameState') {
    applyState(e, false);
  } else if (e.type === 'chatLine') {
    if (e.room !== 'player') return;
    addChat(e.username, e.text);
  } else if (e.type === 'opponentGone') {
    const n = $('g-notice');
    n.hidden = !e.gone || isOver();
    n.textContent = e.claimWinInSeconds > 0 ? `Your opponent left. You can claim the win in ${e.claimWinInSeconds}s.` : 'Your opponent left the game.';
    $('g-claim').hidden = !(e.gone && e.claimWinInSeconds === 0) || isOver();
  }
}

function applyState(s, first) {
  const before = game.uci.length;
  const uci = s.moves ? s.moves.split(' ') : [];
  const chess = new Chess(game.initialFen);
  for (const m of uci) {
    const u = fixCastle(chess, m);
    chess.move({ from: u.slice(0, 2), to: u.slice(2, 4), promotion: u[4] });
  }
  game.chess = chess;
  game.uci = uci;
  Object.assign(game, { wtime: s.wtime, btime: s.btime, status: s.status, winner: s.winner, wdraw: s.wdraw, bdraw: s.bdraw, at: performance.now() });
  if (!first && uci.length === before + 1) {
    const last = chess.history({ verbose: true }).at(-1);
    if (last.color !== game.color || !game.optimistic) {
      pendingAnim = { from: last.from, to: last.to, san: last.san, color: last.color };
      sound(/[+#]/.test(last.san) ? 'check' : last.captured ? 'capture' : 'move');
    }
  }
  game.optimistic = false;
  if (!first && isOver()) { sound('end'); games.delete(game.id); }
  renderGame();
}

function squares() {
  const F = 'abcdefgh', out = [];
  const flip = game?.color === 'b';
  for (let r = 0; r < 8; r++) for (let f = 0; f < 8; f++) out.push(flip ? F[7 - f] + (r + 1) : F[f] + (8 - r));
  return out;
}
const myTurn = () => game && game.status === 'started' && game.chess.turn() === game.color && !game.sending;
const canMove = () => game && ['created', 'started'].includes(game.status) && game.chess.turn() === game.color && !game.sending && !!me;

function renderGame() {
  if (!game) return;
  const chess = game.chess;
  const boardEl = $('board');
  const before = snapshotPieces(boardEl);
  const last = chess.history({ verbose: true }).at(-1);
  const targets = new Set(selected ? chess.moves({ square: selected, verbose: true }).map((m) => m.to) : []);
  boardEl.innerHTML = '';
  boardEl.classList.toggle('blindfold', !!window.settings.get('blindfold'));
  squares().forEach((sq, i) => {
    const el = document.createElement('div');
    el.className = 'sq ' + (('abcdefgh'.indexOf(sq[0]) + Number(sq[1])) % 2 === 1 ? 'dark' : 'light');
    el.dataset.sq = sq;
    if (last && (sq === last.from || sq === last.to)) el.classList.add('last');
    if (sq === selected) el.classList.add('sel');
    const p = chess.get(sq);
    if (p) {
      const pc = document.createElement('span');
      pc.className = 'pc';
      pc.style.backgroundImage = `url(${pieceUrl(p.color, p.type)})`;
      el.appendChild(pc);
      if (p.type === 'k' && p.color === chess.turn() && chess.inCheck()) el.classList.add('check');
    }
    if (targets.has(sq)) el.classList.add(p ? 'capture' : 'target');
    if (i % 8 === 0) el.insertAdjacentHTML('beforeend', `<span class="coord rank">${sq[1]}</span>`);
    if (i >= 56) el.insertAdjacentHTML('beforeend', `<span class="coord file">${sq[0]}</span>`);
    boardEl.appendChild(el);
  });
  if (pendingAnim) { animateMove(boardEl, pendingAnim, before); pendingAnim = null; }
  else if (animKey === chess.fen()) continueAnimation(boardEl);
  animKey = chess.fen();

  // Players.
  const mine = game.color || 'w', theirs = mine === 'w' ? 'b' : 'w';
  const pl = (c) => (c === 'w' ? game.white : game.black);
  for (const [elId, c] of [['bottom-player', mine], ['top-player', theirs]]) {
    const p = pl(c), el = $(elId);
    el.querySelector('.name').textContent = p ? (p.title ? p.title + ' ' : '') + (p.name || p.id || 'Anonymous') + (c === mine ? ' (you)' : '') : '';
    el.querySelector('.rating').textContent = p?.rating ? `(${p.rating}${p.provisional ? '?' : ''})` : '';
  }

  // Moves.
  const ol = $('moves');
  ol.innerHTML = '';
  const hist = chess.history();
  for (let i = 0; i < hist.length; i += 2) {
    const li = document.createElement('li');
    li.innerHTML = '<span></span><span></span>';
    li.children[0].textContent = hist[i];
    li.children[1].textContent = hist[i + 1] || '';
    ol.appendChild(li);
  }
  ol.scrollTop = ol.scrollHeight;

  // Status and buttons.
  const over = isOver();
  let text;
  if (!game.white) text = 'Connecting to Lichess…';
  else if (over) {
    const result = game.winner ? (game.winner === (game.color === 'w' ? 'white' : 'black') ? 'You won' : 'You lost') : game.status === 'aborted' ? 'Aborted' : 'Draw';
    text = `${result} · ${OVER_TEXT[game.status] || 'Game over'}`;
  } else text = chess.turn() === game.color ? 'Your move' : "Opponent's move";
  const st = $('g-status');
  st.textContent = text;
  st.classList.toggle('over', over);
  $('g-sub').textContent = game.white ? `Lichess · ${game.rated ? 'Rated' : 'Casual'} ${game.speed || ''}` : '';
  const oppDraw = game.color === 'w' ? game.bdraw : game.wdraw, myDraw = game.color === 'w' ? game.wdraw : game.bdraw;
  const live = game.white && !over;
  $('g-abort').hidden = !live || hist.length >= 2;
  $('g-resign').hidden = !live || hist.length < 2;
  $('g-draw').hidden = !live || hist.length < 2 || oppDraw;
  $('g-draw').disabled = !!myDraw;
  $('g-draw').textContent = myDraw ? 'Draw offered' : 'Offer draw';
  $('g-draw-yes').hidden = $('g-draw-no').hidden = !live || !oppDraw;
  if (over) { $('g-claim').hidden = true; $('g-notice').hidden = true; }
  $('g-after').hidden = !over;
  if (over) {
    const sans = chess.history().join(' ');
    $('g-review').href = '/analysis#' + new URLSearchParams({ moves: sans, ...(game.initialFen ? { fen: game.initialFen } : {}), ...(game.color === 'b' ? { flip: '1' } : {}) });
    $('g-lichess').href = `${LI}/${game.id}${game.color === 'b' ? '/black' : ''}`;
  }
  renderClocks();
}

function fmt(ms) {
  ms = Math.max(0, ms);
  const s = ms / 1000;
  if (s < 10) return s.toFixed(1);
  const m = Math.floor(s / 60), sec = Math.floor(s % 60);
  return m >= 60 ? `${Math.floor(m / 60)}:${String(m % 60).padStart(2, '0')}:${String(sec).padStart(2, '0')}` : `${m}:${String(sec).padStart(2, '0')}`;
}
function renderClocks() {
  if (!game || game.wtime == null) return;
  const running = game.status === 'started' && game.uci.length >= 2 ? game.chess.turn() : null;
  const elapsed = performance.now() - game.at;
  const t = { w: game.wtime - (running === 'w' ? elapsed : 0), b: game.btime - (running === 'b' ? elapsed : 0) };
  const mine = game.color || 'w', theirs = mine === 'w' ? 'b' : 'w';
  for (const [elId, c] of [['bottom-player', mine], ['top-player', theirs]]) {
    const el = $(elId).querySelector('.clock');
    el.textContent = fmt(t[c]);
    el.classList.toggle('running', running === c);
    el.classList.toggle('low', t[c] < 20000);
  }
}

async function sendMove(m, dragged) {
  const uci = m.from + m.to + (m.promotion || '');
  // Show it straight away; the stream confirms it.
  const done = game.chess.move(m);
  game.optimistic = true;
  game.sending = true;
  pendingAnim = dragged ? null : { from: done.from, to: done.to, san: done.san, color: done.color };
  sound(/[+#]/.test(done.san) ? 'check' : done.captured ? 'capture' : 'move');
  renderGame();
  try {
    const res = await api(`/api/board/game/${game.id}/move/${uci}`, { method: 'POST' });
    if (!res.ok) {
      const body = await res.json().catch(() => ({}));
      showGameNotice('Move not accepted: ' + (body.error || res.status));
      game.chess.undo();
    }
  } catch (err) { game.chess.undo(); showGameNotice("Couldn't send the move. Check your connection."); }
  game.sending = false;
  renderGame();
}
function showGameNotice(t) { $('g-notice').textContent = t; $('g-notice').hidden = false; }

// Board input: click or drag.
const boardEl = $('board');
function squareAt(x, y) {
  const r = boardEl.getBoundingClientRect();
  const col = Math.floor(((x - r.left) / r.width) * 8), row = Math.floor(((y - r.top) / r.height) * 8);
  if (col < 0 || col > 7 || row < 0 || row > 7) return null;
  return squares()[row * 8 + col];
}
const movable = (sq) => { const p = game.chess.get(sq); return p && p.color === game.color; };
function attempt(from, to, dragged) {
  const legal = game.chess.moves({ square: from, verbose: true }).filter((m) => m.to === to);
  if (!legal.length) { selected = movable(to) ? to : null; return renderGame(); }
  selected = null;
  const m = legal.find((x) => x.promotion === 'q') || legal[0]; // auto-queen
  sendMove({ from: m.from, to: m.to, promotion: m.promotion }, dragged);
}
let drag = null;
boardEl.addEventListener('contextmenu', (e) => e.preventDefault());
boardEl.addEventListener('pointerdown', (e) => {
  if (e.button !== 0 || !canMove()) return;
  const sq = squareAt(e.clientX, e.clientY);
  if (!sq) return;
  if (selected && sq !== selected && !movable(sq)) return attempt(selected, sq);
  if (!movable(sq)) { selected = null; return renderGame(); }
  e.preventDefault();
  const was = selected === sq;
  selected = sq;
  renderGame();
  const pieceEl = boardEl.querySelector(`[data-sq="${sq}"] .pc`);
  const ghost = pieceEl.cloneNode(true);
  ghost.classList.add('ghost');
  const size = pieceEl.getBoundingClientRect().width;
  ghost.style.width = ghost.style.height = size + 'px';
  ghost.style.left = e.clientX + 'px'; ghost.style.top = e.clientY + 'px';
  document.body.appendChild(ghost);
  pieceEl.classList.add('lifted');
  drag = { from: sq, ghost, moved: false, was, x: e.clientX, y: e.clientY };
  boardEl.setPointerCapture(e.pointerId);
});
boardEl.addEventListener('pointermove', (e) => {
  if (!drag) return;
  if (Math.hypot(e.clientX - drag.x, e.clientY - drag.y) > 4) drag.moved = true;
  drag.ghost.style.left = e.clientX + 'px'; drag.ghost.style.top = e.clientY + 'px';
});
boardEl.addEventListener('pointerup', (e) => {
  if (!drag) return;
  const { from, ghost, moved, was } = drag;
  drag = null;
  ghost.remove();
  const to = squareAt(e.clientX, e.clientY);
  if (moved && to && to !== from) return attempt(from, to, true);
  if (!moved && was) selected = null;
  renderGame();
});

// Game buttons.
const post = (path) => api(`/api/board/game/${game.id}/${path}`, { method: 'POST' }).catch(netError);
$('g-abort').onclick = () => post('abort');
$('g-resign').onclick = () => { if (confirm('Resign this game?')) post('resign'); };
$('g-draw').onclick = () => post('draw/yes');
$('g-draw-yes').onclick = () => post('draw/yes');
$('g-draw-no').onclick = () => post('draw/no');
$('g-claim').onclick = () => post('claim-victory');

// Chat.
function addChat(name, text) {
  const li = document.createElement('li');
  li.innerHTML = '<strong></strong> <span></span>';
  li.querySelector('strong').textContent = name + ':';
  li.querySelector('span').textContent = text;
  if (me && name.toLowerCase() === me.id) li.classList.add('mine');
  $('chat-log').appendChild(li);
  $('chat-log').scrollTop = 1e9;
}
$('chat-form').addEventListener('submit', (e) => {
  e.preventDefault();
  const text = $('chat-input').value.trim();
  if (!text || !game) return;
  $('chat-input').value = '';
  api(`/api/board/game/${game.id}/chat`, { method: 'POST', form: { room: 'player', text } }).catch(netError);
});

// ---------- wiring ----------
$('connect-btn').onclick = connect;
$('disconnect-btn').onclick = disconnect;
$('seek-btn').onclick = seek;
$('seek-cancel').onclick = () => { expecting = false; stopSeek(); };
$('challenge-form').addEventListener('submit', challenge);
$('open-settings').onclick = () => window.openSettings?.();

function stopAll() {
  eventCtl?.abort(); eventCtl = null;
  stopSeek();
  stopGame();
  games.clear(); incoming.clear(); outgoing.clear();
}

async function route() {
  if (!(await siteAllows())) {
    stopAll();
    show('view-off');
    $('off-text').textContent = 'Playing on Lichess is turned off on this site.';
    $('open-settings').hidden = true;
    return;
  }
  if (!enabled()) {
    stopAll();
    show('view-off');
    $('off-text').textContent = 'Playing on Lichess is turned off. Turn on "Play on Lichess" in Settings to use it. Leave it off if Lichess isn\'t allowed where you are.';
    $('open-settings').hidden = false;
    return;
  }
  const [view, id] = location.hash.slice(1).split('/');
  if (view === 'game' && id && token) {
    if (!me) await renderLobby();
    if (game?.id !== id) openGame(id);
    return;
  }
  stopGame();
  if (!token) await syncToken(); // e.g. just turned on in Settings
  renderLobby();
}

window.addEventListener('hashchange', route);
document.addEventListener('settings-change', (e) => {
  if (e.detail.key === 'lichess') route();
  else if (game) renderGame();
});
(async () => {
  if (enabled() && (await siteAllows())) { await finishConnect(); await syncToken(); }
  route();
})();
