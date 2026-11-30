// Every opening line must be legal chess and end on a move by the side you train.
const test = require('node:test');
const assert = require('node:assert/strict');
const { Chess } = require('chess.js');

test('opening courses: every line is legal and ends on your move', async () => {
  const { COURSES } = await import('../../public/openings/courses.js');
  const ids = new Set();
  for (const course of COURSES) {
    for (const line of course.lines) {
      const key = course.id + '/' + line.id;
      assert.ok(!ids.has(key), 'duplicate line id ' + key);
      ids.add(key);
      const chess = new Chess();
      const moves = line.moves.split(' ');
      for (const san of moves) {
        assert.doesNotThrow(() => chess.move(san), `${key}: illegal move ${san} after ${chess.history().join(' ')}`);
      }
      const lastMover = moves.length % 2 === 1 ? 'w' : 'b';
      assert.equal(lastMover, course.color, `${key} should end on a ${course.color === 'w' ? 'White' : 'Black'} move`);
    }
  }
});
