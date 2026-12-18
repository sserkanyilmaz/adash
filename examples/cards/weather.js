// Live weather for Rome from Open-Meteo (free, no key, sends Access-Control-Allow-Origin: *).
// Big temperature, condition, wind and a 24 h temperature sparkline. Refreshes every 10 min;
// the last good reading is cached in the card state so a reload shows it at once.
const URL = 'https://api.open-meteo.com/v1/forecast?latitude=41.89&longitude=12.49'
  + '&current=temperature_2m,weather_code,wind_speed_10m,is_day&hourly=temperature_2m&forecast_days=1&timezone=Europe%2FRome';
const REFRESH_MS = 10 * 60 * 1000;
const CITY = 'Rome';

const app = document.getElementById('app');
app.style.cssText = 'padding:16px 18px 14px;display:flex;flex-direction:column;height:100%;box-sizing:border-box;overflow:hidden;gap:6px;user-select:none';
app.innerHTML = `
<style>
  .top{display:flex;justify-content:space-between;align-items:flex-start;gap:12px}
  .city{font-size:15px;font-weight:600;color:var(--fg)}
  .sub{font-size:12px;color:var(--fg-2);margin-top:2px}
  .now{display:flex;align-items:center;gap:14px;margin-top:2px}
  .temp{font-size:clamp(44px,15vmin,78px);font-weight:300;letter-spacing:-.03em;line-height:1;color:var(--fg)}
  .cond{font-size:15px;font-weight:500;color:var(--fg)}
  .meta{font-size:12px;color:var(--fg-2);margin-top:3px}
  .icon{width:clamp(40px,14vmin,64px);height:clamp(40px,14vmin,64px);flex:none}
  .chart{flex:1;min-height:40px;position:relative}
  .chart svg{position:absolute;inset:0;width:100%;height:100%;overflow:visible}
  .err{font-size:12px;color:var(--neg)}
</style>
<div class="top">
  <div><div class="city">${CITY}</div><div class="sub" id="upd">Loading</div></div>
  <svg class="icon" id="icon" viewBox="0 0 64 64"></svg>
</div>
<div class="now">
  <div class="temp" id="temp">--</div>
  <div><div class="cond" id="cond"></div><div class="meta" id="meta"></div></div>
</div>
<div class="chart" id="chart"></div>`;
const $ = (id) => document.getElementById(id);

