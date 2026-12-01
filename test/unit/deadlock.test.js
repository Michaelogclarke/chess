// Deadlock chess: every piece type has an ability.
const test = require('node:test');
const assert = require('node:assert/strict');
const { RulesBoard } = require('../../rules.js');

const DL = { deadlock: true, check: true };
const board = (fen, kings = { w: 'mirage', b: 'mirage' }) => { const b = new RulesBoard(DL, fen); b.kingType = { ...kings }; return b; };
const plain = (b, from) => b.legal().filter((m) => m.from === from && !m.throwTo && !m.carry && !m.charge).map((m) => m.to).sort();

test('Yamato (queen): only captures, attacks, or protected squares behind your pawns', () => {
  const b = board('4k3/8/8/8/8/8/3PP3/3QK3 w - - 0 1');
  const q = plain(b, 'd1');
  // Only a4 is allowed: from there the queen attacks the king on e8. Nothing else
  // attacks or captures, and the squares behind the pawns (d1, e1) are taken.
  assert.deepEqual(q, ['a4']);
  // With a black rook on a4, Qd1-a4 captures and Qd1-c2? attacks? c2 is behind no pawn (c-file has none).
  const c = board('4k3/8/8/8/r7/8/3PP3/3QK3 w - - 0 1');
  const moves = plain(c, 'd1');
  assert.ok(moves.includes('a4'), 'capture is always allowed');
  assert.ok(moves.includes('b3'), 'from b3 the queen attacks the rook on a4');
  assert.ok(!moves.includes('f3'), 'f3 attacks nothing and is not behind a pawn');
  // Behind a pawn and protected: queen on d1, pawn on e3, e2 protected by the king.
  const d = board('4k3/8/8/8/8/4P3/8/3QK3 w - - 0 1');
  assert.ok(plain(d, 'd1').includes('e2'));
});

test('Dynamo (knight): brings a piece from beside it on the same jump', () => {
  const b = board('4k3/8/8/8/8/8/3PN3/4K3 w - - 0 1');
  const carry = b.legal().filter((m) => m.from === 'e2' && m.to === 'f4' && m.carry);
  // Knight e2-f4 is +1,+2: the d2 pawn goes to e4, the e1 king to f3.
  assert.deepEqual(carry.map((m) => `${m.carry}-${m.carryTo}`).sort(), ['d2-e4', 'e1-f3']);
  b.move({ from: 'e2', to: 'f4', carry: 'd2' });
  assert.equal(b.get('e4').type, 'p');
  assert.equal(b.get('d2'), undefined);
  assert.equal(b.history().at(-1), 'Nf4&e4');
});

test('Lash (bishop): captures, or moves in and throws the piece on along the diagonal', () => {
  const b = board('4k3/8/8/8/8/2n5/8/B3K3 w - - 0 1');
  const throws = b.legal().filter((m) => m.from === 'a1' && m.to === 'c3' && m.throwTo).map((m) => m.throwTo);
  assert.deepEqual(throws, ['d4', 'e5', 'f6', 'g7', 'h8']);
  b.move({ from: 'a1', to: 'c3', throwTo: 'f6' });
  assert.equal(b.get('c3').type, 'b');
  assert.equal(b.get('f6').type, 'n');
  assert.equal(b.history().at(-1), 'Bxc3>f6');
});

test('Lash: a bishop never checks the king; it grabs and throws it instead, into check if it likes', () => {
  const b = board('8/8/8/8/8/2k5/8/B3K1R1 w - - 0 1');
  assert.equal(b.kingAttacked('b'), false, 'a bishop line is not check');
  const grab = b.legal().filter((m) => m.from === 'a1' && m.to === 'c3' && m.grabKing).map((m) => m.throwTo);
  assert.deepEqual(grab, ['d4', 'e5', 'f6', 'g7', 'h8']);
  assert.equal(b.legal().some((m) => m.captured === 'k'), false, 'the king is never captured');
  b.move({ from: 'a1', to: 'c3', throwTo: 'g7' });
  assert.equal(b.get('g7').type, 'k');
  assert.equal(b.inCheck(), true, 'thrown onto the g-file with the rook on g1: check');
  assert.match(b.history().at(-1), /^Bc3>g7\+$/);
});

test('Abrams (rook): charges and shoves a piece until it is unprotected, capturing nothing', () => {
  // Black knight on a5 is protected by the b6 pawn; shoved to a6 it is still protected? b7... use a clear case.
  const b = board('4k3/8/1p6/n7/8/8/8/R3K3 w - - 0 1');
  const charge = b.legal().find((m) => m.from === 'a1' && m.charge);
  // a5 is protected by b6; pushed to a6 nothing protects it (pawns protect diagonally forward: b6 protects a5/c5).
  assert.equal(charge.to, 'a5');
  assert.equal(charge.chargeTo, 'a6');
  assert.equal(charge.rookTo, 'a5');
  b.move({ from: 'a1', to: 'a5', charge: true });
  assert.equal(b.get('a6').type, 'n');
  assert.equal(b.get('a5').type, 'r');
  assert.equal(b.history().at(-1), 'Ra5»a6');
  // Normal captures still work.
  const c = board('4k3/8/8/n7/8/8/8/R3K3 w - - 0 1');
  assert.ok(plain(c, 'a1').includes('a5'));
});

test('Mirage king: teleport every 7 moves, never while in check', () => {
  const b = board('4k3/8/8/8/8/8/8/4K3 w - - 0 1', { w: 'mirage', b: 'holiday' });
  assert.equal(b.teleportWait('w'), 7);
  b.played.w = 7;
  assert.ok(b.legal().some((m) => m.teleport && m.to === 'a5'));
  const c = board('4k3/8/8/8/8/8/8/r3K3 w - - 0 1', { w: 'mirage', b: 'mirage' });
  c.played.w = 7;
  assert.equal(c.legal().some((m) => m.teleport), false);
});

test('Holiday king: every 3 moves, jump over a neighbour like checkers, taking an enemy', () => {
  const b = board('4k3/8/8/8/8/8/3pP3/4K3 w - - 0 1', { w: 'holiday', b: 'mirage' });
  assert.equal(b.legal().some((m) => m.jump), false, 'not ready yet');
  b.played.w = 3;
  const jumps = b.legal().filter((m) => m.jump).map((m) => `${m.jump}-${m.to}`).sort();
  assert.deepEqual(jumps, ['d2-c3', 'e2-e3']);
  b.move({ from: 'e1', to: 'c3' });
  assert.equal(b.get('d2'), undefined, 'the black pawn was taken');
  assert.equal(b.history().at(-1), 'K^c3xd2');
  assert.equal(b.jumpWait('w'), 3);
});
