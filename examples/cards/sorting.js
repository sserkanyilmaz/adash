// Sorting visualizer: shuffles the bars, then sorts them, cycling through
// quicksort, merge sort, heap sort and insertion sort. Each run lasts ~7 s.
const app = document.getElementById('app');
app.style.cssText = 'padding:0;position:relative;overflow:hidden;width:100%;height:100%;user-select:none';
const cv = document.createElement('canvas');
cv.style.cssText = 'position:absolute;inset:0;width:100%;height:100%;display:block';
app.append(cv);
const ctx = cv.getContext('2d');

const C = {};
function readTheme() {
  const cs = getComputedStyle(document.documentElement);
  for (const k of ['fg', 'fg-2', 'fg-3', 'fill', 'fill-2', 'accent', 'pos', 'neg', 'warn', 'font']) C[k] = cs.getPropertyValue('--' + k).trim();
}
readTheme();
adash.on('theme', readTheme);

let W = 1, H = 1, DPR = 1;
function fit() {
  const r = app.getBoundingClientRect();
  DPR = Math.min(2, window.devicePixelRatio || 1);
  W = Math.max(1, r.width); H = Math.max(1, r.height);
  cv.width = Math.round(W * DPR); cv.height = Math.round(H * DPR);
}
new ResizeObserver(fit).observe(app);
adash.on('resize', fit);
fit();

// ---- algorithms as generators over a shared array; they yield ['cmp',i,j] | ['swap',i,j] | ['set',i,v] ----
function* quick(a, lo = 0, hi = a.length - 1) {
  if (lo >= hi) return;
  const mid = (lo + hi) >> 1;
  yield ['swap', mid, hi];
  let p = lo;
  for (let i = lo; i < hi; i++) {
    yield ['cmp', i, hi];
    if (a[i] < a[hi]) { yield ['swap', i, p]; p++; }
  }
  yield ['swap', p, hi];
  yield* quick(a, lo, p - 1);
  yield* quick(a, p + 1, hi);
}
function* merge(a, lo = 0, hi = a.length - 1) {
  if (lo >= hi) return;
  const mid = (lo + hi) >> 1;
  yield* merge(a, lo, mid);
  yield* merge(a, mid + 1, hi);
  const tmp = a.slice(lo, hi + 1);
  let i = 0, j = mid + 1 - lo, k = lo;
  while (i <= mid - lo && j <= hi - lo) {
    yield ['cmp', lo + i, lo + j];
    yield ['set', k++, tmp[i] <= tmp[j] ? tmp[i++] : tmp[j++]];
  }
  while (i <= mid - lo) yield ['set', k++, tmp[i++]];
  while (j <= hi - lo) yield ['set', k++, tmp[j++]];
}
function* heap(a) {
  const n = a.length;
  function* sift(i, end) {
    for (;;) {
      let m = i;
      const l = 2 * i + 1, r = l + 1;
      if (l < end) { yield ['cmp', l, m]; if (a[l] > a[m]) m = l; }
      if (r < end) { yield ['cmp', r, m]; if (a[r] > a[m]) m = r; }
      if (m === i) return;
      yield ['swap', i, m]; i = m;
    }
  }
  for (let i = (n >> 1) - 1; i >= 0; i--) yield* sift(i, n);
  for (let end = n - 1; end > 0; end--) { yield ['swap', 0, end]; yield* sift(0, end); }
}
function* insertion(a) {
  for (let i = 1; i < a.length; i++)
    for (let j = i; j > 0; j--) {
      yield ['cmp', j - 1, j];
      if (a[j - 1] > a[j]) yield ['swap', j - 1, j]; else break;
    }
}
const ALGOS = [['Quicksort', quick], ['Merge sort', merge], ['Heap sort', heap], ['Insertion sort', insertion]];

// The generator reads the array, so ops are applied to it as they are consumed.
function apply(a, op) {
  if (op[0] === 'swap') { const t = a[op[1]]; a[op[1]] = a[op[2]]; a[op[2]] = t; }
  else if (op[0] === 'set') a[op[1]] = op[2];
}
function countOps(arr, fn) {
  const a = arr.slice(); let n = 0;
  for (const op of fn(a)) { apply(a, op); n++; }
  return n;
}

