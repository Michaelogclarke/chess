// Opponent left: claim the win or a draw.
// Part of the game page; reads shared game state through `ctx` (see app.js).
const $ = (id) => document.getElementById(id);

export function setupClaim(ctx) {
  // ---------- opponent left: claim the win or a draw ----------
  function renderClaim(show) {
    let box = $('claim');
    if (!show) { if (box) { box.hidden = true; delete box.dataset.dismissed; } return; }
    if (!box) {
      box = document.createElement('div');
      box.id = 'claim';
      box.className = 'card offer';
      box.innerHTML = `<span>Your opponent has been gone for over a minute.</span>
        <div class="btns"><button class="primary" data-k="win">Claim victory</button><button data-k="draw">Call it a draw</button>
        <button data-k="wait">Keep waiting</button></div>`;
      box.addEventListener('click', (e) => {
        const k = e.target.closest('button')?.dataset.k;
        if (k === 'wait') { box.hidden = true; box.dataset.dismissed = '1'; }
        else if (k) ctx.socket.emit('claim', k);
      });
      $('status').after(box);
    }
    if (box.dataset.dismissed) return;
    box.hidden = false;
  }

  return { renderClaim };
}
