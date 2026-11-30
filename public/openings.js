// Opening trainer: learn and drill repertoire lines with spaced repetition.
import { Chess } from '/vendor/chess.js';
import { COURSES, MY_COURSE_ID } from '/openings/courses.js';
import * as reps from '/openings/reps.js';
import { animateMove, snapshotPieces, continueAnimation } from '/anim.js';
import { loadEco, openingFor, search, families } from '/openings/eco.js';

const $ = (id) => document.getElementById(id);
const boardEl = $('board');
const pieceUrl = (c, t) => window.settings.pieceUrl(c, t);
const NEW_PER_SESSION = 5;
const OPPONENT_DELAY = 450; // ms before the opponent's reply, so you can see it
let eco = null; // the opening library, once loaded
const LIBRARY = { id: 'eco', name: 'Opening library', noRecord: true };

// ---------- courses (built-in + your own) ----------
function myCourse() {
  return {
    id: MY_COURSE_ID, name: 'My repertoire', color: null, mine: true,
    description: 'Lines you add yourself. Each one is practised from the side you chose.',
    lines: reps.customLines(),
  };
}
const allCourses = () => [...COURSES, myCourse()];
const courseById = (id) => allCourses().find((c) => c.id === id);
const lineKey = (course, line) => `${course.id}/${line.id}`;
const lineColor = (course, line) => line.color || course.color;

function counts(course, now = Date.now()) {
  const c = { new: 0, due: 0, learning: 0, mastered: 0, total: course.lines.length };
  for (const line of course.lines) c[reps.status(lineKey(course, line), now)]++;
  return c;
}

// ---------- course list ----------
function renderList() {
  show('view-list');
  const groups = [
    ['As White', COURSES.filter((c) => c.color === 'w')],
    ['As Black against 1.e4', COURSES.filter((c) => c.color === 'b' && c.lines[0].moves.startsWith('e4'))],
    ['As Black against 1.d4', COURSES.filter((c) => c.color === 'b' && c.lines[0].moves.startsWith('d4'))],
    ['Your own lines', [myCourse()]],
  ];
  const wrap = $('course-groups');
  wrap.innerHTML = '';
  let totalDue = 0;
  for (const [title, courses] of groups) {
    const h = document.createElement('h2');
    h.textContent = title;
    const grid = document.createElement('div');
    grid.className = 'course-grid';
    for (const course of courses) {
      const n = counts(course);
      totalDue += n.due;
      const card = document.createElement('a');
      card.className = 'card course-card';
      card.href = '#course/' + course.id;
      const pct = (x) => (n.total ? (100 * x) / n.total : 0);
      card.innerHTML = `
        <div class="course-top">
          ${course.color ? `<img src="${pieceUrl(course.color, 'k')}" alt="">` : '<span class="mine-icon">★</span>'}
          <strong></strong>
          ${n.due ? `<span class="tag due">${n.due} due</span>` : ''}
        </div>
        <p class="muted small"></p>
        <div class="progress-bar" title="${n.mastered} mastered, ${n.learning + n.due} learning, ${n.new} new">
          <span class="mastered" style="width:${pct(n.mastered)}%"></span><span class="learning" style="width:${pct(n.learning + n.due)}%"></span>
        </div>
        <span class="muted small">${n.total} line${n.total === 1 ? '' : 's'} · ${n.mastered} mastered · ${n.new} new</span>`;
      card.querySelector('strong').textContent = course.name;
      card.querySelector('p').textContent = course.description;
      grid.appendChild(card);
    }
    wrap.append(h, grid);
  }
  $('review-all').textContent = totalDue ? `Review all due (${totalDue})` : 'Nothing due';
  $('review-all').classList.toggle('disabled', !totalDue);
}

