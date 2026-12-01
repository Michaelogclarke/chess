// Deadlock chess: every piece type has an ability.
const test = require('node:test');
const assert = require('node:assert/strict');
const { RulesBoard } = require('../../rules.js');

const DL = { deadlock: true, check: true };
const board = (fen, kings = { w: 'mirage', b: 'mirage' }) => { const b = new RulesBoard(DL, fen); b.kingType = { ...kings }; return b; };
const plain = (b, from) => b.legal().filter((m) => m.from === from && !m.throwTo && !m.carry && !m.charge).map((m) => m.to).sort();

test('Yamato (queen): along her normal lines, only captures or safe squares behind her own pawns', () => {
  // Pawn on a6: of the a-file squares under it, she can reach a1 (along rank 1) and a4 (diagonal).
  assert.deepEqual(plain(board('4k3/8/P7/8/8/8/8/3QK3 w - - 0 1'), 'd1'), ['a1', 'a4']);
  // A rook on h4 attacks a4, so only a1 is left.
  assert.deepEqual(plain(board('4k3/8/P7/8/7r/8/8/3QK3 w - - 0 1'), 'd1'), ['a1']);
  // Captures along her lines are always allowed; quiet moves elsewhere are not.
  const c = board('4k3/8/8/8/r7/8/3PP3/3QK3 w - - 0 1');
  assert.ok(plain(c, 'd1').includes('a4'));
  assert.ok(!plain(c, 'd1').includes('b3'));
  // After 1.e4 a6: e2 is behind the e4 pawn and on her diagonal; e3 isn't on any of her lines.
  const o = new RulesBoard(DL); o.kingType = { w: 'mirage', b: 'mirage' };
  o.move({ from: 'e2', to: 'e4' }); o.move({ from: 'a7', to: 'a6' });
  assert.deepEqual(plain(o, 'd1'), ['e2']);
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

test('Lash (bishop): captures first, then may grab a neighbouring enemy and throw it along its diagonals', () => {
  const b = board('4k3/8/8/8/1r6/2n5/8/B3K3 w - - 0 1');
  assert.ok(plain(b, 'a1').includes('c3'), 'a normal capture is still fine');
  const lash = b.legal().filter((m) => m.from === 'a1' && m.to === 'c3' && m.grab);
  assert.deepEqual([...new Set(lash.map((m) => m.grab))], ['b4'], 'the rook next to c3 can be grabbed');
  // From c3: b2, d2, d4, f6-h8, and a5 past the lifted rook. Not a1 or e5: a rook
  // there would check White's own king on e1, so those throws are illegal.
  assert.deepEqual(lash.map((m) => m.throwTo).sort(), ['a5', 'b2', 'd2', 'd4', 'f6', 'g7', 'h8']);
  b.move({ from: 'a1', to: 'c3', grab: 'b4', throwTo: 'h8' });
  assert.equal(b.get('c3').type, 'b');
  assert.equal(b.get('h8').type, 'r');
  assert.equal(b.get('b4'), undefined);
  assert.equal(b.history().at(-1), 'Bxc3(b4>h8)');
  // No neighbour, no throw.
  const c = board('4k3/8/8/8/8/2n5/8/B3K3 w - - 0 1');
  assert.equal(c.legal().some((m) => m.grab), false);
});

test('Lash: never captures the king, but can throw it, even into check; bishops check normally', () => {
  const b = board('8/8/8/8/1k6/2n5/8/B3K1R1 w - - 0 1');
  assert.equal(b.legal().some((m) => m.captured === 'k'), false, 'the king is never captured');
  b.move({ from: 'a1', to: 'c3', grab: 'b4', throwTo: 'g7' });
  assert.equal(b.get('g7').type, 'k');
  assert.equal(b.inCheck(), true, 'thrown onto the g-file with the rook on g1: check');
  assert.equal(b.history().at(-1), 'Bxc3(b4>g7)+');
  const c = board('7k/8/8/8/8/8/8/B3K3 b - - 0 1');
  assert.equal(c.inCheck(), true, 'a bishop on the king\'s diagonal gives check');
});

test('Mirage king: moves normally any time; only moves beyond a king step are teleports', () => {
  const b = board('4k3/8/8/8/8/8/8/4K3 w - - 0 1');
  b.played.w = 7;
  const king = b.legal().filter((m) => m.from === 'e1');
  assert.deepEqual(king.filter((m) => !m.teleport).map((m) => m.to).sort(), ['d1', 'd2', 'e2', 'f1', 'f2']);
  assert.ok(king.filter((m) => m.teleport).every((m) => !['d1', 'd2', 'e2', 'f1', 'f2'].includes(m.to)));
  b.move({ from: 'e1', to: 'e2' });
  assert.equal(b.teleportReady('w'), true, 'a normal step does not use the teleport');
  b.move({ from: 'e8', to: 'e7' });
  b.move({ from: 'e2', to: 'a5' });
  assert.equal(b.history().at(-1), 'K→a5');
  assert.equal(b.teleportWait('w'), 7);
});

test('Mirage king: a teleport can take an undefended piece, not a defended one', () => {
  const b = board('4k3/8/8/3n4/8/8/8/4K3 w - - 0 1');
  b.played.w = 7;
  b.move({ from: 'e1', to: 'd5' });
  assert.equal(b.get('d5').type, 'k');
  assert.equal(b.history().at(-1), 'K→xd5');
  const c = board('4k3/8/4p3/3n4/8/8/8/4K3 w - - 0 1');
  c.played.w = 7;
  assert.equal(c.legal().some((m) => m.teleport && m.to === 'd5'), false, 'the e6 pawn defends d5');
});

test('Abrams (rook): a protected piece is pushed to an unprotected square instead of captured', () => {
  const at = (b) => b.legal().filter((m) => m.from === 'a1' && m.to === 'a5').map((m) => (m.charge ? `push ${m.chargeTo} rook ${m.rookTo}` : 'capture'));
  // a5 is protected by the b6 pawn; a6 isn't, so the knight is pushed there and nothing is captured.
  const b = board('4k3/8/1p6/n7/8/8/8/R3K3 w - - 0 1');
  assert.deepEqual(at(b), ['push a6 rook a5']);
  b.move({ from: 'a1', to: 'a5', charge: true });
  assert.equal(b.get('a6').type, 'n');
  assert.equal(b.get('a5').type, 'r');
  assert.equal(b.history().at(-1), 'Ra5»a6');
  // Not protected: a normal capture.
  assert.deepEqual(at(board('4k3/8/8/n7/8/8/8/R3K3 w - - 0 1')), ['capture']);
  // Protected, and every square it could be pushed to is protected too: a normal capture.
  assert.deepEqual(at(board('r3k3/1p6/1p6/n7/8/8/8/R3K3 w - - 0 1')), ['capture']);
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
