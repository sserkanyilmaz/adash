// Snake that plays itself: BFS to the food, but only if the tail is still reachable
// afterwards; otherwise it follows its own tail, and as a last resort it picks the
// move with the most free space. Restarts after a crash. Best score is kept in state.
const app = document.getElementById('app');
app.style.cssText = 'padding:0;position:relative;overflow:hidden;width:100%;height:100%;user-select:none';
const cv = document.createElement('canvas');
cv.style.cssText = 'position:absolute;inset:0;width:100%;height:100%;display:block';
app.append(cv);
const ctx = cv.getContext('2d');

const C = {};
function readTheme() {
  const cs = getComputedStyle(document.documentElement);
  for (const k of ['fg', 'fg-2', 'fg-3', 'fill', 'accent', 'pos', 'neg', 'font']) C[k] = cs.getPropertyValue('--' + k).trim();
}
readTheme();
adash.on('theme', readTheme);

const CELL = 16, FOOT = 30, MOVES_PER_S = 14;
let W = 1, H = 1, DPR = 1, cols = 0, rows = 0;
let best = (await adash.state.get()).best || 0;
let snake = [], food = -1, score = 0, dead = 0, dirs = [];

function fit() {
  const r = app.getBoundingClientRect();
  DPR = Math.min(2, window.devicePixelRatio || 1);
  W = Math.max(1, r.width); H = Math.max(1, r.height);
  cv.width = Math.round(W * DPR); cv.height = Math.round(H * DPR);
  const nc = Math.max(6, Math.floor((W - 24) / CELL)), nr = Math.max(6, Math.floor((H - FOOT - 16) / CELL));
  if (nc !== cols || nr !== rows) { cols = nc; rows = nr; reset(); }
}
function reset() {
  const y = rows >> 1, x = Math.max(3, cols >> 2);
  snake = [y * cols + x, y * cols + x - 1, y * cols + x - 2]; // head first
  score = 0; dead = 0; placeFood();
}
function placeFood() {
  const occ = new Set(snake), free = [];
  for (let i = 0; i < cols * rows; i++) if (!occ.has(i)) free.push(i);
  food = free.length ? free[(Math.random() * free.length) | 0] : -1;
}
function neighbors(i) {
  const x = i % cols, y = (i / cols) | 0, out = [];
  if (x > 0) out.push(i - 1);
  if (x < cols - 1) out.push(i + 1);
  if (y > 0) out.push(i - cols);
  if (y < rows - 1) out.push(i + cols);
  return out;
}
// BFS from `from` to `to` over cells not in `blocked`; returns the path (excluding `from`) or null.
function bfs(from, to, blocked) {
  const prev = new Int32Array(cols * rows).fill(-1);
  prev[from] = from;
  const q = [from];
  for (let h = 0; h < q.length; h++) {
    const c = q[h];
    if (c === to) break;
    for (const n of neighbors(c)) if (prev[n] < 0 && (!blocked.has(n) || n === to)) { prev[n] = c; q.push(n); }
  }
  if (prev[to] < 0) return null;
  const path = [];
  for (let c = to; c !== from; c = prev[c]) path.push(c);
  return path.reverse();
}
function floodSize(from, blocked) {
  const seen = new Set([from]), q = [from];
  for (let h = 0; h < q.length; h++) for (const n of neighbors(q[h])) if (!seen.has(n) && !blocked.has(n)) { seen.add(n); q.push(n); }
  return seen.size;
}
function chooseMove() {
  const head = snake[0], tail = snake[snake.length - 1];
  const body = new Set(snake.slice(0, -1)); // the tail moves away this turn
  // 1. shortest path to food, accepted only if the tail stays reachable after eating
  if (food >= 0) {
    const p = bfs(head, food, body);
    if (p) {
      let v = snake.slice();
      for (const c of p) { v.unshift(c); if (c !== food) v.pop(); }
      const vb = new Set(v.slice(1, -1));
      if (v.length >= cols * rows || bfs(v[0], v[v.length - 1], vb)) return p[0];
    }
  }
  // 2. follow the tail, preferring the neighbor farthest from food (keeps space open)
  let bestMove = -1, bestScore = -Infinity;
  for (const n of neighbors(head)) {
    if (body.has(n)) continue;
    const v = [n, ...snake.slice(0, -1)];
    const reachTail = n === tail || bfs(n, v[v.length - 1], new Set(v.slice(1, -1)));
    const space = floodSize(n, new Set(v.slice(1)));
    const far = food >= 0 ? Math.abs((n % cols) - (food % cols)) + Math.abs(((n / cols) | 0) - ((food / cols) | 0)) : 0;
    const s = (reachTail ? 10000 : 0) + space * 10 + far;
    if (s > bestScore) { bestScore = s; bestMove = n; }
  }
  return bestMove;
}
function tick() {
  if (dead) { dead--; if (!dead) reset(); return; }
  const n = chooseMove();
  if (n < 0 || snake.slice(0, -1).includes(n)) { dead = MOVES_PER_S * 1.5; return; }
  snake.unshift(n);
  if (n === food) {
    score++;
    if (score > best) { best = score; adash.state.merge({ best }); }
    placeFood();
    if (food < 0) { dead = MOVES_PER_S * 2; } // board full: a perfect game
  } else snake.pop();
}

