// Boids: 80 birds flocking with separation, alignment and cohesion.
// Hover to attract the flock, press and hold to scatter it.
const app = document.getElementById('app');
app.style.cssText = 'padding:0;position:relative;overflow:hidden;width:100%;height:100%;user-select:none;touch-action:none';
const cv = document.createElement('canvas');
cv.style.cssText = 'position:absolute;inset:0;width:100%;height:100%;display:block';
app.append(cv);
const ctx = cv.getContext('2d');

const C = {};
function readTheme() {
  const cs = getComputedStyle(document.documentElement);
  for (const k of ['fg', 'fg-2', 'fg-3', 'fill', 'accent', 'pos', 'neg', 'font']) C[k] = cs.getPropertyValue('--' + k).trim();
  C.dark = document.documentElement.getAttribute('data-theme') === 'dark';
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

const N = 80, MAX_SPEED = 120, MIN_SPEED = 60, VIEW = 46, SEP = 18, MAX_FORCE = 260;
const boids = Array.from({ length: N }, () => {
  const a = Math.random() * Math.PI * 2;
  return { x: Math.random() * W, y: Math.random() * H, vx: Math.cos(a) * 90, vy: Math.sin(a) * 90, shade: Math.random() };
});

const ptr = { x: 0, y: 0, in: false, down: false };
cv.addEventListener('pointermove', (e) => { const r = cv.getBoundingClientRect(); ptr.x = e.clientX - r.left; ptr.y = e.clientY - r.top; ptr.in = true; });
cv.addEventListener('pointerleave', () => { ptr.in = false; ptr.down = false; });
cv.addEventListener('pointerdown', (e) => { cv.setPointerCapture(e.pointerId); ptr.down = true; ptr.in = true; const r = cv.getBoundingClientRect(); ptr.x = e.clientX - r.left; ptr.y = e.clientY - r.top; });
cv.addEventListener('pointerup', (e) => { ptr.down = false; if (e.pointerType !== 'mouse') ptr.in = false; });

// wrapped delta on the torus
const wrap = (d, size) => (d > size / 2 ? d - size : d < -size / 2 ? d + size : d);

function step(dt) {
  for (const b of boids) {
    let sx = 0, sy = 0, ax = 0, ay = 0, cx = 0, cy = 0, n = 0;
    for (const o of boids) {
      if (o === b) continue;
      const dx = wrap(o.x - b.x, W), dy = wrap(o.y - b.y, H);
      const d2 = dx * dx + dy * dy;
      if (d2 > VIEW * VIEW) continue;
      n++; ax += o.vx; ay += o.vy; cx += dx; cy += dy;
      if (d2 < SEP * SEP && d2 > 0) { const d = Math.sqrt(d2); sx -= dx / d * (SEP - d); sy -= dy / d * (SEP - d); }
    }
    let fx = 0, fy = 0;
    if (n) {
      fx += (ax / n - b.vx) * 1.1 + (cx / n) * 1.0 + sx * 6.0;
      fy += (ay / n - b.vy) * 1.1 + (cy / n) * 1.0 + sy * 6.0;
    }
    if (ptr.in) {
      const dx = ptr.x - b.x, dy = ptr.y - b.y, d = Math.hypot(dx, dy) + 1;
      if (ptr.down) { if (d < 140) { fx -= dx / d * 900 * (1 - d / 140); fy -= dy / d * 900 * (1 - d / 140); } }
      else if (d < 220) { fx += dx / d * 140; fy += dy / d * 140; }
    }
    const fm = Math.hypot(fx, fy), lim = ptr.down ? MAX_FORCE * 4 : MAX_FORCE;
    if (fm > lim) { fx = fx / fm * lim; fy = fy / fm * lim; }
    b.vx += fx * dt; b.vy += fy * dt;
    const s = Math.hypot(b.vx, b.vy), cap = ptr.down ? MAX_SPEED * 1.8 : MAX_SPEED;
    if (s > cap) { b.vx = b.vx / s * cap; b.vy = b.vy / s * cap; }
    else if (s < MIN_SPEED) { b.vx = b.vx / (s || 1) * MIN_SPEED; b.vy = b.vy / (s || 1) * MIN_SPEED; }
  }
  for (const b of boids) {
    b.x = (b.x + b.vx * dt + W) % W;
    b.y = (b.y + b.vy * dt + H) % H;
  }
}

function draw() {
  ctx.setTransform(DPR, 0, 0, DPR, 0, 0);
  ctx.clearRect(0, 0, W, H);
  if (ptr.in) {
    const g = ctx.createRadialGradient(ptr.x, ptr.y, 0, ptr.x, ptr.y, ptr.down ? 140 : 90);
    g.addColorStop(0, ptr.down ? hexA(C.neg, 0.22) : hexA(C.accent, 0.16));
    g.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = g; ctx.fillRect(0, 0, W, H);
  }
  for (const b of boids) {
    const a = Math.atan2(b.vy, b.vx);
    ctx.save();
    ctx.translate(b.x, b.y); ctx.rotate(a);
    ctx.fillStyle = C.accent;
    ctx.globalAlpha = 0.55 + 0.45 * b.shade;
    ctx.beginPath(); ctx.moveTo(7, 0); ctx.lineTo(-5, 3.8); ctx.lineTo(-3, 0); ctx.lineTo(-5, -3.8); ctx.closePath(); ctx.fill();
    ctx.restore();
  }
  ctx.globalAlpha = 1;
  ctx.font = `500 12px ${C.font || 'system-ui'}`; ctx.textBaseline = 'bottom'; ctx.textAlign = 'left';
  ctx.fillStyle = C['fg-3'] || C['fg-2'];
  ctx.fillText(ptr.down ? 'Scatter' : ptr.in ? 'Attract  \u00b7  press to scatter' : `${N} boids  \u00b7  hover to attract`, 14, H - 10);
}
// accept #rgb/#rrggbb or rgba() and return it with a new alpha
function hexA(c, a) {
  if (c.startsWith('#')) {
    const h = c.length === 4 ? c.slice(1).split('').map((x) => x + x).join('') : c.slice(1, 7);
    return `rgba(${parseInt(h.slice(0, 2), 16)},${parseInt(h.slice(2, 4), 16)},${parseInt(h.slice(4, 6), 16)},${a})`;
  }
  const m = c.match(/[\d.]+/g) || [0, 0, 0];
  return `rgba(${m[0]},${m[1]},${m[2]},${a})`;
}

let raf = 0, last = 0;
function frame(t) {
  raf = requestAnimationFrame(frame);
  const dt = last ? Math.min(0.033, (t - last) / 1000) : 0;
  last = t;
  if (dt > 0) step(dt);
  draw();
}
document.addEventListener('visibilitychange', () => {
  if (document.hidden) { cancelAnimationFrame(raf); raf = 0; }
  else if (!raf) { last = 0; raf = requestAnimationFrame(frame); }
});
raf = requestAnimationFrame(frame);
