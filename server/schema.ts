import {
  CANVAS_COLORS,
  CHART_KINDS,
  CUSTOM_STATE_MAX_BYTES,
  SDK_CONSOLE_LINES,
  SDK_PAGE_WRITE_LIMIT,
  SDK_STATE_DEBOUNCE_MS,
  SDK_STATE_LOOP_MAX,
  SDK_STATE_MAX_WAIT_MS,
  SDK_TIMEOUT_MS,
  SDK_WRITE_LIMIT,
  SDK_WRITE_WINDOW_MS,
  DEFAULT_FRAME_COLOR,
  DEFAULT_SIZES,
  DEFAULT_STICKY_COLOR,
  IMAGE_FITS,
  MIN_SIZES,
  PLACEMENT_GAP,
  SNAP_PX,
  UPLOAD_MAX_BYTES,
  UPLOAD_MIME_TYPES,
  WIDGET_GROUP_OF,
  WIDGET_TYPE_NAMES,
  type EndpointSpec,
  type SchemaResponse,
  type SdkSpec,
  type WidgetTypeSpec,
} from '../shared/types';

const types: Omit<WidgetTypeSpec, 'nameTr' | 'defaultSize' | 'minSize' | 'group'>[] = [
  {
    type: 'log',
    description:
      'Ledger of dated rows with signed amounts (green +, red -), a running total and a cumulative sparkline. Rows are shown oldest first, newest last.',
    rowBased: true,
    config: [
      { name: 'unit', type: 'string', required: false, default: '$', description: 'Unit shown after amounts.' },
      { name: 'showTotal', type: 'boolean', required: false, default: true, description: 'Show the sum of amounts.' },
      { name: 'showChart', type: 'boolean', required: false, default: true, description: 'Show a cumulative sparkline.' },
    ],
    data: [{ name: 'items', type: 'items', required: true, default: [], description: 'Rows; see item fields.' }],
    item: [
      { name: 'label', type: 'string', required: true, description: 'Row label, e.g. "BTC 50x".' },
      {
        name: 'date',
        type: 'string',
        required: false,
        description: 'Free text ("Nov 12") or ISO date. Defaults to today as "MMM D" in English.',
      },
      {
        name: 'amount',
        type: 'number|string',
        required: false,
        description: 'Signed number; numeric strings like "-150" are coerced. PATCH null removes it.',
      },
      { name: 'note', type: 'string', required: false, description: 'Optional note. PATCH null removes it.' },
    ],
  },
  {
    type: 'stat',
    description: 'One big number (or short string) with optional label, unit and delta indicator.',
    rowBased: false,
    config: [],
    data: [
      { name: 'value', type: 'number|string', required: true, default: 0, description: 'Numeric strings are coerced.' },
      { name: 'label', type: 'string', required: false, description: 'Caption under the value.' },
      { name: 'delta', type: 'number', required: false, description: 'Change; sign decides color/arrow.' },
      { name: 'unit', type: 'string', required: false, description: 'Unit shown next to the value.' },
    ],
  },
  {
    type: 'chart',
    description: 'Line or bar chart of (x label, y number) points in insertion order.',
    rowBased: true,
    config: [
      { name: 'kind', type: 'string', required: false, default: 'line', enum: CHART_KINDS, description: 'Chart style.' },
      { name: 'unit', type: 'string', required: false, description: 'Unit for y values.' },
    ],
    data: [{ name: 'items', type: 'items', required: true, default: [], description: 'Points; see item fields.' }],
    item: [
      { name: 'x', type: 'string', required: true, description: 'Category / x-axis label.' },
      { name: 'y', type: 'number|string', required: true, description: 'Value; numeric strings are coerced.' },
    ],
  },
  {
    type: 'note',
    description: 'Plain text / minimal markdown, rendered without raw HTML.',
    rowBased: false,
    config: [],
    data: [{ name: 'text', type: 'string', required: true, default: '', description: 'Note body.' }],
  },
  {
    type: 'table',
    description: 'Table with named columns; each row holds cells keyed by column name.',
    rowBased: true,
    config: [
      { name: 'columns', type: 'string[]', required: true, default: [], description: 'Column names, in display order.' },
    ],
    data: [{ name: 'items', type: 'items', required: true, default: [], description: 'Rows; see item fields.' }],
    item: [
      {
        name: 'cells',
        type: 'record<string,string|number>',
        required: true,
        description: 'Values keyed by column name. On PATCH, cells are merged; a null value removes that cell.',
      },
    ],
  },
  {
    type: 'custom',
    description:
      'Arbitrary HTML/CSS/JS rendered only inside <iframe sandbox="allow-scripts" srcdoc>. No same-origin access. With data.js it becomes a live JS card that can read and change the board through window.adash (see "sdk"); it runs only in the browser while the board is open.',
    rowBased: false,
    config: [],
    data: [
      { name: 'html', type: 'string', required: true, default: '', description: 'Full HTML document or fragment. With js and no html, the card gets a full-size <div id="app">.' },
      {
        name: 'js',
        type: 'string',
        required: false,
        description: 'Live card code, run as <script type="module"> after the SDK bootstrap and html. Changing js or html reloads the card; PATCH null removes it.',
      },
      {
        name: 'state',
        type: 'object',
        required: false,
        description: `The card's own persisted JSON object (window.adash.state), max ${CUSTOM_STATE_MAX_BYTES} bytes as JSON (413 above). PATCH data is shallow-merged, so writing state never touches js/html.`,
      },
    ],
  },
  {
    type: 'image',
    description:
      'A photo on the board. src is an http(s) URL or a "/uploads/<name>" path returned by POST /api/uploads. Dragged by its whole body.',
    rowBased: false,
    config: [],
    data: [
      {
        name: 'src',
        type: 'url',
        required: true,
        default: '',
        description: 'http(s) URL or "/uploads/<name>". "" = no image yet. javascript:, data:, file: and relative paths are rejected.',
      },
      { name: 'caption', type: 'string', required: false, description: 'Optional caption. PATCH null removes it.' },
      { name: 'fit', type: 'string', required: false, default: 'cover', enum: IMAGE_FITS, description: 'How the image fills the card.' },
    ],
  },
  {
    type: 'embed',
    description:
      'Video / music player. YouTube (watch, youtu.be, shorts, playlist) and Spotify (track, album, playlist, episode, show, artist) URLs become players; any other URL behaves like "web".',
    rowBased: false,
    config: [],
    data: [{ name: 'url', type: 'url', required: true, default: '', description: 'http(s) URL. "" = not set yet.' }],
  },
  {
    type: 'web',
    description:
      'Mini browser card (URL bar, reload, open in new tab) with a sandboxed iframe. Sites that refuse framing (see GET /api/preview frameable) show a link card instead.',
    rowBased: false,
    config: [],
    data: [{ name: 'url', type: 'url', required: true, default: '', description: 'http(s) URL. "" = not set yet.' }],
  },
  {
    type: 'link',
    description: 'Compact link preview card. Missing title/description/image are filled by the client from GET /api/preview.',
    rowBased: false,
    config: [],
    data: [
      { name: 'url', type: 'url', required: true, default: '', description: 'http(s) URL. "" = not set yet.' },
      { name: 'title', type: 'string', required: false, description: 'Card title. PATCH null removes it.' },
      { name: 'description', type: 'string', required: false, description: 'Card text. PATCH null removes it.' },
      { name: 'image', type: 'url', required: false, description: 'http(s) image URL (or "/uploads/<name>"). PATCH null removes it.' },
    ],
  },
  {
    type: 'todo',
    description: 'Checklist. Rows have text and a done flag; the header shows done/total.',
    rowBased: true,
    config: [],
    data: [{ name: 'items', type: 'items', required: true, default: [], description: 'Rows; see item fields.' }],
    item: [
      { name: 'text', type: 'string', required: true, description: 'Row text (may be "").' },
      {
        name: 'done',
        type: 'boolean',
        required: false,
        default: false,
        description: 'Checked state. "true"/"false"/1/0 are coerced.',
      },
    ],
  },
  {
    type: 'sticky',
    description: 'Paper sticky note with plain text, no card chrome. Dragged by its whole body.',
    rowBased: false,
    config: [],
    data: [
      { name: 'text', type: 'string', required: true, default: '', description: 'Plain text.' },
      {
        name: 'color',
        type: 'string',
        required: false,
        default: DEFAULT_STICKY_COLOR,
        enum: CANVAS_COLORS,
        description: 'Paper color.',
      },
    ],
  },
  {
    type: 'frame',
    description:
      'Titled region drawn behind other widgets (label = widget title). Moving a frame in the UI moves every widget whose center lies inside it. Purely geometric: not a container in the data. New frames get z = min z - 1.',
    rowBased: false,
    config: [],
    data: [
      {
        name: 'color',
        type: 'string',
        required: false,
        default: DEFAULT_FRAME_COLOR,
        enum: CANVAS_COLORS,
        description: 'Tint color.',
      },
    ],
  },
];

