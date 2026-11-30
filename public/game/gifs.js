// GIF reactions: your own GIF collection, sending GIFs, victory GIF.
// Part of the game page; reads shared game state through `ctx` (see app.js).
const $ = (id) => document.getElementById(id);

export function setupGifs(ctx) {
  // ---------- GIF reactions ----------
  const GIF_KEY = 'chess-gifs';
  function loadGifs() {
    try { return { list: [], victory: null, ...JSON.parse(localStorage.getItem(GIF_KEY) || '{}') }; } catch { return { list: [], victory: null }; }
  }
  function saveGifs(g) { try { localStorage.setItem(GIF_KEY, JSON.stringify(g)); } catch {} }

  // Turn a GIPHY page link into its image link; pass direct image links through.
  function normalizeGif(raw) {
    let u;
    try { u = new URL(raw.trim()); } catch { return null; }
    if (u.protocol !== 'https:') return null;
    if (/(^|\.)giphy\.com$/.test(u.hostname) && !/^(media\d?|i)\./.test(u.hostname)) {
      const id = u.pathname.split('/').filter(Boolean).pop()?.split('-').pop();
      return id && /^[A-Za-z0-9]+$/.test(id) ? `https://media.giphy.com/media/${id}/giphy.gif` : null;
    }
    if (/^(media\d?\.giphy\.com|i\.giphy\.com|media\.tenor\.com|c\.tenor\.com)$/.test(u.hostname) && /\.(gif|webp)$/i.test(u.pathname)) {
      return u.origin + u.pathname;
    }
    return null;
  }

  function renderGifPanel() {
    const g = loadGifs();
    const grid = $('gif-grid');
    grid.innerHTML = '';
    for (const url of g.list) {
      const cell = document.createElement('div');
      cell.className = 'gif-cell';
      const img = document.createElement('img');
      img.src = url; img.alt = 'GIF'; img.loading = 'lazy';
      img.onclick = () => { ctx.socket.emit('gif', { url }); $('gif-panel').hidden = true; };
      const star = document.createElement('button');
      star.className = 'gif-star' + (g.victory === url ? ' on' : '');
      star.textContent = '★';
      star.title = g.victory === url ? 'Your victory GIF' : 'Make this your victory GIF';
      star.onclick = () => { const x = loadGifs(); x.victory = x.victory === url ? null : url; saveGifs(x); renderGifPanel(); };
      const del = document.createElement('button');
      del.className = 'gif-del';
      del.textContent = '✕';
      del.title = 'Remove';
      del.onclick = () => { const x = loadGifs(); x.list = x.list.filter((v) => v !== url); if (x.victory === url) x.victory = null; saveGifs(x); renderGifPanel(); };
      cell.append(img, star, del);
      grid.appendChild(cell);
    }
    $('gif-empty').hidden = g.list.length > 0;
  }

  $('gif-btn').onclick = () => { $('gif-panel').hidden = !$('gif-panel').hidden; if (!$('gif-panel').hidden) renderGifPanel(); };
  $('gif-close').onclick = () => { $('gif-panel').hidden = true; };
  $('gif-add').addEventListener('submit', (e) => {
    e.preventDefault();
    const url = normalizeGif($('gif-url').value);
    $('gif-err').hidden = !!url;
    if (!url) { $('gif-err').textContent = "That doesn't look like a GIPHY or Tenor GIF link."; return; }
    const g = loadGifs();
    if (!g.list.includes(url)) g.list.unshift(url);
    g.list = g.list.slice(0, 40);
    saveGifs(g);
    $('gif-url').value = '';
    renderGifPanel();
  });

  const gifTimers = {};
  ctx.socket.on('gif', ({ color, url }) => {
    if (color !== ctx.myColor && !window.settings.get('gifs')) return;
    const where = color === ctx.orientation() ? 'bottom' : 'top';
    const el = $('gif-pop-' + where);
    el.innerHTML = '';
    const img = document.createElement('img');
    img.src = url; img.alt = 'GIF reaction';
    el.appendChild(img);
    el.hidden = false;
    clearTimeout(gifTimers[where]);
    gifTimers[where] = setTimeout(() => { el.hidden = true; el.innerHTML = ''; }, 5000);
  });
  ctx.socket.on('gif-error', (msg) => { $('gif-err').textContent = msg; $('gif-err').hidden = false; });

  // Victory GIF: sent once when you win.
  let victorySentFor = null;
  function maybeVictoryGif() {
    if (!ctx.state || ctx.state.status !== 'over' || !ctx.myColor) return;
    const won = (ctx.state.result === '1-0' && ctx.myColor === 'w') || (ctx.state.result === '0-1' && ctx.myColor === 'b');
    const key = ctx.positionsKey + ctx.state.result;
    if (!won || victorySentFor === key || !ctx.state.moves.length) return;
    victorySentFor = key;
    const v = loadGifs().victory;
    if (v) ctx.socket.emit('gif', { url: v });
  }

  return { maybeVictoryGif };
}
