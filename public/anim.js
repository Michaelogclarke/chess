// Piece movement animation, shared by the game page and the analysis board.
// Uses the Web Animations API: the board is drawn in its final position, then
// the moved piece is slid from where it came from (no layout work per frame).

const SPEEDS = { none: 0, fast: 110, normal: 200, slow: 360 };
export const animationMs = () => SPEEDS[window.settings?.get('animation')] ?? SPEEDS.normal;

// The rook's journey for a castling move, from the king's colour and SAN.
function castleRook(san, color) {
  if (!san || !san.startsWith('O-O')) return null;
  const rank = color === 'w' ? '1' : '8';
  return san.startsWith('O-O-O') ? { from: 'a' + rank, to: 'd' + rank } : { from: 'h' + rank, to: 'f' + rank };
}

// Pieces currently drawn on the board ({ square: background-image }), taken
// just before the board is redrawn so a captured piece can fade out.
export function snapshotPieces(boardEl) {
  const out = new Map();
  for (const sq of boardEl.querySelectorAll('.sq')) {
    const pc = sq.querySelector('.pc');
    if (pc) out.set(sq.dataset.sq, pc.style.backgroundImage);
  }
  return out;
}

// The slide in progress, so it can carry on if the board is redrawn mid-move
// (e.g. when the server confirms the move a few milliseconds later).
let current = null; // { move, before, start, ms }

function fadeOut(boardEl, square, image, ms, elapsed = 0) {
  const sq = boardEl.querySelector(`[data-sq="${square}"]`);
  if (!sq || !image) return;
  const ghost = document.createElement('span');
  ghost.className = 'pc captured-ghost';
  ghost.style.backgroundImage = image;
  sq.appendChild(ghost);
  const anim = ghost.animate([{ opacity: 1, transform: 'scale(1)' }, { opacity: 0, transform: 'scale(0.85)' }], { duration: ms, easing: 'ease-in' });
  anim.currentTime = elapsed;
  anim.onfinish = () => ghost.remove();
}

// move: { from, to, san, color }. A drop (from null) pops in; anything with
// no visible start (e.g. a hidden Fog of War move) is skipped. `before` (from
// snapshotPieces) lets a captured piece fade out where it stood.
export function animateMove(boardEl, move, before, elapsed = 0) {
  const ms = elapsed ? current.ms : animationMs();
  if (!elapsed) current = ms ? { move, before, start: performance.now(), ms } : null;
  if (!ms || !move || !move.to || move.from === move.to) return;
  if (move.san === '•••') return;
  const slides = [];
  if (move.from) slides.push({ from: move.from, to: move.to });
  const rook = castleRook(move.san, move.color);
  if (rook) slides.push(rook);

  const square = (sq) => boardEl.querySelector(`[data-sq="${sq}"]`);
  if (!move.from) {
    const pc = square(move.to)?.querySelector('.pc');
    const pop = pc?.animate([{ transform: 'scale(0.55)', opacity: 0 }, { transform: 'scale(1)', opacity: 1 }], { duration: ms, easing: 'ease-out' });
    if (pop) pop.currentTime = elapsed;
    return;
  }
  // Captures: the piece on the target square, or the pawn taken en passant.
  if (before && move.from) {
    const moving = before.get(move.from);
    if (before.has(move.to) && before.get(move.to) !== moving) fadeOut(boardEl, move.to, before.get(move.to), ms, elapsed);
    else if (/\/[wb]P\.svg/.test(moving || '') && move.from[0] !== move.to[0]) {
      const passed = move.to[0] + move.from[1]; // en passant: the pawn beside
      if (before.has(passed) && !boardEl.querySelector(`[data-sq="${passed}"] .pc`)) fadeOut(boardEl, passed, before.get(passed), ms, elapsed);
    }
  }
  for (const { from, to } of slides) {
    const fromEl = square(from), toEl = square(to);
    const pc = toEl?.querySelector('.pc');
    if (!fromEl || !pc) continue;
    const a = fromEl.getBoundingClientRect(), b = toEl.getBoundingClientRect();
    const dx = a.left - b.left, dy = a.top - b.top;
    pc.classList.add('moving'); // above other pieces while it travels
    const anim = pc.animate(
      [{ transform: `translate(${dx}px, ${dy}px)` }, { transform: 'translate(0, 0)' }],
      { duration: ms, easing: 'cubic-bezier(0.25, 0.1, 0.25, 1)' });
    anim.currentTime = elapsed;
    anim.onfinish = anim.oncancel = () => pc.classList.remove('moving');
  }
}

// After redrawing the board for the same position, carry on any slide that
// hadn't finished, from where it had got to.
export function continueAnimation(boardEl) {
  if (!current) return;
  const elapsed = performance.now() - current.start;
  if (elapsed >= current.ms) { current = null; return; }
  animateMove(boardEl, current.move, current.before, Math.max(1, elapsed));
}
