// Repertoire progress with spaced repetition (Leitner boxes).
// Saved in this browser, and for logged-in players also on the server, so
// it follows you between devices. Your own lines are stored here too.

const KEY = 'chess-reps';
const DAY = 24 * 3600 * 1000;
// Days until a line comes back, by box. Box 0 = brand new.
export const INTERVAL_DAYS = [0, 1, 3, 7, 14, 30, 60];
export const MASTERED_BOX = 4;

let data = load();
let loggedIn = false;
let saveTimer = null;

function load() {
  try {
    const d = JSON.parse(localStorage.getItem(KEY) || '{}');
    return { progress: d.progress || {}, custom: Array.isArray(d.custom) ? d.custom : [] };
  } catch {
    return { progress: {}, custom: [] };
  }
}

function persist() {
  try { localStorage.setItem(KEY, JSON.stringify(data)); } catch {}
  if (!loggedIn) return;
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    fetch('/api/reps', {
      method: 'PUT', credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(data),
    }).catch(() => {});
  }, 800);
}

// Combine two copies (browser + server): newest result wins per line;
// your own lines are joined by id.
function merge(a, b) {
  const progress = { ...a.progress };
  for (const [k, v] of Object.entries(b.progress || {})) {
    if (!progress[k] || (v.last || 0) > (progress[k].last || 0)) progress[k] = v;
  }
  const custom = [...a.custom];
  for (const line of b.custom || []) if (!custom.some((x) => x.id === line.id)) custom.push(line);
  return { progress, custom };
}

// Called once the page knows whether you're logged in.
export async function syncWithServer(isLoggedIn) {
  loggedIn = isLoggedIn;
  if (!loggedIn) return;
  try {
    const res = await fetch('/api/reps', { credentials: 'same-origin' });
    if (!res.ok) return;
    const server = await res.json();
    data = merge(data, server.data || { progress: {}, custom: [] });
    persist();
  } catch {}
}

export const entry = (key) => data.progress[key] || null;

// 'new' | 'due' | 'learning' | 'mastered'
export function status(key, now = Date.now()) {
  const e = entry(key);
  if (!e) return 'new';
  if (e.due <= now) return 'due';
  return e.box >= MASTERED_BOX ? 'mastered' : 'learning';
}

// Record a finished run through a line. `perfect` = no mistakes.
export function record(key, perfect, now = Date.now()) {
  const e = data.progress[key] || { box: 0, reviews: 0, lapses: 0 };
  e.box = perfect ? Math.min(e.box + 1, INTERVAL_DAYS.length - 1) : 1;
  if (!perfect) e.lapses++;
  e.reviews++;
  e.last = now;
  e.due = now + INTERVAL_DAYS[e.box] * DAY;
  data.progress[key] = e;
  persist();
  return e;
}

export function resetLine(key) {
  delete data.progress[key];
  persist();
}

// ---------- your own lines ----------
export const customLines = () => data.custom.slice();

export function addCustomLine({ name, color, moves }) {
  const id = 'c' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
  data.custom.push({ id, name, color, moves });
  persist();
  return id;
}

export function deleteCustomLine(id) {
  data.custom = data.custom.filter((l) => l.id !== id);
  for (const k of Object.keys(data.progress)) if (k.endsWith('/' + id)) delete data.progress[k];
  persist();
}
