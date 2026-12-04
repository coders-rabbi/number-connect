const COLS = 5;
const ROWS = 8;
const SAVE_KEY = 'number-connect-save';
const START_UNDOS = 3;

const COLORS = {
  2: '#ff4d8d', 4: '#9b5cff', 8: '#ff9f1c', 16: '#17c964', 32: '#1ea7fd',
  64: '#ff6b4a', 128: '#4c6fff', 256: '#c9803f', 512: '#00bfa6', 1024: '#e03e3e',
  2048: '#d4a000', 4096: '#d633c4'
};

const $ = (id) => document.getElementById(id);
const boardEl = $('board');
const linesEl = $('lines');

let grid = [];      // grid[row][col] = { id, v }
let score = 0;
let best = 0;
let undos = START_UNDOS;
let history = [];
let path = [];      // selected cells: [{ r, c }]
let busy = false;
let over = false;
let soundOn = true;
let nextId = 1;
const tileEls = new Map();

/* ---------- rules ---------- */

// New tiles are 2..64, small numbers appear more often.
function randomValue() {
  const weights = [[2, 26], [4, 24], [8, 20], [16, 15], [32, 10], [64, 5]];
  let n = Math.random() * 100;
  for (const [v, w] of weights) {
    if ((n -= w) < 0) return v;
  }
  return 2;
}

const newTile = (v = randomValue()) => ({ id: nextId++, v });

// Sum of the chain, rounded up to the next power of two.
function mergedValue(values) {
  const sum = values.reduce((a, b) => a + b, 0);
  return 2 ** Math.ceil(Math.log2(sum));
}

const isNeighbor = (a, b) =>
  Math.max(Math.abs(a.r - b.r), Math.abs(a.c - b.c)) === 1;

function canExtend(cell) {
  const last = path[path.length - 1];
  if (!isNeighbor(last, cell)) return false;
  if (path.some((p) => p.r === cell.r && p.c === cell.c)) return false;
  const prev = grid[last.r][last.c].v;
  const v = grid[cell.r][cell.c].v;
  return path.length === 1 ? v === prev : v === prev || v === prev * 2;
}

function hasMove() {
  for (let r = 0; r < ROWS; r++) {
    for (let c = 0; c < COLS; c++) {
      for (const [dr, dc] of [[0, 1], [1, -1], [1, 0], [1, 1]]) {
        const other = grid[r + dr]?.[c + dc];
        if (other && other.v === grid[r][c].v) return true;
      }
    }
  }
  return false;
}

/* ---------- rendering ---------- */

const format = (v) => (v >= 10000 ? Math.floor(v / 1024) + 'K' : String(v));
const colorOf = (v) => COLORS[v] || `hsl(${(Math.log2(v) * 47) % 360} 75% 48%)`;

function place(el, r, c) {
  el.style.left = c * 20 + '%';
  el.style.top = r * 12.5 + '%';
}

function paint(el, v) {
  const text = format(v);
  el.style.setProperty('--c', colorOf(v));
  el.firstChild.textContent = text;
  el.classList.toggle('long', text.length > 3);
}

function createTileEl(tile, r, c) {
  const el = document.createElement('div');
  el.className = 'tile';
  el.appendChild(document.createElement('div'));
  paint(el, tile.v);
  place(el, r, c);
  boardEl.appendChild(el);
  tileEls.set(tile.id, el);
  return el;
}

function renderAll() {
  tileEls.forEach((el) => el.remove());
  tileEls.clear();
  grid.forEach((row, r) => row.forEach((tile, c) => createTileEl(tile, r, c)));
  updateHud();
}

function updateHud() {
  $('score').textContent = score.toLocaleString('en-US');
  $('best').textContent = best.toLocaleString('en-US');
  $('undoCount').textContent = undos;
  $('undo').disabled = !undos || !history.length;
  $('sound').textContent = soundOn ? '🔊 Sound' : '🔇 Muted';
}

function drawPath() {
  tileEls.forEach((el) => el.classList.remove('selected'));
  path.forEach(({ r, c }) => tileEls.get(grid[r][c].id).classList.add('selected'));

  const points = path.map(({ r, c }) => `${c * 100 + 50},${r * 100 + 50}`).join(' ');
  linesEl.innerHTML = path.length > 1 ? `<polyline points="${points}"/>` : '';

  const preview = $('preview');
  preview.innerHTML = '';
  if (path.length > 1) {
    const v = mergedValue(path.map(({ r, c }) => grid[r][c].v));
    const chip = document.createElement('span');
    chip.textContent = format(v);
    chip.style.setProperty('--c', colorOf(v));
    preview.appendChild(chip);
  }
}

/* ---------- sound ---------- */

let audio;
function beep(freq, duration = 0.08) {
  if (!soundOn) return;
  audio ||= new (window.AudioContext || window.webkitAudioContext)();
  const osc = audio.createOscillator();
  const gain = audio.createGain();
  osc.frequency.value = freq;
  gain.gain.setValueAtTime(0.08, audio.currentTime);
  gain.gain.exponentialRampToValueAtTime(0.001, audio.currentTime + duration);
  osc.connect(gain).connect(audio.destination);
  osc.start();
  osc.stop(audio.currentTime + duration);
}

/* ---------- input ---------- */

// Only the round middle part of a cell counts, so diagonal drags work.
function cellAt(event, strict) {
  const box = boardEl.getBoundingClientRect();
  const x = ((event.clientX - box.left) / box.width) * COLS;
  const y = ((event.clientY - box.top) / box.height) * ROWS;
  const c = Math.floor(x);
  const r = Math.floor(y);
  if (r < 0 || r >= ROWS || c < 0 || c >= COLS) return null;
  if (strict && Math.hypot(x - c - 0.5, y - r - 0.5) > 0.4) return null;
  return { r, c };
}

