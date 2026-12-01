// A configurable rules engine for the custom variants:
//   wrap           Doorman: the a- and h-files are joined (left/right only)
//   check          normal check rules (otherwise you may leave your king
//                  attacked, and capturing a king wins if royalKings)
//   royalKings     capturing a king ends the game
//   teleport       Teleport: the king may jump to any empty square once
//                  every 10 of your moves, but not while it's attacked
//   throwCooldown  Grapple: null = no throws; otherwise a piece that could
//                  capture may instead move in and throw the enemy piece on
//                  (with its own move pattern), then wait this many moves
//   invisible      Invisible King: each side can't see the other's king; a
//                  move that passes through it captures it
//   tower          a neutral watchtower that moves like a bishop, can be
//                  moved by either player, and reveals kings on its diagonals
//   deadlock       Deadlock chess: every piece has an ability (see below)

const FILES = 'abcdefgh';
const START = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';
const idx = (sq) => (Number(sq[1]) - 1) * 8 + FILES.indexOf(sq[0]);
const sqName = (i) => FILES[i % 8] + (Math.floor(i / 8) + 1);
const other = (c) => (c === 'w' ? 'b' : 'w');
const KNIGHT = [[1, 2], [2, 1], [-1, 2], [-2, 1], [1, -2], [2, -1], [-1, -2], [-2, -1]];
const KING = [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [1, -1], [-1, 1], [-1, -1]];
const RAYS = {
  b: [[1, 1], [1, -1], [-1, 1], [-1, -1]],
  r: [[1, 0], [-1, 0], [0, 1], [0, -1]],
  q: [...KING],
};
const TELEPORT_EVERY = 10;