const endpoints: EndpointSpec[] = [
  { method: 'GET', path: '/api/health', description: 'Liveness check.', returns: '{ok:true}' },
  { method: 'GET', path: '/api/schema', description: 'This document.', returns: 'SchemaResponse' },
  { method: 'GET', path: '/api/boards', description: 'All boards in switcher order. A board is an independent canvas; every widget belongs to exactly one (widget.board). Widget ids are unique across boards.', returns: 'Board[] = {id, name, pos, widgets, createdAt}[]' },
  { method: 'POST', path: '/api/boards', description: 'Create a board (appended last). id is derived from name when omitted (409 if a given id is taken).', body: '{name, id?}', returns: 'Board (201)' },
  { method: 'GET', path: '/api/boards/:id', description: 'One board.', returns: 'Board' },
  { method: 'PATCH', path: '/api/boards/:id', description: 'Rename a board.', body: '{name}', returns: 'Board' },
  { method: 'DELETE', path: '/api/boards/:id', description: 'Delete a board. 409 while it still has widgets unless ?widgets=delete is given (deletes them too). The last board cannot be deleted.', returns: '{ok:true, deletedWidgets}' },
  { method: 'GET', path: '/api/widgets', description: 'Widgets ordered by z (back to front). ?board=<id> returns one board; without it, all boards.', returns: 'Widget[]' },
  {
    method: 'POST',
    path: '/api/widgets',
    description:
      'Create a widget on a board (body.board; default: the first board). Placement and z defaults are computed within that board. Coordinates are world-space pixels (x/y may be negative). id is derived from title when omitted (409 if a given id is taken). Omitted x and y -> to the right of the bounding box of all widgets (gap 24), top-aligned; first widget at 0,0; if only one is given the other takes the auto-placed value. Omitted w/h -> type default; sizes below the type minimum are raised. Omitted z -> max z + 1 (frame: min z - 1). config/data are shallow-merged over the type defaults.',
    body: '{id?, board?, type, title, x?, y?, w?, h?, z?, config?, data?}',
    returns: 'Widget (201)',
  },
  { method: 'GET', path: '/api/widgets/:id', description: 'One widget.', returns: 'Widget' },
  {
    method: 'PATCH',
    path: '/api/widgets/:id',
    description:
      'Update a widget. config and data are shallow-merged (null deletes a key; sending data.items replaces all rows). board moves the widget to another board. type and id cannot change.',
    body: '{board?, title?, x?, y?, w?, h?, z?, config?, data?}',
    returns: 'Widget',
  },
  { method: 'DELETE', path: '/api/widgets/:id', description: 'Delete a widget.', returns: '{ok:true}' },
  {
    method: 'PUT',
    path: '/api/layout',
    description: 'Bulk save geometry; only the given fields change. Any unknown id rejects the whole request.',
    body: '[{id, x?, y?, w?, h?, z?}]',
    returns: '{ok:true}',
  },
  {
    method: 'POST',
    path: '/api/widgets/:id/items',
    description: 'Append a row to data.items (log, chart, table, todo only). The server assigns the item id.',
    body: 'item fields of the widget type',
    returns: 'item (201)',
  },
  {
    method: 'PATCH',
    path: '/api/widgets/:id/items/:itemId',
    description: 'Edit a row. Given fields are replaced (table cells are merged). Todo: {done:true} checks it.',
    body: 'partial item fields',
    returns: 'item',
  },
  { method: 'DELETE', path: '/api/widgets/:id/items/:itemId', description: 'Delete a row.', returns: '{ok:true}' },
  {
    method: 'POST',
    path: '/api/uploads',
    description:
      'Upload an image (max 15MB). Body = raw file bytes with Content-Type image/png|jpeg|webp|gif|avif, or multipart/form-data with field "file". The bytes must match an allowed image type (magic bytes); svg/html are never accepted. Same bytes -> same URL.',
    body: 'raw image bytes | multipart field "file"',
    returns: '{url:"/uploads/<name>", bytes, type} (201)',
  },
  {
    method: 'GET',
    path: '/uploads/:name',
    description: 'A stored upload (name = 32 hex chars + .png|jpg|webp|gif|avif). Long cache, nosniff.',
    returns: 'image bytes',
  },
  {
    method: 'GET',
    path: '/api/preview?url=',
    description:
      'Fetch an http(s) URL server side (5s timeout, 512KB read, max 3 redirects) and return its title/description/og:image and whether it can be shown in an iframe. Never returns the page body. Cached for 10 minutes. 400 for a missing or non-http(s) url; fetch failures are 200 with error. When ADASH_TOKEN is set this GET also needs the Bearer token.',
    returns: '{url, title?, description?, image?, frameable, error?}',
  },
  {
    method: 'GET',
    path: '/api/voice',
    description: 'Whether voice commands are configured (ADASH_VOICE_URL) and the https address of the dashboard (ADASH_HTTPS_URL; browsers allow the microphone only on https).',
    returns: '{enabled, httpsUrl: string|null}',
  },
  {
    method: 'POST',
    path: '/api/voice',
    description:
      'Voice command. Body = raw audio bytes (max 10MB) with an audio/* Content-Type (audio/webm, audio/ogg, audio/mp4, audio/wav, audio/mpeg; parameters such as ;codecs=opus allowed). The server forwards it to the voice service, which transcribes it and hands the text to the agent (Claude Code, Codex as fallback). 503 when not configured, 502 when the voice service fails or times out (120s). ?board=<id> names the board the command was given on; it is passed to the voice service as X-Adash-Board / X-Adash-Board-Name (URL-encoded).',
    body: 'raw audio bytes',
    returns: '{text, delivered, run?, error?}',
  },
  {
    method: 'POST',
    path: '/api/agent/event',
    description:
      'Progress of the agent that took a voice/typed command. The server rebroadcasts it on /api/events as {kind:"agent", id:"*", agent:{run, status, by, text?}}; the web UI shows it in the voice panel. run = the id the voice service returned from POST /api/voice.',
    body: '{run, status:"started"|"done"|"failed", by:"claude"|"codex"|..., text?}',
    returns: '{ok:true}',
  },
  {
    method: 'GET',
    path: '/api/events',
    description:
      'Server-Sent Events. Each mutation emits `event: change` with data {kind:"widget"|"layout"|"delete"|"board"|"agent", id, ids?, board?, actor?, agent?} (board: a board was created/renamed/deleted; agent: see POST /api/agent/event). Heartbeat comment ": ping" every 25s.',
    returns: 'text/event-stream',
  },
];

