// Chess variants. Standard and Hidden Queen use chess.js for the rules;
// Fog of War has its own move generator because it has no check: you can
// move into danger, and the game ends when a king is captured.

const { Chess } = require('chess.js');
const { RulesBoard } = require('./rules.js');

const VARIANTS = {
  standard: 'Standard',
  hiddenqueen: 'Hidden Queen',
  hiddenqueen_nocheck: 'Hidden Queen (No Check)',
  crazyhouse: 'Crazyhouse',
  hiddenking: 'Hidden King',
  hiddenking_swap: 'Hidden King (Swap)',
  fog: 'Fog of War',
  hologram: 'Hologram',
  invisibleking: 'Invisible King',
  invisibleking_tower: 'Invisible King (Watchtower)',
  doorman: 'Doorman',
  teleport: 'Teleport',
  grapple: 'Grapple',
  grapple_3: 'Grapple (3-move cooldown)',
  grapple_5: 'Grapple (5-move cooldown)',
  deadlock: 'Deadlock',
};

// Variants played on the configurable rules engine (rules.js).
const RULES = {
  hologram: { royalKings: false }, // the king on the board is a hologram; see Hidden King below
  invisibleking: { invisible: true, royalKings: true },
  invisibleking_tower: { invisible: true, royalKings: true, tower: true },
  doorman: { wrap: true, check: true },
  teleport: { teleport: true, royalKings: true },
  grapple: { check: true, throwCooldown: 0 },
  grapple_3: { check: true, throwCooldown: 3 },
  grapple_5: { check: true, throwCooldown: 5 },
  deadlock: { deadlock: true, check: true },
};
// Variants where players make a choice before the first move.
const needsSetup = (v) => isHiddenQueen(v) || isHiddenKing(v) || v === 'deadlock';
const KING_TYPES = { mirage: 'Mirage', holiday: 'Holiday' };
const isInvisible = (v) => v === 'invisibleking' || v === 'invisibleking_tower';

const FILES = 'abcdefgh';
const START = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';
const idx = (sq) => (Number(sq[1]) - 1) * 8 + FILES.indexOf(sq[0]);
const sqName = (i) => FILES[i % 8] + (Math.floor(i / 8) + 1);

// ---------- FEN placement helpers ----------
function expand(fen) {
  const rows = fen.split(' ')[0].split('/'); // rank 8 first
  const cells = new Array(64).fill(null);
  rows.forEach((row, r) => {
    let f = 0;
    for (const ch of row) {
      if (/\d/.test(ch)) f += Number(ch);
      else { cells[(7 - r) * 8 + f] = ch; f++; }
    }
  });
  return cells;
}
function compress(cells) {
  const rows = [];
  for (let r = 7; r >= 0; r--) {
    let row = '', empty = 0;
    for (let f = 0; f < 8; f++) {
      const c = cells[r * 8 + f];
      if (!c) empty++;
      else { if (empty) row += empty; empty = 0; row += c; }
    }
    if (empty) row += empty;
    rows.push(row);
  }
  return rows.join('/');
}
const withPlacement = (fen, cells) => [compress(cells), ...fen.split(' ').slice(1)].join(' ');

// ---------- Fog of War board ----------
class FogBoard {
  constructor(fen = START) {
    this.cells = expand(fen); // 'P','n', ... or null
    this._turn = 'w';
    this.castling = fen.split(' ')[2] === '-' ? '' : fen.split(' ')[2];
    this.ep = null;
    this.half = 0;
    this.full = 1;
    this._history = [];
    this.kingCaptured = null; // colour of the side whose king was taken
  }
  turn() { return this._turn; }
  history() { return this._history.slice(); }
  inCheck() { return false; }
  // chess.js-style helpers used to set up Hidden Queen.
  get(sq) { return this.pieceAt(idx(sq)) || undefined; }
  remove(sq) { this.cells[idx(sq)] = null; }
  put(p, sq) { this.cells[idx(sq)] = p.color === 'w' ? p.type.toUpperCase() : p.type; }
  fen() {
    return `${compress(this.cells)} ${this._turn} ${this.castling || '-'} ${this.ep || '-'} ${this.half} ${this.full}`;
  }
  pieceAt(i) {
    const c = this.cells[i];
    return c ? { type: c.toLowerCase(), color: c === c.toUpperCase() ? 'w' : 'b' } : null;
  }
  board() {
    const rows = [];
    for (let r = 7; r >= 0; r--) {
      const row = [];
      for (let f = 0; f < 8; f++) {
        const p = this.pieceAt(r * 8 + f);
        row.push(p ? { ...p, square: sqName(r * 8 + f) } : null);
      }
      rows.push(row);
    }
    return rows;
  }

