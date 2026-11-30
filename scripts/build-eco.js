// Builds public/openings/eco.json, the opening library, from the eco.json
// data set (https://github.com/hayatbiralem/eco.json, MIT licence).
//
//   git clone --depth 1 https://github.com/hayatbiralem/eco.json /tmp/eco.json
//   node scripts/build-eco.js /tmp/eco.json
//
// Output: { source, lines: [[eco, name, "e4 c5 Nf3 ..."], ...] } sorted by ECO
// code then moves. Every line is replayed with chess.js; illegal ones are dropped.
const fs = require('fs');
const path = require('path');
const { execSync } = require('child_process');

(async () => {
  const { Chess } = await import('chess.js');
  const dir = process.argv[2];
  if (!dir) throw new Error('usage: node scripts/build-eco.js <path to eco.json clone>');
  const all = [];
  for (const l of 'ABCDE') all.push(...Object.values(JSON.parse(fs.readFileSync(path.join(dir, `eco${l}.json`), 'utf8'))));

  const byMoves = new Map();
  let dropped = 0;
  for (const e of all) {
    const sans = e.moves.split(/\s+/).filter((t) => t && !/^\d+\.+$/.test(t));
    const chess = new Chess();
    try { for (const s of sans) chess.move(s); } catch { dropped++; continue; }
    const moves = chess.history().join(' '); // normalised SAN
    if (!moves || byMoves.has(moves)) continue; // first name wins for duplicates
    byMoves.set(moves, [e.eco, e.name.trim(), moves]);
  }
  const lines = [...byMoves.values()].sort((a, b) => a[0].localeCompare(b[0]) || a[2].localeCompare(b[2]));
  let commit = '';
  try { commit = execSync('git rev-parse --short HEAD', { cwd: dir }).toString().trim(); } catch {}
  const out = { source: `hayatbiralem/eco.json${commit ? '@' + commit : ''} (MIT licence)`, lines };
  fs.writeFileSync(path.join(__dirname, '..', 'public', 'openings', 'eco.json'), JSON.stringify(out));
  console.log(`${lines.length} lines written, ${dropped} illegal dropped, ${all.length - lines.length - dropped} duplicates merged`);
})().catch((e) => { console.error(e.message); process.exit(1); });
