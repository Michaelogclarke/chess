// Fast checks of the game rules that don't need a browser or a server.
const test = require('node:test');
const assert = require('node:assert/strict');
const glicko2 = require('../../glicko2');
const v = require('../../variants');

test('Glicko-2: winner gains, loser loses, equal and opposite for new players', () => {
  const p = { rating: 1500, rd: 350, vol: 0.06 };
  const w = glicko2.update(p, p, 1), l = glicko2.update(p, p, 0);
  assert.ok(w.rating > 1500 && l.rating < 1500);
  assert.equal(Math.round(w.rating - 1500), Math.round(1500 - l.rating));
  assert.ok(w.rd < 350, 'uncertainty shrinks after a game');
});

test.before(() => v.ready);

const game = (variant, setup) => {
  const g = { variant, chess: v.newBoard(variant), hq: v.freshHiddenQueen(), hk: v.freshHiddenKing(), status: 'playing' };
  setup?.(g);
  g.snaps = [v.snapshot(g)];
  return g;
};
const play = (g, from, to, extra = {}) => {
  const m = extra.swap ? g.chess.swapToKing(extra.swap) : g.chess.move({ from, to, promotion: 'q', ...extra });
  let shown;
  if (v.isHiddenQueen(g.variant)) shown = v.hiddenQueenAfterMove(g, m);
  if (v.isHiddenKing(g.variant)) v.hiddenKingAfterMove(g, m);
  g.snaps.push(v.snapshot(g, m, shown));
  return shown || m.san;
};

test('Hidden Queen: keeps the normal queen; hidden queen looks like a pawn until it moves like a queen', () => {
  const g = game('hiddenqueen', (g) => { g.hq.w.square = 'c2'; g.hq.b.square = 'a7'; v.applyHiddenQueens(g); });
  assert.equal(g.chess.get('d1').type, 'q');
  assert.equal(play(g, 'c2', 'c4'), 'c4', 'a pawn-like move is written as a pawn move');
  assert.equal(v.viewFor(g, 'b').fen.split(' ')[0].split('/')[4], '2P5', 'opponent sees a pawn on c4');
  play(g, 'e7', 'e5');
  assert.equal(play(g, 'c4', 'b5'), 'Qb5', 'a queen move reveals it');
  assert.equal(g.hq.w.revealed, true);
});

test('Hidden Queen: giving check reveals; a move it blocks is refused (blocked)', () => {
  let g = game('hiddenqueen', (g) => { g.hq.w.square = 'h2'; g.hq.b.square = 'a7'; v.applyHiddenQueens(g); });
  play(g, 'h2', 'h4'); play(g, 'f7', 'f6');
  assert.equal(play(g, 'h4', 'h5'), 'Qh5+');
  assert.equal(g.hq.w.revealed, true);
  g = game('hiddenqueen', (g) => { g.hq.w.square = 'h2'; g.hq.b.square = 'a7'; v.applyHiddenQueens(g); });
  play(g, 'h2', 'h4'); play(g, 'e7', 'e6'); play(g, 'a2', 'a3');
  assert.equal(v.hiddenQueenCheckMove(g, 'b', { from: 'e8', to: 'e7' }), 'blocked');
  assert.equal(v.hiddenQueenCheckMove(g, 'b', { from: 'e8', to: 'e5' }), 'illegal');
});

test('Hidden Queen (No Check): walking into the hidden queen is allowed and the king can be captured', () => {
  const g = game('hiddenqueen_nocheck', (g) => { g.hq.w.square = 'h2'; g.hq.b.square = 'a7'; v.applyHiddenQueens(g); });
  play(g, 'h2', 'h4'); play(g, 'e7', 'e6'); play(g, 'a2', 'a3'); play(g, 'e8', 'e7'); play(g, 'h4', 'e7');
  assert.equal(g.chess.kingCaptured, 'b');
});

test('Hidden King: no kings; capturing the secret piece ends the game; swap makes a visible king', () => {
  let g = game('hiddenking', (g) => { g.hk.w.square = 'e2'; g.hk.b.square = 'd7'; });
  assert.equal(g.chess.get('e1'), undefined);
  play(g, 'e2', 'e4'); play(g, 'd7', 'd5'); play(g, 'e4', 'd5');
  assert.equal(g.chess.kingCaptured, 'b');
  g = game('hiddenking_swap', (g) => { g.hk.w.square = 'h1'; g.hk.b.square = 'c8'; });
  play(g, 'e2', 'e4'); play(g, 'd7', 'd5');
  assert.ok(v.hiddenKingCanSwap(g, 'w', 'f1'));
  assert.equal(play(g, null, null, { swap: 'f1' }), 'Bf1=K');
  assert.equal(g.chess.get('f1').type, 'k');
  assert.equal(g.hk.w.square, 'f1');
  assert.ok(!v.hiddenKingCanSwap(g, 'w', 'g1'), 'only one swap per game');
});

test('Fog of War: you only see your side; capturing the king wins', () => {
  const g = game('fog');
  const view = v.viewFor(g, 'w');
  assert.equal(view.fog.length, 32);
  assert.ok(!/[a-z]/.test(view.fen.split(' ')[0]), 'no black pieces visible at the start');
  play(g, 'e2', 'e4'); play(g, 'f7', 'f6'); play(g, 'd1', 'h5'); play(g, 'a7', 'a6'); play(g, 'h5', 'e8');
  assert.equal(g.chess.kingCaptured, 'b');
});

test('Crazyhouse: captures go to the pocket and can be dropped', () => {
  const g = game('crazyhouse');
  play(g, 'e2', 'e4'); play(g, 'd7', 'd5'); play(g, 'e4', 'd5');
  assert.equal(g.chess.pockets().w.p, 1);
  play(g, 'd8', 'd5');
  assert.equal(g.chess.move({ drop: 'p', to: 'e4' }).san, 'P@e4');
  assert.throws(() => g.chess.move({ drop: 'q', to: 'e5' }));
});

test('Every board type survives save and restore', () => {
  for (const variant of ['standard', 'fog', 'hiddenking', 'crazyhouse']) {
    const g = game(variant, (g) => { if (variant === 'hiddenking') { g.hk.w.square = 'b1'; g.hk.b.square = 'b8'; } });
    play(g, 'e2', 'e4'); play(g, 'd7', 'd5'); play(g, 'e4', 'd5');
    const b = v.restoreBoard(variant, JSON.parse(JSON.stringify(v.serializeBoard(g))));
    assert.equal(b.fen(), g.chess.fen(), variant);
    assert.deepEqual(b.history(), g.chess.history(), variant);
  }
});