  // Every move that obeys how pieces move; check doesn't exist here.
  pseudoMoves(color) {
    const out = [];
    const enemy = (i) => { const p = this.pieceAt(i); return p && p.color !== color; };
    const empty = (i) => !this.cells[i];
    const onBoard = (f, r) => f >= 0 && f < 8 && r >= 0 && r < 8;
    for (let i = 0; i < 64; i++) {
      const p = this.pieceAt(i);
      if (!p || p.color !== color) continue;
      const f = i % 8, r = Math.floor(i / 8);
      const add = (t, extra = {}) => out.push({ from: sqName(i), to: sqName(t), piece: p.type, color, captured: this.pieceAt(t)?.type, ...extra });
      if (p.type === 'p') {
        const d = color === 'w' ? 1 : -1, last = color === 'w' ? 7 : 0;
        const promo = (t) => (Math.floor(t / 8) === last ? { promotion: true } : {});
        if (onBoard(f, r + d) && empty(i + 8 * d)) {
          add(i + 8 * d, promo(i + 8 * d));
          if (r === (color === 'w' ? 1 : 6) && empty(i + 16 * d)) add(i + 16 * d, { double: true });
        }
        for (const df of [-1, 1]) {
          if (!onBoard(f + df, r + d)) continue;
          const t = i + 8 * d + df;
          if (enemy(t)) add(t, promo(t));
          else if (this.ep && sqName(t) === this.ep) out.push({ from: sqName(i), to: sqName(t), piece: 'p', color, captured: 'p', ep: true });
        }
      } else {
        const steps = {
          n: [[1, 2], [2, 1], [-1, 2], [-2, 1], [1, -2], [2, -1], [-1, -2], [-2, -1]],
          k: [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [1, -1], [-1, 1], [-1, -1]],
        }[p.type];
        const rays = {
          b: [[1, 1], [1, -1], [-1, 1], [-1, -1]],
          r: [[1, 0], [-1, 0], [0, 1], [0, -1]],
          q: [[1, 1], [1, -1], [-1, 1], [-1, -1], [1, 0], [-1, 0], [0, 1], [0, -1]],
        }[p.type];
        if (steps) {
          for (const [df, dr] of steps) {
            if (!onBoard(f + df, r + dr)) continue;
            const t = (r + dr) * 8 + f + df;
            if (empty(t) || enemy(t)) add(t);
          }
        }
        if (rays) {
          for (const [df, dr] of rays) {
            for (let k = 1; k < 8; k++) {
              if (!onBoard(f + df * k, r + dr * k)) break;
              const t = (r + dr * k) * 8 + f + df * k;
              if (empty(t)) add(t);
              else { if (enemy(t)) add(t); break; }
            }
          }
        }
        if (p.type === 'k') {
          const home = color === 'w' ? 0 : 56;
          const [K, Q] = color === 'w' ? ['K', 'Q'] : ['k', 'q'];
          const rook = color === 'w' ? 'R' : 'r';
          if (i === home + 4) {
            if (this.castling.includes(K) && this.cells[home + 7] === rook && empty(home + 5) && empty(home + 6)) add(home + 6, { castle: 'K' });
            if (this.castling.includes(Q) && this.cells[home] === rook && empty(home + 1) && empty(home + 2) && empty(home + 3)) add(home + 2, { castle: 'Q' });
          }
        }
      }
    }
    return out;
  }

  // Hidden King (Swap): turn one of your pieces into a king, as your move.
  swapToKing(sq) {
    const color = this._turn;
    const i = idx(sq);
    const p = this.pieceAt(i);
    if (!p || p.color !== color) throw new Error('Illegal swap');
    this.cells[i] = color === 'w' ? 'K' : 'k';
    const san = `${p.type === 'p' ? '' : p.type.toUpperCase()}${sq}=K`;
    this.ep = null;
    this.half++;
    if (color === 'b') this.full++;
    this._turn = color === 'w' ? 'b' : 'w';
    this._history.push(san);
    return { from: sq, to: sq, san, color, piece: 'k', swap: true };
  }

