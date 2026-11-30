// In-game chat with quick phrases.
// Part of the game page; reads shared game state through `ctx` (see app.js).
const $ = (id) => document.getElementById(id);

export function setupChat(ctx) {
  // ---------- in-game chat ----------
  let chatLog = [];
  function renderChat() {
    const box = $('chat');
    const show = !!window.settings.get('chat') && ctx.state && (ctx.myColor || chatLog.length) && !ctx.state.archived;
    box.hidden = !show;
    if (!show) return;
    // Spectators read along; only the players can write.
    $('chat-form').hidden = $('quick-chat').hidden = !ctx.myColor;
    const ol = $('chat-log');
    ol.innerHTML = '';
    for (const m of chatLog) {
      const li = document.createElement('li');
      li.className = m.color === ctx.myColor ? 'mine' : '';
      const who = document.createElement('strong');
      who.textContent = (m.color === ctx.myColor ? 'You' : m.name) + ': ';
      li.append(who, m.text); // text only: never HTML
      ol.appendChild(li);
    }
    ol.hidden = !chatLog.length;
    ol.scrollTop = ol.scrollHeight;
  }
  ctx.socket.on('chat-history', (msgs) => { chatLog = msgs || []; renderChat(); });
  ctx.socket.on('chat', (m) => {
    chatLog = [...chatLog, m].slice(-50);
    if (m.color !== ctx.myColor && window.settings.get('chat')) window.playSound('notify');
    renderChat();
  });
  ctx.socket.on('chat-error', (msg) => window.showToast?.(msg, 3000));
  const sendChat = (text) => { if (text.trim()) ctx.socket.emit('chat', text); };
  $('chat-form').addEventListener('submit', (e) => { e.preventDefault(); sendChat($('chat-input').value); $('chat-input').value = ''; });
  $('quick-chat').addEventListener('click', (e) => { const b = e.target.closest('button'); if (b) sendChat(b.textContent); });
  document.addEventListener('settings-change', (e) => { if (e.detail.key === 'chat') renderChat(); });

  return { renderChat };
}