// WMO weather interpretation codes (Open-Meteo docs)
function describe(code) {
  const map = {
    0: ['Clear', 'sun'], 1: ['Mostly clear', 'sun'], 2: ['Partly cloudy', 'partly'], 3: ['Overcast', 'cloud'],
    45: ['Fog', 'fog'], 48: ['Freezing fog', 'fog'],
    51: ['Light drizzle', 'rain'], 53: ['Drizzle', 'rain'], 55: ['Heavy drizzle', 'rain'], 56: ['Freezing drizzle', 'rain'], 57: ['Freezing drizzle', 'rain'],
    61: ['Light rain', 'rain'], 63: ['Rain', 'rain'], 65: ['Heavy rain', 'rain'], 66: ['Freezing rain', 'rain'], 67: ['Freezing rain', 'rain'],
    71: ['Light snow', 'snow'], 73: ['Snow', 'snow'], 75: ['Heavy snow', 'snow'], 77: ['Snow grains', 'snow'],
    80: ['Light showers', 'rain'], 81: ['Showers', 'rain'], 82: ['Violent showers', 'rain'], 85: ['Snow showers', 'snow'], 86: ['Snow showers', 'snow'],
    95: ['Thunderstorm', 'storm'], 96: ['Thunderstorm, hail', 'storm'], 99: ['Thunderstorm, hail', 'storm'],
  };
  return map[code] || ['Unknown', 'cloud'];
}
// Small line icons drawn with SVG, colored from the theme tokens.
function icon(kind, day) {
  const sun = '<circle cx="24" cy="24" r="9" fill="#ffb800"/>' + Array.from({ length: 8 }, (_, i) => {
    const a = i * Math.PI / 4, x1 = 24 + Math.cos(a) * 13, y1 = 24 + Math.sin(a) * 13, x2 = 24 + Math.cos(a) * 17, y2 = 24 + Math.sin(a) * 17;
    return `<line x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}" stroke="#ffb800" stroke-width="3" stroke-linecap="round"/>`;
  }).join('');
  const moon = '<path d="M30 10a14 14 0 1 0 12 21A11 11 0 0 1 30 10z" fill="var(--fg-2)"/>';
  const cloud = (dx = 0, dy = 0, fill = 'var(--fg-3)') => `<path transform="translate(${dx} ${dy})" d="M18 46h26a10 10 0 0 0 0-20 14 14 0 0 0-26-2 11 11 0 0 0 0 22z" fill="${fill}"/>`;
  const drops = [20, 30, 40].map((x) => `<line x1="${x}" y1="52" x2="${x - 3}" y2="60" stroke="var(--accent)" stroke-width="3" stroke-linecap="round"/>`).join('');
  const flakes = [20, 30, 40].map((x) => `<circle cx="${x}" cy="56" r="2.6" fill="var(--accent)"/>`).join('');
  const bolt = '<path d="M32 46l-6 10h6l-4 8 10-12h-6l4-6z" fill="#ffb800"/>';
  const fog = [44, 51, 58].map((y) => `<line x1="12" y1="${y}" x2="52" y2="${y}" stroke="var(--fg-3)" stroke-width="3" stroke-linecap="round"/>`).join('');
  const lit = day ? sun : moon;
  switch (kind) {
    case 'sun': return day ? `<g transform="translate(8 8)">${sun}</g>` : `<g transform="translate(4 6)">${moon}</g>`;
    case 'partly': return `<g transform="translate(6 -2)">${lit}</g>${cloud(0, 4, 'var(--fg-2)')}`;
    case 'cloud': return cloud(0, -4, 'var(--fg-2)');
    case 'fog': return cloud(0, -12, 'var(--fg-2)') + fog;
    case 'rain': return cloud(0, -8, 'var(--fg-2)') + drops;
    case 'snow': return cloud(0, -8, 'var(--fg-2)') + flakes;
    case 'storm': return cloud(0, -10, 'var(--fg-2)') + bolt;
  }
  return cloud();
}

