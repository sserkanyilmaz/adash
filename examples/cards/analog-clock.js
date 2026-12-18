// Analog clock with a smooth sweeping second hand (local time), plus three
// small world clocks: Rome, New York, Tokyo. Small faces turn dark at night.
const ZONES = [['Rome', 'Europe/Rome'], ['New York', 'America/New_York'], ['Tokyo', 'Asia/Tokyo']];

const app = document.getElementById('app');
app.style.cssText = 'padding:0;position:relative;overflow:hidden;width:100%;height:100%;user-select:none';
const cv = document.createElement('canvas');
cv.style.cssText = 'position:absolute;inset:0;width:100%;height:100%;display:block';
app.append(cv);
const ctx = cv.getContext('2d');

const C = {};
function readTheme() {
  const cs = getComputedStyle(document.documentElement);
  for (const k of ['fg', 'fg-2', 'fg-3', 'fill', 'fill-2', 'sep', 'accent', 'neg', 'warn', 'font']) C[k] = cs.getPropertyValue('--' + k).trim();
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

// Offset (ms) of a time zone from UTC at a given instant, via Intl; cached per minute.
const fmts = {}, offCache = {};
function zoneOffset(tz, now) {
  const key = tz + ':' + Math.floor(now / 60000);
  if (offCache[tz] && offCache[tz].key === key) return offCache[tz].off;
  fmts[tz] ||= new Intl.DateTimeFormat('en-US', { timeZone: tz, hourCycle: 'h23', year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric', second: 'numeric' });
  const p = Object.fromEntries(fmts[tz].formatToParts(new Date(now)).map((x) => [x.type, x.value]));
  const asUtc = Date.UTC(+p.year, +p.month - 1, +p.day, +p.hour % 24, +p.minute, +p.second);
  const off = Math.round((asUtc - Math.floor(now / 1000) * 1000) / 60000) * 60000;
  offCache[tz] = { key, off };
  return off;
}
// Wall-clock fields for an offset: hours/minutes/seconds as smooth floats.
function wall(now, offMs) {
  const t = new Date(now + offMs);
  const s = t.getUTCSeconds() + t.getUTCMilliseconds() / 1000;
  const m = t.getUTCMinutes() + s / 60;
  const h = (t.getUTCHours() % 12) + m / 60;
  return { h, m, s, hour24: t.getUTCHours(), day: t.getUTCDay(), date: t };
}

function hand(cx, cy, ang, len, tail, width, color) {
  const dx = Math.sin(ang), dy = -Math.cos(ang);
  ctx.strokeStyle = color; ctx.lineWidth = width; ctx.lineCap = 'round';
  ctx.beginPath(); ctx.moveTo(cx - dx * tail, cy - dy * tail); ctx.lineTo(cx + dx * len, cy + dy * len); ctx.stroke();
}

function face(cx, cy, r, t, { big, night }) {
  // dial
  const dialBg = night ? (C.dark ? '#000' : '#1c1c1e') : (C.dark ? '#2c2c2e' : '#ffffff');
  const ink = night ? '#f5f5f7' : C.fg;
  ctx.save();
  ctx.shadowColor = C.dark ? 'rgba(0,0,0,.5)' : 'rgba(0,0,0,.12)';
  ctx.shadowBlur = big ? 18 : 8; ctx.shadowOffsetY = big ? 4 : 2;
  ctx.fillStyle = dialBg; ctx.beginPath(); ctx.arc(cx, cy, r, 0, Math.PI * 2); ctx.fill();
  ctx.restore();
  ctx.strokeStyle = C.sep; ctx.lineWidth = 1; ctx.beginPath(); ctx.arc(cx, cy, r - 0.5, 0, Math.PI * 2); ctx.stroke();
  // ticks
  const n = big ? 60 : 12;
  for (let i = 0; i < n; i++) {
    const a = (i / n) * Math.PI * 2, hourTick = big ? i % 5 === 0 : true;
    const r1 = r * (big ? (hourTick ? 0.84 : 0.9) : 0.8), r2 = r * 0.94;
    ctx.strokeStyle = hourTick ? ink : (night ? 'rgba(245,245,247,.35)' : C['fg-3']);
    ctx.lineWidth = big ? (hourTick ? Math.max(2, r * 0.025) : 1) : Math.max(1, r * 0.05);
    ctx.lineCap = 'round';
    ctx.beginPath(); ctx.moveTo(cx + Math.sin(a) * r1, cy - Math.cos(a) * r1); ctx.lineTo(cx + Math.sin(a) * r2, cy - Math.cos(a) * r2); ctx.stroke();
  }
  if (big && r > 70) {
    ctx.fillStyle = ink; ctx.font = `500 ${Math.round(r * 0.13)}px ${C.font || 'system-ui'}`; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    for (let k = 1; k <= 12; k++) { const a = (k / 12) * Math.PI * 2; ctx.fillText(String(k), cx + Math.sin(a) * r * 0.68, cy - Math.cos(a) * r * 0.68); }
  }
  // hands
  const TAU = Math.PI * 2;
  hand(cx, cy, (t.h / 12) * TAU, r * 0.5, r * 0.08, Math.max(2.5, r * (big ? 0.045 : 0.08)), ink);
  hand(cx, cy, (t.m / 60) * TAU, r * 0.76, r * 0.08, Math.max(2, r * (big ? 0.032 : 0.06)), ink);
  if (big) {
    const sc = '#ff9500';
    hand(cx, cy, (t.s / 60) * TAU, r * 0.86, r * 0.18, Math.max(1.2, r * 0.012), sc);
    ctx.fillStyle = sc; ctx.beginPath(); ctx.arc(cx, cy, Math.max(3, r * 0.035), 0, TAU); ctx.fill();
    ctx.fillStyle = dialBg; ctx.beginPath(); ctx.arc(cx, cy, Math.max(1.2, r * 0.014), 0, TAU); ctx.fill();
  } else {
    ctx.fillStyle = ink; ctx.beginPath(); ctx.arc(cx, cy, Math.max(2, r * 0.07), 0, TAU); ctx.fill();
  }
}

function draw() {
  ctx.setTransform(DPR, 0, 0, DPR, 0, 0);
  ctx.clearRect(0, 0, W, H);
  const now = Date.now();
  const localOff = -new Date(now).getTimezoneOffset() * 60000;
  const wide = W > H * 1.35;
  let R, cx, cy, small;
  if (wide) {
    R = Math.min(H / 2 - 16, (W * 0.62) / 2 - 16); cx = 16 + R + 4; cy = H / 2;
    const colX = cx + R + 24, colW = W - colX - 12, sr = Math.min(colW * 0.16, (H - 24) / ZONES.length / 2 - 8, 30);
    small = ZONES.map((z, i) => ({ z, x: colX + sr, y: 12 + (H - 24) * (i + 0.5) / ZONES.length, r: sr, side: true, colW }));
  } else {
    const rowH = Math.min(96, Math.max(66, H * 0.28));
    R = Math.max(20, Math.min(W / 2 - 20, (H - rowH) / 2 - 16)); cx = W / 2; cy = 14 + R + Math.max(0, (H - rowH - 2 * R - 28) / 2);
    const sr = Math.max(12, Math.min(26, rowH / 2 - 22, W / ZONES.length / 2 - 18));
    small = ZONES.map((z, i) => ({ z, x: W * (i + 0.5) / ZONES.length, y: H - rowH + sr + 6, r: sr, side: false }));
  }
  face(cx, cy, R, wall(now, localOff), { big: true, night: false });

  ctx.font = `500 12px ${C.font || 'system-ui'}`;
  for (const s of small) {
    const off = zoneOffset(s.z[1], now);
    const t = wall(now, off);
    const night = t.hour24 < 6 || t.hour24 >= 18;
    face(s.x, s.y, s.r, t, { big: false, night });
    const diff = Math.round((off - localOff) / 3600000);
    const rel = diff === 0 ? 'Local' : (diff > 0 ? '+' : '') + diff + 'h';
    const hhmm = String(t.hour24).padStart(2, '0') + ':' + String(Math.floor(t.m)).padStart(2, '0');
    ctx.textBaseline = 'alphabetic';
    if (s.side) {
      ctx.textAlign = 'left';
      ctx.fillStyle = C.fg; ctx.font = `600 13px ${C.font || 'system-ui'}`; ctx.fillText(s.z[0], s.x + s.r + 12, s.y - 2);
      ctx.fillStyle = C['fg-2']; ctx.font = `500 12px ${C.font || 'system-ui'}`; ctx.fillText(hhmm + '  ' + rel, s.x + s.r + 12, s.y + 14);
    } else {
      ctx.textAlign = 'center';
      ctx.fillStyle = C.fg; ctx.font = `600 12px ${C.font || 'system-ui'}`; ctx.fillText(s.z[0], s.x, s.y + s.r + 17);
      ctx.fillStyle = C['fg-2']; ctx.font = `500 11px ${C.font || 'system-ui'}`; ctx.fillText(hhmm + '  ' + rel, s.x, s.y + s.r + 31);
    }
  }
}

// ~60 fps for the sweeping second hand; nothing runs while the tab is hidden.
let raf = 0;
function frame() { raf = requestAnimationFrame(frame); draw(); }
document.addEventListener('visibilitychange', () => {
  if (document.hidden) { cancelAnimationFrame(raf); raf = 0; }
  else if (!raf) raf = requestAnimationFrame(frame);
});
raf = requestAnimationFrame(frame);
