// The rules engine behind Doorman, Teleport, Grapple, Invisible King,
// Watchtower and Hologram.
const test = require('node:test');
const assert = require('node:assert/strict');
const { RulesBoard } = require('../../rules.js');

const dests = (b, from) => b.legal().filter((m) => m.from === from && !m.throwTo).map((m) => m.to).sort();
const play = (b, list) => { for (const [from, to, extra] of list) b.move({ from, to, ...extra }); };

test('standard start: 20 moves, normal play works', () => {
  const b = new RulesBoard({ check: true });
  assert.equal(b.legal().length, 20);
  play(b, [['e2', 'e4'], ['e7', 'e5'], ['g1', 'f3']]);
  assert.deepEqual(b.history(), ['e4', 'e5', 'Nf3']);
});

test('Doorman: the side edges are joined, top and bottom are not', () => {
  const b = new RulesBoard({ wrap: true, check: true }, '4k3/8/8/8/R7/8/8/4K3 w - - 0 1');
  const rook = dests(b, 'a4');
  assert.ok(rook.includes('h4'), 'left off the a-file comes back on the h-file');
  assert.ok(rook.includes('a8') && rook.includes('a1'));
  assert.equal(rook.filter((s) => s[1] === '4').length, 7, 'whole rank, wrapping round');
  // A knight on h3 can jump to a1 / a5 / b2 / b4 across the edge.
  const n = new RulesBoard({ wrap: true, check: true }, '4k3/8/8/8/8/7N/8/4K3 w - - 0 1');
  assert.ok(['a1', 'a5', 'b2', 'b4'].every((s) => dests(n, 'h3').includes(s)));
  // Bishops wrap diagonally, and a pawn on the a-file captures on the h-file.
  const p = new RulesBoard({ wrap: true, check: true }, '4k3/8/8/8/8/7p/P7/4K3 w - - 0 1');
  assert.ok(dests(p, 'a2').includes('h3'));
});

test('Doorman: check comes across the edge too', () => {
  // Black rook on h1 attacks the white king on a1... through the edge? No: a1-h1 are adjacent across it.
  const b = new RulesBoard({ wrap: true, check: true }, '4k3/8/8/8/8/8/8/K6r w - - 0 1');
  assert.equal(b.inCheck(), true);
  assert.ok(!dests(b, 'a1').includes('b1'), 'b1 is still on the rook\'s rank');
});

test('Teleport: after 10 moves the king may jump to any empty square; not while attacked; captures win', () => {
  const b = new RulesBoard({ teleport: true, royalKings: true });
  const shuffle = [['g1', 'f3'], ['g8', 'f6'], ['f3', 'g1'], ['f6', 'g8']];
  for (let i = 0; i < 5; i++) play(b, shuffle); // 10 moves each... minus: 4 moves x5 = 20 plies = 10 each
  assert.equal(b.teleportReady('w'), true);
  const tp = b.legal().filter((m) => m.teleport);
  assert.ok(tp.some((m) => m.to === 'e5'));
  b.move({ from: 'e1', to: 'e5' });
  assert.equal(b.get('e5').type, 'k');
  assert.match(b.history().at(-1), /K→e5/);
  assert.equal(b.teleportReady('w'), false);
  assert.equal(b.teleportWait('w'), 10);
  // No check: the white king can be captured, and that wins.
  play(b, [['d7', 'd6'], ['e5', 'e6']]); // white king walks next to pawns
  b.move({ from: 'f7', to: 'e6' });
  assert.equal(b.kingCaptured, 'w');
});

test('Teleport: an attacked king cannot teleport', () => {
  const b = new RulesBoard({ teleport: true, royalKings: true }, '4k3/8/8/8/8/8/8/r3K3 w - - 0 1');
  b.played = { w: 10, b: 10 };
  assert.equal(b.legal().some((m) => m.teleport), false);
});

test('Grapple: move in and throw the piece on with your own pattern', () => {
  const b = new RulesBoard({ check: true, throwCooldown: 0 }, '4k3/8/8/3p4/8/4N3/8/4K3 w - - 0 1');
  const throws = b.legal().filter((m) => m.from === 'e3' && m.to === 'd5' && m.throwTo).map((m) => m.throwTo).sort();
  // Knight L-shapes from d5 to empty squares (pawns can't land on rank 1/8).
  assert.deepEqual(throws, ['b4', 'b6', 'c3', 'c7', 'e3', 'e7', 'f4', 'f6']);
  b.move({ from: 'e3', to: 'd5', throwTo: 'f6' });
  assert.equal(b.get('d5').type, 'n');
  assert.deepEqual(b.get('f6'), { type: 'p', color: 'b' });
  assert.equal(b.history().at(-1), 'Nxd5>f6');
});

