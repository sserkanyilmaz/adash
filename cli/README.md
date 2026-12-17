# adash CLI: guide for AI agents

`adash` puts things on the user's personal board: live data (profits, balances, charts), media (photos, YouTube/Spotify, web pages, links) and planning tools (todo lists, sticky notes, frames). The board is **one infinite free-form canvas**, like Apple Freeform. The browser updates live, so the user sees every change right away. Each widget is a database row, so adding one never needs a code change.

## Setup

- Run it as `adash <command>`, or as `node /path/to/adash/cli/adash.mjs <command>` if it is not linked. It needs only Node 22+ and has zero dependencies.
- `ADASH_URL` sets the server address (default `http://localhost:4321`).
- `ADASH_TOKEN` is needed only if the server has a token. Each request then sends `Authorization: Bearer <token>`.
- `ADASH_ACTOR` (optional, e.g. `claude`) names the writer: it is sent as `X-Adash-Actor` and the page shows those writes as agent progress.
- Add `--json` to any command to get one line of machine-readable JSON on stdout.
- Exit code 0 means success. 1 means a server, network or file error, such as `server unreachable at <url>`. 2 means a usage error (nothing was sent). Error messages go to stderr; with `--json` they are `{"error": "...", "status": 404}`.
- `adash --help` lists every command; `adash <command> --help` shows one command with examples.

## 0. Boards

There are several boards (the tabs at the top of the page: "Main", "School", "Family", ...). Each one is its own infinite canvas with its own coordinates and z order. Every widget lives on exactly one board (`widget.board`).

```sh
adash boards                          # ID  NAME  WIDGETS
adash ls                              # every board in its own section, each with its free spots
adash ls --board school               # one board
adash sticky "Exam Dec 12" --board school        # every create command takes --board
adash move profits --board family     # move a widget to another board
adash board new "School" --id school  # also: board rename <id> <name>, board rm <id> [--force]
```

- **Pick the board before you create.** Use the board the user names. A voice/typed command from the page says which board the user is looking at (the agent service sets `ADASH_BOARD` and says it in the prompt); use that one when the message names no other. With no `--board` (and no `ADASH_BOARD`) a new widget goes to the first board.
- Widget ids are unique across all boards, so `add`, `set`, `edit`, `rm`, `get` and `move` never need `--board`.
- Free-spot coordinates from `adash ls` are valid only on the board whose section they are printed under.
- Do not create a board unless the user asks for one. `board rm` refuses a board that still has widgets unless `--force` (which deletes them); the last board cannot be deleted.

## 1. The canvas model

- `x`, `y`, `w`, `h` are **pixels** in world space. `x`/`y` may be negative; there is no edge. `+x` is right, `+y` is down.
- `z` is the stacking order: higher is in front. Frames sit behind everything (new frames get the lowest z).
- Without `--x/--y`, the server puts a new widget **to the right of everything that exists** (24 px gap, top-aligned). The first widget lands at 0,0. Pass both `--x` and `--y` to choose the spot yourself.
- Without `--w/--h`, each type gets a default size (below). Smaller sizes are raised to the minimum: 120×80, or 60×60 for image, sticky and frame.
- Viewport (pan/zoom) is per browser and not in the database; you cannot and need not set it.

| type   | what it is | default w×h | write with |
|--------|------------|-------------|------------|
| log    | dated rows with signed amounts, total, sparkline | 420×440 | `adash add <id> <label> [amount] [--date "Nov 12"] [--note ..]` |
| stat   | one big number (+ label, delta, unit) | 300×200 | `adash set <id> <value> [--label ..] [--delta n] [--unit ..]` |
| chart  | line/bar series of x→y points | 640×320 | `adash add <id> <x-label> <y>` |
| table  | rows of cells under `config.columns` | 640×420 | `adash add <id> --cell col=val --cell col2=val2` |
| note   | plain text / minimal markdown | 320×220 | `adash note <id> "text"` or `... \| adash note <id> -` |
| custom | any HTML, run in a sandboxed iframe; with `js` a live card (section 5) | 420×320 | `adash html <id> file.html`, `adash js <id> file.js` |
| image  | a photo (uploaded file or http(s) URL) | 320×240 | `adash img <file \| url \| ->` |
| embed  | YouTube / Spotify player | 480×300 (Spotify 420×152) | `adash embed <url>` |
| web    | mini browser card (iframe) | 720×520 | `adash web <url>` |
| link   | compact preview card | 340×120 | `adash link <url>` |
| todo   | checklist, header shows "3/7" | 300×360 | `adash todo <id> <text>`, `adash done <id> <itemId>` |
| sticky | paper-colored note, no card chrome | 220×220 | `adash sticky <text> [--color ..]` |
| frame  | titled region drawn behind widgets | 900×600 | `adash frame <title> [--color ..]` |