  move({ from, to, promotion }) {
    const color = this._turn;
    const m = this.pseudoMoves(color).find((x) => x.from === from && x.to === to);
    if (!m) throw new Error('Illegal move');
    const fi = idx(from), ti = idx(to);
    const piece = this.cells[fi];
    let san;
    if (m.castle) san = m.castle === 'K' ? 'O-O' : 'O-O-O';
    else {
      const letter = m.piece === 'p' ? (m.captured ? from[0] : '') : m.piece.toUpperCase();
      san = letter + (m.captured ? 'x' : '') + to;
    }
    // Move the piece.
    this.cells[ti] = piece;
    this.cells[fi] = null;
    if (m.ep) this.cells[ti + (color === 'w' ? -8 : 8)] = null;
    if (m.castle) {
      const home = color === 'w' ? 0 : 56;
      const [rf, rt] = m.castle === 'K' ? [home + 7, home + 5] : [home, home + 3];
      this.cells[rt] = this.cells[rf];
      this.cells[rf] = null;
    }
    if (m.promotion) {
      const p = ['q', 'r', 'b', 'n'].includes(promotion) ? promotion : 'q';
      this.cells[ti] = color === 'w' ? p.toUpperCase() : p;
      san += '=' + p.toUpperCase();
      m.promotion = p;
    } else {
      delete m.promotion;
    }
    // Castling rights.
    const strip = (chars) => { for (const ch of chars) this.castling = this.castling.replace(ch, ''); };
    if (m.piece === 'k') strip(color === 'w' ? 'KQ' : 'kq');
    for (const [sq, ch] of [[0, 'Q'], [7, 'K'], [56, 'q'], [63, 'k']]) if (fi === sq || ti === sq) strip(ch);
    this.ep = m.double ? sqName((fi + ti) / 2) : null;
    this.half = m.piece === 'p' || m.captured ? 0 : this.half + 1;
    if (color === 'b') this.full++;
    this._turn = color === 'w' ? 'b' : 'w';
    if (m.captured === 'k') { this.kingCaptured = color === 'w' ? 'b' : 'w'; san += '#'; }
    this._history.push(san);
    return { ...m, san };
  }

  // Squares this side can see: its own pieces, everywhere they can move,
  // and the square straight in front of each pawn.
  visible(color) {
    const vis = new Set();
    for (let i = 0; i < 64; i++) {
      const p = this.pieceAt(i);
      if (p && p.color === color) {
        vis.add(sqName(i));
        if (p.type === 'p') {
          const t = i + (color === 'w' ? 8 : -8);
          if (t >= 0 && t < 64) vis.add(sqName(t));
        }
      }
    }
    for (const m of this.pseudoMoves(color)) vis.add(m.to);
    return vis;
  }
}

// Variants without check (you can leave your king attacked; capture it to win).
const NO_CHECK = new Set(['fog', 'hiddenqueen_nocheck', 'hiddenking', 'hiddenking_swap', 'hologram', 'invisibleking', 'invisibleking_tower', 'teleport']);
const isHiddenQueen = (v) => v === 'hiddenqueen' || v === 'hiddenqueen_nocheck';
// Hologram reuses Hidden King's secret pick (its visible king is a decoy).
const isHiddenKing = (v) => v === 'hiddenking' || v === 'hiddenking_swap' || v === 'hologram';
// Hidden King starts with no kings (and so no castling).
const NO_KINGS = 'rnbq1bnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQ1BNR w - - 0 1';

// ---------- Crazyhouse ----------
// Rules come from chessops (Lichess's rules library), which handles drops,
// pockets and promoted pieces turning back into pawns when captured.
// chessops is an ES module, so it's loaded once at startup.
let CH = null;
const ready = Promise.all([
  import('chessops/variant'), import('chessops/fen'), import('chessops/san'), import('chessops/util'),
]).then(([v, f, s, u]) => {
  CH = { Crazyhouse: v.Crazyhouse, makeFen: f.makeFen, parseFen: f.parseFen, makeSan: s.makeSan, parseSquare: u.parseSquare, makeSquare: u.makeSquare };
});
const ROLE = { p: 'pawn', n: 'knight', b: 'bishop', r: 'rook', q: 'queen', k: 'king' };
const LETTER = Object.fromEntries(Object.entries(ROLE).map(([k, v]) => [v, k]));

