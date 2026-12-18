// Rubik's cube: slowly spins, scrambles itself with 20 animated face turns,
// then solves itself by replaying the inverse. Canvas 2D + a small 3D projection.
// Every turn rotates the 9 cubies of the layer together; sticker colors are
// tracked through exact integer rotations, and "Solved" is checked, not assumed.
const app = document.getElementById('app');
app.style.cssText = 'padding:0;position:relative;overflow:hidden;width:100%;height:100%;user-select:none';
const cv = document.createElement('canvas');
cv.style.cssText = 'position:absolute;inset:0;width:100%;height:100%;display:block';
app.append(cv);
const ctx = cv.getContext('2d');

let W = 1, H = 1, DPR = 1;
function fit() {
  const r = app.getBoundingClientRect();
  DPR = Math.min(2, window.devicePixelRatio || 1);
  W = Math.max(1, r.width); H = Math.max(1, r.height);
  cv.width = Math.round(W * DPR); cv.height = Math.round(H * DPR);
}
new ResizeObserver(fit).observe(app);
adash.on('resize', fit);

const C = {};
function readTheme() {
  const cs = getComputedStyle(document.documentElement);
  for (const k of ['fg', 'fg-2', 'fg-3', 'fill', 'sep', 'accent', 'pos', 'neg', 'warn', 'font', 'mono']) C[k] = cs.getPropertyValue('--' + k).trim();
  C.dark = document.documentElement.getAttribute('data-theme') === 'dark';
}
adash.on('theme', readTheme);
readTheme();
fit();

// ---- 3x3 matrix helpers (row-major arrays of 9) ----
const I3 = [1, 0, 0, 0, 1, 0, 0, 0, 1];
function rot(a, t) {
  const c = Math.cos(t), s = Math.sin(t);
  if (a === 0) return [1, 0, 0, 0, c, -s, 0, s, c];
  if (a === 1) return [c, 0, s, 0, 1, 0, -s, 0, c];
  return [c, -s, 0, s, c, 0, 0, 0, 1];
}
function mul(A, B) {
  const R = new Array(9);
  for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++)
    R[i * 3 + j] = A[i * 3] * B[j] + A[i * 3 + 1] * B[3 + j] + A[i * 3 + 2] * B[6 + j];
  return R;
}
const mv = (A, v) => [A[0] * v[0] + A[1] * v[1] + A[2] * v[2], A[3] * v[0] + A[4] * v[1] + A[5] * v[2], A[6] * v[0] + A[7] * v[1] + A[8] * v[2]];
const tmv = (A, v) => [A[0] * v[0] + A[3] * v[1] + A[6] * v[2], A[1] * v[0] + A[4] * v[1] + A[7] * v[2], A[2] * v[0] + A[5] * v[1] + A[8] * v[2]];
const roundM = (A) => A.map(Math.round);

// ---- cube model: +y = U white, -y = D yellow, +z = F green, -z = B blue, +x = R red, -x = L orange ----
const FACE_COLOR = { '0,1': '#ff3b30', '0,-1': '#ff9500', '1,1': '#f5f5f7', '1,-1': '#ffd60a', '2,1': '#1fb85a', '2,-1': '#0a7cff' };
const hexRgb = (h) => [parseInt(h.slice(1, 3), 16), parseInt(h.slice(3, 5), 16), parseInt(h.slice(5, 7), 16)];
const unit = (a, s) => { const v = [0, 0, 0]; v[a] = s; return v; };

const cubies = [];
for (let x = -1; x <= 1; x++) for (let y = -1; y <= 1; y++) for (let z = -1; z <= 1; z++) {
  if (!x && !y && !z) continue;
  const p = [x, y, z];
  const stickers = {};
  for (let a = 0; a < 3; a++) if (p[a]) stickers[a + ',' + p[a]] = hexRgb(FACE_COLOR[a + ',' + p[a]]);
  cubies.push({ pos: p, M: I3.slice(), stickers });
}