const run = { algo: 0, phase: 'shuffle', arr: [], gen: null, rate: 0, acc: 0, cmps: 0, writes: 0, hi: [], wait: 0, sweep: 0, shuffleI: 0 };
function barsFor() { return Math.max(16, Math.min(72, Math.floor((W - 32) / 6))); }
function start() {
  const n = barsFor();
  run.arr = Array.from({ length: n }, (_, i) => i + 1);
  run.phase = 'shuffle'; run.shuffleI = n - 1; run.cmps = 0; run.writes = 0; run.hi = []; run.acc = 0; run.sweep = 0;
}
function beginSort() {
  const [, fn] = ALGOS[run.algo];
  const total = countOps(run.arr, fn);
  run.gen = fn(run.arr);
  run.rate = Math.max(60, total / 7); // ops per second so every algorithm takes ~7 s
  run.phase = 'sort'; run.acc = 0;
}
function step(dt) {
  if (run.wait > 0) { run.wait -= dt; return; }
  if (run.arr.length !== barsFor() && run.phase !== 'sort') start();
  if (run.phase === 'shuffle') {
    // animated Fisher-Yates, ~1.2 s
    run.acc += dt * run.arr.length / 1.2;
    while (run.acc >= 1 && run.shuffleI > 0) {
      run.acc--;
      const i = run.shuffleI--, j = (Math.random() * (i + 1)) | 0;
      [run.arr[i], run.arr[j]] = [run.arr[j], run.arr[i]];
      run.hi = [i, j];
    }
    if (run.shuffleI <= 0) { run.hi = []; run.wait = 0.4; beginSort(); }
  } else if (run.phase === 'sort') {
    run.acc += dt * run.rate;
    run.hi = [];
    while (run.acc >= 1) {
      run.acc--;
      const r = run.gen.next();
      if (r.done) { run.phase = 'sweep'; run.hi = []; break; }
      const op = r.value;
      apply(run.arr, op);
      if (op[0] === 'cmp') run.cmps++; else run.writes++;
      run.hi = op[0] === 'set' ? [op[1]] : [op[1], op[2]];
      run.hiKind = op[0];
    }
  } else if (run.phase === 'sweep') {
    run.sweep += dt * run.arr.length / 0.7;
    if (run.sweep >= run.arr.length) { run.phase = 'done'; run.wait = 1.6; }
  } else if (run.phase === 'done') {
    run.algo = (run.algo + 1) % ALGOS.length;
    start();
  }
}

function draw() {
  ctx.setTransform(DPR, 0, 0, DPR, 0, 0);
  ctx.clearRect(0, 0, W, H);
  const n = run.arr.length, top = 44, bottom = 14, left = 16, right = 16;
  const bw = (W - left - right) / n, gap = bw > 5 ? 1.5 : 0.8, ch = H - top - bottom;
  for (let i = 0; i < n; i++) {
    const v = run.arr[i], h = Math.max(2, (v / n) * ch);
    let col = C['fg-3'];
    if (run.phase === 'sweep' || run.phase === 'done') col = i < run.sweep ? C.pos : col;
    else if (run.hi.includes(i)) col = run.phase === 'shuffle' ? C.fg : run.hiKind === 'cmp' ? C.accent : C.neg;
    ctx.fillStyle = col;
    ctx.beginPath(); ctx.roundRect(left + i * bw + gap / 2, top + ch - h, Math.max(1, bw - gap), h, Math.min(2, bw / 3)); ctx.fill();
  }
  ctx.textBaseline = 'alphabetic';
  ctx.font = `600 15px ${C.font || 'system-ui'}`; ctx.fillStyle = C.fg; ctx.textAlign = 'left';
  ctx.fillText(ALGOS[run.algo][0], left, 26);
  ctx.font = `500 12px ${C.font || 'system-ui'}`; ctx.fillStyle = C['fg-2']; ctx.textAlign = 'right';
  const status = run.phase === 'shuffle' ? 'Shuffling' : `${run.cmps.toLocaleString('en-US')} comparisons  \u00b7  ${run.writes.toLocaleString('en-US')} writes`;
  ctx.fillText(status, W - right, 26);
}

start();
let raf = 0, last = 0;
function frame(t) {
  raf = requestAnimationFrame(frame);
  const dt = last ? Math.min(0.05, (t - last) / 1000) : 0;
  last = t;
  step(dt);
  draw();
}
document.addEventListener('visibilitychange', () => {
  if (document.hidden) { cancelAnimationFrame(raf); raf = 0; }
  else if (!raf) { last = 0; raf = requestAnimationFrame(frame); }
});
raf = requestAnimationFrame(frame);