// ---------- one course ----------
const STATUS_TEXT = { new: 'New', due: 'Due', learning: 'Learning', mastered: 'Mastered' };
function renderCourse(id) {
  const course = courseById(id);
  if (!course) return (location.hash = '');
  show('view-course');
  $('course-name').textContent = course.name;
  $('course-desc').textContent = course.description;
  $('course-practise').href = '#train/' + course.id;
  $('course-practise').hidden = !course.lines.length;
  $('course-add').hidden = !course.mine;
  const ul = $('line-list');
  ul.innerHTML = '';
  for (const line of course.lines) {
    const key = lineKey(course, line);
    const st = reps.status(key);
    const e = reps.entry(key);
    const li = document.createElement('li');
    li.innerHTML = `<div class="line-info"><strong></strong><span class="muted small line-moves"></span></div>
      <span class="tag st-${st}">${STATUS_TEXT[st]}</span>
      <span class="muted small next-due"></span>
      <a class="btn small-btn" href="#train/${course.id}/${line.id}">${st === 'new' ? 'Learn' : 'Practise'}</a>`;
    li.querySelector('strong').textContent = line.name;
    li.querySelector('.line-moves').textContent = formatMoves(line.moves.split(' '), 8);
    if (e && st !== 'due') li.querySelector('.next-due').textContent = 'next ' + whenText(e.due);
    if (course.mine) {
      const del = document.createElement('button');
      del.className = 'small-btn';
      del.textContent = 'Delete';
      del.onclick = () => { if (confirm(`Delete "${line.name}"?`)) { reps.deleteCustomLine(line.id); renderCourse(id); } };
      li.appendChild(del);
    }
    ul.appendChild(li);
  }
  $('line-empty').hidden = course.lines.length > 0;
}

function formatMoves(sans, max = 99) {
  const out = [];
  sans.slice(0, max).forEach((s, i) => out.push((i % 2 === 0 ? `${i / 2 + 1}. ` : '') + s));
  return out.join(' ') + (sans.length > max ? ' …' : '');
}
function whenText(t) {
  const days = Math.round((t - Date.now()) / 86400000);
  return days <= 0 ? 'today' : days === 1 ? 'tomorrow' : `in ${days} days`;
}

// ---------- the board ----------
let chess = new Chess();
let orientation = 'w';
let selected = null;
let lastMove = null;
let hintMove = null; // { from, to } arrow
let animKey = null; // fen drawn last, to animate the next move
let pendingAnim = null; // move to animate on the next draw
let canMove = () => false;
let onUserMove = () => {};

function squares() {
  const F = 'abcdefgh', out = [];
  for (let r = 0; r < 8; r++) for (let f = 0; f < 8; f++) out.push(orientation === 'w' ? F[f] + (8 - r) : F[7 - f] + (r + 1));
  return out;
}
function sqCenter(sq) {
  const f = 'abcdefgh'.indexOf(sq[0]), r = Number(sq[1]) - 1;
  return orientation === 'w' ? [f + 0.5, 7 - r + 0.5] : [7 - f + 0.5, r + 0.5];
}