Colors for sticky and frame: `yellow` (sticky default), `pink`, `green`, `blue`, `purple`, `gray` (frame default).

## 2. Discover first, then write

```sh
adash ls                 # TYPE ID TITLE X,Y W×H Z CONTENT, then the canvas extent and free spots
adash ls --json          # every widget with x, y, w, h, z, config, data
adash get <id> --json    # one widget with all its rows (item ids are in data.items[].id)
adash schema --json      # types, fields, sizes, canvas + upload limits, every HTTP endpoint
```

Before you create a widget, run `adash ls` and **reuse an existing widget** if one fits. Do not make duplicates.

### Finding free space

The last two lines of `adash ls` give the bounding box of all widgets and two ready-to-use free spots:

```
canvas: x -300…1220, y -200…440 (8 widgets)
free space: right --x 1244 --y -200 · below --x -300 --y 464
```

- To add something **next to** the board, omit `--x/--y` (the server picks the "right of" spot) or copy the `right` flags.
- To start a new **row below** everything, copy the `below` flags.
- To put something **next to a specific widget**, read its `x,y` and `w×h` from `adash ls` and add 24: right of it is `--x (x+w+24) --y y`; below it is `--x x --y (y+h+24)`.
- A spot is free when your rectangle `[x, x+w) × [y, y+h)` overlaps no other widget's rectangle. Frames are the exception: placing a widget inside a frame is how you group things.

## 3. Examples

### Daily profit log

```sh
adash new log "Daily Profits" --id profits
adash add profits "LP" -150 --date "Nov 12"       # negative amounts are fine
adash add profits "BTC 50x" 3500 --note "leveraged" # date defaults to today, e.g. "Nov 13"
adash new stat "Balance" --id balance --unit '$' --x 0 --y -224   # above the log
adash set balance 12500 --delta -3.5 --label "total"
```

### Dropping a photo

```sh
adash img ~/Desktop/cat.jpg --caption "Mochi"             # uploads the file, then creates the widget
adash img https://example.com/landscape.jpg --fit contain # URL: no upload, used as src directly
curl -s https://example.com/a.webp | adash img - --title "Screen"  # bytes from stdin
adash img ./photo.png --x 900 --y 0 --w 480 --h 360
```

A local file goes to `POST /api/uploads` as raw bytes. The `Content-Type` comes from the file's magic bytes (png, jpeg, webp, gif, avif; max 15 MB). SVG, HTML and files whose content does not match their extension are rejected before anything is sent. The widget title defaults to the file name without extension. With `--json`, the output is the widget plus an `upload` field: `{url, bytes, type}`.

### YouTube / Spotify embed, web page, link

```sh
adash embed "https://www.youtube.com/watch?v=dQw4w9WgXcQ" --title "Music"
adash embed https://open.spotify.com/playlist/37i9dQZF1DXcBWIGoYBM5M
adash web https://news.ycombinator.com --w 720 --h 900
adash link https://github.com/anthropics --title "GitHub"
```

Only `http://` and `https://` URLs are accepted. YouTube (watch, youtu.be, shorts, playlist) and Spotify (track, album, playlist, episode, show, artist) become players; other embed URLs fall back to a web card. A web card shows a link card instead of the iframe when the site refuses framing. Link cards fill their title, description and image from the server's preview. The widget title defaults to the URL's host name.

### Todo list

```sh
adash new todo "Today" --id today
adash todo today "Buy milk"            # adds a row; prints its item id
adash todo today "Pay the bill"
adash get today                        # [ ] / [x] rows with their ids
adash done today <itemId>
adash undone today <itemId>
adash edit today <itemId> --text "Buy milk (2 L)"
adash rm today <itemId>
```

### Sticky notes

```sh
adash sticky "Friday: tax deadline" --color pink
printf 'Shopping\n- bread\n- cheese\n' | adash sticky -     # multi-line from stdin
```

The title (and so the generated id) comes from the first line of the text unless you pass `--title`.

### Grouping with a frame

A frame is a titled, tinted rectangle drawn behind other widgets. Dragging it in the browser moves every widget whose **center** is inside it. It is not a container in the database; membership is pure geometry. So: create the frame, then place widgets inside its rectangle.