// The six local faces of a cubie: normal axis/sign plus two tangent axes.
const FACES = [];
for (let a = 0; a < 3; a++) for (const s of [1, -1]) FACES.push({ key: a + ',' + s, n: unit(a, s), u: unit((a + 1) % 3, 1), v: unit((a + 2) % 3, 1) });

// Rounded-square sticker outline in face-local (u, v) coordinates.
const HALF = 0.48, ST = 0.41, RAD = 0.11;
const OUTLINE = [];
for (const [su, sv, a0] of [[1, 1, 0], [-1, 1, 90], [-1, -1, 180], [1, -1, 270]])
  for (let k = 0; k <= 4; k++) {
    const t = ((a0 + k * 22.5) * Math.PI) / 180;
    OUTLINE.push([su * (ST - RAD) + Math.cos(t) * RAD, sv * (ST - RAD) + Math.sin(t) * RAD]);
  }

// ---- moves ----
const NAMES = [['L', 'R'], ['D', 'U'], ['B', 'F']];
function moveName(m) {
  // Clockwise as seen from the face: angle sign = -layer.
  return NAMES[m.a][m.l > 0 ? 1 : 0] + (m.d === -m.l ? '' : "'");
}
function applyMove(m) {
  const R = roundM(rot(m.a, (m.d * Math.PI) / 2));
  for (const c of cubies) if (c.pos[m.a] === m.l) { c.pos = mv(R, c.pos).map(Math.round); c.M = roundM(mul(R, c.M)); }
}
function randomScramble(n) {
  const out = [];
  while (out.length < n) {
    const m = { a: (Math.random() * 3) | 0, l: Math.random() < 0.5 ? -1 : 1, d: Math.random() < 0.5 ? -1 : 1 };
    const p = out[out.length - 1], q = out[out.length - 2];
    if (p && p.a === m.a && p.l === m.l) continue;              // no same face twice in a row
    if (p && q && p.a === m.a && q.a === m.a) continue;          // no three turns on one axis
    out.push(m);
  }
  return out;
}
function isSolved() {
  const seen = {};
  for (const c of cubies) for (const key in c.stickers) {
    const [a, s] = key.split(',').map(Number);
    const n = mv(c.M, unit(a, s)).map(Math.round);
    const face = n.join(','), col = c.stickers[key].join(',');
    if (seen[face] === undefined) seen[face] = col;
    else if (seen[face] !== col) return false;
  }
  return true;
}

// ---- sequencer ----
const N = 20;
const seq = { phase: 'solved', wait: 1.4, moves: [], i: 0, cur: null, t: 0 };
const ease = (t) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);
function step(dt) {
  if (seq.cur) {
    const dur = seq.phase === 'scramble' ? 0.27 : 0.42;
    seq.t += dt / dur;
    if (seq.t >= 1) { applyMove(seq.cur); seq.cur = null; seq.i++; seq.wait = seq.phase === 'scramble' ? 0.04 : 0.09; }
    return;
  }
  if (seq.wait > 0) { seq.wait -= dt; return; }
  if (seq.phase === 'solved') {
    seq.phase = 'scramble'; seq.moves = randomScramble(N); seq.i = 0;
  } else if (seq.phase === 'scramble' && seq.i >= N) {
    seq.phase = 'hold'; seq.wait = 1.1; return;
  } else if (seq.phase === 'hold') {
    seq.phase = 'solve'; seq.moves = seq.moves.slice().reverse().map((m) => ({ a: m.a, l: m.l, d: -m.d })); seq.i = 0;
  } else if (seq.phase === 'solve' && seq.i >= N) {
    seq.phase = 'solved'; seq.wait = 2.8;
    if (!isSolved()) console.warn('rubik: replay did not reach the solved state');
    return;
  }
  if (seq.i < N) { seq.cur = seq.moves[seq.i]; seq.t = 0; }
}