class CrazyhouseBoard {
  constructor() {
    this.pos = CH.Crazyhouse.default();
    this._history = [];
    this.reps = new Map();
    this.countRepetition();
  }
  turn() { return this.pos.turn === 'white' ? 'w' : 'b'; }
  history() { return this._history.slice(); }
  inCheck() { return this.pos.isCheck(); }
  // Plain FEN (no pockets or promoted markers) so the board can be drawn normally.
  fen() {
    const full = CH.makeFen(this.pos.toSetup());
    const [placement, ...rest] = full.split(' ');
    return [placement.replace(/\[.*\]/, '').replace(/~/g, ''), ...rest].join(' ');
  }
  pockets() {
    const out = {};
    for (const [c, name] of [['w', 'white'], ['b', 'black']]) {
      out[c] = {};
      for (const r of ['p', 'n', 'b', 'r', 'q']) out[c][r] = this.pos.pockets[name][ROLE[r]];
    }
    return out;
  }
  get(sq) {
    const p = this.pos.board.get(CH.parseSquare(sq));
    return p ? { type: LETTER[p.role], color: p.color === 'white' ? 'w' : 'b' } : undefined;
  }
  board() {
    const rows = [];
    for (let r = 8; r >= 1; r--) {
      rows.push([...FILES].map((f) => { const p = this.get(f + r); return p ? { ...p, square: f + r } : null; }));
    }
    return rows;
  }
  countRepetition() {
    const key = CH.makeFen(this.pos.toSetup()).split(' ').slice(0, 4).join(' ');
    this.reps.set(key, (this.reps.get(key) || 0) + 1);
    this.lastRepCount = this.reps.get(key);
  }
  // { from, to, promotion } for a normal move, or { drop: 'n', to } to drop from the pocket.
  move({ from, to, promotion, drop }) {
    const color = this.turn();
    let m;
    if (drop) {
      if (!ROLE[drop] || drop === 'k') throw new Error('Illegal drop');
      m = { role: ROLE[drop], to: CH.parseSquare(to) };
    } else {
      const piece = this.get(from);
      const lastRank = to?.[1] === (color === 'w' ? '8' : '1');
      m = { from: CH.parseSquare(from), to: CH.parseSquare(to) };
      if (piece?.type === 'p' && lastRank) m.promotion = ROLE[['q', 'r', 'b', 'n'].includes(promotion) ? promotion : 'q'];
    }
    if (m.to === undefined || (!drop && m.from === undefined) || !this.pos.isLegal(m)) throw new Error('Illegal move');
    const captured = drop ? undefined : this.get(to)?.type;
    let san = CH.makeSan(this.pos, m);
    if (san.startsWith('@')) san = 'P' + san; // pawn drops are written P@e4
    this.pos.play(m);
    this._history.push(san);
    this.countRepetition();
    return {
      from: drop ? null : from, to, san, color, captured,
      piece: drop || this.get(to)?.type, drop: drop || undefined, promotion: m.promotion ? LETTER[m.promotion] : undefined,
    };
  }
  // Legal moves for the side to move: { moves: {from: [to]}, drops: {piece: [squares]} }.
  dests(color) {
    if (color !== this.turn()) return { moves: null, drops: null };
    const moves = {};
    for (const [from, set] of this.pos.allDests()) {
      const list = [...set].map(CH.makeSquare);
      if (list.length) moves[CH.makeSquare(from)] = list;
    }
    const drops = {};
    const squares = [...this.pos.dropDests()].map(CH.makeSquare);
    const pocket = this.pockets()[color];
    for (const r of ['p', 'n', 'b', 'r', 'q']) {
      if (!pocket[r]) continue;
      drops[r] = r === 'p' ? squares.filter((q) => q[1] !== '1' && q[1] !== '8') : squares;
    }
    return { moves, drops };
  }
  isCheckmate() { return this.pos.isCheckmate(); }
  isStalemate() { return this.pos.isStalemate(); }
  isThreefoldRepetition() { return this.lastRepCount >= 3; }
}

function newBoard(variant) {
  if (RULES[variant]) {
    // The watchtower starts on one of the four centre squares, so it isn't always the same colour.
    const towerStart = ['d4', 'e4', 'd5', 'e5'][Math.floor(Math.random() * 4)];
    return new RulesBoard({ ...RULES[variant], towerStart });
  }
  if (variant === 'crazyhouse') return new CrazyhouseBoard();
  if (isHiddenKing(variant)) return new FogBoard(NO_KINGS);
  return NO_CHECK.has(variant) ? new FogBoard() : new Chess();
}

// ---------- Hidden King ----------
// No kings on the board. Each player secretly picks one piece as their king;
// capturing it wins. In the Swap version, once per game (as your move) you
// can make another of your pieces a visible king: it moves only like a king
// and becomes the piece that must not be captured; the old one is ordinary.
function freshHiddenKing() {
  return { w: { square: null, swapped: false }, b: { square: null, swapped: false } };
}

