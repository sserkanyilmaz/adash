// Conway's Game of Life on a torus. ~12 generations/s, tap or drag to draw cells,
// reseeds with a fresh soup (plus a few gliders) when the board dies or repeats.
const app = document.getElementById('app');
app.style.cssText = 'padding:0;position:relative;overflow:hidden;width:100%;height:100%;user-select:none;touch-action:none;cursor:crosshair';
const cv = document.createElement('canvas');
cv.style.cssText = 'position:absolute;inset:0;width:100%;height:100%;display:block';
app.append(cv);
const ctx = cv.getContext('2d');

const C = {};
function readTheme() {
  const cs = getComputedStyle(document.documentElement);
  for (const k of ['fg', 'fg-2', 'fg-3', 'fill', 'sep', 'accent', 'pos', 'font']) C[k] = cs.getPropertyValue('--' + k).trim();
  C.dark = document.documentElement.getAttribute('data-theme') === 'dark';
  dirty = true;
}

const GPS = 12, CELL = 9, FOOT = 30;
let W = 1, H = 1, DPR = 1, cols = 0, rows = 0, grid = new Uint8Array(0), age = new Uint16Array(0);
let gen = 0, alive = 0, history = [], stagnantFor = 0, dirty = true;

function fit() {
  const r = app.getBoundingClientRect();
  DPR = Math.min(2, window.devicePixelRatio || 1);
  W = Math.max(1, r.width); H = Math.max(1, r.height);
  cv.width = Math.round(W * DPR); cv.height = Math.round(H * DPR);
  const nc = Math.max(8, Math.floor((W - 16) / CELL)), nr = Math.max(8, Math.floor((H - 12 - FOOT) / CELL));
  if (nc !== cols || nr !== rows) {
    const ng = new Uint8Array(nc * nr), na = new Uint16Array(nc * nr);
    for (let y = 0; y < Math.min(rows, nr); y++) for (let x = 0; x < Math.min(cols, nc); x++) { ng[y * nc + x] = grid[y * cols + x]; na[y * nc + x] = age[y * cols + x]; }
    const empty = cols === 0;
    cols = nc; rows = nr; grid = ng; age = na; history = [];
    if (empty) seed();
  }
  dirty = true;
}

const GLIDER = [[1, 0], [2, 1], [0, 2], [1, 2], [2, 2]];
const LWSS = [[1, 0], [4, 0], [0, 1], [0, 2], [4, 2], [0, 3], [1, 3], [2, 3], [3, 3]];
const RPENT = [[1, 0], [2, 0], [0, 1], [1, 1], [1, 2]];
function stamp(shape, ox, oy, flip) {
  for (const [x, y] of shape) { const i = ((oy + y + rows) % rows) * cols + ((ox + (flip ? -x : x)) % cols + cols) % cols; grid[i] = 1; age[i] = 1; }
}
function seed() {
  grid.fill(0); age.fill(0);
  // a random soup over the whole torus, plus a few classic travellers
  for (let i = 0; i < grid.length; i++) if (Math.random() < 0.3) { grid[i] = 1; age[i] = 1; }
  for (let k = 0; k < 4; k++) stamp(GLIDER, (Math.random() * cols) | 0, (Math.random() * rows) | 0, Math.random() < 0.5);
  stamp(LWSS, 2, rows - 6, false);
  stamp(RPENT, (cols * 0.75) | 0, (rows * 0.2) | 0, false);
  gen = 0; history = []; stagnantFor = 0; count(); dirty = true;
}
function count() { alive = 0; for (let i = 0; i < grid.length; i++) alive += grid[i]; }

let next = new Uint8Array(0);
function tick() {
  if (next.length !== grid.length) next = new Uint8Array(grid.length);
  for (let y = 0; y < rows; y++) {
    const up = ((y + rows - 1) % rows) * cols, mid = y * cols, dn = ((y + 1) % rows) * cols;
    for (let x = 0; x < cols; x++) {
      const l = (x + cols - 1) % cols, r = (x + 1) % cols;
      const n = grid[up + l] + grid[up + x] + grid[up + r] + grid[mid + l] + grid[mid + r] + grid[dn + l] + grid[dn + x] + grid[dn + r];
      const i = mid + x;
      next[i] = n === 3 || (n === 2 && grid[i]) ? 1 : 0;
    }
  }
  for (let i = 0; i < grid.length; i++) age[i] = next[i] ? Math.min(60000, age[i] + 1) : 0;
  [grid, next] = [next, grid];
  gen++; count();
  // stagnation: empty board, or a state seen in the last 40 generations (still lifes, blinkers, p<=40 loops)
  let h = 2166136261;
  for (let i = 0; i < grid.length; i++) if (grid[i]) h = Math.imul(h ^ i, 16777619);
  const key = h + ':' + alive;
  if (alive === 0 || history.includes(key)) stagnantFor++; else stagnantFor = 0;
  history.push(key); if (history.length > 40) history.shift();
  if (stagnantFor > GPS * 2) seed();
  dirty = true;
}

