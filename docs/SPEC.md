# adash v1 SPEC (single source of truth; lives at /path/to/adash/docs/SPEC.md)

adash = personal widget dashboard. Looks like Apple (iOS/macOS) widgets. Both a human (in the browser) and AI agents (via CLI / HTTP API) can add, update, edit, delete widgets and their rows. Everything is data-driven: a widget is a DB row, no code change needed to add one. UI language: Turkish.

## Stack (fixed, do not change)
- Node 22 (v22.22.0 installed), pnpm 10, TypeScript, ESM. ONE root package.json (no workspaces).
- Server: Hono + @hono/node-server, SQLite via built-in `node:sqlite` (DatabaseSync). NO native deps.
- Web: Vite + React 18 + TypeScript, react-grid-layout for drag/resize. Charts are hand-written inline SVG (no chart lib). Plain CSS (no Tailwind).
- CLI: zero-dependency Node ESM script `cli/adash.mjs` using global fetch.
- Layout: `shared/types.ts` (contract types), `server/` , `web/` , `cli/` , `scripts/` , `docs/SPEC.md`.
- Root scripts: `dev:server` (tsx watch server/index.ts), `dev:web` (vite, proxy /api -> server), `build` (vite build -> web/dist), `start` (tsx server/index.ts serving API + web/dist), `typecheck`, `test` (vitest run), `e2e` (scripts/e2e.sh).
- Env: PORT (default 4321), ADASH_DB (default ./data/adash.db), ADASH_TOKEN (optional; if set, every non-GET /api request needs `Authorization: Bearer <token>`), ADASH_URL for the CLI (default http://localhost:4321).

## Data model
Table widgets: id TEXT PK (slug, [a-z0-9-], generated from title if not given, unique-suffixed), type, title, x, y, w, h (ints, 12-column grid), config JSON, data JSON, created_at, updated_at (ISO strings).
Widget JSON: { id, type, title, x, y, w, h, config, data, createdAt, updatedAt }.
Row-based widgets keep rows in data.items: [{ id (short random), ...fields }].

Widget types (type -> shapes):
- log   : data.items [{id, date (free text e.g. "12 Kasım" or ISO), label, amount? (number, may be negative), note?}], config {unit? (default "$"), showTotal? (default true), showChart? (default true)}. Shows rows newest last, signed colored amounts (green +, red -), total, and a small cumulative sparkline.
- stat  : data {value (number|string), label?, delta? (number), unit?}. One big number.
- chart : data.items [{id, x (label), y (number)}], config {kind: "line"|"bar" (default "line"), unit?}.
- note  : data {text}. Plain text / minimal markdown rendered SAFELY (no raw HTML injection).
- table : config {columns: string[]}, data.items [{id, cells: Record<string,string|number>}].
- custom: data {html}. Rendered ONLY inside <iframe sandbox="allow-scripts" srcdoc=...> (never allow-same-origin). This is the "limit is imagination" escape hatch for agents.
Default sizes (w x h grid units): stat 3x2, note 3x2, log 4x4, chart 6x3, table 6x4, custom 4x3. New widgets are placed at the first free spot (bottom if none).

## HTTP API (all JSON; errors: {error: string} with 4xx)
GET    /api/health                      -> {ok:true}
GET    /api/schema                      -> machine-readable description of widget types + fields + endpoints (so an agent can self-discover)
GET    /api/widgets                     -> Widget[]
POST   /api/widgets                     body {id?, type, title, x?, y?, w?, h?, config?, data?} -> Widget (201)
GET    /api/widgets/:id                 -> Widget
PATCH  /api/widgets/:id                 body partial {title, x, y, w, h, config (shallow-merged), data (shallow-merged)} -> Widget
DELETE /api/widgets/:id                 -> {ok:true}
PUT    /api/layout                      body [{id,x,y,w,h}] -> {ok:true}   (bulk position save after drag)
POST   /api/widgets/:id/items           body {…fields} -> item (201), appended to data.items (only for log/chart/table; 400 otherwise)
PATCH  /api/widgets/:id/items/:itemId   body partial -> item
DELETE /api/widgets/:id/items/:itemId   -> {ok:true}
GET    /api/events                      -> SSE stream; on every mutation emits `event: change` with data {kind: "widget"|"layout"|"delete", id}. Heartbeat comment every 25s.
Validation: reject unknown type, non-object bodies, bad ids; numbers coerced where sensible (amount "3500" -> 3500). Parameterized SQL only. Body size limit 1MB.
Non-/api GET serves web/dist (SPA fallback to index.html) when it exists.

## CLI (cli/adash.mjs, bin name "adash"); prints human text, or raw JSON with --json; non-zero exit + stderr message on error
adash ls
adash get <widget>
adash schema
adash new <type> <title> [--id slug] [--w n] [--h n] [--unit $] [--kind line|bar] [--columns a,b,c]
adash add <widget> <label> [amount] [--date "13 Kasım"] [--note text]     (log: date defaults to today in "D MMMM" Turkish; chart: label=x, amount=y; table: --cell col=val repeated)
adash set <widget> <value> [--label l] [--delta n] [--unit u]              (stat)
adash note <widget> <text | ->                                             (note; "-" reads stdin)
adash html <widget> <file | ->                                             (custom)
adash edit <widget> <itemId> [--label ..] [--amount ..] [--date ..] [--note ..]
adash rm <widget> [itemId]
adash title <widget> <new title>
adash api <METHOD> <path> [json-body | -]                                  (raw escape hatch)
Negative amounts must work: `adash add karlar "LP" -150 --date "12 Kasım"`  (parse args so "-150" is a value, not a flag).
Target scenario that MUST work end to end:
  adash new log "Günlük Kârlar" --id karlar
  adash add karlar "LP" -150 --date "12 Kasım"
  adash add karlar "BTC 50x" 3500 --date "13 Kasım"
  -> widget shows both rows, total +3.350 $, sparkline; browser updates live without reload.

## Web UI (Apple widget look)
- Full-page soft wallpaper gradient; widgets are cards: ~22px continuous-looking radius, translucent material (backdrop-filter blur + saturate), hairline border, soft shadow. Font stack: -apple-system, "SF Pro Display", "SF Pro Text", system-ui. Tabular numbers. Light + dark via prefers-color-scheme. Generous padding, small uppercase-ish caption title like iOS widgets, big rounded numerals for stat.
- 12-col responsive grid (react-grid-layout Responsive; collapses to fewer columns on phone). 
- Normal mode: widgets are static; rows are click-to-edit inline (label, amount, date, note); a small "+" row adder in log/chart/table; stat value and note text editable inline.
- "Düzenle" toggle in top bar -> edit mode: widgets drag + resize, each shows a delete (−) badge and title is editable; subtle jiggle animation is welcome (respect prefers-reduced-motion). Layout changes saved with PUT /api/layout (debounced).
- "+" button -> sheet/popover listing widget types (Turkish names) to create one.
- Live: EventSource('/api/events'); on change refetch affected widget(s). Do not clobber a field the user is currently editing.
- Empty state: friendly Turkish hint including the CLI example.
- No external network requests (no CDN fonts/scripts).

## Rules for every agent
- Work ONLY in /path/to/adash. Stay inside your assigned write scope. Do NOT git commit, do not create branches.
- Do not install global software. Project deps via pnpm only.
- No mock/hardcoded demo data baked into the app. Seed nothing by default.
- Report truthfully: what you ran and its actual output. If something is unverified, say so.