// ---------------------------------------------------------------------------
// window.adash: the in-browser SDK of live JS cards (custom data.js)
// Examples avoid backticks so they can live in template literals here and in cli/README.md.

export const SDK_EXAMPLE_SUM = `// Keeps stat widget "total" equal to the sum of the log widget "profits".
const LOG = 'profits';
const STAT = 'total';
const app = document.getElementById('app');

async function sync() {
  const log = await adash.get(LOG);
  const total = log.data.items.reduce((s, i) => s + (typeof i.amount === 'number' ? i.amount : 0), 0);
  const stat = await adash.get(STAT);
  if (stat.data.value !== total) await adash.update(STAT, { data: { value: total } });
  app.textContent = LOG + ' -> ' + STAT + ': ' + total;
}

// Skip own echoes (e.self) so the card never reacts to its own writes.
adash.on('change', (e) => {
  if (!e.self && (e.id === LOG || e.id === '*')) sync();
});
sync();
`;

export const SDK_EXAMPLE_TICKER = `// Live BTC price from a CORS-enabled public API, refreshed every 30 s.
// The last price is cached in the card state, so a reload shows it at once.
const URL = 'https://api.coinbase.com/v2/prices/BTC-USD/spot';
const REFRESH_MS = 30000;
const app = document.getElementById('app');
app.innerHTML = '<div id="p" style="font-size:34px;font-weight:600">...</div><div id="t" style="color:var(--fg-2)"></div>';
const usd = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' });

function show(s, note) {
  document.getElementById('p').textContent = s.price ? usd.format(s.price) : '...';
  const at = s.at ? new Date(s.at).toLocaleTimeString('en-US') : '';
  document.getElementById('t').textContent = at + (note ? ' · ' + note : '');
}

async function tick() {
  try {
    const res = await fetch(URL);
    if (!res.ok) throw new Error('HTTP ' + res.status);
    const price = Number((await res.json()).data.amount);
    const s = { price, at: Date.now() };
    show(s);
    await adash.state.set(s);
  } catch (e) {
    show(await adash.state.get(), 'stale data: ' + e.message);
  }
}

show(await adash.state.get(), 'cached');
tick();
setInterval(tick, REFRESH_MS);
`;