// After a move: follow each royal piece, and end the game if one is captured.
function hiddenKingAfterMove(game, m) {
  const opp = m.color === 'w' ? 'b' : 'w';
  const mine = game.hk[m.color];
  if (m.swap) {
    mine.square = m.to;
    mine.swapped = true;
    return;
  }
  if (m.from === mine.square) mine.square = m.to;
  const takenSquare = m.ep ? m.to[0] + m.from[1] : m.to; // en passant takes the pawn beside
  if (m.captured && takenSquare === game.hk[opp].square) {
    game.hk[opp].captured = true;
    game.chess.kingCaptured = opp;
  } else if (game.variant === 'hologram' && m.captured === 'k' && !game.hk[opp].revealed) {
    // Hologram: the king on the board was a decoy. The real one is revealed
    // and becomes a king (it moves like one from now on; capturing it wins).
    game.hk[opp].revealed = true;
    game.chess.put({ type: 'k', color: opp }, game.hk[opp].square);
    for (const ch of opp === 'w' ? 'KQ' : 'kq') game.chess.castling = game.chess.castling.replace(ch, '');
  }
}

function hiddenKingCanSwap(game, color, sq) {
  if (game.variant !== 'hiddenking_swap' || game.hk[color].swapped) return false;
  const p = typeof sq === 'string' && /^[a-h][1-8]$/.test(sq) ? game.chess.get(sq) : null;
  return !!p && p.color === color && sq !== game.hk[color].square;
}

// ---------- Hidden Queen ----------
// Each player keeps their normal queen and secretly chooses one pawn to be a
// second, hidden queen. It looks like a pawn to the opponent until it makes
// a move a pawn couldn't, or reaches the last rank.
function freshHiddenQueen() {
  return { w: { square: null, revealed: false, captured: false }, b: { square: null, revealed: false, captured: false } };
}

function applyHiddenQueens(game) {
  for (const c of ['w', 'b']) {
    // The normal queen stays on the board; the chosen pawn becomes a second, secret queen.
    game.chess.remove(game.hq[c].square);
    game.chess.put({ type: 'q', color: c }, game.hq[c].square);
  }
}

function pawnLike(m) {
  const d = m.color === 'w' ? 1 : -1;
  const df = FILES.indexOf(m.to[0]) - FILES.indexOf(m.from[0]);
  const dr = Number(m.to[1]) - Number(m.from[1]);
  const startRank = m.color === 'w' ? 2 : 7;
  if (df === 0 && dr === d && !m.captured) return true;
  if (df === 0 && dr === 2 * d && !m.captured && Number(m.from[1]) === startRank) return true;
  return Math.abs(df) === 1 && dr === d && !!m.captured;
}

