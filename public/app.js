// Game page client. The server is the source of truth; this file draws the
// board, handles clicks/drags, and sends move requests.
import { Chess } from '/vendor/chess.js';
import { animateMove, snapshotPieces, continueAnimation } from '/anim.js';
import { setupGifs } from '/game/gifs.js';
import { setupChat } from '/game/chat.js';
import { setupClaim } from '/game/claim.js';
import { setupCaptured } from '/game/captured.js';
import {
  buildPositions, analysePositions, classifyMoves, summary, winPct, formatEval, LABELS,
} from '/review.js';

const gameId = location.pathname.split('/').pop();
const tokenKey = 'chess-token-' + gameId;

// The creator arrives with their seat token in the URL hash. Save it and strip
// it so they can't accidentally share their seat by copying the address bar.
let token = null;
const hashToken = new URLSearchParams(location.hash.slice(1)).get('t');
if (hashToken) {
  token = hashToken;
  try { localStorage.setItem(tokenKey, token); } catch {}
  history.replaceState(null, '', location.pathname);
} else {
  try { token = localStorage.getItem(tokenKey); } catch {}
}

// Piece images come from the chosen set (see Settings; licences in README).
const pieceUrl = (color, type) => window.settings.pieceUrl(color, type);
// Preload so pieces never flash in late.
const preloadPieces = () => { for (const c of 'wb') for (const t of 'kqrbnp') new Image().src = pieceUrl(c, t); };
preloadPieces();
document.addEventListener('settings-change', (e) => {
  if (e.detail.key === 'pieces') preloadPieces();
  if (['pieces', 'blindfold'].includes(e.detail.key)) render();
});
const NAME = { w: 'White', b: 'Black' };

// Variant positions can hide pieces (even kings), which chess.js won't load,
// so variants use this read-only view and get legal moves from the server.
class BoardView {
  constructor(fen, check = false) {
    this.cells = {};
    const [placement, turn] = fen.split(' ');
    placement.split('/').forEach((row, r) => {
      let f = 0;
      for (const ch of row) {
        if (/\d/.test(ch)) { f += Number(ch); continue; }
        this.cells['abcdefgh'[f] + (8 - r)] = { type: ch.toLowerCase(), color: ch === ch.toUpperCase() ? 'w' : 'b' };
        f++;
      }
    });
    this._turn = turn;
    this._check = check;
  }
  get(sq) { return this.cells[sq]; }
  turn() { return this._turn; }
  inCheck() { return this._check; }
  board() {
    const rows = [];
    for (let r = 8; r >= 1; r--) rows.push([...'abcdefgh'].map((f) => (this.cells[f + r] ? { ...this.cells[f + r], square: f + r } : null)));
    return rows;
  }
}
const isVariant = () => !!state && !!state.variant && state.variant !== 'standard';
// Variants with a secret king pick (Hologram's visible king is a decoy).
const hkVariant = () => !!state?.variant && (state.variant.startsWith('hiddenking') || state.variant === 'hologram');
// A move with a second step: Grapple/Lash throws, Dynamo carries, Abrams charges.
// { from, at, kind, options: [squares], plain: bool, lands } while choosing.
let throwPick = null;
const CHOICE_TEXT = {
  throw: (c) => `Throw: click a highlighted square to throw the piece there${c.plain ? `, or click ${c.at} again for a normal move` : ''}.`,
  carry: (c) => `Dynamo: click one of your highlighted pieces to bring it along (it makes the same jump)${c.plain ? `, or click ${c.at} again to jump alone` : ''}.`,
  lash: (c) => c.grab
    ? `Lash: click where to throw the piece from ${c.grab} (anywhere on the bishop's diagonals)${c.plain ? `, or click ${c.at} again to just capture` : ''}.`
    : `Lash: click an enemy piece next to ${c.at} to grab and throw it, or click ${c.at} again to just capture.`,
  charge: (c) => `Abrams charge: click the highlighted square to shove the piece there (nothing is captured)${c.plain ? `, or click ${c.at} again to capture it` : ''}.`,
};
const makeBoard = (fen, check) => (isVariant() ? new BoardView(fen, check) : new Chess(fen));
// Legal destination squares for a piece on the live board.
const legalTargets = (sq) => (state?.dests ? state.dests[sq] || [] : chess.moves({ square: sq, verbose: true }).map((m) => m.to));
const $ = (id) => document.getElementById(id);

const boardEl = $('board');
const promoEl = $('promo');

let myColor = null; // 'w' | 'b' | null (spectator)
let coachOf = null; // set when watching as someone's coach
const coachToken = new URLSearchParams(location.search).get('coach');
let state = null;
let chess = new Chess();
let flipped = false;
let selected = null; // square like 'e2'
let receivedAt = 0;
let rematchDismissed = false;

// Move review: positions[i] is the board after i moves. viewPly null = live.
let positions = buildPositions([]);
let positionsKey = '';
let viewPly = null;
// Stockfish review: { evals, grades, done } once started.
let review = null;
let engine = null;
const REVIEW_DEPTH = 16;

// ---------- networking ----------
const socket = io();
window.initChallenges(socket);
// Nickname from the lobby; people arriving straight from a link get a random one.
function myName() {
  let n = null;
  try { n = localStorage.getItem('chess-name'); } catch {}
  if (!n) {
    const pick = (a) => a[Math.floor(Math.random() * a.length)];
    n = pick(['Swift', 'Clever', 'Bold', 'Quiet', 'Lucky', 'Brave', 'Sly', 'Calm'])
      + pick(['Knight', 'Bishop', 'Rook', 'Pawn', 'Queen', 'King']) + Math.floor(Math.random() * 90 + 10);
    try { localStorage.setItem('chess-name', n); } catch {}
  }
  return n;
}
socket.on('connect', () => socket.emit('join', { gameId, token, name: myName(), coachToken }));
let joinNotice = null;
socket.on('joined', ({ color, token: t, notice, coachOf: co }) => {
  myColor = color;
  coachOf = co || null;
  if (coachOf) setTimeout(shareShapes, 0);
  joinNotice = notice || null;
  if (t) { token = t; try { localStorage.setItem(tokenKey, t); } catch {} }
  render();
});
socket.on('recolor', (c) => { myColor = c; flipped = false; });
socket.on('coach-recolor', (c) => { coachOf = c; flipped = false; });
socket.on('shapes', ({ shapes: incoming }) => {
  coachShapes = incoming.map((x) => ({ ...x, mine: false }));
  renderShapes();
});
socket.on('coach:link', ({ token: ct }) => {
  $('coach-card').hidden = false;
  $('coach-link').value = location.origin + location.pathname + '?coach=' + encodeURIComponent(ct);
});
// Share drawings only when there's a coach on this side.
function shareShapes() {
  const coached = myColor && state?.players?.[myColor]?.coached;
  if (coachOf || coached) socket.emit('shapes', shapes);
}
socket.on('state', (s) => {
  const prevMoves = state ? state.moves.length : 0;
  state = s;
  receivedAt = performance.now();
  chess = makeBoard(s.fen, s.inCheck);
  if (s.status !== 'over') rematchDismissed = false;
  if (s.moves.length !== prevMoves) { selected = null; throwPick = null; }
  if (s.variant?.startsWith('hiddenqueen') && s.status === 'playing' && prevRevealed) {
    for (const c of ['w', 'b']) {
      if (s.hq?.revealed?.[c] && !prevRevealed[c]) {
        const who = c === myColor ? 'Your' : `${s.players[c]?.name || NAME[c]}'s`;
        window.showToast?.(`♛ ${who} hidden queen has been revealed!`, 5000);
        window.playSound('notify');
      }
    }
  }
  prevRevealed = s.hq?.revealed ? { ...s.hq.revealed } : null;
  const wasCoached = prevCoached;
  prevCoached = !!(myColor && s.players?.[myColor]?.coached);
  if (prevCoached && !wasCoached) setTimeout(shareShapes, 0);
  if (!prevCoached && !coachOf) coachShapes = [];
  if (prevStatus === 'waiting' && (s.status === 'playing' || s.status === 'setup') && myColor) window.playSound('notify');
  const wasOver = prevStatus === 'over';
  prevStatus = s.status;
  syncPositions();
  if (s.status !== 'playing') premove = null;
  if (s.status !== 'playing' || s.turn !== myColor) dropPiece = null;
  if (s.status === 'over' && !wasOver && prevMoves > 0) window.playSound('end');
  if (s.status === 'over' && !review) loadCachedReview();
  render();
  tryPremove();
  if (s.status === 'over' && !wasOver && prevMoves >= 0) maybeVictoryGif();
});
let prevStatus = null;
let prevCoached = false;
let prevRevealed = null;