export const SDK_EXAMPLE_APP = `// Water tracker: the count lives in the card's own state (survives reloads and devices).
const app = document.getElementById('app');
app.innerHTML = '<div id="n" style="font-size:40px;font-weight:600"></div>'
  + '<button id="add">+1 glass</button> <button id="sub">-1</button> <button id="reset">Reset</button>';
const today = new Date().toLocaleDateString('sv-SE'); // local YYYY-MM-DD, so the count resets at local midnight
let s = await adash.state.get();
if (s.day !== today) s = { day: today, count: 0 };

const render = () => { document.getElementById('n').textContent = s.count + (s.count === 1 ? ' glass' : ' glasses'); };
const save = (count) => {
  s = { day: today, count: Math.max(0, count) };
  render();
  adash.state.set(s); // debounced: rapid clicks become one write
};
document.getElementById('add').onclick = () => save(s.count + 1);
document.getElementById('sub').onclick = () => save(s.count - 1);
document.getElementById('reset').onclick = () => save(0);

// Someone else (another tab, an agent) changed this card: reload the state.
adash.on('change', async (e) => {
  if (e.id === adash.self.id && !e.self) { s = await adash.state.get(); render(); }
});
render();
`;

const sdk: SdkSpec = {
  summary:
    'A custom widget with data.js is a live JS card. Its iframe (sandbox="allow-scripts", opaque origin, never same-origin) gets window.adash before your code runs: html (or a default full-size <div id="app"> with light/dark base styles), then data.js as <script type="module"> (top-level await works). Every call is async and goes to the board via postMessage; the board performs it with the normal API client as if the user did it. It runs ONLY in a browser that has the board open: no server-side execution, no scheduler. Push code with `adash js <widget> <file>`.',
  surface: [
    { name: 'self', signature: 'adash.self -> {id, title, w, h, theme: "light"|"dark"}', description: 'This card (a fresh copy on every read; updated on rename/resize/theme change).' },
    { name: 'list', signature: 'adash.list() -> Promise<Widget[]>', description: 'All widgets: {id, type, title, x, y, w, h, z, config, data}.' },
    { name: 'get', signature: 'adash.get(id) -> Promise<Widget>', description: 'One widget (rejects when it does not exist).' },
    { name: 'create', signature: 'adash.create({type, title, x?, y?, w?, h?, z?, config?, data?, id?}) -> Promise<Widget>', description: 'Create a widget (same rules as POST /api/widgets).' },
    { name: 'update', signature: 'adash.update(id, {title?, x?, y?, w?, h?, z?, config?, data?}) -> Promise<Widget>', description: 'PATCH a widget; config/data are shallow-merged, null deletes a key.' },
    { name: 'remove', signature: 'adash.remove(id) -> Promise<true>', description: 'Delete a widget like the user would: it disappears at once and the board shows the "Undo" toast; DELETE /api/widgets/:id is sent when the undo window (5 s) ends. Resolves once the widget is hidden; rejects for an unknown id.' },
    { name: 'addItem', signature: 'adash.addItem(id, item) -> Promise<item>', description: 'Append a row to a log/chart/table/todo widget; the server assigns item.id.' },
    { name: 'updateItem', signature: 'adash.updateItem(id, itemId, patch) -> Promise<item>', description: 'Edit a row.' },
    { name: 'removeItem', signature: 'adash.removeItem(id, itemId) -> Promise<true>', description: 'Delete a row.' },
    { name: 'state.get', signature: 'adash.state.get() -> Promise<object>', description: 'The card\'s own persisted state (data.state; {} when unset). Includes your unsaved writes.' },
    { name: 'state.set', signature: 'adash.state.set(obj) -> Promise<object>', description: `Replace the state. Local at once; saved to the server debounced (${SDK_STATE_DEBOUNCE_MS} ms quiet, at least every ${SDK_STATE_MAX_WAIT_MS} ms while writes keep coming, and when the tab is hidden or closed). Max ${CUSTOM_STATE_MAX_BYTES} bytes as JSON. Never reloads the card.` },
    { name: 'state.merge', signature: 'adash.state.merge(patch) -> Promise<object>', description: 'Shallow-merge into the state (null deletes a key); same saving rules as set.' },
    { name: 'on', signature: 'adash.on("change"|"resize"|"theme", cb) -> off()', description: 'change: cb({kind:"widget"|"layout"|"delete", id, ids?, self}) for every board change (self:true = echo of this card\'s own write). resize: cb({w, h}). theme: cb("light"|"dark"). Returns an unsubscribe function; adash.off(event, cb) also works.' },
    { name: 'log', signature: 'adash.log(...args)', description: `Line in the card's console drawer (console.log/info/warn/error are forwarded too). The drawer keeps the last ${SDK_CONSOLE_LINES} lines.` },
  ],
  limits: {
    writesPerWindow: SDK_WRITE_LIMIT,
    pageWritesPerWindow: SDK_PAGE_WRITE_LIMIT,
    windowMs: SDK_WRITE_WINDOW_MS,
    timeoutMs: SDK_TIMEOUT_MS,
    stateMaxBytes: CUSTOM_STATE_MAX_BYTES,
    stateDebounceMs: SDK_STATE_DEBOUNCE_MS,
    stateMaxWaitMs: SDK_STATE_MAX_WAIT_MS,
    consoleLines: SDK_CONSOLE_LINES,
  },
  notes: [
    `Write limit: ${SDK_WRITE_LIMIT} writes (create/update/remove/addItem/updateItem/removeItem) per ${SDK_WRITE_WINDOW_MS / 1000} s per card, and ${SDK_PAGE_WRITE_LIMIT} per ${SDK_WRITE_WINDOW_MS / 1000} s for all live cards on the page together (cards created by a card do not get extra budget); further writes reject with a rate-limit error. state.set/merge calls are coalesced; each debounced state save counts as one write (when the budget is spent the save waits, it is not dropped).`,
    `State write loop guard: if the card saves state from inside an on("change") callback for its own echo (e.self === true) ${SDK_STATE_LOOP_MAX} saves in a row, state writes pause (error badge) until the card's code reloads.`,
    `Every call rejects after ${SDK_TIMEOUT_MS / 1000} s without an answer. Arguments must be plain JSON; unknown fields and malformed ids reject before anything is sent.`,
    'Uncaught errors and unhandled rejections show a small error badge on the card (message + line in your js); details in the console drawer (button "Console" on the selected card).',
    'Changing data.js or data.html reloads the card with the new code; state writes and other board changes never reload it.',
    'fetch() works only for endpoints that send CORS headers allowing any origin (Access-Control-Allow-Origin: *): the card runs in an opaque origin (Origin: null), has no cookies and cannot call same-origin-only APIs. There is no server proxy.',
    'Never react to your own writes: in on("change") skip e.self === true, or the card loops into the write limit.',
    'The card cannot read the board page (no parent.document, no localStorage of the app); window.adash is its only door.',
    'Code runs only while some browser has the board open; for always-on jobs use the CLI/API from a scheduler instead.',
  ],
  examples: [
    { title: 'Sum a profit log into a stat', description: 'Listens to the log widget "profits" and keeps the stat widget "total" equal to its total.', js: SDK_EXAMPLE_SUM },
    { title: 'Live price ticker', description: 'fetch() against a CORS-enabled public API, refresh interval, last price cached in state.', js: SDK_EXAMPLE_TICKER },
    { title: 'Interactive mini-app with its own state', description: 'Buttons that change a counter persisted in the card state.', js: SDK_EXAMPLE_APP },
  ],
};

export function buildSchema(authRequired: boolean): SchemaResponse {
  return {
    name: 'adash',
    version: 2,
    canvas: {
      units: 'px',
      infinite: true,
      zOrder: 'higher-in-front',
      placementGap: PLACEMENT_GAP,
      snap: SNAP_PX,
    },
    uploads: { maxBytes: UPLOAD_MAX_BYTES, types: UPLOAD_MIME_TYPES },
    authRequired,
    widgetTypes: types.map((t) => ({
      ...t,
      nameTr: WIDGET_TYPE_NAMES[t.type],
      group: WIDGET_GROUP_OF[t.type],
      defaultSize: { ...DEFAULT_SIZES[t.type] },
      minSize: { ...MIN_SIZES[t.type] },
    })),
    endpoints,
    sdk,
  };
}