function drawBoard(flash) {
  const before = snapshotPieces(boardEl);
  const targets = new Set(selected ? chess.moves({ square: selected, verbose: true }).map((m) => m.to) : []);
  boardEl.innerHTML = '';
  boardEl.classList.toggle('blindfold', !!window.settings.get('blindfold'));
  squares().forEach((sq, i) => {
    const el = document.createElement('div');
    const dark = ('abcdefgh'.indexOf(sq[0]) + Number(sq[1])) % 2 === 1;
    el.className = 'sq ' + (dark ? 'dark' : 'light');
    el.dataset.sq = sq;
    if (lastMove && (sq === lastMove.from || sq === lastMove.to)) el.classList.add('last');
    if (sq === selected) el.classList.add('sel');
    if (flash && sq === flash.sq) el.classList.add(flash.kind);
    const p = chess.get(sq);
    if (p) {
      const pc = document.createElement('span');
      pc.className = 'pc';
      pc.style.backgroundImage = `url(${pieceUrl(p.color, p.type)})`;
      el.appendChild(pc);
    }
    if (targets.has(sq)) el.classList.add(p ? 'capture' : 'target');
    if (i % 8 === 0) el.insertAdjacentHTML('beforeend', `<span class="coord rank">${sq[1]}</span>`);
    if (i >= 56) el.insertAdjacentHTML('beforeend', `<span class="coord file">${sq[0]}</span>`);
    boardEl.appendChild(el);
  });
  if (pendingAnim) { animateMove(boardEl, pendingAnim, before); pendingAnim = null; }
  else if (animKey === chess.fen()) continueAnimation(boardEl);
  animKey = chess.fen();

  // Hint arrow.
  const svg = $('arrows');
  svg.innerHTML = '';
  if (hintMove) {
    const [x1, y1] = sqCenter(hintMove.from), [x2, y2] = sqCenter(hintMove.to);
    const len = Math.hypot(x2 - x1, y2 - y1), ux = (x2 - x1) / len, uy = (y2 - y1) / len;
    const ex = x2 - ux * 0.42, ey = y2 - uy * 0.42, px = -uy, py = ux;
    svg.innerHTML = `<g class="hint-arrow"><line class="arrow-shaft" x1="${x1}" y1="${y1}" x2="${ex}" y2="${ey}"/>
      <polygon class="arrow-head" points="${x2},${y2} ${ex + px * 0.26},${ey + py * 0.26} ${ex - px * 0.26},${ey - py * 0.26}"/></g>`;
  }

  // Move list.
  const ol = $('moves');
  ol.innerHTML = '';
  const hist = chess.history();
  for (let i = 0; i < hist.length; i += 2) {
    const li = document.createElement('li');
    li.innerHTML = '<span></span><span></span>';
    li.children[0].textContent = hist[i];
    li.children[1].textContent = hist[i + 1] || '';
    ol.appendChild(li);
  }
  const op = eco && openingFor(eco, hist);
  $('opening-name').hidden = !op;
  if (op) $('opening-name').textContent = `${op.eco} · ${op.name}`;
  ol.parentElement.hidden = !hist.length;
  ol.scrollTop = ol.scrollHeight;
}

