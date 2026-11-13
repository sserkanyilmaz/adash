# adash v2 SPEC — free-form canvas (lives at /path/to/adash/docs/SPEC-v2.md; extends docs/SPEC.md, and wins where they conflict)

v1 (working, tested: 72 vitest + 29 cli tests + scripts/e2e.sh 25 checks) is a 12-column grid dashboard. The owner now wants an Apple-Freeform / Pinterest-board feel: ONE infinite free-form board where he drops photos anywhere, pans left/right/up/down without limit, zooms, and mixes live data widgets, media and planning tools. Humans (browser) and AI agents (CLI/API) both edit it. "The only limit is imagination." UI language Turkish. Keep the Apple look (materials, radius, type) from v1.

## Coordinates (breaking change vs v1)
- Widget x, y, w, h are now PIXELS in world space (ints; x/y may be negative; no upper bound). New int field z (stacking order; higher = in front).
- DB migration (PRAGMA user_version 0 -> 1, automatic and idempotent on startup, in one transaction): add column z; convert existing grid values with x*110, y*110, w*110-14, h*110-14; z = rowid order. Must not lose any v1 data. Test it against a v1-shaped DB.
- Min size 120x80 (frame/sticky/image 60x60). Default pixel sizes: stat 300x200, note 320x220, log 420x440, chart 640x320, table 640x420, custom 420x320, image 320x240 (web client resizes to the image's aspect ratio after load when the size was defaulted), embed 480x300 (spotify 420x152), web 720x520, todo 300x360, sticky 220x220, frame 900x600, link 340x120.
- Server placement when POST has no x/y: put it to the right of the bounding box of existing widgets (gap 24), top-aligned with that box; first widget at 0,0. z = max z + 1 (frame: min z - 1).
- PUT /api/layout items: {id, x?, y?, w?, h?, z?}.
- Viewport (pan offset + zoom) is per-browser (localStorage), not in the DB.

## New widget types (in addition to log, stat, chart, note, table, custom)
- image : data {src, caption?, fit?: "cover"|"contain" (default cover)}. src is an http(s) URL or a local "/uploads/<name>" path.
- embed : data {url}. Client derives the player: YouTube (watch?v=, youtu.be/, shorts/, playlist) -> https://www.youtube-nocookie.com/embed/..., Spotify (open.spotify.com/{track|album|playlist|episode|show|artist}/ID) -> https://open.spotify.com/embed/..., else falls back to behaving like "web". Put the URL->embed mapping as a pure function in shared/ with tests (reject non-http(s) schemes).
- web   : data {url}. A mini browser card: URL bar (editable), reload, open-in-new-tab, iframe. iframe sandbox="allow-scripts allow-same-origin allow-forms allow-popups" ONLY when the URL's origin differs from the dashboard's own origin; if same-origin (or not http/https) never render the iframe — show the link card instead. If /api/preview says frameable=false, show the link card (title/description/image + "Yeni sekmede aç") instead of a dead iframe.
- link  : data {url, title?, description?, image?}. Compact preview card; fields auto-filled from /api/preview when missing.
- todo  : row-based. data.items [{id, text, done (bool)}]. Checkboxes, add row, inline edit, done items struck through; header shows "3/7".
- sticky: data {text, color?: "yellow"|"pink"|"green"|"blue"|"purple"|"gray" (default yellow)}. Paper-note look, text editable inline, no card chrome.
- frame : data {color?}. A titled region drawn BEHIND other widgets (dashed/soft tinted rounded rectangle with a big label = widget title). Dragging a frame moves every widget whose center lies inside it. Not a container in the DB — purely geometric.
Row-based types are now: log, chart, table, todo.

## New endpoints
- POST /api/uploads : body is the raw file bytes with Content-Type image/png|jpeg|webp|gif|avif (also accept multipart/form-data field "file"). Max 15MB. Verify magic bytes match an allowed type; never accept svg/html. Store under <dir of ADASH_DB>/uploads/<sha256-prefix>.<ext>. Returns 201 {url:"/uploads/<name>", bytes, type}. Requires the token when ADASH_TOKEN is set. The v1 CSRF content-type guard must still hold for JSON routes; uploads are only allowed with image/* or multipart types.
- GET /uploads/<name> : serves the file with the correct image content-type, X-Content-Type-Options: nosniff, long cache; strict name regex, no path traversal.
- GET /api/preview?url= : server fetches the URL (http/https only, 5s timeout, max 512KB read, max 3 redirects each re-validated, UA "adash") and returns {url, title?, description?, image?, frameable: boolean} — frameable=false when X-Frame-Options is DENY/SAMEORIGIN or CSP frame-ancestors excludes us. Never returns the fetched body. Small in-memory cache (10 min). On fetch failure: 200 {url, frameable:false, error}.
- /api/schema must describe all new types and endpoints.

## CLI additions (cli/adash.mjs, still zero-dependency)
adash img <file|url> [--title t] [--caption c] [--x n --y n --w n --h n]   (local file -> POST /api/uploads then create image widget; url -> image widget with that src)
adash embed <url> [--title t] [pos flags]
adash web <url> [--title t] [pos flags]
adash link <url> [--title t] [pos flags]
adash sticky <text | -> [--color c] [pos flags]
adash frame <title> [--color c] [pos flags]
adash todo <widget> <text>            (adds a row; creates nothing)
adash done <widget> <itemId>   /   adash undone <widget> <itemId>
adash move <widget> [--x n] [--y n] [--w n] [--h n] [--z n]
adash new accepts the new types plus --x --y --w --h (pixels now). Negative numbers must work as flag values (--y -200).
adash ls shows type, id, title, x,y, w×h.
Update cli/README.md (agent guide) for the canvas model and the new commands.

## Canvas UI (replaces the react-grid-layout grid; remove that dependency)
- One full-viewport board. World layer = a div with CSS transform translate(px,py) scale(zoom); widgets absolutely positioned in world pixels. Hand-written pointer handling, NO canvas/pan-zoom library.
- Pan: drag empty background (mouse or one finger), two-finger trackpad scroll / mouse wheel (both axes), Space+drag. Zoom: pinch (ctrl+wheel on trackpad), ⌘/Ctrl+wheel, zoom toward the pointer, clamp 0.2–3, buttons (−, %, +), "Tümünü sığdır" fit-all button, keyboard: ⌘0 fit, ⌘+/⌘− zoom. Infinite in every direction, including negative coordinates. Subtle dot grid that scales with zoom, over the soft wallpaper.
- No separate "edit mode". Click selects a widget (ring); a selected widget shows: delete, settings, bring-to-front/send-to-back, and a resize handle (bottom-right; all four corners is a plus). Drag any widget by its header/title strip (sticky, image, frame: by the whole body unless editing text). Snap to an 8px grid; hold Alt to disable snapping. Multi-select with Shift+click and with rubber-band drag starting on empty background while holding Shift; move the selection together. Delete/Backspace deletes the selection (not while typing in an input) with an "Geri al" undo toast (5s) instead of a confirm dialog. Esc clears selection. Arrow keys nudge (Shift = 10px).
- iframes (embed, web, custom): cover with a transparent shield unless that widget is selected, and during any drag/pan/resize, so the board keeps receiving pointer + wheel events.
- Creating: (a) "+" button and double-click on empty background open the add menu at that point, listing all 13 types in Turkish, grouped (Veri / Medya / Plan); (b) drop image files anywhere -> upload -> image widget at the drop point (multiple files fan out); (c) paste: image from clipboard -> image widget at the viewport center / last pointer position; pasted text that is a URL -> YouTube/Spotify => embed, image URL (extension) => image, other => link; other pasted text => sticky. Never hijack paste while an input/textarea/contenteditable is focused. (d) dropping a URL/link from another tab behaves like pasting it.
- Positions/sizes save via PUT /api/layout (debounced, optimistic); live SSE updates from agents must move/add/remove widgets on screen without disturbing an in-progress drag or text edit (keep v1's optimistic-merge discipline).
- Performance: only pointer-move style updates during drag (no full React re-render of all widgets per frame); should stay smooth with 150 widgets.
- Phone: same board, touch pan + pinch, widgets draggable by header; top bar collapses.
- Empty state: centered Turkish hint (drop a photo, paste a link, double-click, or CLI example).
- No external network requests by the app shell itself (embeds/web/link images are user content and exempt).

## Security rules that must hold
- custom widget: iframe sandbox="allow-scripts" srcdoc only (unchanged).
- No dangerouslySetInnerHTML anywhere. URLs rendered into href/src must be http(s) (or /uploads/ for images) — reject javascript:, data: (except nothing), file:.
- Uploads: magic-byte check, fixed extensions, nosniff.
- /api/preview: http/https only, never proxies bodies.

## Rules for every agent
- Work ONLY in /path/to/adash. Stay inside your assigned write scope. Do NOT git commit or create branches. No global installs; project deps via pnpm only (and only the lane told it may).
- No mock/demo data baked in. Report truthfully what you ran and the actual output; say what is unverified.
- TypeScript is 7.x (native), Vite 8, vitest 5, React 18, Node 22 with node:sqlite.