// Update hidden queen tracking after a real move; returns the SAN the
// opponent should see.
function hiddenQueenAfterMove(game, m) {
  let shownSan = m.san;
  for (const c of ['w', 'b']) {
    const hq = game.hq[c];
    if (hq.captured) continue;
    if (m.color === c && m.from === hq.square) {
      hq.square = m.to;
      const lastRank = m.to[1] === (c === 'w' ? '8' : '1');
      if (!hq.revealed && pawnLike(m) && !lastRank) {
        const suffix = (m.san.match(/[+#]$/) || [''])[0];
        shownSan = (m.captured ? m.from[0] + 'x' : '') + m.to + suffix;
      } else {
        hq.revealed = true;
      }
    } else if (m.color !== c && m.to === hq.square) {
      hq.captured = true;
    }
  }
  // Giving check reveals the hidden queen (not in the no-check version, where checks aren't announced).
  const hq = game.hq[m.color];
  if (game.variant === 'hiddenqueen' && !hq.revealed && !hq.captured && hq.square && queenGivesCheck(game.chess.fen(), hq.square, m.color)) {
    hq.revealed = true;
    if (m.from === hq.square || m.to === hq.square) shownSan = m.san;
  }
  return shownSan;
}

// Does a queen of `color` on `sq` attack the enemy king?
function queenGivesCheck(fen, sq, color) {
  const cells = expand(fen);
  const king = cells.findIndex((c) => c === (color === 'w' ? 'k' : 'K'));
  if (king < 0) return false;
  const q = idx(sq);
  const df = Math.sign((king % 8) - (q % 8)), dr = Math.sign(Math.floor(king / 8) - Math.floor(q / 8));
  const fileDiff = Math.abs((king % 8) - (q % 8)), rankDiff = Math.abs(Math.floor(king / 8) - Math.floor(q / 8));
  if (!(fileDiff === 0 || rankDiff === 0 || fileDiff === rankDiff)) return false;
  for (let i = q + dr * 8 + df; i !== king; i += dr * 8 + df) if (cells[i]) return false;
  return true;
}

// What a player sees: the opponent's unrevealed hidden queen as a pawn,
// their own as a queen. Moves are judged against this board first.
function apparentFen(game, viewer) {
  const opp = viewer === 'w' ? 'b' : 'w';
  return maskHiddenQueens(game.chess.fen(), { [viewer]: {}, [opp]: game.hq[opp] });
}

// Check a Hidden Queen move. 'illegal': not legal even on the board the
// player can see. 'blocked': looks legal, but the opponent's hidden queen
// makes it illegal (so that queen is revealed). 'ok': legal.
function hiddenQueenCheckMove(game, color, mv) {
  try { new Chess(apparentFen(game, color)).move(mv); } catch { return 'illegal'; }
  try { new Chess(game.chess.fen()).move(mv); } catch { return 'blocked'; }
  return 'ok';
}

// Draw each unrevealed hidden queen as a pawn. Its owner sees a pawn too
// (marked with a crown by the client); the server still knows it's a queen.
function maskHiddenQueens(fen, hqState) {
  const cells = expand(fen);
  let changed = false;
  for (const c of ['w', 'b']) {
    const hq = hqState[c];
    if (!hq || !hq.square || hq.revealed || hq.captured) continue;
    const i = idx(hq.square);
    if (cells[i] && cells[i].toLowerCase() === 'q') { cells[i] = c === 'w' ? 'P' : 'p'; changed = true; }
  }
  return changed ? withPlacement(fen, cells) : fen;
}

// ---------- what each viewer is shown ----------
// Snapshot of the game after each move (index 0 = start), so the move list
// can be replayed with the right information hidden.
function snapshot(game, m, shownSan) {
  const snap = {
    fen: game.chess.fen(),
    from: m?.from || null,
    to: m?.to || null,
    color: m?.color || null,
    san: m?.san || null,
    shownSan: shownSan || m?.san || null,
    uci: m ? (m.drop ? m.drop.toUpperCase() + '@' + m.to : m.from + m.to + (m.promotion || '')) : null,
  };
  if (game.variant === 'crazyhouse') snap.pockets = game.chess.pockets();
  if (isHiddenQueen(game.variant)) snap.hq = JSON.parse(JSON.stringify(game.hq));
  if (isHiddenKing(game.variant)) snap.hk = JSON.parse(JSON.stringify(game.hk));
  if (game.variant === 'fog') snap.vis = { w: [...game.chess.visible('w')], b: [...game.chess.visible('b')] };
  if (game.chess instanceof RulesBoard) {
    const b = game.chess;
    if (b.tower != null) snap.tower = sqName(b.tower);
    if (isInvisible(game.variant)) {
      snap.kings = {}; snap.seen = {};
      for (const c of ['w', 'b']) {
        const k = b.kings(c)[0];
        snap.kings[c] = k == null ? null : sqName(k);
        snap.seen[c] = k == null || !b.kingHidden(k);
      }
      snap.kingMove = m?.piece === 'k';
    }
  }
  return snap;
}

function hideFog(fen, visible) {
  const vis = new Set(visible);
  const cells = expand(fen);
  for (let i = 0; i < 64; i++) if (!vis.has(sqName(i))) cells[i] = null;
  return withPlacement(fen, cells);
}

// viewer: 'w' | 'b' | null (spectator). Returns the parts of the state that
// differ per viewer.
function viewFor(game, viewer) {
  const over = game.status === 'over';
  const fogSide = viewer || 'w'; // spectators watch a Fog game from White's side
  const positions = game.snaps.map((s, i) => {
    let fen = s.fen, san = s.san, from = s.from, to = s.to;
    if (!over && isHiddenQueen(game.variant)) {
      fen = maskHiddenQueens(s.fen, s.hq);
      // Everyone sees hidden-queen moves written as pawn moves; the owner gets a crown marker.
      if (s.shownSan !== s.san) san = s.shownSan + (s.color === viewer ? ' ♛' : '');
    }
    let fog = null;
    if (!over && game.variant === 'fog') {
      fog = FILES.split('').flatMap((f) => [1, 2, 3, 4, 5, 6, 7, 8].map((r) => f + r)).filter((q) => !s.vis[fogSide].includes(q));
      fen = hideFog(s.fen, s.vis[fogSide]);
      if (i > 0 && s.color !== fogSide) { san = '•••'; from = to = null; }
    }
    if (!over && s.kings) {
      // Invisible King: a king the viewer can't see is taken off their board,
      // and its own moves are shown without saying where it went.
      const cells = expand(fen);
      for (const c of ['w', 'b']) {
        if (c === viewer || s.seen[c] || !s.kings[c]) continue;
        cells[idx(s.kings[c])] = null;
        if (i > 0 && s.color === c && s.kingMove) { san = 'K?'; from = to = null; }
      }
      fen = withPlacement(fen, cells);
    }
    return { fen, san, from, to, color: s.color, uci: over ? s.uci : null, fog, pockets: s.pockets || null, tower: s.tower || null };
  });
  const live = positions.at(-1);

  let dests = null;
  let drops = null;
  const turn = game.chess.turn();
  // Moves with a second step (throw where, bring which piece, charge) are
  // listed in `choices`, keyed "from>to"; `plain` says the simple move exists too.
  let choices = null;
  let teleports = null;
  if (game.chess instanceof RulesBoard) {
    if (viewer && viewer === turn && game.status === 'playing') {
      dests = {};
      choices = {};
      const legal = game.chess.legal(viewer);
      teleports = [];
      for (const m of legal) {
        if (!(dests[m.from] ||= []).includes(m.to)) dests[m.from].push(m.to);
        if (m.teleport) teleports.push(m.to);
        // Lash: pick the neighbour to grab, then where to throw it.
        const kind = m.grab ? 'lash' : m.throwTo ? 'throw' : m.carry ? 'carry' : m.charge ? 'charge' : null;
        if (!kind) continue;
        const c = (choices[`${m.from}>${m.to}`] ||= { kind, to: [], plain: false });
        const opt = kind === 'lash' ? m.grab : kind === 'throw' ? m.throwTo : kind === 'carry' ? m.carry : m.chargeTo;
        if (!c.to.includes(opt)) c.to.push(opt);
        if (kind === 'carry') (c.lands ||= {})[m.carry] = m.carryTo;
        if (kind === 'lash') ((c.throws ||= {})[m.grab] ||= []).push(m.throwTo);
      }
      for (const m of legal) if (!m.throwTo && !m.carry && !m.charge && choices[`${m.from}>${m.to}`]) choices[`${m.from}>${m.to}`].plain = true;
    }
  } else if (game.variant === 'crazyhouse') {
    if (viewer && viewer === turn && game.status === 'playing') ({ moves: dests, drops } = game.chess.dests(viewer));
  } else if (viewer && viewer === turn && game.status === 'playing') {
    dests = {};
    // Hidden Queen: offer every move that looks legal from what this player
    // can see; one the hidden queen blocks is refused and reveals it.
    const moves = NO_CHECK.has(game.variant) ? game.chess.pseudoMoves(viewer)
      : game.variant === 'hiddenqueen' ? new Chess(apparentFen(game, viewer)).moves({ verbose: true })
      : game.chess.moves({ verbose: true });
    for (const m of moves) (dests[m.from] ||= []).push(m.to);
  }

  let hq = null;
  if (isHiddenQueen(game.variant)) {
    hq = {
      picked: { w: !!game.hq.w.square, b: !!game.hq.b.square },
      mine: viewer && !over && !game.hq[viewer].captured ? game.hq[viewer].square : null,
      revealed: { w: game.hq.w.revealed, b: game.hq.b.revealed },
    };
  }

  let hk = null;
  if (isHiddenKing(game.variant)) {
    const turn = game.chess.turn();
    hk = {
      picked: { w: !!game.hk.w.square, b: !!game.hk.b.square },
      // Your own king is marked for you; both are shown once the game ends.
      mine: viewer && !over ? game.hk[viewer].square : null,
      royal: over ? { w: game.hk.w.square, b: game.hk.b.square } : null,
      swapped: { w: game.hk.w.swapped, b: game.hk.b.swapped },
      revealed: { w: !!game.hk.w.revealed, b: !!game.hk.b.revealed },
      canSwap: !!(viewer && game.variant === 'hiddenking_swap' && game.status === 'playing'
        && turn === viewer && !game.hk[viewer].swapped),
    };
  }

  return {
    fen: live.fen,
    moves: positions.slice(1).map((p) => p.san),
    positions,
    lastMove: live.from ? { from: live.from, to: live.to } : null,
    inCheck: NO_CHECK.has(game.variant) ? false : game.chess.inCheck(),
    dests,
    drops,
    pockets: live.pockets,
    fog: live.fog,
    hq,
    hk,
    choices,
    teleports,
    tower: live.tower,
    kings: game.variant === 'deadlock' ? { ...game.chess.kingType } : null,
    note: variantNote(game, viewer),
  };
}

// A line of help under the status for the custom variants.
function variantNote(game, viewer) {
  const b = game.chess;
  if (!(b instanceof RulesBoard) || game.status !== 'playing') return null;
  const v = game.variant;
  if (v === 'deadlock') {
    if (!viewer || !b.kingType[viewer]) return null;
    const k = b.kingType[viewer];
    const wait = k === 'mirage' ? b.teleportWait(viewer) : b.jumpWait(viewer);
    const ready = k === 'mirage'
      ? 'teleport ready. It still moves normally; moving it to a diamond-marked square teleports it.'
      : 'jump ready: it can jump over a piece next to it, taking an enemy.';
    return `Your king is ${KING_TYPES[k]}: ` + (wait > 0 ? `${k === 'mirage' ? 'teleport' : 'jump'} ready in ${wait} move${wait === 1 ? '' : 's'}. It moves normally until then.` : ready);
  }
  if (v === 'doorman') return 'The a- and h-files are joined: pieces can leave one side and come back on the other (not top or bottom).';
  if (!viewer) return null;
  if (v === 'teleport') {
    const wait = b.teleportWait(viewer);
    const k = b.kings(viewer)[0];
    if (wait > 0) return `Teleport ready in ${wait} move${wait === 1 ? '' : 's'}. No check: a king can be captured, and that wins.`;
    if (k != null && b.attacked(k, viewer === 'w' ? 'b' : 'w')) return 'Your king is under attack, so it can\'t teleport right now.';
    return 'Teleport ready: your king can jump to any empty square this move.';
  }
  if (v.startsWith('grapple')) {
    const wait = b.throwWait(viewer);
    const how = 'Capture as usual, or move in and throw the piece on with your piece\'s own move.';
    return wait > 0 ? `Throw ready in ${wait} move${wait === 1 ? '' : 's'}.` : `Throw ready. ${how}`;
  }
  if (isInvisible(v)) {
    const k = b.kings(viewer)[0];
    const seen = k != null && !b.kingHidden(k);
    return (seen ? 'The watchtower can see your king: your opponent knows where it is!'
      : 'Your king is invisible to your opponent.') + ' A piece that moves through or onto a king captures it and wins.';
  }
  if (v === 'hologram') {
    return game.hk?.[viewer]?.revealed ? 'Your real king has been revealed. If it\'s captured, you lose.'
      : 'The king on the board is a hologram. If it\'s captured, your real king is revealed.';
  }
  return null;
}

// ---------- saving live games ----------
// Turn a game's board into plain data and back, so games in progress survive
// a server restart. chess.js boards are rebuilt by replaying the moves from
// their start position; the other boards save their own fields.
function serializeBoard(game) {
  const b = game.chess;
  if (b instanceof RulesBoard) return { kind: 'rules', data: b.toJSON() };
  if (b instanceof FogBoard) {
    return { kind: 'fog', cells: b.cells, turn: b._turn, castling: b.castling, ep: b.ep, half: b.half, full: b.full,
      history: b._history, kingCaptured: b.kingCaptured };
  }
  if (b instanceof CrazyhouseBoard) {
    return { kind: 'zh', fen: CH.makeFen(b.pos.toSetup()), history: b._history, reps: [...b.reps] };
  }
  // chess.js: the start (after any Hidden Queen setup) plus the moves played.
  const start = game.snaps?.[0]?.fen || new Chess().fen();
  return { kind: 'chessjs', start, moves: b.history() };
}

function restoreBoard(variant, data) {
  if (data.kind === 'rules') return RulesBoard.fromJSON(data.data);
  if (data.kind === 'fog') {
    const b = new FogBoard();
    Object.assign(b, { cells: data.cells, _turn: data.turn, castling: data.castling, ep: data.ep, half: data.half,
      full: data.full, _history: data.history, kingCaptured: data.kingCaptured });
    return b;
  }
  if (data.kind === 'zh') {
    const b = new CrazyhouseBoard();
    b.pos = CH.Crazyhouse.fromSetup(CH.parseFen(data.fen).unwrap()).unwrap();
    b._history = data.history;
    b.reps = new Map(data.reps);
    b.lastRepCount = 0;
    return b;
  }
  const c = new Chess(data.start);
  for (const san of data.moves) c.move(san);
  return c;
}

module.exports = {
  serializeBoard, restoreBoard,
  VARIANTS, NO_CHECK, RulesBoard, needsSetup, KING_TYPES, isHiddenQueen, isHiddenKing, freshHiddenKing, hiddenKingAfterMove, hiddenKingCanSwap, newBoard, ready, freshHiddenQueen, applyHiddenQueens, hiddenQueenAfterMove, hiddenQueenCheckMove, snapshot, viewFor,
};