// ---- rendering ----
let clock = 0;
const D = 9; // camera distance
function draw() {
  ctx.setTransform(DPR, 0, 0, DPR, 0, 0);
  ctx.clearRect(0, 0, W, H);
  const footer = 34;
  const cx = W / 2, cy = (H - footer) / 2 + 4;
  const S = Math.min(W, H - footer) * 0.16;

  const yaw = -0.62 + clock * 0.32;
  const tilt = 0.5 + 0.1 * Math.sin(clock * 0.45);
  const V = mul(rot(0, tilt), rot(1, yaw));
  const camM = tmv(V, [0, 0, D]); // camera in model space
  const L = [-0.35, 0.75, 0.56];

  // floor shadow
  const sg = ctx.createRadialGradient(cx, cy + S * 2.25, 0, cx, cy + S * 2.25, S * 1.9);
  sg.addColorStop(0, C.dark ? 'rgba(0,0,0,0.55)' : 'rgba(0,0,0,0.18)');
  sg.addColorStop(1, 'rgba(0,0,0,0)');
  ctx.save(); ctx.translate(cx, cy + S * 2.25); ctx.scale(1, 0.22); ctx.translate(-cx, -(cy + S * 2.25));
  ctx.fillStyle = sg; ctx.beginPath(); ctx.arc(cx, cy + S * 2.25, S * 1.9, 0, Math.PI * 2); ctx.fill(); ctx.restore();

  const m = seq.cur;
  const Ra = m ? rot(m.a, ease(Math.min(1, seq.t)) * m.d * Math.PI / 2) : I3;
  const proj = (p) => { const k = D / (D - p[2]); return [cx + p[0] * k * S, cy - p[1] * k * S]; };

  const items = cubies.map((c) => {
    const moving = m && c.pos[m.a] === m.l;
    const R = moving ? Ra : I3;
    const P = mv(V, mv(R, c.pos));
    const Mt = mul(V, mul(R, c.M));
    const d2 = P[0] * P[0] + P[1] * P[1] + (D - P[2]) * (D - P[2]);
    return { c, P, Mt, d2, moving };
  });
  // Painter's order: the turning layer and the rest are separated by a plane, so draw the
  // group on the far side of that plane first, then each group far-to-near.
  let layerFirst = false;
  if (m) layerFirst = (camM[m.a] - 0.5 * m.l) * m.l < 0;
  items.sort((p, q) => {
    if (m && p.moving !== q.moving) return (p.moving === layerFirst) ? -1 : 1;
    return q.d2 - p.d2;
  });

  const body = C.dark ? [18, 18, 20] : [22, 22, 24];
  for (const it of items) {
    for (const f of FACES) {
      const n = mv(it.Mt, f.n);
      const fc = [it.P[0] + n[0] * HALF, it.P[1] + n[1] * HALF, it.P[2] + n[2] * HALF];
      if (n[0] * -fc[0] + n[1] * -fc[1] + n[2] * (D - fc[2]) <= 0) continue; // back face
      const u = mv(it.Mt, f.u), v = mv(it.Mt, f.v);
      const lam = Math.max(0, n[0] * L[0] + n[1] * L[1] + n[2] * L[2]);
      const pt = (a, b, out) => proj([fc[0] + u[0] * a + v[0] * b + n[0] * out, fc[1] + u[1] * a + v[1] * b + n[1] * out, fc[2] + u[2] * a + v[2] * b + n[2] * out]);
      // body face
      const sh = 0.7 + 0.3 * lam;
      ctx.fillStyle = `rgb(${body[0] * sh | 0},${body[1] * sh | 0},${body[2] * sh | 0})`;
      ctx.beginPath();
      for (const [a, b] of [[HALF, HALF], [-HALF, HALF], [-HALF, -HALF], [HALF, -HALF]]) { const q = pt(a, b, 0); ctx.lineTo(q[0], q[1]); }
      ctx.closePath(); ctx.fill();
      ctx.strokeStyle = ctx.fillStyle; ctx.lineWidth = 0.8; ctx.stroke(); // closes hairline seams
      // sticker
      const col = it.c.stickers[f.key];
      if (!col) continue;
      const k = 0.62 + 0.38 * lam;
      ctx.fillStyle = `rgb(${Math.min(255, col[0] * k + 8) | 0},${Math.min(255, col[1] * k + 8) | 0},${Math.min(255, col[2] * k + 8) | 0})`;
      ctx.beginPath();
      for (const [a, b] of OUTLINE) { const q = pt(a, b, 0.002); ctx.lineTo(q[0], q[1]); }
      ctx.closePath(); ctx.fill();
      // soft gloss on the upper-left of each sticker
      const g0 = pt(-ST * 0.6, ST * 0.6, 0.002), g1 = pt(ST * 0.4, -ST * 0.4, 0.002);
      const gl = ctx.createLinearGradient(g0[0], g0[1], g1[0], g1[1]);
      gl.addColorStop(0, `rgba(255,255,255,${0.08 + 0.12 * lam})`);
      gl.addColorStop(1, 'rgba(255,255,255,0)');
      ctx.fillStyle = gl; ctx.fill();
    }
  }

  // status line
  const by = H - 18;
  let text, dot, right = '';
  if (seq.phase === 'scramble') { text = `Scrambling ${Math.min(N, seq.i + (seq.cur ? 1 : 0))}/${N}`; dot = C.accent; }
  else if (seq.phase === 'hold') { text = 'Scrambled'; dot = C.warn || C.accent; }
  else if (seq.phase === 'solve') { text = `Solving ${Math.min(N, seq.i + (seq.cur ? 1 : 0))}/${N}`; dot = C.warn || C.accent; }
  else { text = 'Solved'; dot = C.pos; }
  if (seq.cur) right = moveName(seq.cur);
  ctx.fillStyle = dot; ctx.beginPath(); ctx.arc(18, by, 3.5, 0, Math.PI * 2); ctx.fill();
  ctx.font = `500 13px ${C.font || 'system-ui'}`; ctx.textBaseline = 'middle';
  ctx.fillStyle = C.fg; ctx.textAlign = 'left'; ctx.fillText(text, 28, by);
  // progress track
  const done = seq.phase === 'scramble' || seq.phase === 'solve' ? (seq.i + (seq.cur ? ease(Math.min(1, seq.t)) : 0)) / N : seq.phase === 'hold' ? 1 : 0;
  const tw = Math.min(140, W * 0.3), tx = W - 16 - tw - (right ? 34 : 0);
  if (tw > 30) {
    ctx.fillStyle = C.fill; roundRect(tx, by - 2, tw, 4, 2); ctx.fill();
    ctx.fillStyle = dot; roundRect(tx, by - 2, Math.max(4, tw * done), 4, 2); if (done > 0) ctx.fill();
  }
  if (right) { ctx.font = `600 13px ${C.mono || 'monospace'}`; ctx.textAlign = 'right'; ctx.fillStyle = C['fg-2']; ctx.fillText(right, W - 16, by); }
}
function roundRect(x, y, w, h, r) {
  ctx.beginPath(); ctx.moveTo(x + r, y); ctx.arcTo(x + w, y, x + w, y + h, r); ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r); ctx.arcTo(x, y, x + w, y, r); ctx.closePath();
}

// ---- loop: rAF, paused while the tab is hidden, dt capped so nothing jumps ----
let raf = 0, last = 0;
function frame(t) {
  raf = requestAnimationFrame(frame);
  const dt = last ? Math.min(0.05, (t - last) / 1000) : 0;
  last = t;
  clock += dt;
  step(dt);
  draw();
}
document.addEventListener('visibilitychange', () => {
  if (document.hidden) { cancelAnimationFrame(raf); raf = 0; }
  else if (!raf) { last = 0; raf = requestAnimationFrame(frame); }
});
raf = requestAnimationFrame(frame);