test('Grapple: kings are never thrown, and the cooldown counts your moves', () => {
  const b = new RulesBoard({ check: true, throwCooldown: 3 }, 'r3k3/8/8/8/8/8/8/R3K3 w - - 0 1');
  assert.equal(b.legal().some((m) => m.throwTo), true, 'rook can throw the rook');
  b.move({ from: 'a1', to: 'a8', throwTo: 'a4' });
  assert.equal(b.throwWait('w'), 3);
  play(b, [['e8', 'd7'], ['e1', 'e2'], ['d7', 'c6'], ['e2', 'e1'], ['c6', 'c5'], ['e1', 'e2'], ['c5', 'c4']]);
  assert.equal(b.throwWait('w'), 0, 'three moves later it is ready again');
  assert.equal(b.throwReady('w'), true);
  // A king is captured normally, never thrown (and in check rules can't be taken anyway).
  const k = new RulesBoard({ check: true, throwCooldown: 0 }, '4k3/4R3/8/8/8/8/8/4K3 b - - 0 1');
  assert.equal(k.legal().some((m) => m.captured === 'k'), false);
});

test('Grapple: a throw must not leave your own king in check', () => {
  // The white knight on e2 is pinned by the rook on e8; throwing would expose the king.
  const b = new RulesBoard({ check: true, throwCooldown: 0 }, '4r2k/8/8/8/8/3p4/4N3/4K3 w - - 0 1');
  assert.equal(b.legal().some((m) => m.from === 'e2'), false);
});

test('Invisible King: the enemy king is not there for you, and moving through it captures it', () => {
  const b = new RulesBoard({ invisible: true, royalKings: true }, '8/8/8/8/4k3/8/8/4R1K1 w - - 0 1');
  // White doesn't see the black king on e4, so the rook "can" go to e8...
  assert.ok(dests(b, 'e1').includes('e8'));
  b.move({ from: 'e1', to: 'e8' });
  // ...but it runs into the king on e4 and captures it.
  assert.equal(b.kingCaptured, 'b');
  assert.equal(b.get('e4').type, 'r');
  assert.equal(b.get('e8'), undefined);
});

test('Invisible King: no check, so pinned pieces may move', () => {
  const b = new RulesBoard({ invisible: true, royalKings: true }, '4r1k1/8/8/8/8/8/4B3/4K3 w - - 0 1');
  assert.ok(dests(b, 'e2').length > 0);
});

test('Watchtower: blocks, reveals kings on its diagonals, either player moves it', () => {
  const b = new RulesBoard({ invisible: true, royalKings: true, tower: true, towerStart: 'd4' }, '6k1/8/8/8/8/8/8/1K6 w - - 0 1');
  // b1 and... d4's diagonals: a1-h8 and a7-g1. The white king on b1 is not on them; g8 isn't either.
  assert.equal(b.kingHidden(b.kings('w')[0]), true);
  // White moves the tower to f6 (on the g7-a1 line? no: d4-e5-f6), now it sees g7/h8 and e7/d8...
  const towerMoves = b.legal('w').filter((m) => m.tower).map((m) => m.to);
  assert.ok(towerMoves.includes('f6'));
  b.move({ from: 'd4', to: 'f6' });
  assert.equal(b.history().at(-1), 'Tf6');
  // Black can move it too.
  assert.ok(b.legal('b').some((m) => m.tower));
  // Put the black king on the tower's diagonal: now visible to White.
  b.move({ from: 'g8', to: 'g7' });
  assert.equal(b.kingHidden(b.kings('b')[0]), false);
  // The tower can't be captured and blocks: a rook can't pass through it.
  const r = new RulesBoard({ tower: true, towerStart: 'd4' }, '4k3/8/8/8/R7/8/8/4K3 w - - 0 1');
  assert.deepEqual(dests(r, 'a4').filter((s) => s[1] === '4'), ['b4', 'c4']);
});

test('Watchtower: a king on its diagonal is seen, so the tower cannot pass through it', () => {
  const b = new RulesBoard({ invisible: true, royalKings: true, tower: true, towerStart: 'c1' }, '8/8/8/8/5k2/8/8/K7 w - - 0 1');
  assert.equal(b.kingHidden(b.kings('b')[0]), false, 'c1-d2-e3-f4: the tower sees the black king');
  const to = b.legal('w').filter((m) => m.tower).map((m) => m.to);
  assert.ok(to.includes('e3') && !to.includes('g5'), 'the king blocks the tower');
  // White's own king on a1 is on no tower diagonal: still hidden from Black.
  assert.equal(b.kingHidden(b.kings('w')[0]), true);
});

test('boards survive being saved and loaded', () => {
  const b = new RulesBoard({ teleport: true, royalKings: true });
  play(b, [['e2', 'e4'], ['e7', 'e5']]);
  const c = RulesBoard.fromJSON(JSON.parse(JSON.stringify(b.toJSON())));
  assert.equal(c.fen(), b.fen());
  assert.deepEqual(c.history(), b.history());
  assert.deepEqual(c.played, { w: 1, b: 1 });
});