// Apply a move to the board (with animation and sound).
function applyMove(m) {
  const done = chess.move(m);
  lastMove = { from: done.from, to: done.to };
  pendingAnim = { from: done.from, to: done.to, san: done.san, color: done.color };
  window.playSound?.(/[+#]/.test(done.san) ? 'check' : done.captured ? 'capture' : 'move');
  return done;
}

// Input: click or drag your piece.
function squareAt(x, y) {
  const r = boardEl.getBoundingClientRect();
  const col = Math.floor(((x - r.left) / r.width) * 8), row = Math.floor(((y - r.top) / r.height) * 8);
  if (col < 0 || col > 7 || row < 0 || row > 7) return null;
  return squares()[row * 8 + col];
}
const movable = (sq) => { const p = chess.get(sq); return p && p.color === chess.turn(); };
function attempt(from, to, dragged) {
  const legal = chess.moves({ square: from, verbose: true }).filter((m) => m.to === to);
  if (!legal.length) { selected = movable(to) ? to : null; return drawBoard(); }
  selected = null;
  onUserMove(legal.find((m) => m.promotion === 'q') || legal[0], dragged);
}
let drag = null;
boardEl.addEventListener('contextmenu', (e) => e.preventDefault());
boardEl.addEventListener('pointerdown', (e) => {
  if (e.button !== 0 || !canMove()) return;
  const sq = squareAt(e.clientX, e.clientY);
  if (!sq) return;
  if (selected && sq !== selected && !movable(sq)) return attempt(selected, sq, false);
  if (!movable(sq)) { selected = null; return drawBoard(); }
  e.preventDefault();
  const was = selected === sq;
  selected = sq;
  drawBoard();
  const pieceEl = boardEl.querySelector(`[data-sq="${sq}"] .pc`);
  const ghost = pieceEl.cloneNode(true);
  ghost.classList.add('ghost');
  const size = pieceEl.getBoundingClientRect().width;
  ghost.style.width = ghost.style.height = size + 'px';
  ghost.style.left = e.clientX + 'px'; ghost.style.top = e.clientY + 'px';
  document.body.appendChild(ghost);
  pieceEl.classList.add('lifted');
  drag = { from: sq, ghost, moved: false, was, x: e.clientX, y: e.clientY };
  boardEl.setPointerCapture(e.pointerId);
});
boardEl.addEventListener('pointermove', (e) => {
  if (!drag) return;
  if (Math.hypot(e.clientX - drag.x, e.clientY - drag.y) > 4) drag.moved = true;
  drag.ghost.style.left = e.clientX + 'px'; drag.ghost.style.top = e.clientY + 'px';
});
boardEl.addEventListener('pointerup', (e) => {
  if (!drag) return;
  const { from, ghost, moved, was } = drag;
  drag = null;
  ghost.remove();
  const to = squareAt(e.clientX, e.clientY);
  if (moved && to && to !== from) return attempt(from, to, true);
  if (!moved && was) selected = null;
  drawBoard();
});

// ---------- training ----------
let session = null; // { queue: [{course, line, mode}], i, results: [] }
let run = null; // current line: { course, line, moves, ply, mode, mistakes, hinted, color }

function startSession(queue, title) {
  if (!queue.length) {
    show('view-board');
    $('train-panel').hidden = true;
    $('build-panel').hidden = true;
    $('train-done').hidden = false;
    $('train-summary').textContent = 'Nothing to practise here right now. Come back when lines are due, or learn some new ones.';
    return;
  }
  session = { queue, i: 0, results: [], title };
  startLine();
}

function startLine() {
  const item = session.queue[session.i];
  const color = lineColor(item.course, item.line);
  run = { ...item, color, moves: item.line.moves.split(' '), ply: 0, mistakes: 0, hinted: false };
  show('view-board');
  $('train-panel').hidden = false;
  $('build-panel').hidden = true;
  $('train-done').hidden = true;
  chess = new Chess();
  orientation = color;
  selected = null; lastMove = null; hintMove = null;
  $('train-course').textContent = item.course.name;
  $('train-line').textContent = item.line.name;
  $('train-count').textContent = `Line ${session.i + 1} of ${session.queue.length}`;
  $('board-bottom').textContent = 'You';
  $('board-top').textContent = 'Opponent';
  $('next-btn').hidden = true;
  $('hint-btn').hidden = $('skip-btn').hidden = false;
  feedback(null);
  canMove = () => run && run.ply < run.moves.length && chess.turn() === run.color;
  onUserMove = userMove;
  drawBoard();
  opponentTurn();
}

function prompt() {
  if (!run) return;
  const side = run.color === 'w' ? 'White' : 'Black';
  if (run.ply >= run.moves.length) return;
  if (chess.turn() !== run.color) { $('train-prompt').textContent = 'Opponent is moving…'; return; }
  $('train-prompt').textContent = run.mode === 'learn'
    ? `Learn: play the move shown by the arrow for ${side}.`
    : `Your move as ${side}. What does your repertoire play here?`;
  // Learning a new line: show every move.
  hintMove = run.mode === 'learn' ? expectedMove() : hintMove;
  drawBoard();
}

function expectedMove() {
  const c = new Chess(chess.fen());
  const m = c.move(run.moves[run.ply]);
  return { from: m.from, to: m.to };
}

function opponentTurn() {
  prompt();
  if (!run || run.ply >= run.moves.length || chess.turn() === run.color) return;
  const thisRun = run;
  setTimeout(() => {
    if (run !== thisRun) return;
    applyMove(run.moves[run.ply]);
    run.ply++;
    hintMove = null;
    drawBoard();
    if (run.ply >= run.moves.length) finishLine(); else opponentTurn();
  }, OPPONENT_DELAY);
}

function userMove(m, dragged) {
  const expected = run.moves[run.ply];
  const tryBoard = new Chess(chess.fen());
  const san = tryBoard.move({ from: m.from, to: m.to, promotion: m.promotion }).san;
  if (san === expected) {
    applyMove({ from: m.from, to: m.to, promotion: m.promotion });
    if (dragged) pendingAnim = null; // a dragged piece is already there
    run.ply++;
    hintMove = null;
    feedback({ ok: true, text: `✓ ${san}` });
    drawBoard({ sq: m.to, kind: 'flash-good' });
    if (run.ply >= run.moves.length) finishLine(); else opponentTurn();
    return;
  }
  // Wrong move: it doesn't count against you in Learn mode, but practice records it.
  run.mistakes++;
  window.playSound?.('notify');
  feedback({ ok: false, text: `${san} isn't in your repertoire here. Try again.` });
  if (run.mistakes >= 2 || run.mode === 'learn') hintMove = expectedMove();
  drawBoard({ sq: m.to, kind: 'flash-bad' });
}

function finishLine() {
  const key = lineKey(run.course, run.line);
  const learning = run.mode === 'learn';
  if (learning) {
    // Learned: practise it once from memory before the session ends.
    session.queue.push({ course: run.course, line: run.line, mode: 'practice' });
    feedback({ ok: true, text: 'Line learned! You\'ll practise it from memory at the end of this session.' });
  } else if (run.course.noRecord) {
    const perfect = run.mistakes === 0 && !run.hinted;
    session.results.push(perfect);
    feedback({ ok: perfect, text: (perfect ? 'Perfect! ' : `Done with ${run.mistakes} mistake${run.mistakes === 1 ? '' : 's'}. `) + 'Add it to your repertoire from the library to schedule reviews.' });
  } else {
    const perfect = run.mistakes === 0 && !run.hinted;
    const e = reps.record(key, perfect);
    session.results.push(perfect);
    feedback({ ok: perfect, text: perfect ? `Perfect! Next review ${whenText(e.due)}.` : `Line complete with ${run.mistakes} mistake${run.mistakes === 1 ? '' : 's'}. It'll come back tomorrow.` });
  }
  window.playSound?.(learning ? 'notify' : 'end');
  $('train-prompt').textContent = '';
  $('next-btn').hidden = false;
  $('hint-btn').hidden = $('skip-btn').hidden = true;
  $('next-btn').textContent = session.i + 1 < session.queue.length ? 'Next line ▸' : 'Finish';
  run = null;
  canMove = () => false;
}

function nextLine() {
  session.i++;
  if (session.i < session.queue.length) return startLine();
  const perfect = session.results.filter(Boolean).length;
  show('view-board');
  $('train-panel').hidden = true;
  $('train-done').hidden = false;
  $('train-summary').textContent = session.results.length
    ? `You practised ${session.results.length} line${session.results.length === 1 ? '' : 's'} and got ${perfect} perfect.`
    : 'Lines learned. They\'ll come back for practice tomorrow.';
  session = null;
}

function feedback(f) {
  const el = $('train-feedback');
  el.hidden = !f;
  if (!f) return;
  el.textContent = f.text;
  el.className = 'train-feedback ' + (f.ok ? 'good' : 'bad');
}

$('hint-btn').onclick = () => {
  if (!run || chess.turn() !== run.color) return;
  run.hinted = true; // a hinted line doesn't count as perfect
  hintMove = expectedMove();
  feedback({ ok: false, text: 'Hint: play the move shown by the arrow.' });
  drawBoard();
};
$('skip-btn').onclick = () => { run = null; nextLine(); };
$('next-btn').onclick = () => nextLine();

// Which lines to practise: due ones first, then a few new ones (learned first).
function queueFor(courses, onlyDue) {
  const now = Date.now(), due = [], fresh = [];
  for (const course of courses) {
    for (const line of course.lines) {
      const st = reps.status(lineKey(course, line), now);
      if (st === 'due') due.push({ course, line, mode: 'practice' });
      else if (st === 'new' && !onlyDue) fresh.push({ course, line, mode: 'learn' });
    }
  }
  return [...due, ...fresh.slice(0, NEW_PER_SESSION)];
}

// ---------- building your own line ----------
let buildColor = 'w';
function startBuilder(prefill) {
  show('view-board');
  session = null; run = null;
  $('train-panel').hidden = true;
  $('train-done').hidden = true;
  $('build-panel').hidden = false;
  $('build-err').hidden = true;
  chess = new Chess();
  if (prefill) {
    for (const san of prefill.sans) chess.move(san);
    $('build-name').value = prefill.name.slice(0, 60);
  }
  orientation = buildColor;
  selected = null; lastMove = null; hintMove = null;
  $('board-bottom').textContent = buildColor === 'w' ? 'White (you)' : 'Black (you)';
  $('board-top').textContent = 'Opponent';
  canMove = () => true; // you play both sides
  onUserMove = (m, dragged) => {
    applyMove({ from: m.from, to: m.to, promotion: m.promotion });
    if (dragged) pendingAnim = null;
    drawBoard();
  };
  drawBoard();
}
function setBuildColor(c) {
  buildColor = c === 'b' ? 'b' : 'w';
  $('build-color').querySelectorAll('button').forEach((x) => x.classList.toggle('on', x.dataset.c === buildColor));
}
$('build-color').addEventListener('click', (e) => {
  const b = e.target.closest('button'); if (!b) return;
  setBuildColor(b.dataset.c);
  orientation = buildColor;
  $('board-bottom').textContent = buildColor === 'w' ? 'White (you)' : 'Black (you)';
  drawBoard();
});
$('build-undo').onclick = () => { chess.undo(); lastMove = null; drawBoard(); };
$('build-reset').onclick = () => { $('build-name').value = ''; startBuilder(); };
$('build-save').onclick = () => {
  let moves = chess.history();
  // A line ends on your own move: drop a trailing opponent move.
  const lastIsMine = moves.length % 2 === (buildColor === 'w' ? 1 : 0);
  if (!lastIsMine) moves = moves.slice(0, -1);
  const name = $('build-name').value.trim();
  const err = (t) => { $('build-err').textContent = t; $('build-err').hidden = false; };
  if (!name) return err('Give the line a name.');
  if (moves.length < 2) return err('Play at least one move for each side.');
  reps.addCustomLine({ name: name.slice(0, 60), color: buildColor, moves: moves.join(' ') });
  location.hash = '#course/' + MY_COURSE_ID;
};

// ---------- routing ----------
function show(id) {
  for (const v of ['view-list', 'view-course', 'view-library', 'view-board']) $(v).hidden = v !== id;
}
function route() {
  const h = location.hash.slice(1);
  const [view, a, b] = h.split('/');
  if (view === 'course') return renderCourse(a);
  if (view === 'review') return startSession(queueFor(allCourses(), true), 'Review');
  if (view === 'library') return renderLibrary();
  if (view === 'build') {
    if (!a) return startBuilder();
    return withEco((e) => { const l = e.lines[Number(a)]; if (b) setBuildColor(b); startBuilder(l); });
  }
  if (view === 'train' && a === 'eco') {
    return withEco((e) => {
      const l = e.lines[Number(b)];
      if (!l) return (location.hash = '#library');
      const color = location.hash.split('/')[3] === 'b' ? 'b' : 'w';
      startSession([{ course: LIBRARY, line: { id: String(l.i), name: `${l.eco} ${l.name}`, moves: l.moves, color }, mode: 'learn' }], LIBRARY.name);
    });
  }
  if (view === 'train') {
    const course = courseById(a);
    if (!course) return (location.hash = '');
    if (b) {
      const line = course.lines.find((l) => l.id === b);
      if (!line) return (location.hash = '#course/' + a);
      const st = reps.status(lineKey(course, line));
      return startSession([{ course, line, mode: st === 'new' ? 'learn' : 'practice' }], course.name);
    }
    return startSession(queueFor([course], false), course.name);
  }
  session = null; run = null;
  renderList();
}
// ---------- opening library ----------
let libColor = 'w';
function withEco(fn) {
  if (eco) return fn(eco);
  show('view-library');
  $('lib-status').textContent = 'Loading the opening library…';
  loadEco().then((e) => { eco = e; fn(e); });
}

function renderLibrary() {
  show('view-library');
  withEco((e) => {
    $('lib-count').textContent = e.lines.length.toLocaleString();
    const fam = $('lib-families');
    if (!fam.childElementCount) {
      for (const [name, n] of families(e).slice(0, 24)) {
        const b = document.createElement('button');
        b.type = 'button';
        b.textContent = name;
        b.title = `${n} lines`;
        b.onclick = () => { $('lib-search').value = name; runSearch(); };
        fam.appendChild(b);
      }
    }
    runSearch();
  });
}

function runSearch() {
  if (!eco) return;
  const q = $('lib-search').value.trim();
  const { total, results } = search(eco, q);
  $('lib-families').hidden = !!q;
  $('lib-card').hidden = !results.length;
  $('lib-status').textContent = !q ? 'Pick a family below or type to search.'
    : !total ? 'No openings match that.'
    : total > results.length ? `Showing ${results.length} of ${total.toLocaleString()} matches. Type more to narrow it down.`
    : `${total} match${total === 1 ? '' : 'es'}.`;
  const ul = $('lib-results');
  ul.innerHTML = '';
  for (const l of results) {
    const li = document.createElement('li');
    li.innerHTML = `<span class="tag eco-tag"></span><div class="line-info"><strong></strong><span class="muted small line-moves"></span></div>
      <a class="btn small-btn" data-act="practise">Practise</a>
      <a class="btn small-btn" data-act="extend" title="Open it in the line builder and add more moves">Extend</a>
      <button type="button" class="small-btn" data-act="add">Add to repertoire</button>`;
    li.querySelector('.eco-tag').textContent = l.eco;
    li.querySelector('strong').textContent = l.name;
    li.querySelector('.line-moves').textContent = formatMoves(l.sans);
    li.querySelector('[data-act=practise]').href = `#train/eco/${l.i}/${libColor}`;
    li.querySelector('[data-act=extend]').href = `#build/${l.i}/${libColor}`;
    const add = li.querySelector('[data-act=add]');
    const already = reps.customLines().some((c) => c.moves === l.moves && c.color === libColor);
    if (already) { add.textContent = 'In repertoire ✓'; add.disabled = true; }
    add.onclick = () => {
      reps.addCustomLine({ name: `${l.name} (${l.eco})`.slice(0, 80), color: libColor, moves: l.moves });
      add.textContent = 'In repertoire ✓';
      add.disabled = true;
    };
    ul.appendChild(li);
  }
}
let searchTimer = null;
$('lib-search').addEventListener('input', () => { clearTimeout(searchTimer); searchTimer = setTimeout(runSearch, 150); });
$('lib-color').addEventListener('click', (e) => {
  const b = e.target.closest('button'); if (!b) return;
  libColor = b.dataset.c;
  $('lib-color').querySelectorAll('button').forEach((x) => x.classList.toggle('on', x === b));
  runSearch();
});

// Load the library in the background so the board can name the opening.
loadEco().then((e) => { eco = e; if (!$('view-board').hidden) drawBoard(); }).catch(() => {});

window.addEventListener('hashchange', route);
document.addEventListener('settings-change', () => { if (!$('view-board').hidden) drawBoard(); });

window.mePromise.then(async (me) => {
  await reps.syncWithServer(!!me.user);
  $('sync-note').textContent = me.user ? 'Your progress is saved to your account.'
    : me.accounts ? 'Progress is saved in this browser. Log in to keep it across devices.' : '';
  if (!$('view-list').hidden) renderList();
});
route();