function expand(fen) {
  const cells = new Array(64).fill(null);
  fen.split(' ')[0].split('/').forEach((row, r) => {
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
const pieceOf = (c) => (c ? { type: c.toLowerCase(), color: c === c.toUpperCase() ? 'w' : 'b' } : null);

class RulesBoard {
  constructor(cfg = {}, fen = START) {
    this.cfg = { ...cfg };
    this.cells = expand(fen);
    const parts = fen.split(' ');
    this._turn = parts[1] || 'w';
    this.castling = !parts[2] || parts[2] === '-' ? '' : parts[2];
    this.ep = null;
    this.half = 0;
    this.full = 1;
    this._history = [];
    this.kingCaptured = null;
    this.tower = cfg.tower ? idx(cfg.towerStart || 'd4') : null;
    this.played = { w: 0, b: 0 }; // moves made by each side
    this.lastThrow = { w: -1000, b: -1000 };
    this.lastTeleport = { w: 0, b: 0 };
    // Deadlock: each player's king ('mirage' | 'holiday') and its jump timer.
    this.kingType = { w: null, b: null };
    this.lastJump = { w: 0, b: 0 };
  }

  // ---------- chess.js-style basics ----------
  turn() { return this._turn; }
  history() { return this._history.slice(); }
  fen() { return `${compress(this.cells)} ${this._turn} ${this.castling || '-'} ${this.ep || '-'} ${this.half} ${this.full}`; }
  get(sq) { return pieceOf(this.cells[idx(sq)]) || undefined; }
  put(p, sq) { this.cells[idx(sq)] = p.color === 'w' ? p.type.toUpperCase() : p.type; }
  remove(sq) { this.cells[idx(sq)] = null; }
  board() {
    const rows = [];
    for (let r = 7; r >= 0; r--) {
      rows.push([0, 1, 2, 3, 4, 5, 6, 7].map((f) => { const p = pieceOf(this.cells[r * 8 + f]); return p ? { ...p, square: sqName(r * 8 + f) } : null; }));
    }
    return rows;
  }
  clone() {
    const b = new RulesBoard(this.cfg);
    Object.assign(b, JSON.parse(JSON.stringify(this.toJSON())));
    return b;
  }
  toJSON() {
    const { cfg, cells, _turn, castling, ep, half, full, _history, kingCaptured, tower, played, lastThrow, lastTeleport, kingType, lastJump } = this;
    return { cfg, cells, _turn, castling, ep, half, full, _history, kingCaptured, tower, played, lastThrow, lastTeleport, kingType, lastJump };
  }
  static fromJSON(d) { const b = new RulesBoard(d.cfg); Object.assign(b, JSON.parse(JSON.stringify(d))); return b; }

  // One step from square i, or -1 off the board. Doorman joins the side edges.
  step(i, df, dr) {
    let f = (i % 8) + df;
    const r = Math.floor(i / 8) + dr;
    if (r < 0 || r > 7) return -1;
    if (f < 0 || f > 7) {
      if (!this.cfg.wrap) return -1;
      f = (f + 8) % 8;
    }
    return r * 8 + f;
  }
  kings(color) {
    const K = color === 'w' ? 'K' : 'k';
    const out = [];
    for (let i = 0; i < 64; i++) if (this.cells[i] === K) out.push(i);
    return out;
  }

  // ---------- watchtower and invisible kings ----------
  // Squares the watchtower sees along its diagonals (stopping at the first piece).
  towerSight() {
    const seen = new Set();
    if (this.tower == null) return seen;
    for (const [df, dr] of RAYS.b) {
      let t = this.tower;
      for (let k = 1; k < 8; k++) {
        t = this.step(t, df, dr);
        if (t < 0) break;
        seen.add(t);
        if (this.cells[t]) break;
      }
    }
    return seen;
  }
  // Is this king hidden from its opponent right now?
  kingHidden(i) { return !!this.cfg.invisible && !this.towerSight().has(i); }
  hiddenKingSquares(color) { return this.kings(color).filter((i) => this.kingHidden(i)); }

  // What's on square i as `viewer` sees it: a hidden enemy king looks empty.
  seenBy(viewer, hidden) {
    return (i) => {
      if (i === this.tower) return 'T';
      if (hidden && hidden.has(i)) return null;
      return this.cells[i];
    };
  }

  // ---------- move generation ----------
  // Moves for `color` judged from what that player can see (in Invisible
  // King the enemy king isn't there for them). No check filtering here.
  pseudo(color, { noSpecial = false } = {}) {
    const hidden = this.cfg.invisible ? new Set(this.hiddenKingSquares(other(color))) : null;
    const at = this.seenBy(color, hidden);
    const piece = (i) => { const c = at(i); return c && c !== 'T' ? pieceOf(c) : null; };
    const empty = (i) => !at(i);
    const enemy = (i) => { const p = piece(i); return !!p && p.color !== color; };
    const out = [];
    for (let i = 0; i < 64; i++) {
      const p = pieceOf(this.cells[i]);
      if (!p || p.color !== color) continue;
      const add = (t, extra = {}) => out.push({ from: sqName(i), to: sqName(t), piece: p.type, color, captured: piece(t)?.type, ...extra });
      if (p.type === 'p') {
        const d = color === 'w' ? 1 : -1, last = color === 'w' ? 7 : 0;
        const promo = (t) => (Math.floor(t / 8) === last ? { promotion: 'q' } : {});
        const one = this.step(i, 0, d);
        if (one >= 0 && empty(one)) {
          add(one, promo(one));
          const two = this.step(one, 0, d);
          if (Math.floor(i / 8) === (color === 'w' ? 1 : 6) && two >= 0 && empty(two)) add(two, { double: true });
        }
        for (const df of [-1, 1]) {
          const t = this.step(i, df, d);
          if (t < 0) continue;
          if (enemy(t)) add(t, promo(t));
          else if (this.ep && sqName(t) === this.ep && empty(t)) add(t, { captured: 'p', ep: true });
        }
        continue;
      }
      if (p.type === 'n' || p.type === 'k') {
        for (const [df, dr] of p.type === 'n' ? KNIGHT : KING) {
          const t = this.step(i, df, dr);
          if (t >= 0 && (empty(t) || enemy(t))) add(t);
        }
      } else {
        for (const [df, dr] of RAYS[p.type]) {
          let t = i;
          for (let k = 1; k < 8; k++) {
            t = this.step(t, df, dr);
            if (t < 0 || t === i) break;
            if (empty(t)) add(t);
            else { if (enemy(t)) add(t); break; }
          }
        }
      }
      if (p.type === 'k') {
        // Castling (from the normal squares only).
        const home = color === 'w' ? 0 : 56;
        const [K, Q] = color === 'w' ? ['K', 'Q'] : ['k', 'q'];
        const rook = color === 'w' ? 'R' : 'r';
        if (i === home + 4) {
          if (this.castling.includes(K) && this.cells[home + 7] === rook && empty(home + 5) && empty(home + 6)) add(home + 6, { castle: 'K' });
          if (this.castling.includes(Q) && this.cells[home] === rook && empty(home + 1) && empty(home + 2) && empty(home + 3)) add(home + 2, { castle: 'Q' });
        }
        // Teleport: any empty square, every 10 moves, not while attacked.
        if (!noSpecial && this.teleportReady(color) && !this.attacked(i, other(color), true)) {
          const near = new Set(out.filter((m) => m.from === sqName(i)).map((m) => m.to));
          for (let t = 0; t < 64; t++) {
            if (t === i || near.has(sqName(t))) continue;
            // Deadlock's Mirage may also teleport onto an undefended enemy piece (not the king) and take it.
            const takeable = this.cfg.deadlock && enemy(t) && piece(t).type !== 'k' && !this.attacked(t, other(color));
            if (empty(t) || takeable) add(t, { teleport: true });
          }
        }
      }
    }
    // Throws: instead of capturing, move in and throw the piece on.
    if (!noSpecial && this.throwReady(color)) {
      for (const m of out.slice()) {
        if (!m.captured || m.captured === 'k' || m.ep || m.promotion || m.teleport) continue;
        for (const t of this.throwSquares(m)) out.push({ ...m, throwTo: sqName(t) });
      }
    }
    if (this.cfg.deadlock) {
      // Kings are never captured in Deadlock.
      for (let k = out.length - 1; k >= 0; k--) if (out[k].captured === 'k') out.splice(k, 1);
      if (!noSpecial) { this.deadlockMoves(color, out); this.yamatoFlights(color, out); }
    }
    // The watchtower: either player may move it like a bishop (it never captures).
    if (this.tower != null) {
      for (const [df, dr] of RAYS.b) {
        let t = this.tower;
        for (let k = 1; k < 8; k++) {
          t = this.step(t, df, dr);
          if (t < 0 || !empty(t)) break;
          out.push({ from: sqName(this.tower), to: sqName(t), piece: 't', color, tower: true });
        }
      }
    }
    // With joined edges a square can be reached both ways round: list it once.
    const seen = new Set();
    return out.filter((m) => {
      const key = `${m.from}${m.to}${m.throwTo || ''}${m.castle || ''}${m.teleport ? 't' : ''}${m.carry || ''}${m.charge ? 'c' : ''}${m.jump || ''}${m.grab || ''}`;
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    });
  }

  // ---------- Deadlock abilities ----------
  deadlockMoves(color, out) {
    const opp = other(color);
    const empty = (i) => i >= 0 && !this.cells[i] && i !== this.tower;
    const lastRankPawn = (p, i) => p.type === 'p' && (i < 8 || i >= 56);
    const base = out.slice();
    // Dynamo (knight): bring a piece from beside it; it makes the same jump.
    for (const m of base) {
      if (m.piece !== 'n') continue;
      const fi = idx(m.from), ti = idx(m.to);
      const df = (ti % 8) - (fi % 8), dr = Math.floor(ti / 8) - Math.floor(fi / 8);
      for (const [ax, ay] of KING) {
        const F = this.step(fi, ax, ay);
        const fp = F >= 0 ? pieceOf(this.cells[F]) : null;
        if (!fp || fp.color !== color) continue;
        const D = this.step(F, df, dr);
        if (D < 0 || D === ti || !(D === fi || empty(D)) || lastRankPawn(fp, D)) continue;
        out.push({ ...m, carry: sqName(F), carryTo: sqName(D) });
      }
    }
    for (let i = 0; i < 64; i++) {
      const p = pieceOf(this.cells[i]);
      if (!p || p.color !== color) continue;
      // Lash (bishop): capture first; then it may grab an enemy piece standing
      // next to it and throw it to any empty square on its own diagonals.
      // The king can be grabbed and thrown (even into check), never captured.
      if (p.type === 'b') {
        for (const m of base) {
          if (m.from !== sqName(i) || !m.captured || m.captured === 'k' || m.ep || m.throwTo) continue;
          const L = idx(m.to);
          for (const [ax, ay] of KING) {
            const N = this.step(L, ax, ay);
            const np = N >= 0 ? pieceOf(this.cells[N]) : null;
            if (!np || np.color === color) continue;
            // Squares the bishop reaches from where it landed, with the grabbed piece lifted.
            const free = (t) => t >= 0 && t !== this.tower && (t === N || t === i || !this.cells[t]);
            for (const [df, dr] of RAYS.b) {
              for (let t = this.step(L, df, dr); free(t); t = this.step(t, df, dr)) {
                if (t === N || lastRankPawn(np, t)) continue;
                out.push({ ...m, grab: sqName(N), throwTo: sqName(t) });
              }
            }
          }
        }
      }
      // Abrams (rook): a protected enemy piece on its line is shoved along until
      // it stands on a square its side doesn't protect; the rook stops in front
      // of it and takes nothing. (Unprotected pieces, or ones that can't be
      // shoved anywhere safe, are simply captured. See legal().)
      if (p.type === 'r') {
        for (const [df, dr] of RAYS.r) {
          let t = i;
          do { t = this.step(t, df, dr); } while (t >= 0 && empty(t));
          if (t < 0 || t === this.tower) continue;
          const target = pieceOf(this.cells[t]);
          if (target.color === color || target.type === 'k' || !this.attacked(t, opp)) continue;
          for (let s = this.step(t, df, dr); empty(s) && !lastRankPawn(target, s); s = this.step(s, df, dr)) {
            const rookTo = this.step(s, -df, -dr);
            const b = this.clone();
            b.cells[i] = null; b.cells[t] = null; b.cells[s] = this.cells[t]; b.cells[rookTo] = this.cells[i];
            if (!b.attacked(s, opp)) {
              out.push({ from: sqName(i), to: sqName(t), piece: 'r', color, charge: true, chargeTo: sqName(s), rookTo: sqName(rookTo) });
              break;
            }
          }
        }
      }
      // Holiday (king): jump over a piece next to it like checkers, taking an enemy.
      if (p.type === 'k' && this.jumpReady(color)) {
        for (const [df, dr] of KING) {
          const a = this.step(i, df, dr);
          const ap = a >= 0 ? pieceOf(this.cells[a]) : null;
          if (!ap || (ap.color !== color && ap.type === 'k')) continue;
          const land = this.step(a, df, dr);
          if (!empty(land)) continue;
          out.push({ from: sqName(i), to: sqName(land), piece: 'k', color, jump: sqName(a), captured: ap.color !== color ? ap.type : undefined });
        }
      }
    }
  }

  // Yamato (queen): besides capturing, she can fly to any empty square behind
  // one of your own pawns (same file, nearer your side) that isn't attacked.
  behindOwnPawn(d, color) {
    const f = d % 8, r = Math.floor(d / 8), P = color === 'w' ? 'P' : 'p';
    for (let rr = 0; rr < 8; rr++) if (this.cells[rr * 8 + f] === P && (color === 'w' ? rr > r : rr < r)) return true;
    return false;
  }
  yamatoAllows(m) {
    if (m.captured) return true;
    const b = this.clone();
    b._apply(m);
    const d = idx(m.to);
    return b.behindOwnPawn(d, m.color) && !b.attacked(d, other(m.color));
  }
  yamatoFlights(color, out) {
    for (let i = 0; i < 64; i++) {
      if (this.cells[i] !== (color === 'w' ? 'Q' : 'q')) continue;
      for (let d = 0; d < 64; d++) {
        if (d === i || this.cells[d] || d === this.tower || !this.behindOwnPawn(d, color)) continue;
        out.push({ from: sqName(i), to: sqName(d), piece: 'q', color });
      }
    }
  }

  jumpReady(color) { return !!this.cfg.deadlock && this.kingType[color] === 'holiday' && this.played[color] - this.lastJump[color] >= 3; }
  jumpWait(color) { return Math.max(0, 3 - (this.played[color] - this.lastJump[color])); }

  // Where the captured piece in move m could be thrown: from its square, with
  // the thrower's own move pattern, to an empty square.
  throwSquares(m) {
    const from = idx(m.from), to = idx(m.to);
    const occ = (i) => i === this.tower || (i !== from && i !== to && !!this.cells[i]);
    const thrown = pieceOf(this.cells[to]);
    const ok = (t) => t >= 0 && t !== to && !occ(t) && !(thrown.type === 'p' && (t < 8 || t >= 56));
    const out = [];
    if (m.piece === 'p') {
      const d = m.color === 'w' ? 1 : -1;
      for (const df of [-1, 0, 1]) { const t = this.step(to, df, d); if (ok(t)) out.push(t); }
    } else if (m.piece === 'n' || m.piece === 'k') {
      for (const [df, dr] of m.piece === 'n' ? KNIGHT : KING) { const t = this.step(to, df, dr); if (ok(t)) out.push(t); }
    } else {
      for (const [df, dr] of RAYS[m.piece]) {
        let t = to;
        for (let k = 1; k < 8; k++) {
          t = this.step(t, df, dr);
          if (t < 0 || t === to || occ(t)) break;
          if (ok(t)) out.push(t);
        }
      }
    }
    return [...new Set(out)];
  }

  throwReady(color) {
    const cd = this.cfg.throwCooldown;
    return cd != null && this.played[color] - this.lastThrow[color] >= cd; // cd of your moves in between
  }
  throwWait(color) {
    const cd = this.cfg.throwCooldown;
    return cd == null ? null : Math.max(0, cd - (this.played[color] - this.lastThrow[color])); // moves until ready
  }
  // Teleport variant: every 10 moves. Deadlock's Mirage king: every 7.
  teleportEvery(color) { return this.cfg.deadlock ? (this.kingType[color] === 'mirage' ? 7 : null) : this.cfg.teleport ? TELEPORT_EVERY : null; }
  teleportReady(color) { const n = this.teleportEvery(color); return n != null && this.played[color] - this.lastTeleport[color] >= n; }
  teleportWait(color) { const n = this.teleportEvery(color); return n == null ? null : Math.max(0, n - (this.played[color] - this.lastTeleport[color])); }

  // Is square i attacked by `by` (on the real board)?
  // forKing: asking about king safety (kept for callers; every piece checks normally).
  attacked(i, by, forKing = false) { // eslint-disable-line no-unused-vars
    const occ = (t) => t === this.tower || !!this.cells[t];
    const is = (t, types) => { const p = pieceOf(this.cells[t]); return p && p.color === by && types.includes(p.type); };
    const d = by === 'w' ? 1 : -1;
    for (const df of [-1, 1]) { const t = this.step(i, df, -d); if (t >= 0 && is(t, 'p')) return true; }
    for (const [df, dr] of KNIGHT) { const t = this.step(i, df, dr); if (t >= 0 && is(t, 'n')) return true; }
    for (const [df, dr] of KING) { const t = this.step(i, df, dr); if (t >= 0 && is(t, 'k')) return true; }
    for (const [types, dirs] of [['bq', RAYS.b], ['rq', RAYS.r]]) {
      for (const [df, dr] of dirs) {
        let t = i;
        for (let k = 1; k < 8; k++) {
          t = this.step(t, df, dr);
          if (t < 0 || t === i) break;
          if (occ(t)) { if (is(t, types)) return true; break; }
        }
      }
    }
    return false;
  }
  kingAttacked(color) { return this.kings(color).some((i) => this.attacked(i, other(color), true)); }
  inCheck() { return !!this.cfg.check && this.kingAttacked(this._turn); }

  // Legal moves for `color`, as that player sees the board.
  legal(color = this._turn) {
    let moves = this.pseudo(color);
    if (this.cfg.check) {
      moves = moves.filter((m) => {
        if (m.castle) {
          const home = color === 'w' ? 0 : 56;
          const pass = m.castle === 'K' ? [home + 4, home + 5] : [home + 4, home + 3];
          if (pass.some((s) => this.attacked(s, other(color), true))) return false;
        }
        const b = this.clone();
        b._apply(m);
        return !b.kingAttacked(color);
      });
    }
    if (this.cfg.deadlock) {
      moves = moves.filter((m) => m.piece !== 'q' || this.yamatoAllows(m));
      // Abrams: where a push is possible it replaces capturing that piece.
      const pushes = new Set(moves.filter((m) => m.charge).map((m) => m.from + m.to));
      moves = moves.filter((m) => !(m.piece === 'r' && m.captured && !m.charge && pushes.has(m.from + m.to)));
    }
    return moves;
  }
  pseudoMoves(color) { return this.legal(color); }
  moves({ verbose } = {}) { const l = this.legal(); return verbose ? l : l.map((m) => m.to); }
  isCheckmate() { return !!this.cfg.check && this.kingAttacked(this._turn) && !this.legal().length; }
  isStalemate() { return !this.kingAttacked(this._turn) && !this.legal().length; }
  isInsufficientMaterial() { return false; }
  isThreefoldRepetition() { return false; }
  isDrawByFiftyMoves() { return this.half >= 100; }

  // Play a move given as { from, to, promotion, throwTo }.
  move({ from, to, promotion, throwTo, carry, charge, grab } = {}) {
    const color = this._turn;
    const m = this.legal(color).find((x) => x.from === from && x.to === to && (x.throwTo || null) === (throwTo || null)
      && (x.carry || null) === (carry || null) && !!x.charge === !!charge && (x.grab || null) === (grab || null));
    if (!m) throw new Error('Illegal move');
    const done = this._apply({ ...m, promotion: m.promotion ? (['q', 'r', 'b', 'n'].includes(promotion) ? promotion : 'q') : undefined });
    // Check marks (check variants only).
    if (this.cfg.check && this.kingAttacked(this._turn)) done.san += this.legal().length ? '+' : '#';
    this._history.push(done.san);
    return done;
  }

  // Apply a move (already known to be allowed) and return it with its SAN.
  _apply(m) {
    const color = m.color, opp = other(color);
    const fi = idx(m.from);
    let ti = idx(m.to);
    let captured = m.captured;
    let passThrough = false;

    // The watchtower: moves like a bishop and stops in front of any king in its way.
    if (m.tower) {
      const [df, dr] = [Math.sign((ti % 8) - (fi % 8)), Math.sign(Math.floor(ti / 8) - Math.floor(fi / 8))];
      let t = fi, stop = fi;
      while (t !== ti) { t = this.step(t, df, dr); if (this.cells[t]) break; stop = t; }
      this.tower = stop;
      this.played[color]++;
      this.ep = null;
      this.half++;
      if (color === 'b') this.full++;
      this._turn = opp;
      return { ...m, to: sqName(stop), san: 'T' + sqName(stop) };
    }

    // Abrams' charge: the shoved piece slides on, the rook stops behind it.
    if (m.charge) {
      const ci = idx(m.chargeTo), ri = idx(m.rookTo);
      this.cells[ci] = this.cells[ti];
      this.cells[ti] = null;
      const rook = this.cells[fi];
      this.cells[fi] = null;
      this.cells[ri] = rook;
      for (const [s, ch] of [[0, 'Q'], [7, 'K'], [56, 'q'], [63, 'k']]) if (fi === s || ci === s) this.castling = this.castling.replace(ch, '');
      this.ep = null;
      this.half++;
      if (color === 'b') this.full++;
      this.played[color]++;
      this._turn = opp;
      return { ...m, to: m.rookTo, san: `R${m.rookTo}»${m.chargeTo}` };
    }

    // Invisible King: a sliding move (or pawn double step) that runs into the
    // hidden king stops there and captures it.
    if (this.cfg.invisible && (RAYS[m.piece] || m.double)) {
      const [df, dr] = [Math.sign((ti % 8) - (fi % 8)), Math.sign(Math.floor(ti / 8) - Math.floor(fi / 8))];
      let t = fi;
      while (t !== ti) {
        t = this.step(t, df, dr);
        if (t !== ti && this.cells[t] === (opp === 'w' ? 'K' : 'k')) { ti = t; captured = 'k'; passThrough = true; break; }
      }
    }
    if (this.cfg.invisible && !captured && pieceOf(this.cells[ti])?.type === 'k') captured = 'k';

    const piece = this.cells[fi];
    const thrownPiece = m.throwTo && !m.grab ? this.cells[ti] : null;
    const grabbed = m.grab ? this.cells[idx(m.grab)] : null;
    this.cells[ti] = piece;
    this.cells[fi] = null;
    if (m.ep) this.cells[this.step(ti, 0, color === 'w' ? -1 : 1)] = null;
    if (m.castle) {
      const home = color === 'w' ? 0 : 56;
      const [rf, rt] = m.castle === 'K' ? [home + 7, home + 5] : [home, home + 3];
      this.cells[rt] = this.cells[rf];
      this.cells[rf] = null;
    }
    if (m.promotion && !passThrough) this.cells[ti] = color === 'w' ? m.promotion.toUpperCase() : m.promotion;
    if (thrownPiece) this.cells[idx(m.throwTo)] = thrownPiece;
    if (grabbed) { this.cells[idx(m.grab)] = null; this.cells[idx(m.throwTo)] = grabbed; }
    if (m.carry) { this.cells[idx(m.carryTo)] = this.cells[idx(m.carry)]; this.cells[idx(m.carry)] = null; }
    if (m.jump && captured) this.cells[idx(m.jump)] = null;

    let san;
    if (m.castle) san = m.castle === 'K' ? 'O-O' : 'O-O-O';
    else if (m.teleport) san = 'K→' + (captured ? 'x' : '') + sqName(ti);
    else if (m.jump) san = 'K^' + sqName(ti) + (captured ? 'x' + m.jump : '');
    else {
      const letter = m.piece === 'p' ? (captured ? m.from[0] : '') : m.piece.toUpperCase();
      san = letter + (captured ? 'x' : '') + sqName(ti);
      if (m.promotion && !passThrough) san += '=' + m.promotion.toUpperCase();
      if (m.grab) san += `(${m.grab}>${m.throwTo})`;
      else if (m.throwTo) san += '>' + m.throwTo;
      if (m.carry) {
        const c = pieceOf(this.cells[idx(m.carryTo)]);
        san += '&' + (c.type === 'p' ? '' : c.type.toUpperCase()) + m.carryTo;
      }
    }

    // Rights, counters, turn.
    const strip = (chars) => { for (const ch of chars) this.castling = this.castling.replace(ch, ''); };
    if (m.piece === 'k') strip(color === 'w' ? 'KQ' : 'kq');
    for (const [s, ch] of [[0, 'Q'], [7, 'K'], [56, 'q'], [63, 'k']]) if (fi === s || ti === s) strip(ch);
    if (m.throwTo) for (const [s, ch] of [[0, 'Q'], [7, 'K'], [56, 'q'], [63, 'k']]) if (idx(m.throwTo) === s) strip(ch);
    this.ep = m.double && !passThrough ? sqName((fi + ti) / 2) : null;
    this.half = m.piece === 'p' || captured ? 0 : this.half + 1;
    if (color === 'b') this.full++;
    this.played[color]++;
    if (m.throwTo) this.lastThrow[color] = this.played[color];
    if (m.teleport) this.lastTeleport[color] = this.played[color];
    if (m.jump) this.lastJump[color] = this.played[color];
    this._turn = opp;
    if (captured === 'k' && this.cfg.royalKings) { this.kingCaptured = opp; san += '#'; }
    return { ...m, to: sqName(ti), captured, san, passThrough };
  }
}

module.exports = { RulesBoard, TELEPORT_EVERY, idx, sqName };