let dragging = false;

boardEl.addEventListener('pointerdown', (e) => {
  if (busy || over || !e.isPrimary) return;
  const cell = cellAt(e, false);
  if (!cell) return;
  dragging = true;
  boardEl.setPointerCapture(e.pointerId);
  path = [cell];
  beep(330);
  drawPath();
});

boardEl.addEventListener('pointermove', (e) => {
  if (!dragging || !e.isPrimary) return;
  const cell = cellAt(e, true);
  if (!cell) return;
  const before = path[path.length - 2];
  if (before && before.r === cell.r && before.c === cell.c) {
    path.pop();               // dragged back: remove last tile
  } else if (canExtend(cell)) {
    path.push(cell);
  } else {
    return;
  }
  beep(300 + path.length * 55);
  drawPath();
});

function endDrag(cancelled) {
  if (!dragging) return;
  dragging = false;
  if (!cancelled && path.length > 1) {
    merge();
  } else {
    path = [];
    drawPath();
  }
}
boardEl.addEventListener('pointerup', () => endDrag(false));
boardEl.addEventListener('pointercancel', () => endDrag(true));

/* ---------- game flow ---------- */

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const values = () => grid.map((row) => row.map((t) => t.v));

async function merge() {
  busy = true;
  history.push({ cells: values(), score });
  if (history.length > START_UNDOS) history.shift();

  const chain = path;
  const target = chain[chain.length - 1];
  const result = mergedValue(chain.map(({ r, c }) => grid[r][c].v));
  const targetTile = grid[target.r][target.c];
  path = [];
  drawPath();

  const removed = chain.slice(0, -1).map(({ r, c }) => {
    const tile = grid[r][c];
    grid[r][c] = null;
    const el = tileEls.get(tile.id);
    place(el, target.r, target.c);
    el.classList.add('gone');
    return tile;
  });
  await wait(190);

  removed.forEach((tile) => {
    tileEls.get(tile.id).remove();
    tileEls.delete(tile.id);
  });

  targetTile.v = result;
  const targetEl = tileEls.get(targetTile.id);
  paint(targetEl, result);
  targetEl.classList.add('pop');
  setTimeout(() => targetEl.classList.remove('pop'), 300);
  score += result;
  best = Math.max(best, score);
  beep(700, 0.18);
  updateHud();
  await wait(120);

  dropTiles();
  await wait(260);

  busy = false;
  save();
  updateHud();
  if (!hasMove()) gameOver();
}

// Tiles fall into empty spaces and new tiles come from the top.
function dropTiles() {
  for (let c = 0; c < COLS; c++) {
    const kept = [];
    for (let r = 0; r < ROWS; r++) if (grid[r][c]) kept.push(grid[r][c]);
    const missing = ROWS - kept.length;
    const fresh = Array.from({ length: missing }, () => newTile());
    fresh.forEach((tile, i) => createTileEl(tile, i - missing, c));
    [...fresh, ...kept].forEach((tile, r) => { grid[r][c] = tile; });
  }
  boardEl.offsetHeight; // apply start positions before animating
  grid.forEach((row, r) => row.forEach((tile, c) => place(tileEls.get(tile.id), r, c)));
}

function newGame() {
  do {
    grid = Array.from({ length: ROWS }, () => Array.from({ length: COLS }, () => newTile()));
  } while (!hasMove());
  score = 0;
  undos = START_UNDOS;
  history = [];
  path = [];
  over = false;
  save();
  renderAll();
  drawPath();
}

function undo() {
  if (busy || !undos || !history.length) return;
  const state = history.pop();
  grid = state.cells.map((row) => row.map((v) => newTile(v)));
  score = state.score;
  undos--;
  over = false;
  save();
  renderAll();
}

function showModal(title, text, yes, no, onYes, onNo) {
  $('modalTitle').textContent = title;
  $('modalText').textContent = text;
  $('modalYes').textContent = yes;
  $('modalNo').textContent = no || '';
  $('modalNo').hidden = !no;
  $('modalYes').onclick = () => { $('modal').hidden = true; onYes?.(); };
  $('modalNo').onclick = () => { $('modal').hidden = true; onNo?.(); };
  $('modal').hidden = false;
}

function gameOver() {
  over = true;
  const canUndo = undos > 0 && history.length > 0;
  showModal('Game Over', `Score: ${score.toLocaleString('en-US')}`,
    'New Game', canUndo ? 'Undo' : null, newGame, undo);
}

/* ---------- save / load ---------- */

function save() {
  try {
    localStorage.setItem(SAVE_KEY, JSON.stringify({
      cells: values(), score, best, undos, history, soundOn
    }));
  } catch { /* storage blocked: game still works */ }
}

function load() {
  try {
    const data = JSON.parse(localStorage.getItem(SAVE_KEY));
    if (!data) return false;
    best = data.best || 0;
    soundOn = data.soundOn !== false;
    if (data.cells?.length !== ROWS) return false;
    grid = data.cells.map((row) => row.map((v) => newTile(v)));
    score = data.score;
    undos = data.undos;
    history = data.history || [];
    return true;
  } catch {
    return false;
  }
}

$('undo').addEventListener('click', undo);
$('restart').addEventListener('click', () => {
  if (busy) return;
  showModal('Restart?', 'Current game will be lost.', 'Restart', 'Cancel', newGame);
});
$('sound').addEventListener('click', () => {
  soundOn = !soundOn;
  save();
  updateHud();
});

if (load()) {
  renderAll();
  if (!hasMove()) gameOver();
} else {
  newGame();
}