```sh
adash frame "Crypto" --color blue --x 0 --y 600 --w 1000 --h 560 --id crypto
adash new stat "BTC" --id btc --x 32 --y 680             # 32 px padding, room for the frame title
adash new chart "BTC 7d" --id btc7 --x 356 --y 680 --w 600 --h 320
adash move profits --x 32 --y 904 --w 900 --h 220        # pull an existing widget into the frame
```

### Moving, resizing, layering

```sh
adash move profits --x 480 --y -200     # negative values work as flag values
adash move photo --w 640 --h 480
adash move photo --z 100                # bring to front (pick a z above the others in `adash ls`)
adash move crypto --z -1                # send to back
```

`move` changes only the flags you pass.

### Fix or remove

```sh
adash edit profits <itemId> --amount -200      # --note "" removes the note
adash rm profits <itemId>                      # remove one row
adash title profits "Profits (November)"       # for a frame, this is its label
adash rm profits                               # delete the whole widget (ask the user first)
```

## 4. Rules

- Quote labels and texts that contain spaces. Negative numbers like `-150` count as values both in positional slots and after a flag (`--y -200`, `--x=-40`). Text that starts with `-` but is not flag-shaped (`"- buy milk"`, `"-5 apples"`) is a value too. After `--`, every argument counts as a value, so put flags such as `--json` before `--` (`adash sticky --json -- "--weird"`).
- Positions and sizes are whole pixels: `--x 1.5` and `--w 0` are rejected.
- Amounts must be numbers (`3500`, `-4.5`, `3,5`). Put units in `--unit`, not in the amount.
- No thousands separators: `3.500` or `3,500` is rejected as ambiguous (exit 2) instead of being read as 3.5. Write `3500`. A single `.` or `,` is the decimal mark.
- Do not delete or move widgets or rows you did not create unless the user asks. Prefer free space over stacking on top of existing widgets.
- `custom` HTML runs sandboxed, with scripts allowed but no same-origin access. It cannot reach the dashboard's API or cookies. With `data.js` it becomes a live card that talks to the board only through `window.adash` (section 5).
- Escape hatch: `adash api <METHOD> <path> [json | -]` makes any raw API call, e.g. a bulk move: `adash api PUT /api/layout '[{"id":"profits","x":0,"y":0},{"id":"balance","x":444,"y":0}]'`. `adash schema` lists every endpoint.

## 5. SDK: live JS cards

A `custom` widget with `data.js` is a **live card**: your code runs inside the card's sandboxed iframe (`sandbox="allow-scripts"`, opaque origin, never same-origin) and reads and changes the board through `window.adash`. The card runs **only in a browser that has the board open**. Nothing runs on the server and there is no scheduler. For always-on jobs, call the CLI from cron instead.

```sh
adash new custom "Sync" --id sync --js ./card.js                # new card with code (optional --html file)
adash js sync ./card.js                                         # push new code (keeps html and state; creates nothing)
cat card.js | adash js sync -                                   # same, from stdin
adash get sync                                                  # sizes of html / js / state
adash get sync --json                                           # everything, including state
adash schema --json                                             # .sdk = this section as JSON
```

The page is built in this order: the SDK bootstrap, then `data.html` (or, when empty, a full-size `<div id="app">` with light/dark base styles and CSS variables `--fg --fg-2 --fill --sep --accent --pos --neg`), then `data.js` as `<script type="module">`, so top-level `await` works. Changing `js` or `html` reloads open cards with the new code. State writes and other board changes never reload them.

### Surface (all calls return promises and reject after 10 s without an answer)

| call | result |
|---|---|
| `adash.self` | `{id, title, w, h, theme: "light"\|"dark"}` of this card (plain property, kept current) |
| `adash.list()` | every widget: `{id, type, title, x, y, w, h, z, config, data}` |
| `adash.get(id)` | one widget (rejects if missing) |
| `adash.create({type, title, x?, y?, w?, h?, z?, config?, data?, id?})` | the new widget |
| `adash.update(id, {title?, x?, y?, w?, h?, z?, config?, data?})` | the widget. `config`/`data` are shallow-merged and `null` deletes a key |
| `adash.remove(id)` | `true` once the widget is hidden. Like a delete by hand, the board shows the **Undo** toast and sends the DELETE after 5 s. Rejects for an unknown id |
| `adash.addItem(id, item)` / `updateItem(id, itemId, patch)` / `removeItem(id, itemId)` | rows of log / chart / table / todo |
| `adash.state.get()` | this card's own persisted object (`data.state`, `{}` when unset) |
| `adash.state.set(obj)` / `adash.state.merge(patch)` | the new state. It applies locally at once and is saved debounced (400 ms quiet, at least every 2 s while writes keep coming, and when the tab is hidden or closed) |
| `adash.on("change", cb)` | `cb({kind: "widget"\|"layout"\|"delete", id, ids?, self})` on every board change. `self: true` = echo of this card's own write. Returns `off()` |
| `adash.on("resize", cb)` / `adash.on("theme", cb)` | `cb({w, h})` / `cb("light"\|"dark")` |
| `adash.log(...args)` | a line in the card's console drawer (`console.*` is forwarded too) |

