// Live BTC/USD. Polls every 15 s from free no-key endpoints that send
// Access-Control-Allow-Origin: * (Coinbase Exchange, falling back to Binance, then CoinGecko).
// The last 120 prices are kept in the card state, so the sparkline survives reloads.
// On a first run with no saved points it backfills the last 30 one-minute closes
// (Coinbase Exchange candles) so the chart is not empty while it collects.
const POLL_MS = 15000, CAP = 120;
const SOURCES = [
  ['Coinbase', 'https://api.exchange.coinbase.com/products/BTC-USD/stats',
    (j) => ({ price: +j.last, change: (+j.last / +j.open - 1) * 100 })],
  ['Binance', 'https://api.binance.com/api/v3/ticker/24hr?symbol=BTCUSDT',
    (j) => ({ price: +j.lastPrice, change: +j.priceChangePercent })],
  ['CoinGecko', 'https://api.coingecko.com/api/v3/simple/price?ids=bitcoin&vs_currencies=usd&include_24hr_change=true',
    (j) => ({ price: +j.bitcoin.usd, change: +j.bitcoin.usd_24h_change })],
];

const app = document.getElementById('app');
app.style.cssText = 'padding:16px 18px 14px;display:flex;flex-direction:column;height:100%;box-sizing:border-box;overflow:hidden;user-select:none';
app.innerHTML = `
<style>
  .row{display:flex;justify-content:space-between;align-items:baseline;gap:10px}
  .pair{font-size:15px;font-weight:600;color:var(--fg)}
  .pair span{color:var(--fg-2);font-weight:500}
  .src{font-size:12px;color:var(--fg-3)}
  .price{font-size:clamp(32px,12vmin,60px);font-weight:600;letter-spacing:-.025em;line-height:1.1;margin-top:10px;color:var(--fg);transition:color .8s}
  .price.up{color:var(--pos);transition:none}.price.down{color:var(--neg);transition:none}
  .chg{display:inline-flex;align-items:center;gap:6px;font-size:14px;font-weight:600;margin-top:6px}
  .pill{padding:2px 8px;border-radius:999px;font-size:13px}
  .chart{flex:1;min-height:30px;position:relative;margin-top:10px}
  .chart svg{position:absolute;inset:0;width:100%;height:100%;overflow:visible}
  .foot{font-size:11px;color:var(--fg-3);margin-top:6px}
</style>
<div class="row"><div class="pair">Bitcoin <span>BTC / USD</span></div><div class="src" id="src"></div></div>
<div class="price" id="price">$--</div>
<div class="chg" id="chg"></div>
<div class="chart" id="chart"></div>
<div class="row foot"><span id="range"></span><span id="upd">Loading</span></div>`;
const $ = (id) => document.getElementById(id);
const usd = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', minimumFractionDigits: 2, maximumFractionDigits: 2 });

let st = await adash.state.get();
let pts = Array.isArray(st.pts) ? st.pts : []; // [[ms, price], ...]
let change = typeof st.change === 'number' ? st.change : null, source = st.source || '', note = '';

function render(dir) {
  const last = pts[pts.length - 1];
  const p = $('price');
  p.textContent = last ? usd.format(last[1]) : '$--';
  if (dir) { p.classList.remove('up', 'down'); void p.offsetWidth; p.classList.add(dir); setTimeout(() => p.classList.remove(dir), 60); }
  if (change !== null && isFinite(change)) {
    const up = change >= 0;
    $('chg').innerHTML = `<span class="pill" style="color:var(${up ? '--pos' : '--neg'});background:color-mix(in srgb, var(${up ? '--pos' : '--neg'}) 14%, transparent)">${up ? '+' : ''}${change.toFixed(2)}%</span><span style="color:var(--fg-2);font-weight:500;font-size:12px">24h</span>`;
  }
  $('src').textContent = source;
  $('upd').innerHTML = note ? `<span style="color:var(--neg)">${note}</span>` : last ? 'Updated ' + new Date(last[0]).toLocaleTimeString('en-GB') : 'Loading';
  drawChart();
}

