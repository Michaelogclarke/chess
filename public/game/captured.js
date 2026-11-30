// Captured pieces and material lead beside each player.
// Part of the game page; reads shared game state through `ctx` (see app.js).
const $ = (id) => document.getElementById(id);

export function setupCaptured(ctx) {
  // ---------- captured pieces and material balance ----------
  // Worked out from the position being shown: whatever is missing from each
  // side's starting set was captured by the other side.
  const START_SET = { p: 8, n: 2, b: 2, r: 2, q: 1 };
  const VALUE = { p: 1, n: 3, b: 3, r: 5, q: 9 };
  function renderCaptured(board) {
    const off = ['crazyhouse', 'fog'].includes(ctx.state.variant);
    const count = { w: { p: 0, n: 0, b: 0, r: 0, q: 0 }, b: { p: 0, n: 0, b: 0, r: 0, q: 0 } };
    let material = { w: 0, b: 0 };
    for (const p of board.board().flat()) {
      if (!p || p.type === 'k') continue;
      count[p.color][p.type]++;
      material[p.color] += VALUE[p.type];
    }
    const bottom = ctx.orientation(), top = bottom === 'w' ? 'b' : 'w';
    for (const [id, c] of [['top-player', top], ['bottom-player', bottom]]) {
      const el = $(id).querySelector('.captured');
      el.innerHTML = '';
      if (off) continue;
      const them = c === 'w' ? 'b' : 'w';
      // Pieces this player has taken, cheapest first (promotions can push a count above the start set).
      for (const t of ['p', 'n', 'b', 'r', 'q']) {
        for (let i = 0; i < Math.max(0, START_SET[t] - count[them][t]); i++) {
          const img = document.createElement('img');
          img.src = ctx.pieceUrl(them, t);
          img.alt = '';
          el.appendChild(img);
        }
      }
      const lead = material[c] - material[them];
      if (lead > 0) el.insertAdjacentHTML('beforeend', `<span class="lead">+${lead}</span>`);
    }
  }

  return { renderCaptured };
}
