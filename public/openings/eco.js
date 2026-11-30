// The opening library: ~12,000 named lines from eco.json
// (hayatbiralem/eco.json, MIT licence), built by scripts/build-eco.js.
let loading = null;

// Loads once; resolves to { lines: [{ i, eco, name, moves, sans }], byMoves }.
export function loadEco() {
  loading ??= fetch('/openings/eco.json')
    .then((r) => r.json())
    .then((d) => {
      const lines = d.lines.map(([eco, name, moves], i) => ({ i, eco, name, moves, sans: moves.split(' ') }));
      const byMoves = new Map(lines.map((l) => [l.moves, l]));
      return { lines, byMoves, source: d.source };
    });
  return loading;
}

// The name of the opening reached after these moves: the longest named
// line that the game follows.
export function openingFor(eco, history) {
  for (let n = history.length; n > 0; n--) {
    const hit = eco.byMoves.get(history.slice(0, n).join(' '));
    if (hit) return hit;
  }
  return null;
}

// Search by name, ECO code or moves. "1.e4 c5 2.Nf3" and "Defence" both work.
export function search(eco, query, limit = 60) {
  const tokens = query.toLowerCase()
    .replace(/defence/g, 'defense')
    .split(/\s+/)
    .map((t) => t.replace(/^\d+\.+/, ''))
    .filter(Boolean);
  if (!tokens.length) return { total: 0, results: [] };
  // A move sequence ("1.e4 c6 2.d4"): lines that start with exactly those moves.
  const seq = tokens.join(' ');
  let hits = eco.lines.filter((l) => (l.moves.toLowerCase() + ' ').startsWith(seq + ' '));
  if (hits.length) {
    hits.sort((a, b) => a.sans.length - b.sans.length || a.eco.localeCompare(b.eco));
    return { total: hits.length, results: hits.slice(0, limit) };
  }
  for (const l of eco.lines) {
    const hay = (l.eco + ' ' + l.name + ' ' + l.moves).toLowerCase();
    if (tokens.every((t) => hay.includes(t))) hits.push(l);
  }
  // Main lines first: shorter sequences, then by ECO code.
  hits.sort((a, b) => a.sans.length - b.sans.length || a.eco.localeCompare(b.eco));
  return { total: hits.length, results: hits.slice(0, limit) };
}

// Opening families ("Sicilian Defense", ...) with how many lines each has.
export function families(eco) {
  const count = new Map();
  for (const l of eco.lines) {
    const f = l.name.split(':')[0].trim();
    count.set(f, (count.get(f) || 0) + 1);
  }
  return [...count].sort((a, b) => b[1] - a[1]);
}
