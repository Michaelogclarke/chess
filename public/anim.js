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

// move: { from, to, san, color }. A drop (from null) pops in; anything with
// no visible start (e.g. a hidden Fog of War move) is skipped.
export function animateMove(boardEl, move) {
  const ms = animationMs();
  if (!ms || !move || !move.to || move.from === move.to) return;
  if (move.san === '•••') return;
  const slides = [];
  if (move.from) slides.push({ from: move.from, to: move.to });
  const rook = castleRook(move.san, move.color);
  if (rook) slides.push(rook);

  const square = (sq) => boardEl.querySelector(`[data-sq="${sq}"]`);
  if (!move.from) {
    const pc = square(move.to)?.querySelector('.pc');
    pc?.animate([{ transform: 'scale(0.55)', opacity: 0 }, { transform: 'scale(1)', opacity: 1 }], { duration: ms, easing: 'ease-out' });
    return;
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
    anim.onfinish = anim.oncancel = () => pc.classList.remove('moving');
  }
}