let startFen = null; // variants send their own start position
function syncPositions() {
  const key = state.moves.join(' ');
  const start = state.positions ? state.positions[0].fen : null;
  if (key === positionsKey && start === startFen && !state.positions) return;
  // A new game (rematch) or a correction from the server: drop history view and review.
  const sameGame = start === startFen && key.startsWith(positionsKey);
  if (!sameGame) { viewPly = null; stopReview(); review = null; }
  const grew = sameGame && state.moves.length > positions.length - 1;
  positionsKey = key;
  startFen = start;
  positions = state.positions
    ? state.positions.map((p, i) => ({
        fen: p.fen,
        fog: p.fog,
        pockets: p.pockets,
        tower: p.tower,
        move: i === 0 ? null : { from: p.from, to: p.to, san: p.san, color: p.color, uci: p.uci },
      }))
    : buildPositions(state.moves);
  if (grew && viewPly === null) {
    const san = state.moves.at(-1);
    window.playSound(/[+#]/.test(san) ? 'check' : san.includes('x') ? 'capture' : 'move');
  }
  if (viewPly !== null && viewPly >= positions.length - 1) viewPly = null;
}
socket.on('error-msg', (msg) => {
  // e.g. the game has expired: show a clear message with a way back.
  $('status').textContent = msg;
  boardEl.innerHTML = '';
  const back = document.createElement('a');
  back.className = 'btn primary small-btn';
  back.href = '/';
  back.textContent = 'Back to the lobby';
  $('status').append(document.createElement('br'), back);
  document.querySelectorAll('.side .btns button').forEach((b) => { b.hidden = true; });
});
socket.on('disconnect', () => {
  if (state) $('status').textContent = 'Connection lost. Reconnecting…';
});

// ---------- board drawing ----------
const orientation = () => {
  const base = myColor || coachOf || 'w';
  return flipped ? (base === 'w' ? 'b' : 'w') : base;
};

function squaresInOrder() {
  const files = 'abcdefgh', out = [];
  for (let r = 0; r < 8; r++) for (let f = 0; f < 8; f++) {
    out.push(orientation() === 'w' ? files[f] + (8 - r) : files[7 - f] + (r + 1));
  }
  return out;
}

function canMove() {
  return state && state.status === 'playing' && myColor && state.turn === myColor;
}

const shownPly = () => (viewPly === null ? positions.length - 1 : viewPly);

function render() {
  if (!state) return;
  const live = viewPly === null;
  const shown = live ? chess : makeBoard(positions[viewPly].fen, false);
  const fog = new Set((live ? state.fog : positions[viewPly].fog) || []);
  const isHK = hkVariant();
  // Setup: pick your hidden queen (a pawn) or hidden king (any piece).
  const hqPick = state.status === 'setup' && myColor && !(isHK ? state.hk?.mine : state.hq?.mine);
  // Hidden King (Swap): choosing which piece becomes your king.
  const swapPick = live && swapMode && state.hk?.canSwap;
  const lastMove = live ? state.lastMove : positions[viewPly].move;
  const towerSq = live ? state.tower : positions[viewPly]?.tower;
  const targets = new Set(live && throwPick ? throwPick.options : live && dropPiece ? (state.drops?.[dropPiece] || []) : !live || !selected ? []
    : myTurn() ? legalTargets(selected)
    : premoveDests(selected));
  const kingInCheck = shown.inCheck()
    ? shown.board().flat().find((p) => p && p.type === 'k' && p.color === shown.turn())?.square
    : null;
  boardEl.classList.toggle('history', !live);
  boardEl.classList.toggle('blindfold', !!window.settings.get('blindfold'));

  const squares = squaresInOrder();
  const piecesBefore = snapshotPieces(boardEl);
  boardEl.innerHTML = '';
  squares.forEach((sq, i) => {
    const el = document.createElement('div');
    const dark = ('abcdefgh'.indexOf(sq[0]) + Number(sq[1])) % 2 === 1; // a1 is dark, h1 light: queens start on their own colour
    el.className = 'sq ' + (dark ? 'dark' : 'light');
    el.dataset.sq = sq;
    if (lastMove && (sq === lastMove.from || sq === lastMove.to)) el.classList.add('last');
    if (live && sq === selected) el.classList.add('sel');
    if (live && premove && (sq === premove.from || sq === premove.to)) el.classList.add('premove');
    if (sq === kingInCheck) el.classList.add('check');
    if (fog.has(sq)) el.classList.add('fog');
    if (state.hq?.mine === sq) el.classList.add('hq-mine');
    // Hidden King: your own king is marked; both are shown when the game ends.
    if (live && (state.hk?.mine === sq || (state.hk?.royal && Object.values(state.hk.royal).includes(sq)))) el.classList.add('hk-mine');

    const piece = shown.get(sq);
    if (piece) {
      const p = document.createElement('span');
      p.className = 'pc';
      p.style.backgroundImage = `url(${pieceUrl(piece.color, piece.type)})`;
      el.appendChild(p);
    }
    if (sq === towerSq) {
      // The neutral watchtower (Invisible King + Watchtower).
      const t = document.createElement('span');
      t.className = 'pc tower';
      t.style.backgroundImage = 'url(/img/watchtower.svg)';
      t.title = 'Watchtower: either player can move it like a bishop';
      el.appendChild(t);
    }
    if (live && throwPick && sq === throwPick.at) el.classList.add('throw-at');
    if (live && throwPick?.grab === sq) el.classList.add('grabbed');
    if (live && throwPick?.kind === 'carry' && Object.values(throwPick.lands || {}).includes(sq)) el.classList.add('carry-land');
    if (targets.has(sq)) el.classList.add(piece ? 'capture' : 'target');
    // Mirage / Teleport: squares only reachable by teleporting look different.
    if (live && selected && !throwPick && targets.has(sq) && state.teleports?.includes(sq) && chess.get(selected)?.type === 'k') el.classList.add('teleport');
    if (hqPick && piece?.color === myColor && (isHK ? !(state.variant === 'hologram' && piece.type === 'k') : piece.type === 'p')) el.classList.add('hq-pick');
    if (swapPick && piece?.color === myColor && sq !== state.hk.mine) el.classList.add('hq-pick');

    // Coordinates on the edge squares.
    if (i % 8 === 0) el.insertAdjacentHTML('beforeend', `<span class="coord rank">${sq[1]}</span>`);
    if (i >= 56) el.insertAdjacentHTML('beforeend', `<span class="coord file">${sq[0]}</span>`);
    boardEl.appendChild(el);
  });

  renderCaptured(shown);

  // Slide the piece when the shown position is exactly one move on from the
  // last one drawn (a new move, or stepping forward through the game).
  const ply = shownPly();
  const gameKey = `${state.id}|${positions[0]?.fen}`;
  if (!skipAnimation && gameKey === animGameKey && ply === animPly + 1) {
    animateMove(boardEl, positions[ply]?.move || lastMove, piecesBefore);
  } else if (gameKey === animGameKey && ply === animPly) {
    continueAnimation(boardEl); // redrawn mid-slide (e.g. server confirmed the move)
  }
  skipAnimation = false;
  animGameKey = gameKey;
  animPly = ply;

  renderPanel();
  renderClocks();
  renderReview();
  renderShapes();
}
let animGameKey = null, animPly = -1;
let skipAnimation = false; // a piece you dragged is already where it belongs

function renderPanel() {
  const bottom = orientation(), top = bottom === 'w' ? 'b' : 'w';
  for (const [id, c] of [['top-player', top], ['bottom-player', bottom]]) {
    const el = $(id), p = state.players[c];
    const you = c === myColor ? ' (you)' : '';
    el.querySelector('.name').textContent = (p ? p.name : 'Waiting for opponent…') + you;
    el.querySelector('.rating').textContent = p?.rating ? fmtRating(p.rating) : '';
    const d = state.ratingDiff?.[c];
    const diffEl = el.querySelector('.diff');
    diffEl.textContent = d === undefined || d === null ? '' : (d > 0 ? '+' : '') + d;
    diffEl.className = 'diff ' + (d > 0 ? 'up' : d < 0 ? 'down' : '');
    el.querySelector('.color').textContent = NAME[c];
    el.querySelector('.dot').className = 'dot ' + (p ? (p.connected ? 'on' : 'off') : 'none');
    el.querySelector('.dot').title = p ? (p.connected ? 'Online' : 'Disconnected') : 'Not joined yet';
    el.classList.toggle('to-move', state.status === 'playing' && state.turn === c);
    el.querySelector('.clock').hidden = !state.clocks;
  }

  renderPockets();

  // Invite box while waiting.
  const waiting = state.status === 'waiting';
  $('invite').hidden = !(waiting && myColor);
  $('link').value = location.origin + location.pathname;

  // Status line.
  let text;
  if (state.status === 'waiting') {
    text = !myColor ? 'Waiting for players…'
      : state.isPublic ? 'Waiting for an opponent. Your game is listed in the lobby.'
      : 'Waiting for your opponent to join…';
  } else if (state.status === 'setup' && state.variant === 'deadlock') {
    const KN = { mirage: 'Mirage', holiday: 'Holiday' };
    text = !myColor ? 'Players are choosing their kings…'
      : state.kings?.[myColor] ? `Your king is ${KN[state.kings[myColor]]}. Waiting for your opponent to choose…`
      : 'Choose your king below: Mirage or Holiday.';
  } else if (state.status === 'setup' && state.variant === 'hologram') {
    text = !myColor ? 'Players are choosing their real kings…'
      : state.hk?.mine ? `Your real king is the piece on ${state.hk.mine}. Waiting for your opponent to choose…`
      : 'Choose your real king: click any of your pieces except the king. The king on the board is a hologram. If it\'s captured, your real king is revealed and becomes a king. Capturing a real king wins.';
  } else if (state.status === 'setup' && state.variant?.startsWith('hiddenking')) {
    text = !myColor ? 'Players are choosing their hidden kings…'
      : state.hk?.mine ? `Your hidden king is the piece on ${state.hk.mine}. Waiting for your opponent to choose…`
      : 'Choose your hidden king: click any of your pieces. There are no kings on the board; if your opponent captures this piece, you lose. They can\'t see which one it is.'
        + (state.variant === 'hiddenking_swap' ? ' Once per game you can swap: another piece becomes a visible king that moves like a king.' : '');
  } else if (state.status === 'setup') {
    text = !myColor ? 'Players are choosing their hidden queens…'
      : state.hq?.mine ? `Your hidden queen is the ${state.hq.mine} pawn. Waiting for your opponent to choose…`
      : 'Choose your hidden queen: click one of your pawns. You keep your normal queen too. The hidden one moves like a pawn or a queen, and your opponent sees a pawn until it moves like a queen.';
  } else if (state.status === 'over') {
    const winner = state.result === '1-0' ? 'w' : state.result === '0-1' ? 'b' : null;
    const who = !winner ? 'Draw' : myColor ? (winner === myColor ? 'You won' : 'You lost') : state.players[winner].name + ' wins';
    text = `${who} by ${state.reason} (${state.result})`;
  } else {
    text = myColor ? (state.turn === myColor ? 'Your move' : "Opponent's move") : state.players[state.turn].name + ' to move';
    if (state.inCheck) text += ' — check!';
    const opp = myColor && state.players[myColor === 'w' ? 'b' : 'w'];
    if (opp && !opp.connected) text += ' · Opponent disconnected';
    if (coachOf) text = `Coaching ${state.players[coachOf]?.name} · ` + (state.turn === coachOf ? 'their move' : "opponent's move");
    else if (!myColor) text = 'Spectating · ' + text;
    // Looking back through the moves: show that instead of whose turn it is
    // (the "back to the game" button below the moves still says that).
    if (viewPly !== null) text = viewPly === 0 ? 'Viewing the starting position' : `Viewing move ${viewPly} of ${positions.length - 1}`;
  }
  $('status').textContent = text;
  $('status').classList.toggle('over', state.status === 'over');
  const CAT = { bullet: 'Bullet', blitz: 'Blitz', rapid: 'Rapid', classical: 'Classical', casual: 'Casual' };
  const tc = state.time ? `${state.time.initial / 60000}+${state.time.increment / 1000}` : 'No clock';
  const sub = document.createElement('span');
  sub.className = 'status-sub';
  const speed = state.speed || state.category;
  sub.textContent = `${state.rated ? 'Rated' : 'Casual'} ${speed === 'casual' || !CAT[speed] ? '' : CAT[speed] + ' '}· ${tc}`
    + (isVariant() ? ` · ${state.variantName}` : '')
    + (state.archived ? ' · Saved game' : '');
  $('status').append(sub);
  if (hkVariant() && state.status === 'playing' && state.hk?.mine && !state.hk.revealed?.[myColor]) {
    const hint = document.createElement('span');
    hint.className = 'status-sub';
    const p = chess.get(state.hk.mine);
    const NAMES = { p: 'pawn', n: 'knight', b: 'bishop', r: 'rook', q: 'queen', k: 'king' };
    hint.textContent = swapMode && state.hk.canSwap
      ? '♚ Swap: click the piece that should become your king (it will move like a king and everyone will see it). Click Swap again to cancel.'
      : `♚ Your hidden king is the ${p ? NAMES[p.type] : 'piece'} on ${state.hk.mine}. If it's captured, you lose.`
        + (state.hk.swapped?.[myColor] ? ' (You have used your swap.)' : '');
    $('status').append(hint);
  }
  $('dl-pick').hidden = !(state.variant === 'deadlock' && state.status === 'setup' && myColor && !state.kings?.[myColor]);
  if (state.kings?.w && state.kings?.b && state.status !== 'setup') {
    const KN = { mirage: 'Mirage', holiday: 'Holiday' };
    const k = document.createElement('span');
    k.className = 'status-sub';
    k.textContent = `Kings: White ${KN[state.kings.w]} · Black ${KN[state.kings.b]}`;
    $('status').append(k);
  }
  if (state.status === 'playing' && (state.note || throwPick)) {
    const hint = document.createElement('span');
    hint.className = 'status-sub';
    hint.textContent = throwPick ? CHOICE_TEXT[throwPick.kind](throwPick) + ' Click anywhere else to cancel.' : state.note;
    $('status').append(hint);
  }
  if (state.variant?.startsWith('hiddenqueen') && state.status === 'playing' && state.hq?.mine && !state.hq.revealed?.[myColor]) {
    const hint = document.createElement('span');
    hint.className = 'status-sub';
    hint.textContent = `♛ Your hidden queen is the pawn on ${state.hq.mine}. It moves like a queen; your opponent sees a pawn.`;
    $('status').append(hint);
  }

  // Notices: why you're spectating, or why a rated game didn't count.
  const oppColor = myColor === 'w' ? 'b' : 'w';
  renderClaim(state.status === 'playing' && myColor && state.players[oppColor]?.claimable);
  renderChat();
  const coachNotice = myColor && state.players[oppColor]?.coached ? `${state.players[oppColor].name} has a coach watching.` : null;
  const notice = state.notRated || (joinNotice && joinNotice.startsWith('That coach') ? joinNotice : null)
    || (!myColor && !coachOf && state.status === 'waiting' ? joinNotice : null) || coachNotice;
  $('notice').hidden = !notice;
  $('notice').textContent = notice || '';
  if (notice && joinNotice === notice && notice.startsWith('This is a rated game')) {
    const a = document.createElement('a');
    a.href = '/login?next=' + encodeURIComponent(location.pathname);
    a.className = 'btn primary small-btn';
    a.textContent = 'Log in';
    $('notice').append(' ', a);
  }

  // Draw / rematch offer from the opponent.
  const opp = myColor === 'w' ? 'b' : 'w';
  const offerEl = $('offer');
  if (myColor && state.status === 'playing' && state.undo?.offer === opp) {
    offerEl.hidden = false; offerEl.dataset.kind = 'undo';
    $('offer-text').textContent = state.undo.plies === 2
      ? 'Your opponent asks to undo. Their last move and yours will be taken back.'
      : 'Your opponent asks to take back their last move.';
  } else if (myColor && state.status === 'playing' && state.drawOffer === opp) {
    offerEl.hidden = false; offerEl.dataset.kind = 'draw';
    $('offer-text').textContent = 'Your opponent offers a draw.';
  } else if (myColor && state.status === 'over' && state.rematchOffer === opp && !rematchDismissed) {
    offerEl.hidden = false; offerEl.dataset.kind = 'rematch';
    $('offer-text').textContent = 'Your opponent wants a rematch.';
  } else {
    offerEl.hidden = true;
  }

  // Buttons.
  const playing = state.status === 'playing' && !!myColor;
  $('draw').hidden = $('resign').hidden = $('undo').hidden = !playing;
  if (state.undo?.offer === myColor) {
    $('undo').textContent = 'Cancel undo request';
    $('undo').disabled = false;
  } else {
    $('undo').textContent = 'Undo';
    $('undo').disabled = !state.undo?.can?.[myColor];
  }
  const dl = myColor && state.drawLimits?.[myColor];
  if (state.drawOffer === myColor) {
    $('draw').textContent = 'Cancel draw offer';
    $('draw').disabled = false;
    $('draw').title = '';
  } else {
    $('draw').textContent = dl && dl.waitMoves > 0 ? `Offer draw (in ${dl.waitMoves})` : 'Offer draw';
    $('draw').disabled = state.drawOffer === opp || !dl || dl.left <= 0 || dl.waitMoves > 0;
    $('draw').title = !dl ? '' : dl.left <= 0 ? 'No draw offers left this game'
      : dl.waitMoves > 0 ? `Your last offer was declined. You can offer again in ${dl.waitMoves} move${dl.waitMoves === 1 ? '' : 's'}.`
      : `${dl.left} draw offer${dl.left === 1 ? '' : 's'} left this game`;
  }
  $('rematch').hidden = !(state.status === 'over' && myColor);
  $('gif-btn').hidden = !(myColor && !state.archived && state.status !== 'waiting');
  $('swap-btn').hidden = !state.hk?.canSwap;
  $('swap-btn').textContent = swapMode ? 'Cancel swap' : '♚ Swap king (once)';
  if (!state.hk?.canSwap) swapMode = false;
  $('coach-btn').hidden = !(myColor && !state.rated && !state.archived && state.status !== 'over') || !$('coach-card').hidden;
  if (state.players[myColor]?.coached) $('coach-btn').textContent = 'Coach connected ✓';
  $('rematch').disabled = state.rematchOffer === myColor;
  $('rematch').textContent = state.rematchOffer === myColor ? 'Rematch requested…' : 'Rematch';

  renderMoveList();
}

function renderMoveList() {
  const moves = $('moves');
  const current = shownPly();
  const grades = review?.grades || [];
  moves.innerHTML = '';
  for (let i = 0; i < state.moves.length; i += 2) {
    const li = document.createElement('li');
    for (const ply of [i + 1, i + 2]) {
      const san = state.moves[ply - 1];
      if (!san) { li.appendChild(document.createElement('span')); continue; }
      const b = document.createElement('button');
      b.className = 'mv';
      b.dataset.ply = ply;
      const g = grades[ply];
      b.textContent = san + (g ? LABELS[g.label].symbol : '');
      if (g && g.label !== 'good') b.classList.add(g.label);
      if (ply === current && (viewPly !== null || review)) b.classList.add('current');
      li.appendChild(b);
    }
    moves.appendChild(li);
  }
  moves.parentElement.hidden = state.moves.length === 0;

  const cur = moves.querySelector('.current');
  if (cur) cur.scrollIntoView({ block: 'nearest' });
  else if (viewPly === null) moves.scrollTop = moves.scrollHeight;

  const total = positions.length - 1;
  $('nav-pos').textContent = viewPly === null ? (total ? `Move ${total}` : '') : `${viewPly} / ${total}`;
  $('nav-first').disabled = $('nav-prev').disabled = current === 0;
  $('nav-next').disabled = $('nav-last').disabled = viewPly === null;
  $('nav-live').hidden = !(viewPly !== null && state.status === 'playing');
  $('nav-live').classList.toggle('urgent', state.status === 'playing' && myColor === state.turn);
  // While looking back through the moves, say whose turn it is in the live game.
  $('nav-live').textContent = !myColor ? 'Back to the live game ▸'
    : state.turn === myColor ? 'Your move — back to the game ▸'
    : "Opponent's move — back to the game ▸";
}

function fmt(ms) {
  ms = Math.max(0, ms);
  const s = Math.floor(ms / 1000), m = Math.floor(s / 60), sec = s % 60;
  if (ms < 10000) return `${m}:${String(sec).padStart(2, '0')}.${Math.floor((ms % 1000) / 100)}`;
  return `${m}:${String(sec).padStart(2, '0')}`;
}

function renderClocks() {
  if (!state || !state.clocks) return;
  const bottom = orientation(), top = bottom === 'w' ? 'b' : 'w';
  const elapsed = performance.now() - receivedAt;
  for (const [id, c] of [['top-player', top], ['bottom-player', bottom]]) {
    const running = state.clockRunning === c;
    const ms = state.clocks[c] - (running ? elapsed : 0);
    const el = $(id).querySelector('.clock');
    el.textContent = fmt(ms);
    el.classList.toggle('running', running);
    el.classList.toggle('low', ms < 20000);
    // Low-time warning: once per game, when your own clock passes 10 seconds.
    const gameKey = `${state.id}|${positions[0]?.fen}`;
    if (c === myColor && running && ms < 10000 && ms > 0 && (state.time?.initial || 0) > 30000 && lowTimeWarned !== gameKey) {
      lowTimeWarned = gameKey;
      window.playSound('lowtime');
    }
  }
}
let lowTimeWarned = null;
setInterval(renderClocks, 100);

// ---------- input: click-to-move, drag-and-drop, premoves, drawings ----------
function squareAt(x, y) {
  const r = boardEl.getBoundingClientRect();
  const col = Math.floor(((x - r.left) / r.width) * 8);
  const row = Math.floor(((y - r.top) / r.height) * 8);
  if (col < 0 || col > 7 || row < 0 || row > 7) return null;
  return squaresInOrder()[row * 8 + col];
}

const ownPiece = (sq) => {
  // Either player may move the watchtower on their turn.
  if (sq && sq === state?.tower && viewPly === null && myTurn()) return true;
  const p = chess.get(sq); return p && p.color === myColor;
};
const myTurn = () => state && state.turn === myColor;
const canInteract = () => state && state.status === 'playing' && myColor && viewPly === null && promoEl.hidden;
const premovesOn = () => !!window.settings.get('premoves') && !isVariant();

// Where a piece could go on an open board. Premoves use this, because the
// position will have changed by the time the premove is played.
function premoveDests(sq) {
  const p = chess.get(sq);
  if (!p) return [];
  const F = 'abcdefgh', f = F.indexOf(sq[0]), r = Number(sq[1]) - 1, out = [];
  const add = (df, dr) => {
    const nf = f + df, nr = r + dr;
    if (nf >= 0 && nf < 8 && nr >= 0 && nr < 8) out.push(F[nf] + (nr + 1));
  };
  const slide = (dirs) => dirs.forEach(([df, dr]) => { for (let k = 1; k < 8; k++) add(df * k, dr * k); });
  const ORTH = [[1, 0], [-1, 0], [0, 1], [0, -1]], DIAG = [[1, 1], [1, -1], [-1, 1], [-1, -1]];
  if (p.type === 'n') [[1, 2], [2, 1], [-1, 2], [-2, 1], [1, -2], [2, -1], [-1, -2], [-2, -1]].forEach(([a, b]) => add(a, b));
  if (p.type === 'b' || p.type === 'q') slide(DIAG);
  if (p.type === 'r' || p.type === 'q') slide(ORTH);
  if (p.type === 'k') {
    [...ORTH, ...DIAG].forEach(([a, b]) => add(a, b));
    if (f === 4 && r === (p.color === 'w' ? 0 : 7)) { add(2, 0); add(-2, 0); }
  }
  if (p.type === 'p') {
    const d = p.color === 'w' ? 1 : -1;
    add(0, d); add(-1, d); add(1, d);
    if (r === (p.color === 'w' ? 1 : 6)) add(0, 2 * d);
  }
  return out.filter((t) => !ownPiece(t));
}

let premove = null; // { from, to }
let dropPiece = null; // Crazyhouse: pocket piece chosen to drop ('p', 'n', ...)
let swapMode = false; // Hidden King (Swap): picking the piece that becomes the king
function setPremove(from, to) {
  if (!premoveDests(from).includes(to)) {
    selected = ownPiece(to) ? to : null;
    return render();
  }
  premove = { from, to };
  selected = null;
  render();
}
// Called whenever a new position arrives: play the queued premove if it's legal now.
function tryPremove() {
  if (!premove || !canInteract() || !myTurn()) return;
  const pm = premove;
  premove = null;
  const legal = chess.moves({ square: pm.from, verbose: true }).find((m) => m.to === pm.to);
  if (legal) sendMove(pm.from, pm.to, legal.promotion ? 'q' : undefined);
  else render();
}

// ---------- drawings: right-click a square for a circle, right-drag for an arrow ----------
// Shift = red, Alt/Ctrl = blue, Shift+Alt = yellow, otherwise green. Left-click clears.
let shapes = []; // { from, to?, brush }
let coachShapes = []; // drawings shared by a coach / coached player
let drawStart = null;
const brushFor = (e) => (e.shiftKey && (e.altKey || e.ctrlKey) ? 'yellow' : e.shiftKey ? 'red' : e.altKey || e.ctrlKey ? 'blue' : 'green');
function toggleShape(from, to, brush) {
  const same = (s) => s.from === from && (s.to || null) === (to || null);
  const existing = shapes.find(same);
  shapes = shapes.filter((s) => !same(s));
  if (!existing || existing.brush !== brush) shapes.push({ from, to: to || undefined, brush });
  shapesChanged();
}
function shapesChanged() {
  renderShapes();
  onShapesChanged?.(shapes);
}
let onShapesChanged = () => shareShapes();

function sqCenter(sq) {
  const f = 'abcdefgh'.indexOf(sq[0]), r = Number(sq[1]) - 1;
  return orientation() === 'w' ? [f + 0.5, 7 - r + 0.5] : [7 - f + 0.5, r + 0.5];
}
function arrowSvg(from, to, cls, width = 0.17) {
  const [x1, y1] = sqCenter(from), [x2, y2] = sqCenter(to);
  const len = Math.hypot(x2 - x1, y2 - y1), ux = (x2 - x1) / len, uy = (y2 - y1) / len;
  const head = 0.42, ex = x2 - ux * head, ey = y2 - uy * head, px = -uy, py = ux;
  return `<g class="${cls}"><line x1="${x1}" y1="${y1}" x2="${ex}" y2="${ey}" stroke-width="${width}" stroke-linecap="round"/>
    <polygon points="${x2},${y2} ${ex + px * 0.26},${ey + py * 0.26} ${ex - px * 0.26},${ey - py * 0.26}"/></g>`;
}
function circleSvg(sq, cls) {
  const [x, y] = sqCenter(sq);
  return `<circle class="${cls}" cx="${x}" cy="${y}" r="0.45" fill="none" stroke-width="0.07"/>`;
}
function renderShapes() {
  const svg = $('shapes');
  if (!svg) return;
  svg.innerHTML = [...shapes.map((s) => ({ ...s, mine: true })), ...coachShapes].map((s) => {
    const cls = `shape ${s.brush}${s.mine ? '' : ' shared'}`;
    return s.to ? arrowSvg(s.from, s.to, cls) : circleSvg(s.from, cls);
  }).join('');
}

boardEl.addEventListener('contextmenu', (e) => e.preventDefault());

let drag = null; // { from, ghost, moved, wasSelected }

boardEl.addEventListener('pointerdown', (e) => {
  if (e.button === 2) {
    drawStart = { sq: squareAt(e.clientX, e.clientY), brush: brushFor(e) };
    if (premove || selected) { premove = null; selected = null; render(); } // right-click cancels a premove
    return;
  }
  if (e.button !== 0) return;
  if (shapes.length) { shapes = []; shapesChanged(); }
  // Looking at an old position: touching the board jumps back to the game.
  if (viewPly !== null && state?.status === 'playing') { goTo(null); return; }
  // Hidden King setup: click any of your pieces.
  if (state?.status === 'setup' && myColor && hkVariant() && !state.hk?.mine) {
    const sq = squareAt(e.clientX, e.clientY);
    const p = sq && chess.get(sq);
    if (p && p.color === myColor && !(state.variant === 'hologram' && p.type === 'k')) socket.emit('hk:pick', sq);
    return;
  }
  // Hidden Queen setup: click one of your pawns.
  if (state?.status === 'setup' && myColor && !state.hq?.mine) {
    const sq = squareAt(e.clientX, e.clientY);
    const p = sq && chess.get(sq);
    if (p && p.type === 'p' && p.color === myColor) socket.emit('hq:pick', sq);
    return;
  }
  // Hidden King (Swap): choosing the piece that becomes your king.
  if (swapMode && state?.hk?.canSwap && viewPly === null) {
    const sq = squareAt(e.clientX, e.clientY);
    const p = sq && chess.get(sq);
    if (p && p.color === myColor && sq !== state.hk.mine) {
      const NAMES = { p: 'pawn', n: 'knight', b: 'bishop', r: 'rook', q: 'queen' };
      if (confirm(`Make your ${NAMES[p.type] || 'piece'} on ${sq} your king? It will move only like a king, everyone will see it, and this uses your move. You can only swap once.`)) {
        socket.emit('move', { swap: sq });
      }
      swapMode = false;
      render();
    }
    return;
  }
  // Grapple: choosing where to throw (or clicking the piece again to capture).
  if (throwPick) {
    const sq = squareAt(e.clientX, e.clientY);
    const t = throwPick;
    throwPick = null;
    if (sq && t.kind === 'lash' && !t.grab && t.options.includes(sq)) {
      // Lash, step 2: now choose where to throw the grabbed piece.
      throwPick = { ...t, grab: sq, options: t.throws[sq] };
      render();
      return;
    }
    if (sq && t.options.includes(sq)) {
      if (t.kind === 'lash') { socket.emit('move', { from: t.from, to: t.at, grab: t.grab, throwTo: sq }); selected = null; render(); return; }
      const extra = t.kind === 'throw' ? { throwTo: sq } : t.kind === 'carry' ? { carry: sq } : { charge: true };
      socket.emit('move', { from: t.from, to: t.at, ...extra });
    } else if (sq === t.at && t.plain) socket.emit('move', { from: t.from, to: t.at });
    selected = null;
    render();
    return;
  }
  if (!canInteract()) return;
  const sq = squareAt(e.clientX, e.clientY);
  if (!sq) return;
  if (dropPiece) {
    const piece = dropPiece;
    dropPiece = null;
    if (myTurn() && state.drops?.[piece]?.includes(sq)) {
      socket.emit('move', { drop: piece, to: sq });
      selected = null;
    }
    render();
    return;
  }
  const mine = myTurn();
  if (!mine && !premovesOn()) return;

  if (selected && sq !== selected && !ownPiece(sq)) {
    if (mine) tryMove(selected, sq); else setPremove(selected, sq);
    return;
  }
  if (!ownPiece(sq)) { selected = null; premove = null; render(); return; }

  e.preventDefault();
  const wasSelected = selected === sq;
  selected = sq;
  if (!mine) premove = null;
  render();

  const pieceEl = boardEl.querySelector(`[data-sq="${sq}"] .pc`);
  const ghost = pieceEl.cloneNode(true);
  ghost.classList.add('ghost');
  const size = pieceEl.getBoundingClientRect().width;
  ghost.style.width = ghost.style.height = size + 'px';
  document.body.appendChild(ghost);
  pieceEl.classList.add('lifted');
  drag = { from: sq, ghost, moved: false, wasSelected, x: e.clientX, y: e.clientY };
  moveGhost(e);
  boardEl.setPointerCapture(e.pointerId);
});

function moveGhost(e) {
  drag.ghost.style.left = e.clientX + 'px';
  drag.ghost.style.top = e.clientY + 'px';
}

boardEl.addEventListener('pointermove', (e) => {
  if (!drag) return;
  if (Math.hypot(e.clientX - drag.x, e.clientY - drag.y) > 4) drag.moved = true;
  moveGhost(e);
});

function endDrag(e) {
  if (!drag) return;
  const { from, ghost, moved, wasSelected } = drag;
  drag = null;
  ghost.remove();
  const to = e && squareAt(e.clientX, e.clientY);
  if (moved && to && to !== from) { skipAnimation = myTurn(); return myTurn() ? tryMove(from, to) : setPremove(from, to); }
  if (!moved && wasSelected) selected = null; // clicking a selected piece deselects it
  render();
}
boardEl.addEventListener('pointerup', (e) => {
  if (e.button === 2) {
    const to = squareAt(e.clientX, e.clientY);
    if (drawStart?.sq && to) toggleShape(drawStart.sq, to === drawStart.sq ? null : to, drawStart.brush);
    drawStart = null;
    return;
  }
  endDrag(e);
});
boardEl.addEventListener('pointercancel', () => endDrag(null));

function tryMove(from, to) {
  if (isVariant()) {
    if (!legalTargets(from).includes(to)) { selected = ownPiece(to) ? to : null; return render(); }
    const ch = state.choices?.[`${from}>${to}`];
    // Abrams: a push with no alternative happens straight away.
    if (ch && ch.kind === 'charge' && !ch.plain && ch.to.length === 1) {
      socket.emit('move', { from, to, charge: true });
      selected = null;
      return render();
    }
    if (ch) { throwPick = { from, at: to, kind: ch.kind, options: ch.to, plain: ch.plain, lands: ch.lands, throws: ch.throws }; selected = null; return render(); }
    const p = chess.get(from);
    const isHiddenQueen = from === state.hq?.mine; // already a queen: no promotion
    if (!isHiddenQueen && p?.type === 'p' && to[1] === (p.color === 'w' ? '8' : '1')) return askPromotion(from, to);
    return sendMove(from, to);
  }
  const legal = chess.moves({ square: from, verbose: true }).filter((m) => m.to === to);
  if (!legal.length) {
    selected = ownPiece(to) ? to : null;
    return render();
  }
  if (legal.some((m) => m.promotion)) return askPromotion(from, to);
  sendMove(from, to);
}

function sendMove(from, to, promotion) {
  // Show the move straight away; the server's reply confirms or corrects it.
  // (Variants wait for the server, which knows what's hidden.)
  if (!isVariant()) try {
    const m = chess.move({ from, to, promotion });
    state = { ...state, moves: [...state.moves, m.san], lastMove: { from, to }, turn: chess.turn(), inCheck: chess.inCheck() };
    syncPositions();
  } catch {}
  selected = null;
  render();
  socket.emit('move', { from, to, promotion });
}

function askPromotion(from, to) {
  promoEl.innerHTML = '';
  for (const t of ['q', 'r', 'b', 'n']) {
    const b = document.createElement('button');
    b.className = 'promo-pc';
    b.style.backgroundImage = `url(${pieceUrl(myColor, t)}), radial-gradient(circle, #fff 0%, #b0b0b0 100%)`;
    b.setAttribute('aria-label', { q: 'Queen', r: 'Rook', b: 'Bishop', n: 'Knight' }[t]);
    b.onclick = () => { promoEl.hidden = true; sendMove(from, to, t); };
    promoEl.appendChild(b);
  }
  const cancel = document.createElement('button');
  cancel.className = 'cancel';
  cancel.textContent = '✕';
  cancel.onclick = () => { promoEl.hidden = true; selected = null; render(); };
  promoEl.appendChild(cancel);
  promoEl.hidden = false;
}

// ---------- buttons ----------
$('flip').onclick = () => { flipped = !flipped; render(); };
$('resign').onclick = () => { if (confirm('Resign this game?')) socket.emit('resign'); };
$('draw').onclick = () => socket.emit('draw', state.drawOffer === myColor ? 'cancel' : 'offer');
$('dl-pick').addEventListener('click', (e) => {
  const b = e.target.closest('button[data-k]');
  if (b) socket.emit('dl:king', b.dataset.k);
});
$('undo').onclick = () => socket.emit('undo', state.undo?.offer === myColor ? 'cancel' : 'request');
socket.on('undo-result', ({ by, accepted, plies }) => {
  if (accepted) {
    premove = null; selected = null; dropPiece = null;
    window.showToast?.(plies === 2 ? 'The last two moves were taken back.' : 'The last move was taken back.', 3000);
  } else if (by === myColor) {
    window.showToast?.('Your opponent declined the undo.', 3000);
  }
  if (accepted || by === myColor) window.playSound('notify');
});
$('rematch').onclick = () => socket.emit('rematch');
$('offer-yes').onclick = () => {
  const kind = $('offer').dataset.kind;
  if (kind === 'undo') socket.emit('undo', 'accept');
  else if (kind === 'draw') socket.emit('draw', 'accept');
  else socket.emit('rematch');
};
$('offer-no').onclick = () => {
  if ($('offer').dataset.kind === 'undo') socket.emit('undo', 'decline');
  else if ($('offer').dataset.kind === 'draw') socket.emit('draw', 'decline');
  else { rematchDismissed = true; render(); }
};
$('copy').onclick = async () => {
  try { await navigator.clipboard.writeText($('link').value); }
  catch { $('link').select(); document.execCommand('copy'); }
  $('copy').textContent = 'Copied!';
  setTimeout(() => ($('copy').textContent = 'Copy'), 1500);
};

// ---------- move navigation ----------
function goTo(ply) {
  const last = positions.length - 1;
  if (ply !== null) ply = Math.max(0, Math.min(last, ply));
  // Reaching the latest position means "live" again.
  viewPly = ply === null || ply >= last ? null : ply;
  selected = null;
  render();
}
$('nav-first').onclick = () => goTo(0);
$('nav-prev').onclick = () => goTo(shownPly() - 1);
$('nav-next').onclick = () => goTo(shownPly() + 1);
$('nav-last').onclick = () => goTo(null);
$('nav-live').onclick = () => goTo(null);
$('moves').addEventListener('click', (e) => {
  const b = e.target.closest('.mv');
  if (b) goTo(Number(b.dataset.ply));
});
document.addEventListener('keydown', (e) => {
  if (!state || e.target.closest('input, textarea') || e.metaKey || e.ctrlKey || e.altKey) return;
  const keys = {
    ArrowLeft: () => goTo(shownPly() - 1),
    ArrowRight: () => goTo(shownPly() + 1),
    ArrowUp: () => goTo(0),
    Home: () => goTo(0),
    ArrowDown: () => goTo(null),
    End: () => goTo(null),
  };
  if (keys[e.key]) { e.preventDefault(); keys[e.key](); }
});

// ---------- Stockfish game review ----------
// Only offered once the game is over, so nobody can use the engine mid-game.
const reviewKey = () => `chess-review-${gameId}-${positionsKey}`;

function loadCachedReview() {
  try {
    const evals = JSON.parse(sessionStorage.getItem(reviewKey()) || 'null');
    if (evals && evals.length === positions.length) {
      review = { evals, grades: classifyMoves(positions, evals), done: true };
    }
  } catch {}
}

function stopReview() {
  if (engine) { engine.terminate(); engine = null; }
}

async function startReview() {
  if (review || state.status !== 'over') return;
  const key = positionsKey;
  review = { evals: [], grades: [null], done: false, progress: 0 };
  render();
  try {
    const { Engine } = await import('/engine.js');
    engine = new Engine();
    await engine.ready;
    const evals = await analysePositions(positions, engine, {
      depth: REVIEW_DEPTH,
      onProgress: (n, total, evs) => {
        if (positionsKey !== key) throw new Error('stale');
        review.evals = evs.slice();
        review.grades = classifyMoves(positions, review.evals);
        review.progress = n / total;
        render();
      },
    });
    review.done = true;
    try { sessionStorage.setItem(reviewKey(), JSON.stringify(evals)); } catch {}
  } catch (err) {
    if (positionsKey === key) review = { error: 'Could not run Stockfish in this browser: ' + err.message };
  } finally {
    stopReview();
    render();
  }
}
$('review-start').onclick = startReview;

function renderReview() {
  const over = state.status === 'over' && state.moves.length > 0 && state.reviewable !== false;
  $('review').hidden = !over;
  const ply = shownPly();
  const ev = review?.evals?.[ply];
  renderEvalBar(over ? ev : null);
  renderArrow(over && review ? ev : null);
  if (!over) return;

  $('review-start').hidden = !!review;
  $('open-analysis').href = '/analysis#moves=' + encodeURIComponent(state.moves.join(' '))
    + (isVariant() ? '&fen=' + encodeURIComponent(positions[0].fen) : '')
    + (orientation() === 'b' ? '&flip=1' : '');
  const running = review && !review.done && !review.error;
  $('review-progress').hidden = !running;
  if (running) {
    $('review-progress').querySelector('.bar').style.width = Math.round(review.progress * 100) + '%';
    $('review-progress').querySelector('span').textContent =
      `Stockfish is analysing… ${Math.round(review.progress * 100)}%`;
  }

  // Summary table.
  const table = $('review-summary');
  table.hidden = !review?.done;
  if (review?.done) {
    const sum = summary(positions, review.grades);
    const tbody = table.querySelector('tbody');
    tbody.innerHTML = '';
    for (const c of ['w', 'b']) {
      const tr = document.createElement('tr');
      tr.innerHTML = `<th><span class="swatch ${c}"></span><span class="nm"></span></th>
        <td class="acc">${sum[c].accuracy ?? '–'}${sum[c].accuracy !== null ? '%' : ''}</td>
        <td class="${sum[c].brilliant ? 'bril' : ''}">${sum[c].brilliant}</td><td>${sum[c].inaccuracy}</td><td>${sum[c].mistake}</td><td>${sum[c].blunder}</td>`;
      tr.querySelector('.nm').textContent = state.players[c]?.name || NAME[c];
      tbody.appendChild(tr);
    }
  }

  // Graph.
  $('graph').hidden = !review?.evals?.length;
  if (review?.evals?.length) renderGraph();

  // Comment on the move that led to the shown position.
  const comment = $('comment');
  const g = review?.grades?.[ply];
  if (review?.error) {
    comment.hidden = false; comment.className = 'comment error'; comment.textContent = review.error;
  } else if (g && ply > 0) {
    const mv = positions[ply].move;
    const num = Math.ceil(ply / 2) + (mv.color === 'w' ? '.' : '…');
    comment.hidden = false;
    comment.className = 'comment ' + g.label;
    comment.textContent = '';
    const strong = document.createElement('strong');
    strong.textContent = `${num} ${mv.san}${LABELS[g.label].symbol}`;
    comment.append(strong, ` ${LABELS[g.label].name}. `);
    if (g.bestSan) comment.append(`Best was ${g.bestSan}. `);
    comment.append(`Eval ${formatEval(ev)}`);
  } else if (review?.done && ply === 0) {
    comment.hidden = false; comment.className = 'comment';
    comment.textContent = 'Use the step buttons or the arrow keys to move through the game. Click the graph to jump.';
  } else {
    comment.hidden = true;
  }
}

function renderEvalBar(ev) {
  const bar = $('evalbar');
  bar.hidden = !review;
  if (!review) return;
  const white = ev ? winPct(ev.score) : 50;
  const fill = bar.querySelector('.evalfill');
  // Fill shows White's share; it grows from White's side of the board.
  fill.style.height = white + '%';
  bar.classList.toggle('flipped', orientation() === 'b');
  const text = bar.querySelector('.evaltext');
  text.textContent = ev ? formatEval(ev).replace(/^\+/, '') : '';
  text.classList.toggle('on-white', white >= 50);
}

function renderArrow(ev) {
  const svg = $('arrows');
  svg.innerHTML = '';
  if (!ev?.best) return;
  const files = 'abcdefgh';
  const xy = (sq) => {
    const f = files.indexOf(sq[0]), r = Number(sq[1]) - 1;
    return orientation() === 'w' ? [f + 0.5, 7 - r + 0.5] : [7 - f + 0.5, r + 0.5];
  };
  const [x1, y1] = xy(ev.best.slice(0, 2)), [x2, y2] = xy(ev.best.slice(2, 4));
  const len = Math.hypot(x2 - x1, y2 - y1), ux = (x2 - x1) / len, uy = (y2 - y1) / len;
  const head = 0.42, ex = x2 - ux * head, ey = y2 - uy * head; // shaft stops where the head starts
  const px = -uy, py = ux; // perpendicular
  svg.innerHTML = `
    <line x1="${x1}" y1="${y1}" x2="${ex}" y2="${ey}" class="arrow-shaft"/>
    <polygon class="arrow-head" points="${x2},${y2} ${ex + px * 0.26},${ey + py * 0.26} ${ex - px * 0.26},${ey - py * 0.26}"/>
    <title>Stockfish's best move</title>`;
}

// Evaluation graph: White's winning chances over the game. Area below the line
// is White's share, above is Black's. Hover for details, click to jump.
function renderGraph() {
  const el = $('graph');
  const W = el.clientWidth || 280, H = 90;
  const n = positions.length - 1 || 1;
  const x = (i) => (i / n) * W;
  const y = (ev) => H - (winPct(ev.score) / 100) * H;
  const pts = review.evals.map((ev, i) => [x(i), y(ev)]);
  const line = pts.map(([a, b]) => `${a.toFixed(1)},${b.toFixed(1)}`).join(' ');
  const area = `0,${H} ${line} ${pts.at(-1)[0].toFixed(1)},${H}`;
  const marks = review.grades.map((g, i) => {
    if (!g || !['brilliant', 'mistake', 'blunder', 'inaccuracy'].includes(g.label)) return '';
    return `<circle class="gm ${g.label}" cx="${x(i)}" cy="${y(review.evals[i])}" r="4"/>`;
  }).join('');
  const cur = shownPly();
  el.innerHTML = `
    <svg width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" role="img" aria-label="Evaluation graph">
      <rect class="g-black" width="${W}" height="${H}"/>
      <polygon class="g-white" points="${area}"/>
      <line class="g-mid" x1="0" x2="${W}" y1="${H / 2}" y2="${H / 2}"/>
      <polyline class="g-line" points="${line}"/>
      ${marks}
      <line class="g-cur" x1="${x(cur)}" x2="${x(cur)}" y1="0" y2="${H}"/>
      <line class="g-hover" x1="0" x2="0" y1="0" y2="${H}" visibility="hidden"/>
    </svg>
    <div class="g-tip" hidden></div>`;

  const svg = el.querySelector('svg'), tip = el.querySelector('.g-tip'), hl = el.querySelector('.g-hover');
  const plyAt = (e) => {
    const r = svg.getBoundingClientRect();
    return Math.max(0, Math.min(review.evals.length - 1, Math.round(((e.clientX - r.left) / r.width) * n)));
  };
  svg.onpointermove = (e) => {
    const i = plyAt(e);
    hl.setAttribute('x1', x(i)); hl.setAttribute('x2', x(i)); hl.setAttribute('visibility', 'visible');
    const mv = positions[i].move;
    const g = review.grades[i];
    tip.hidden = false;
    tip.textContent = (mv ? `${Math.ceil(i / 2)}${mv.color === 'w' ? '.' : '…'} ${mv.san}${g ? LABELS[g.label].symbol : ''}  ` : 'Start  ')
      + formatEval(review.evals[i]);
    tip.style.left = Math.min(Math.max(x(i), 40), W - 40) + 'px';
  };
  svg.onpointerleave = () => { tip.hidden = true; hl.setAttribute('visibility', 'hidden'); };
  svg.onclick = (e) => goTo(plyAt(e));
}
window.addEventListener('resize', () => { if (review?.evals?.length && !$('graph').hidden) renderGraph(); });

$('coach-btn').onclick = () => socket.emit('coach:invite');
$('coach-copy').onclick = async () => {
  try { await navigator.clipboard.writeText($('coach-link').value); } catch { $('coach-link').select(); document.execCommand('copy'); }
  $('coach-copy').textContent = 'Copied!';
  setTimeout(() => ($('coach-copy').textContent = 'Copy'), 1500);
};

socket.on('variant-notice', (text) => window.showToast?.(text, 8000));

// ---------- Crazyhouse pockets ----------
function renderPockets() {
  const bottom = orientation(), top = bottom === 'w' ? 'b' : 'w';
  const pockets = viewPly === null ? state.pockets : positions[viewPly]?.pockets;
  for (const [id, c] of [['top-pocket', top], ['bottom-pocket', bottom]]) {
    const el = $(id);
    el.hidden = state.variant !== 'crazyhouse';
    if (el.hidden) continue;
    el.innerHTML = '';
    const mine = c === myColor;
    for (const r of ['p', 'n', 'b', 'r', 'q']) {
      const n = pockets?.[c]?.[r] || 0;
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'pocket-pc' + (n ? '' : ' none') + (mine && dropPiece === r ? ' on' : '');
      b.style.backgroundImage = `url(${pieceUrl(c, r)})`;
      b.title = n ? `${n} in pocket` : 'None in pocket';
      b.disabled = !mine || !n || !canInteract() || !myTurn() || !state.drops?.[r]?.length;
      if (n > 1) b.dataset.count = n;
      b.onclick = () => { dropPiece = dropPiece === r ? null : r; selected = null; render(); };
      el.appendChild(b);
    }
  }
}

$('swap-btn').onclick = () => { swapMode = !swapMode; selected = null; render(); };

// ---------- feature modules (public/game/) ----------
// They read the live game state through these getters.
const ctx = {
  get state() { return state; },
  get myColor() { return myColor; },
  get positionsKey() { return positionsKey; },
  socket,
  orientation,
  pieceUrl,
};
const { maybeVictoryGif } = setupGifs(ctx);
const { renderChat } = setupChat(ctx);
const { renderClaim } = setupClaim(ctx);
const { renderCaptured } = setupCaptured(ctx);