function draw() {
  ctx.setTransform(DPR, 0, 0, DPR, 0, 0);
  ctx.clearRect(0, 0, W, H);
  const gw = cols * CELL, gh = rows * CELL;
  const ox = Math.round((W - gw) / 2), oy = Math.round((H - FOOT - gh) / 2) + 4;
  ctx.fillStyle = C.fill;
  ctx.beginPath(); ctx.roundRect(ox - 4, oy - 4, gw + 8, gh + 8, 10); ctx.fill();
  const xy = (i) => [ox + (i % cols) * CELL + CELL / 2, oy + ((i / cols) | 0) * CELL + CELL / 2];
  // food
  if (food >= 0) {
    const [fx, fy] = xy(food);
    ctx.fillStyle = C.neg; ctx.beginPath(); ctx.arc(fx, fy, CELL * 0.32, 0, Math.PI * 2); ctx.fill();
  }
  // body as one thick rounded polyline
  ctx.lineCap = 'round'; ctx.lineJoin = 'round';
  ctx.strokeStyle = dead ? C['fg-3'] : C.pos;
  ctx.globalAlpha = 0.8;
  ctx.lineWidth = CELL * 0.66;
  ctx.beginPath();
  snake.forEach((c, k) => { const [x, y] = xy(c); if (k) ctx.lineTo(x, y); else ctx.moveTo(x, y); });
  ctx.stroke();
  ctx.globalAlpha = 1;
  const [hx, hy] = xy(snake[0]);
  ctx.fillStyle = dead ? C['fg-2'] : C.pos;
  ctx.beginPath(); ctx.arc(hx, hy, CELL * 0.42, 0, Math.PI * 2); ctx.fill();
  // status
  const by = H - FOOT / 2 - 2;
  ctx.font = `500 13px ${C.font || 'system-ui'}`; ctx.textBaseline = 'middle';
  ctx.textAlign = 'left'; ctx.fillStyle = C.fg;
  ctx.fillText(dead ? (food < 0 ? 'Perfect game' : 'Crashed') + `  \u00b7  ${score}` : `Score ${score}`, 16, by);
  ctx.textAlign = 'right'; ctx.fillStyle = C['fg-2'];
  ctx.fillText(`Best ${best}`, W - 16, by);
}

new ResizeObserver(fit).observe(app);
adash.on('resize', fit);
fit();

let raf = 0, last = 0, acc = 0;
function frame(t) {
  raf = requestAnimationFrame(frame);
  const dt = last ? Math.min(0.1, (t - last) / 1000) : 0;
  last = t;
  acc += dt;
  let steps = 0;
  while (acc >= 1 / MOVES_PER_S && steps++ < 2) { acc -= 1 / MOVES_PER_S; tick(); }
  if (steps > 2) acc = 0;
  draw();
}
document.addEventListener('visibilitychange', () => {
  if (document.hidden) { cancelAnimationFrame(raf); raf = 0; }
  else if (!raf) { last = 0; raf = requestAnimationFrame(frame); }
});
raf = requestAnimationFrame(frame);