function draw() {
  ctx.setTransform(DPR, 0, 0, DPR, 0, 0);
  ctx.clearRect(0, 0, W, H);
  const gw = cols * CELL, gh = rows * CELL;
  const ox = Math.round((W - gw) / 2), oy = Math.round((H - FOOT - gh) / 2) + 4;
  ctx.fillStyle = C.fill;
  ctx.beginPath(); ctx.roundRect(ox - 4, oy - 4, gw + 8, gh + 8, 10); ctx.fill();
  const s = CELL - 1.5;
  for (let y = 0; y < rows; y++) for (let x = 0; x < cols; x++) {
    const i = y * cols + x;
    if (!grid[i]) continue;
    const a = age[i];
    // newborns are full strength, long-lived cells settle to a softer tone
    ctx.fillStyle = C.accent;
    ctx.globalAlpha = a <= 1 ? 1 : Math.max(0.5, 0.85 - a / 300);
    ctx.fillRect(ox + x * CELL + 0.75, oy + y * CELL + 0.75, s, s);
  }
  ctx.globalAlpha = 1;
  const by = H - FOOT / 2 - 2;
  ctx.font = `500 13px ${C.font || 'system-ui'}`; ctx.textBaseline = 'middle';
  ctx.fillStyle = C.fg; ctx.textAlign = 'left'; ctx.fillText('Generation ' + gen.toLocaleString('en-US'), 16, by);
  ctx.fillStyle = C['fg-2']; ctx.textAlign = 'right';
  ctx.fillText(alive.toLocaleString('en-US') + ' alive' + (W > 300 ? '  \u00b7  tap to draw' : ''), W - 16, by);
  dirty = false;
}

// tap / drag toggles cells (drag paints the value of the first cell)
let paint = -1, lastCell = -1;
function cellAt(e) {
  const r = cv.getBoundingClientRect();
  const gw = cols * CELL, gh = rows * CELL;
  const ox = Math.round((W - gw) / 2), oy = Math.round((H - FOOT - gh) / 2) + 4;
  const x = Math.floor((e.clientX - r.left - ox) / CELL), y = Math.floor((e.clientY - r.top - oy) / CELL);
  return x < 0 || y < 0 || x >= cols || y >= rows ? -1 : y * cols + x;
}
cv.addEventListener('pointerdown', (e) => {
  const i = cellAt(e); if (i < 0) return;
  cv.setPointerCapture(e.pointerId);
  paint = grid[i] ? 0 : 1; grid[i] = paint; age[i] = paint; lastCell = i; history = []; stagnantFor = 0; count(); dirty = true;
});
cv.addEventListener('pointermove', (e) => {
  if (paint < 0) return;
  const i = cellAt(e); if (i < 0 || i === lastCell) return;
  grid[i] = paint; age[i] = paint; lastCell = i; count(); dirty = true;
});
const up = () => { paint = -1; lastCell = -1; };
cv.addEventListener('pointerup', up); cv.addEventListener('pointercancel', up);

readTheme();
adash.on('theme', readTheme);
new ResizeObserver(fit).observe(app);
adash.on('resize', fit);
fit();

let raf = 0, last = 0, acc = 0;
function frame(t) {
  raf = requestAnimationFrame(frame);
  const dt = last ? Math.min(0.1, (t - last) / 1000) : 0;
  last = t;
  if (paint < 0) { acc += dt; if (acc >= 1 / GPS) { acc = Math.min(acc - 1 / GPS, 1 / GPS); tick(); } }
  if (dirty) draw();
}
document.addEventListener('visibilitychange', () => {
  if (document.hidden) { cancelAnimationFrame(raf); raf = 0; }
  else if (!raf) { last = 0; raf = requestAnimationFrame(frame); }
});
raf = requestAnimationFrame(frame);