function sparkline(times, temps, nowIso) {
  const el = $('chart');
  const w = Math.max(10, el.clientWidth), h = Math.max(10, el.clientHeight);
  if (!temps || temps.length < 2) { el.innerHTML = ''; return; }
  const lo = Math.min(...temps), hi = Math.max(...temps), span = hi - lo || 1;
  const padT = 18, padB = 32;
  const X = (i) => (i / (temps.length - 1)) * w;
  const Y = (t) => padT + (1 - (t - lo) / span) * (h - padT - padB);
  const pts = temps.map((t, i) => [X(i), Y(t)]);
  // smooth path (Catmull-Rom to Bezier)
  let d = `M${pts[0][0]},${pts[0][1]}`;
  for (let i = 0; i < pts.length - 1; i++) {
    const p0 = pts[i - 1] || pts[i], p1 = pts[i], p2 = pts[i + 1], p3 = pts[i + 2] || p2;
    d += `C${p1[0] + (p2[0] - p0[0]) / 6},${p1[1] + (p2[1] - p0[1]) / 6} ${p2[0] - (p3[0] - p1[0]) / 6},${p2[1] - (p3[1] - p1[1]) / 6} ${p2[0]},${p2[1]}`;
  }
  const nowH = nowIso ? Number(nowIso.slice(11, 13)) + Number(nowIso.slice(14, 16)) / 60 : -1;
  const ni = Math.max(0, Math.min(temps.length - 1, nowH));
  const nx = (ni / (temps.length - 1)) * w;
  const ny = Y(temps[Math.floor(ni)] + (temps[Math.ceil(ni)] - temps[Math.floor(ni)]) * (ni % 1));
  const iMax = temps.indexOf(hi), iMin = temps.indexOf(lo);
  const lbl = (i, t, above) => `<text x="${Math.min(w - 14, Math.max(14, X(i)))}" y="${Y(t) + (above ? -6 : 14)}" text-anchor="middle" font-size="11" fill="var(--fg-2)">${Math.round(t)}\u00b0</text>`;
  const hours = [0, 6, 12, 18].map((hh) => `<text x="${Math.min(w - 10, Math.max(10, X(hh)))}" y="${h - 2}" text-anchor="middle" font-size="10" fill="var(--fg-3)">${String(hh).padStart(2, '0')}</text>`).join('');
  el.innerHTML = `<svg viewBox="0 0 ${w} ${h}" preserveAspectRatio="none">
    <defs><linearGradient id="g" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="var(--accent)" stop-opacity=".22"/><stop offset="1" stop-color="var(--accent)" stop-opacity="0"/></linearGradient></defs>
    <path d="${d}L${w},${h - padB}L0,${h - padB}Z" fill="url(#g)"/>
    <path d="${d}" fill="none" stroke="var(--accent)" stroke-width="2" stroke-linecap="round"/>
    ${nowH >= 0 ? `<line x1="${nx}" y1="${padT - 6}" x2="${nx}" y2="${h - padB}" stroke="var(--sep)" stroke-dasharray="2 3"/><circle cx="${nx}" cy="${ny}" r="4" fill="var(--accent)" stroke="var(--fg)" stroke-opacity=".0"/>` : ''}
    ${lbl(iMax, hi, true)}${iMin !== iMax ? lbl(iMin, lo, false) : ''}${hours}
  </svg>`;
}

let last = null, note = '';
function render() {
  if (!last) { $('upd').textContent = note || 'Loading'; return; }
  const c = last.current;
  const [text, kind] = describe(c.weather_code);
  $('temp').textContent = Math.round(c.temperature_2m) + '\u00b0';
  $('cond').textContent = text;
  $('meta').textContent = `Wind ${Math.round(c.wind_speed_10m)} km/h`;
  $('icon').innerHTML = icon(kind, c.is_day !== 0);
  const at = new Date(last.at).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' });
  $('upd').innerHTML = note ? `<span class="err">${note}</span> \u00b7 ${at}` : `Updated ${at}`;
  sparkline(last.hourly.time, last.hourly.temperature_2m, c.time);
}

async function refresh() {
  try {
    const ctl = new AbortController();
    const t = setTimeout(() => ctl.abort(), 10000);
    const res = await fetch(URL, { signal: ctl.signal });
    clearTimeout(t);
    if (!res.ok) throw new Error('HTTP ' + res.status);
    const j = await res.json();
    if (!j.current || !j.hourly) throw new Error('unexpected response');
    last = { at: Date.now(), current: j.current, hourly: { time: j.hourly.time, temperature_2m: j.hourly.temperature_2m } };
    note = '';
    adash.state.set({ weather: last });
  } catch (e) {
    note = last ? 'Offline, showing cached' : 'Could not reach Open-Meteo, retrying';
    console.warn('weather:', e.message || e);
    setTimeout(refresh, 60000); // quicker retry after a failure
  }
  render();
}

const cached = (await adash.state.get()).weather;
if (cached && cached.current) last = cached;
render();
new ResizeObserver(() => render()).observe($('chart'));
adash.on('theme', render);
refresh();
setInterval(() => { if (!document.hidden) refresh(); }, REFRESH_MS);
document.addEventListener('visibilitychange', () => { if (!document.hidden && last && Date.now() - last.at > REFRESH_MS) refresh(); });