### Limits and rules

- **Writes**: at most 30 writes (create, update, remove, addItem, updateItem, removeItem) per 10 s per card, and 60 per 10 s for all live cards on the page together (cards a card creates get no extra budget). Write 31 rejects with a rate-limit error. `state.set`/`merge` calls are coalesced; each debounced state save counts as one write (when the budget is spent the save waits, it is not dropped).
- **Never react to your own writes**: in `on("change")`, skip `e.self === true`. Otherwise the card loops until it hits the write limit. A card that saves state from its own echo 10 saves in a row gets its state writes paused (error badge) until its code reloads.
- **State**: a plain JSON object of at most 64 KB as JSON (the server answers 413 above that). `PATCH data` is shallow-merged, so state writes never touch `js`/`html`.
- **Arguments** must be plain JSON. Unknown fields (`update(id, {type})`), malformed ids and wrong shapes reject before anything is sent.
- **Errors**: uncaught exceptions and unhandled rejections show a small red **Error** badge on the card. It expands to the message and the line in your `js`. The **Console** button on the selected card shows the last 100 lines.
- **fetch()** works only against endpoints that allow any origin (`Access-Control-Allow-Origin: *`). The card's origin is opaque (`Origin: null`), it has no cookies, and there is no server proxy.
- The card cannot read the board page (`parent.document` throws). `window.adash` is its only access to the board.

### Example (a): keep a stat equal to a profit log's total

```sh
adash new log "Profits" --id profits && adash new stat "Total" --id total
adash new custom "Sync" --id sync --js ./sync.js
adash add profits "BTC" 3500    # the open board updates "total" to the new total
```

```js
// Keeps stat widget "total" equal to the sum of the log widget "profits".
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
```

### Example (b): live price ticker (CORS fetch, refresh interval, cached in state)

```js
// Live BTC price from a CORS-enabled public API, refreshed every 30 s.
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
```

### Example (c): interactive mini-app with its own state

```js
// Water tracker: the count lives in the card's own state (survives reloads and devices).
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
```

## 6. Voice commands (`/api/voice`)

The mic button in the top bar records audio and posts it to `POST /api/voice`; the message box posts `{text}` as JSON to the same endpoint. The page adds `?board=<id>` (the open board); the server passes it on as `X-Adash-Board` / `X-Adash-Board-Name`. The server forwards the request to an external voice service (`deploy/adash-voice`), which transcribes audio and hands the text to the agent service (`deploy/adash-agent`). That service runs Claude Code (or Codex) with this CLI and reports progress as SSE `agent` events. There is no CLI command for it (`adash api` sends JSON only); use curl if you need it.

- `GET /api/voice` returns `{enabled, httpsUrl}`. `enabled` is true when the server has `ADASH_VOICE_URL`. `httpsUrl` is `ADASH_HTTPS_URL` or `null`; browsers allow the microphone only on https or localhost.
- `POST /api/voice` takes raw audio bytes (max 10 MB) with an `audio/*` Content-Type, or `application/json` `{text}` (max 2000 characters), e.g. `curl -X POST -H 'Content-Type: audio/wav' -H "Authorization: Bearer $ADASH_TOKEN" --data-binary @cmd.wav $ADASH_URL/api/voice`. It returns `{text, delivered, run?, error?}`: `text` is the transcript (`""` if nothing was understood), `delivered` says whether the agent service accepted it, `run` is its run id.
- Errors: 415 for a non-audio, non-JSON type, 413 over the limit, 400 for an empty body, 503 when voice is not configured, 502 when the voice service fails or does not answer within 120 s.
- Server env: `ADASH_VOICE_URL` (service endpoint), `ADASH_VOICE_KEY` (sent as `X-Voice-Key`), `ADASH_HTTPS_URL`.
