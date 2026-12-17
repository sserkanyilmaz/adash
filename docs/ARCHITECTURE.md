# adash architecture

Short notes on the design decisions a contributor needs. The wire contract itself lives in
`shared/types.ts`; `GET /api/schema` describes it at runtime.

## Layout

- One root `package.json`, no workspaces. TypeScript ESM, Node 22.5+ (built-in `node:sqlite`, no native deps).
- `shared/`: contract types and pure helpers (URL to embed mapping, constants). The only coupling point between server, web and CLI.
- `server/`: Hono + `@hono/node-server`, SQLite through `node:sqlite` (`DatabaseSync`). Serves `/api/*`, `/uploads/*` and the built UI (`web/dist`, SPA fallback).
- `web/`: Vite + React 18, plain CSS, hand-written SVG charts, hand-written pointer handling (no canvas or pan/zoom library).
- `cli/adash.mjs`: zero-dependency Node script over global `fetch` (or a unix socket when `ADASH_SOCKET` is set).
- `deploy/` + `agent/`: the optional voice and agent services (see the README).

## Data model

- A widget is one row in `widgets`: `id` (slug), `board`, `type`, `title`, `x`, `y`, `w`, `h`, `z`, `config` JSON, `data` JSON. Adding a widget never needs a code change.
- Row-based types (`log`, `chart`, `table`, `todo`) keep rows in `data.items[]`, each with a short random `id`, and have their own item endpoints.
- `x`, `y`, `w`, `h` are integer pixels in world space; `x`/`y` may be negative. `z` is the stacking order (higher = in front; new frames get the lowest z).
- Boards are rows in `boards`; every widget belongs to exactly one. Widget ids are unique across boards.
- A frame is not a container in the database. Membership is geometric: dragging a frame moves the widgets whose center is inside it.
- With no `x`/`y`, the server places a new widget to the right of the bounding box of its board (24 px gap, top-aligned); the first one lands at 0,0.
- The schema version is `PRAGMA user_version`, migrated on startup in one transaction: 0 = v1 (12-column grid units), 1 = pixels + `z` (grid values times 110, sizes minus 14), 2 = boards. See `server/db.ts`.
- The viewport (pan, zoom) is per browser in `localStorage`, never in the database.

## Live updates

Every mutation emits an SSE `change` event on `GET /api/events` with `{kind, id, ...}`; `kind` is `widget`, `layout`, `delete`, `board` or `agent`. A write that carries `X-Adash-Actor` (the CLI sets it from `ADASH_ACTOR`) gets an `actor` field, which the page uses to show agent progress. The browser merges events optimistically and does not clobber a field being edited or a drag in progress.

## Security rules

- With `ADASH_TOKEN`, every non-GET `/api` request and `GET /api/preview` need `Authorization: Bearer <token>`.
- CSRF: JSON writes must be `application/json` (this forces a CORS preflight, which the server never answers). Uploads must carry an image type, or be multipart from the same site; `/api/voice` takes `audio/*` or JSON.
- `custom` widgets render only in `<iframe sandbox="allow-scripts" srcdoc>`, never with `allow-same-origin`. Live JS cards reach the board only through the `postMessage` bridge in `web/src/widgets/sdk/`, which validates and rate-limits every call.
- `web` widgets frame only cross-origin URLs. A same-origin URL is never framed, because `allow-same-origin` would then give it the dashboard's origin.
- No `dangerouslySetInnerHTML`. URLs rendered into `href`/`src` must be http(s) (or `/uploads/` for images).
- Uploads: magic-byte check, fixed extensions, `X-Content-Type-Options: nosniff`; SVG and HTML are rejected.
- `/api/preview` fetches http(s) only, 5 s timeout, at most 512 KB read, at most 3 redirects (each re-validated), and never returns the fetched body.

## Performance

- The world layer is one div with `transform: translate() scale()`. The viewport lives in a small external store and is written to the DOM in `requestAnimationFrame`, so pan and zoom never re-render React (`web/src/canvas/Board.tsx`).
- Drag and resize write element styles directly and commit to React state (and a debounced `PUT /api/layout`) on pointer up.
- Cards are opaque: no `backdrop-filter` on content inside the moving world, because re-blurring every card on every frame is the largest pan cost. Blur is used only on fixed chrome (toolbar, menus).
- Widgets far outside the viewport are culled (`web/src/canvas/cull.ts`). Iframes are covered by a shield unless selected, so the board keeps receiving pointer and wheel events.