function drawChart() {
  const el = $('chart');
  const w = Math.max(10, el.clientWidth), h = Math.max(10, el.clientHeight);
  if (pts.length < 2) { el.innerHTML = `<div style="position:absolute;inset:0;display:grid;place-items:center;font-size:12px;color:var(--fg-3)">Collecting points, one every ${POLL_MS / 1000} s</div>`; $('range').textContent = ''; return; }
  const ps = pts.map((p) => p[1]);
  const lo = Math.min(...ps), hi = Math.max(...ps), span = hi - lo || 1;
  const t0 = pts[0][0], t1 = pts[pts.length - 1][0], ts = t1 - t0 || 1;
  const X = (t) => ((t - t0) / ts) * w, Y = (v) => 4 + (1 - (v - lo) / span) * (h - 8);
  const line = pts.map((p, i) => (i ? 'L' : 'M') + X(p[0]).toFixed(1) + ',' + Y(p[1]).toFixed(1)).join('');
  const up = ps[ps.length - 1] >= ps[0];
  const col = up ? 'var(--pos)' : 'var(--neg)';
  const lx = X(t1), ly = Y(ps[ps.length - 1]);
  el.innerHTML = `<svg viewBox="0 0 ${w} ${h}" preserveAspectRatio="none">
    <defs><linearGradient id="g" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${col}" stop-opacity=".2"/><stop offset="1" stop-color="${col}" stop-opacity="0"/></linearGradient></defs>
    <path d="${line}L${w},${h}L0,${h}Z" fill="url(#g)"/>
    <path d="${line}" fill="none" stroke="${col}" stroke-width="2" stroke-linejoin="round" stroke-linecap="round"/>
    <circle cx="${lx}" cy="${ly}" r="7" fill="${col}" opacity=".18"><animate attributeName="r" values="4;9;4" dur="2s" repeatCount="indefinite"/></circle>
    <circle cx="${lx}" cy="${ly}" r="3.5" fill="${col}"/>
  </svg>`;
  const mins = Math.round(ts / 60000);
  $('range').textContent = `${pts.length} points \u00b7 ${mins < 1 ? '<1' : mins} min \u00b7 range ${usd.format(hi - lo)}`;
}

async function poll() {
  for (const [name, url, parse] of SOURCES) {
    try {
      const ctl = new AbortController();
      const t = setTimeout(() => ctl.abort(), 8000);
      const res = await fetch(url, { signal: ctl.signal });
      clearTimeout(t);
      if (!res.ok) throw new Error('HTTP ' + res.status);
      const r = parse(await res.json());
      if (!(r.price > 0)) throw new Error('bad price');
      const prev = pts.length ? pts[pts.length - 1][1] : null;
      pts.push([Date.now(), r.price]);
      if (pts.length > CAP) pts = pts.slice(-CAP);
      change = r.change; source = name; note = '';
      adash.state.set({ pts, change, source });
      render(prev === null || prev === r.price ? null : r.price > prev ? 'up' : 'down');
      return;
    } catch (e) {
      console.warn(`btc: ${name} failed:`, e.message || e);
    }
  }
  note = pts.length ? 'Offline, showing last price' : 'No price source reachable, retrying';
  render();
}

async function backfill() {
  try {
    const res = await fetch('https://api.exchange.coinbase.com/products/BTC-USD/candles?granularity=60');
    if (!res.ok) return;
    const rows = await res.json(); // [time s, low, high, open, close, volume], newest first
    if (pts.length || !Array.isArray(rows)) return;
    pts = rows.slice(0, 30).reverse().map((r) => [r[0] * 1000, +r[4]]).filter((p) => p[1] > 0);
  } catch (e) {
    console.warn('btc: backfill failed:', e.message || e);
  }
}

render();
if (!pts.length) await backfill();
new ResizeObserver(drawChart).observe($('chart'));
adash.on('theme', () => render());
poll();
setInterval(() => { if (!document.hidden) poll(); }, POLL_MS);
document.addEventListener('visibilitychange', () => {
  if (!document.hidden && (!pts.length || Date.now() - pts[pts.length - 1][0] > POLL_MS)) poll();
});
