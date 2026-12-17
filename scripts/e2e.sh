#!/usr/bin/env bash
# adash end-to-end check: real server (pnpm start) + real CLI + curl.
# Rerunnable; exits non-zero on the first failed assertion; always cleans up.
#   bash scripts/e2e.sh        (or: pnpm e2e)
set -euo pipefail
set -m # background jobs get their own process group, so we can kill pnpm->tsx->node as a tree

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT"

PORT="${E2E_PORT:-4341}"
BASE="http://localhost:$PORT"
TMP="$(mktemp -d "${TMPDIR:-/tmp}/adash-e2e.XXXXXX")"
DB="$TMP/adash.db"
SERVER_PID=""
SSE_PID=""
FIX_PID=""
PASS=0

log() { printf '%s\n' "$*"; }
ok() { PASS=$((PASS + 1)); printf '  ok  %s\n' "$*"; }
fail() {
  printf '  FAIL %s\n' "$*" >&2
  if [[ -f "$TMP/server.log" ]]; then
    printf -- '--- server log (tail) ---\n' >&2
    tail -n 20 "$TMP/server.log" >&2 || true
  fi
  exit 1
}

stop_server() {
  if [[ -n "$SERVER_PID" ]]; then
    kill -TERM -- "-$SERVER_PID" 2>/dev/null || kill -TERM "$SERVER_PID" 2>/dev/null || true
    for _ in $(seq 1 50); do
      kill -0 "$SERVER_PID" 2>/dev/null || break
      sleep 0.1
    done
    kill -KILL -- "-$SERVER_PID" 2>/dev/null || true
    wait "$SERVER_PID" 2>/dev/null || true
    SERVER_PID=""
  fi
  # belt and braces: nothing of ours may keep listening on the port
  local left
  left="$(lsof -ti "tcp:$PORT" -sTCP:LISTEN 2>/dev/null || true)"
  if [[ -n "$left" ]]; then kill $left 2>/dev/null || true; fi
}

cleanup() {
  local code=$?
  if [[ -n "$SSE_PID" ]]; then
    kill -- "-$SSE_PID" 2>/dev/null || kill "$SSE_PID" 2>/dev/null || true
    wait "$SSE_PID" 2>/dev/null || true
  fi
  if [[ -n "$FIX_PID" ]]; then
    kill -- "-$FIX_PID" 2>/dev/null || kill "$FIX_PID" 2>/dev/null || true
    wait "$FIX_PID" 2>/dev/null || true
  fi
  stop_server
  rm -rf "$TMP"
  if [[ $code -eq 0 ]]; then log "PASS ($PASS checks)"; else log "E2E FAILED (exit $code)" >&2; fi
  exit $code
}
trap cleanup EXIT
trap 'exit 130' INT TERM

start_server() { # extra env as "K=V" args
  env PORT="$PORT" ADASH_DB="$DB" "$@" pnpm -s start >>"$TMP/server.log" 2>&1 &
  SERVER_PID=$!
  for _ in $(seq 1 100); do
    if curl -sf "$BASE/api/health" >/dev/null 2>&1; then return 0; fi
    kill -0 "$SERVER_PID" 2>/dev/null || fail "server exited during startup"
    sleep 0.2
  done
  fail "server did not answer /api/health within 20s"
}

# JSON assertion helper: reads JSON on stdin, evaluates a JS expression over `d`.
# Prints the value (strings raw, others as JSON); `false` -> exit 1.
js() {
  node -e '
    const d = JSON.parse(require("fs").readFileSync(0, "utf8"));
    const r = (0, eval)("(d) => (" + process.argv[1] + ")")(d);
    if (r === false) process.exit(1);
    if (r !== true && r !== undefined) console.log(typeof r === "string" ? r : JSON.stringify(r));
  ' "$1"
}

adash() { ADASH_URL="$BASE" node "$ROOT/cli/adash.mjs" "$@"; }
http_code() { curl -s -o /dev/null -w '%{http_code}' "$@"; }

# ---------------------------------------------------------------------------
log "adash e2e  port=$PORT  tmp=$TMP"

if lsof -ti "tcp:$PORT" -sTCP:LISTEN >/dev/null 2>&1; then
  trap - EXIT
  rm -rf "$TMP"
  echo "port $PORT is already in use; refusing to touch someone else's process" >&2
  exit 1
fi

# Always rebuild, so the web check below tests the current web/src, not a stale bundle.
log "pnpm build"
pnpm -s build >"$TMP/build.log" 2>&1 || { cat "$TMP/build.log" >&2; fail "pnpm build"; }

log "[1] start server (auth off)"
start_server
ok "GET /api/health -> $(curl -s "$BASE/api/health")"

curl -sN "$BASE/api/events" >"$TMP/sse.txt" 2>/dev/null &
SSE_PID=$!
sleep 0.5

log "[2] SPEC target scenario via real CLI"
adash new log "Daily Profits" --id profits >/dev/null || fail "adash new log"
adash add profits "LP" -150 --date "Nov 12" >/dev/null || fail "adash add LP -150"
adash add profits "BTC 50x" 3500 --date "Nov 13" >/dev/null || fail "adash add BTC 3500"

W="$(curl -sf "$BASE/api/widgets/profits")" || fail "GET /api/widgets/profits"
echo "$W" | js 'd.type === "log" && d.items === undefined && d.data.items.length === 2' >/dev/null || fail "profits should be a log with 2 items: $W"
AMOUNTS="$(echo "$W" | js 'd.data.items.map(i => i.amount)')"
[[ "$AMOUNTS" == "[-150,3500]" ]] || fail "amounts: got $AMOUNTS"
ok "profits has 2 items, amounts $AMOUNTS"
DATES="$(echo "$W" | js 'd.data.items.map(i => i.date)')"
[[ "$DATES" == '["Nov 12","Nov 13"]' ]] || fail "dates: got $DATES"
ok "dates $DATES"
GET_OUT="$(adash get profits)"
grep -qF 'total: +3,350 $' <<<"$GET_OUT" || fail "adash get profits should show total +3,350 \$: $GET_OUT"
ok "adash get profits -> total: +3,350 \$"
LS_OUT="$(adash ls)"
grep -q 'profits' <<<"$LS_OUT" || fail "adash ls lacks profits"
ok "adash ls lists profits"

log "[3] item edit + rm via CLI"
ITEM="$(echo "$W" | js 'd.data.items[0].id')"
adash edit profits "$ITEM" --amount -200 --note "fix" >/dev/null || fail "adash edit"
curl -sf "$BASE/api/widgets/profits" | js "(i => i.amount === -200 && i.note === 'fix')(d.data.items.find(i => i.id === '$ITEM'))" \
  >/dev/null || fail "edit did not stick"
ok "edit $ITEM -> amount -200, note set"
adash edit profits "$ITEM" --note "" >/dev/null || fail "adash edit --note ''"
curl -sf "$BASE/api/widgets/profits" | js "!('note' in d.data.items.find(i => i.id === '$ITEM'))" >/dev/null \
  || fail "--note '' should remove note"
ok "edit --note \"\" removes note"
adash rm profits "$ITEM" >/dev/null || fail "adash rm item"
REST="$(curl -sf "$BASE/api/widgets/profits" | js 'd.data.items.map(i => i.amount)')"
[[ "$REST" == "[3500]" ]] || fail "after rm: got $REST"
ok "rm $ITEM -> remaining amounts $REST"

log "[4] custom html + stat widgets"
adash new custom "Clock" --id clock >/dev/null || fail "adash new custom"
printf '<div id="c">hello</div><script>document.getElementById("c").textContent = "js ran"</script>' \
  | adash html clock - >/dev/null || fail "adash html clock -"
curl -sf "$BASE/api/widgets/clock" | js 'd.type === "custom" && d.data.html.includes("js ran")' >/dev/null || fail "custom html not stored"
ok "custom widget clock created + html set from stdin"

log "[4b] live JS cards: data.js / data.state via CLI + API"
curl -sf -X PATCH "$BASE/api/widgets/clock" -H 'content-type: application/json' -d '{"data":{"state":{"n":1}}}' >/dev/null || fail "PATCH state"
printf 'adash.log("live")\n' >"$TMP/card.js"
JS_OUT="$(adash js clock "$TMP/card.js")" || fail "adash js clock"
grep -q 'html and state kept' <<<"$JS_OUT" || fail "adash js output: $JS_OUT"
curl -sf "$BASE/api/widgets/clock" | js 'd.data.js === "adash.log(\"live\")\n" && d.data.html.includes("js ran") && d.data.state.n === 1' >/dev/null \
  || fail "adash js clobbered html/state: $(curl -s "$BASE/api/widgets/clock")"
ok "adash js sets data.js, html and state untouched"
curl -sf -X PATCH "$BASE/api/widgets/clock" -H 'content-type: application/json' -d '{"data":{"state":{"n":2,"s":"é"}}}' >/dev/null || fail "PATCH state 2"
curl -sf "$BASE/api/widgets/clock" | js 'd.data.js.startsWith("adash.log") && d.data.html.includes("js ran") && d.data.state.n === 2 && d.data.state.s === "é"' >/dev/null \
  || fail "state PATCH clobbered js/html: $(curl -s "$BASE/api/widgets/clock")"
ok "state PATCH keeps js and html (shallow merge)"
node -e 'process.stdout.write(JSON.stringify({ data: { state: { big: "x".repeat(70 * 1024) } } }))' >"$TMP/big.json"
CODE="$(http_code -X PATCH "$BASE/api/widgets/clock" -H 'content-type: application/json' --data-binary "@$TMP/big.json")"
[[ "$CODE" == "413" ]] || fail "oversize state: expected 413, got $CODE"
curl -sf "$BASE/api/widgets/clock" | js 'd.data.state.n === 2 && !("big" in d.data.state)' >/dev/null || fail "oversize state changed the widget"
ok "oversize state (70KB) -> 413, stored state unchanged"
GET_CLOCK="$(adash get clock)"
grep -qE 'B HTML · [0-9]+ B JS · [0-9]+ B state' <<<"$GET_CLOCK" || fail "adash get clock sizes: $GET_CLOCK"
adash get clock --json | js 'd.data.state.n === 2 && typeof d.data.js === "string" && typeof d.data.html === "string"' >/dev/null || fail "adash get --json"
ok "adash get prints html/js/state sizes; --json prints everything"
set +e; adash js profits "$TMP/card.js" >/dev/null 2>&1; RC=$?; set -e
[[ "$RC" == "2" ]] || fail "adash js on a log widget should exit 2, got $RC"
curl -sf "$BASE/api/widgets/profits" | js '!("js" in d.data)' >/dev/null || fail "adash js touched a non-custom widget"
ok "adash js refuses non-custom widgets (exit 2), creates nothing"
printf '<div id="app">x</div>' >"$TMP/card.html"
adash new custom "Live Card" --id live-e2e --js "$TMP/card.js" --html "$TMP/card.html" >/dev/null || fail "adash new custom --js --html"
curl -sf "$BASE/api/widgets/live-e2e" | js 'd.data.html === "<div id=\"app\">x</div>" && d.data.js.startsWith("adash.log")' >/dev/null || fail "new custom --js/--html not stored"
adash rm live-e2e >/dev/null || fail "rm live-e2e"
ok "adash new custom --js --html stores both"
adash schema --json | js 'd.sdk.limits.writesPerWindow === 30 && d.sdk.examples.length === 3' >/dev/null || fail "schema sdk"
ok "/api/schema has the sdk section"
adash new stat "Balance" --id balance --unit '$' >/dev/null || fail "adash new stat"
adash set balance 12500 --delta -3.5 --label "total" >/dev/null || fail "adash set"
curl -sf "$BASE/api/widgets/balance" | js 'd.data.value === 12500 && d.data.delta === -3.5 && d.data.label === "total" && d.data.unit === "$"' \
  >/dev/null || fail "stat not updated: $(curl -s "$BASE/api/widgets/balance")"
ok "stat balance = 12500, delta -3.5"
adash title balance "Total Balance" >/dev/null || fail "adash title"
curl -sf "$BASE/api/widgets/balance" | js 'd.title === "Total Balance"' >/dev/null || fail "title not changed"
ok "title change"
adash rm clock >/dev/null || fail "adash rm widget"
[[ "$(http_code "$BASE/api/widgets/clock")" == "404" ]] || fail "deleted widget should 404"
ok "rm widget clock -> 404"
[[ "$(http_code -X POST "$BASE/api/widgets" -H 'content-type: application/json' -d '{"type":"nope","title":"x"}')" == "400" ]] \
  || fail "unknown type should 400"
ok "unknown widget type -> 400"

log "[4b] concurrent writes + CSRF guard"
# Hold one POST body open (headers + 5 bytes), complete a second POST, then finish
# the first. Both rows must survive (regression: read-before-await lost rows).
adash new log "Race" --id race >/dev/null || fail "adash new log race"
RACE="$(node -e '
  const http = require("http");
  const [port] = process.argv.slice(1);
  const slow = JSON.stringify({ label: "SLOW", amount: 1 });
  const req = http.request({ host: "localhost", port, path: "/api/widgets/race/items", method: "POST",
    headers: { "content-type": "application/json", "content-length": Buffer.byteLength(slow) } });
  const slowDone = new Promise((res, rej) => { req.on("response", (r) => { r.resume(); r.on("end", () => res(r.statusCode)); }); req.on("error", rej); });
  req.write(slow.slice(0, 5));
  setTimeout(async () => {
    const f = await fetch(`http://localhost:${port}/api/widgets/race/items`, { method: "POST",
      headers: { "content-type": "application/json" }, body: JSON.stringify({ label: "FAST", amount: 2 }) });
    req.end(slow.slice(5));
    const s = await slowDone;
    const w = await (await fetch(`http://localhost:${port}/api/widgets/race`)).json();
    console.log(JSON.stringify({ fast: f.status, slow: s, labels: w.data.items.map((i) => i.label).sort() }));
  }, 200);
' "$PORT")" || fail "race script crashed"
[[ "$RACE" == '{"fast":201,"slow":201,"labels":["FAST","SLOW"]}' ]] || fail "concurrent write lost a row: $RACE"
ok "slow body + concurrent POST -> both rows kept ($RACE)"
CODE="$(http_code -X POST "$BASE/api/widgets" -H 'Origin: https://evil.example' -H 'content-type: text/plain' -d '{"type":"custom","title":"pwn"}')"
[[ "$CODE" == "415" ]] || fail "text/plain cross-site write should 415, got $CODE"
[[ "$(http_code "$BASE/api/widgets/pwn")" == "404" ]] || fail "pwn widget was created"
ok "cross-site text/plain POST -> 415, nothing written"

log "[4c] v2 canvas: fixtures (real PNG, svg/html, preview server)"
# A real PNG (64x48 RGB gradient) built with zlib + crc32; every byte value of the
# IDAT stream varies, so any text conversion on upload would change the file.
node -e '
  const zlib = require("zlib"), fs = require("fs");
  const W = 64, H = 48, raw = Buffer.alloc((W * 3 + 1) * H);
  for (let y = 0; y < H; y++) { raw[y * (W * 3 + 1)] = 0;
    for (let x = 0; x < W; x++) { const o = y * (W * 3 + 1) + 1 + x * 3; raw[o] = x * 4; raw[o + 1] = y * 5; raw[o + 2] = (x * y) & 255; } }
  const chunk = (t, d) => { const len = Buffer.alloc(4); len.writeUInt32BE(d.length);
    const td = Buffer.concat([Buffer.from(t, "ascii"), d]); const crc = Buffer.alloc(4); crc.writeUInt32BE(zlib.crc32(td) >>> 0);
    return Buffer.concat([len, td, crc]); };
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(W, 0); ihdr.writeUInt32BE(H, 4); ihdr[8] = 8; ihdr[9] = 2;
  fs.writeFileSync(process.argv[1], Buffer.concat([Buffer.from([137,80,78,71,13,10,26,10]), chunk("IHDR", ihdr),
    chunk("IDAT", zlib.deflateSync(raw)), chunk("IEND", Buffer.alloc(0))]));
' "$TMP/photo.png" || fail "could not build test PNG"
printf '<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>' >"$TMP/evil.svg"
printf '<!doctype html><html><body><script>alert(1)</script></body></html>' >"$TMP/evil.html"
ok "fixture PNG $(wc -c <"$TMP/photo.png" | tr -d ' ') bytes, svg + html payloads"

# Local page server for /api/preview: /deny sends X-Frame-Options: DENY, /open is frameable.
node -e '
  const http = require("http"), fs = require("fs");
  const page = (t) => `<!doctype html><html><head><title>${t}</title><meta property="og:title" content="${t}"><meta property="og:description" content="e2e fixture"><meta property="og:image" content="/og.png"></head><body>BODY-MUST-NOT-LEAK</body></html>`;
  const srv = http.createServer((req, res) => {
    if (req.url === "/deny") { res.writeHead(200, { "content-type": "text/html", "x-frame-options": "DENY" }); return res.end(page("Closed Page")); }
    if (req.url === "/open") { res.writeHead(200, { "content-type": "text/html" }); return res.end(page("Open Page")); }
    res.writeHead(404); res.end();
  });
  srv.listen(0, "127.0.0.1", () => fs.writeFileSync(process.argv[1], String(srv.address().port)));
' "$TMP/fixture.port" &
FIX_PID=$!
for _ in $(seq 1 50); do [[ -s "$TMP/fixture.port" ]] && break; sleep 0.1; done
FPORT="$(cat "$TMP/fixture.port" 2>/dev/null || true)"
[[ -n "$FPORT" ]] || fail "preview fixture server did not start"
FIX="http://127.0.0.1:$FPORT"
ok "preview fixture server on $FIX"

log "[4d] v2: uploads via real CLI"
IMG="$(adash img "$TMP/photo.png" --caption "e2e photo" --json)" || fail "adash img photo.png"
PHOTO="$(echo "$IMG" | js 'd.id')"
UPURL="$(echo "$IMG" | js 'd.upload.url')"
echo "$IMG" | js "d.type === 'image' && d.data.src === d.upload.url && /^\/uploads\/[a-f0-9]{32}\.png$/.test(d.upload.url) && d.upload.type === 'image/png' && d.upload.bytes === $(wc -c <"$TMP/photo.png" | tr -d ' ') && d.data.caption === 'e2e photo' && d.w === 320 && d.h === 240" \
  >/dev/null || fail "adash img result wrong: $IMG"
ok "adash img -> image widget $PHOTO, src $UPURL"
curl -s -D "$TMP/up.h" -o "$TMP/photo.back" "$BASE$UPURL" || fail "GET $UPURL"
cmp -s "$TMP/photo.png" "$TMP/photo.back" || fail "uploaded bytes differ from the file"
grep -qi '^content-type: image/png' "$TMP/up.h" || fail "upload content-type: $(cat "$TMP/up.h")"
grep -qi '^x-content-type-options: nosniff' "$TMP/up.h" || fail "upload lacks nosniff: $(cat "$TMP/up.h")"
ok "GET $UPURL -> identical bytes, image/png, nosniff"
[[ "$(http_code -X POST "$BASE/api/uploads" -H 'content-type: image/png' --data-binary @"$TMP/evil.svg")" == "415" ]] || fail "svg declared png should 415"
[[ "$(http_code -X POST "$BASE/api/uploads" -H 'content-type: image/svg+xml' --data-binary @"$TMP/evil.svg")" == "415" ]] || fail "image/svg+xml should 415"
[[ "$(http_code -X POST "$BASE/api/uploads" -H 'content-type: text/html' --data-binary @"$TMP/evil.html")" == "415" ]] || fail "text/html upload should 415"
[[ "$(http_code -X POST "$BASE/api/uploads" -F "file=@$TMP/evil.html;type=image/png")" == "415" ]] || fail "multipart html should 415"
ok "svg / html uploads -> 415 (raw and multipart)"
[[ "$(http_code -X POST "$BASE/api/uploads" -H 'Origin: https://evil.example' -F "file=@$TMP/photo.png;type=image/png")" == "403" ]] \
  || fail "cross-site multipart upload should 403"
ok "cross-site multipart upload (Origin: evil.example) -> 403 (raw image/* needs a CORS preflight the server never grants)"
set +e
adash img "$TMP/evil.svg" >/dev/null 2>"$TMP/cli-err.txt"; RC=$?
set -e
[[ $RC -ne 0 ]] || fail "adash img evil.svg should fail"
ok "adash img evil.svg -> exit $RC ($(head -c 80 "$TMP/cli-err.txt"))"
[[ "$(http_code "$BASE/uploads/..%2fadash.db")" == "404" ]] || fail "upload traversal should 404"
ok "GET /uploads/..%2fadash.db -> 404"

log "[4e] v2: embed / web / link / sticky / frame via real CLI"
YT="$(adash embed "https://www.youtube.com/watch?v=dQw4w9WgXcQ" --title "Video" --json)" || fail "adash embed youtube"
echo "$YT" | js 'd.type === "embed" && d.w === 480 && d.h === 300 && d.data.url.includes("dQw4w9WgXcQ")' >/dev/null || fail "embed youtube: $YT"
SP="$(adash embed "https://open.spotify.com/track/4uLU6hMCjMI75M1A2tKUQC" --json)" || fail "adash embed spotify"
echo "$SP" | js 'd.type === "embed" && d.w === 420 && d.h === 152 && d.title === "Spotify"' >/dev/null || fail "embed spotify default size/title: $SP"
ok "embed youtube 480x300, spotify 420x152 titled Spotify"
WEB="$(adash web "$FIX/open" --title "Open" --json)" || fail "adash web"
echo "$WEB" | js 'd.type === "web" && d.w === 720 && d.h === 520' >/dev/null || fail "web: $WEB"
LINK="$(adash link "$FIX/deny" --json)" || fail "adash link"
echo "$LINK" | js 'd.type === "link" && d.title === "127.0.0.1" && d.w === 340' >/dev/null || fail "link: $LINK"
ok "web 720x520, link (title defaults to host)"
STICKY="$(adash sticky "Buy milk" --color pink --json)" || fail "adash sticky"
echo "$STICKY" | js 'd.type === "sticky" && d.data.text === "Buy milk" && d.data.color === "pink"' >/dev/null || fail "sticky: $STICKY"
STICKY_ID="$(echo "$STICKY" | js 'd.id')"
MINZ="$(curl -sf "$BASE/api/widgets" | js 'Math.min(...d.map(w => w.z))')"
FRAME="$(adash frame "Week plan" --color blue --x -600 --y -400 --json)" || fail "adash frame"
echo "$FRAME" | js "d.type === 'frame' && d.data.color === 'blue' && d.x === -600 && d.y === -400 && d.w === 900 && d.h === 600 && d.z === $MINZ - 1" \
  >/dev/null || fail "frame should sit at -600,-400 behind everything (z $MINZ-1): $FRAME"
FRAME_ID="$(echo "$FRAME" | js 'd.id')"
ok "sticky pink, frame blue at -600,-400 with z below all ($((MINZ - 1)))"
set +e
adash embed "javascript:alert(1)" >/dev/null 2>&1; RC1=$?
set -e
[[ $RC1 -ne 0 ]] || fail "adash embed javascript: should fail"
[[ "$(http_code -X POST "$BASE/api/widgets" -H 'content-type: application/json' -d '{"type":"image","title":"x","data":{"src":"javascript:alert(1)"}}')" == "400" ]] || fail "image javascript: src should 400"
[[ "$(http_code -X POST "$BASE/api/widgets" -H 'content-type: application/json' -d '{"type":"link","title":"x","data":{"url":"javascript:alert(1)"}}')" == "400" ]] || fail "link javascript: url should 400"
[[ "$(http_code -X PATCH "$BASE/api/widgets/$PHOTO" -H 'content-type: application/json' -d '{"data":{"src":"data:image/png;base64,AAAA"}}')" == "400" ]] || fail "image data: src patch should 400"
ok "javascript:/data: URLs rejected (CLI exit $RC1, API 400 x3)"

log "[4f] v2: todo rows via real CLI"
adash new todo "To-Do" --id todos >/dev/null || fail "adash new todo"
T1="$(adash todo todos "Pay the bill" --json | js 'd.id')" || fail "adash todo 1"
T2="$(adash todo todos "Workout" --json | js 'd.id')" || fail "adash todo 2"
adash done todos "$T1" >/dev/null || fail "adash done"
curl -sf "$BASE/api/widgets/todos" | js "d.data.items.length === 2 && d.data.items[0].done === true && d.data.items[1].done === false && d.data.items[0].text === 'Pay the bill'" \
  >/dev/null || fail "todo after done: $(curl -s "$BASE/api/widgets/todos")"
GET_TODOS="$(adash get todos)"
grep -qE '\[x\] +Pay the bill' <<<"$GET_TODOS" && grep -q '1/2 done' <<<"$GET_TODOS" || fail "adash get todos should show 1/2 and [x]: $GET_TODOS"
ok "todo add x2 + done $T1 -> [x]"
adash undone todos "$T1" >/dev/null || fail "adash undone"
curl -sf "$BASE/api/widgets/todos" | js 'd.data.items.every(i => i.done === false)' >/dev/null || fail "undone did not stick"
ok "undone $T1 -> all open"

log "[4g] v2: move (negative coords) + layout z"
MV="$(adash move "$PHOTO" --x -400 --y -200 --json)" || fail "adash move"
echo "$MV" | js 'd.x === -400 && d.y === -200 && d.w === 320' >/dev/null || fail "move: $MV"
adash move "$STICKY_ID" --w 10 --h 10 >/dev/null || fail "adash move tiny"
curl -sf "$BASE/api/widgets/$STICKY_ID" | js 'd.w === 60 && d.h === 60' >/dev/null || fail "sticky should clamp to 60x60"
ok "move $PHOTO -> -400,-200; tiny sticky clamped to 60x60"
grep -q -- "-400,-200" <<<"$(adash ls)" || fail "adash ls should show -400,-200"
ok "adash ls shows -400,-200"
CODE="$(http_code -X PUT "$BASE/api/layout" -H 'content-type: application/json' \
  -d "[{\"id\":\"$FRAME_ID\",\"z\":500},{\"id\":\"$PHOTO\",\"x\":-450,\"z\":-5}]")"
[[ "$CODE" == "200" ]] || fail "PUT /api/layout z -> $CODE"
ORDER="$(curl -sf "$BASE/api/widgets" | js 'd.map(w => w.id)')"
echo "$ORDER" | js "d[0] === '$PHOTO' && d[d.length - 1] === '$FRAME_ID'" >/dev/null || fail "GET /api/widgets should be z-ordered: $ORDER"
curl -sf "$BASE/api/widgets/$PHOTO" | js 'd.x === -450 && d.y === -200 && d.z === -5' >/dev/null || fail "layout merge lost fields"
ok "PUT /api/layout z -> list ordered back-to-front, partial entry merged"
[[ "$(http_code -X PUT "$BASE/api/layout" -H 'content-type: application/json' -d '[{"id":"no-such-id","x":1}]')" == "400" ]] || fail "unknown layout id should 400"
ok "PUT /api/layout unknown id -> 400"

log "[4h] v2: /api/preview against the local fixture"
PV="$(curl -sf "$BASE/api/preview?url=$FIX/deny")" || fail "GET /api/preview deny"
echo "$PV" | js "d.frameable === false && d.title === 'Closed Page' && d.image === '$FIX/og.png' && !JSON.stringify(d).includes('BODY-MUST-NOT-LEAK')" \
  >/dev/null || fail "preview deny: $PV"
ok "preview X-Frame-Options: DENY -> frameable:false, og title + absolute image, no body"
curl -sf "$BASE/api/preview?url=$FIX/open" | js 'd.frameable === true && d.title === "Open Page"' >/dev/null || fail "preview open"
ok "preview plain page -> frameable:true"
[[ "$(http_code "$BASE/api/preview?url=javascript:alert(1)")" == "400" ]] || fail "preview javascript: should 400"
[[ "$(http_code "$BASE/api/preview?url=file:///etc/passwd")" == "400" ]] || fail "preview file: should 400"
ok "preview javascript:/file: -> 400"
curl -sf "$BASE/api/schema" | js 'd.version === 2 && d.widgetTypes.length === 13 && d.canvas.units === "px" && d.endpoints.some(e => e.path.startsWith("/api/preview")) && d.endpoints.some(e => e.path === "/api/uploads")' \
  >/dev/null || fail "schema v2"
ok "schema v2: 13 types, canvas block, uploads + preview endpoints"

log "[5] SSE"
sleep 0.5
CHANGES="$(grep -c '^event: change' "$TMP/sse.txt" || true)"
[[ "$CHANGES" -ge 10 ]] || fail "expected >=10 change events, got $CHANGES: $(cat "$TMP/sse.txt")"
grep -q '^data: {"kind":"widget","id":"profits"[,}]' "$TMP/sse.txt" || fail "no widget/profits event"
grep -q '^data: {"kind":"delete","id":"clock"[,}]' "$TMP/sse.txt" || fail "no delete/clock event"
ok "SSE captured $CHANGES change events incl. widget:profits and delete:clock"
for id in "$PHOTO" "$FRAME_ID" "$STICKY_ID" todos; do
  grep -q "^data: {\"kind\":\"widget\",\"id\":\"$id\"[,}]" "$TMP/sse.txt" || fail "no widget/$id event"
done
TODO_EVENTS="$(grep -c '^data: {"kind":"widget","id":"todos"[,}]' "$TMP/sse.txt" || true)"
[[ "$TODO_EVENTS" -ge 5 ]] || fail "todo create+2 adds+done+undone should give >=5 events, got $TODO_EVENTS"
grep -q "^data: {\"kind\":\"layout\",\"id\":\"\*\",\"ids\":\[\"$FRAME_ID\",\"$PHOTO\"\]}" "$TMP/sse.txt" || fail "no layout event with ids [$FRAME_ID,$PHOTO]"
ok "SSE: widget events for image/frame/sticky/todo ($TODO_EVENTS for todos), layout event with ids"

log "[6] web UI served"
INDEX="$(curl -sf "$BASE/")" || fail "GET /"
[[ "$INDEX" == "$(cat web/dist/index.html)" ]] || fail "GET / is not web/dist/index.html"
ok "GET / == web/dist/index.html"
ASSET="$(grep -o '/assets/[^"]*\.js' web/dist/index.html | head -1)"
[[ -n "$ASSET" && "$(http_code "$BASE$ASSET")" == "200" ]] || fail "asset $ASSET not served"
ok "GET $ASSET -> 200"
[[ "$(curl -sf "$BASE/some/spa/route")" == "$(cat web/dist/index.html)" ]] || fail "SPA fallback"
ok "SPA fallback /some/spa/route -> index.html"

log "[7] auth (ADASH_TOKEN set)"
kill -- "-$SSE_PID" 2>/dev/null || kill "$SSE_PID" 2>/dev/null || true
wait "$SSE_PID" 2>/dev/null || true
SSE_PID=""
stop_server
start_server ADASH_TOKEN=e2e-secret
CODE="$(http_code -X POST "$BASE/api/widgets" -H 'content-type: application/json' -d '{"type":"note","title":"x"}')"
[[ "$CODE" == "401" ]] || fail "write without token should 401, got $CODE"
ok "POST without token -> 401"
CODE="$(http_code -X POST "$BASE/api/widgets" -H 'authorization: Bearer wrong' -H 'content-type: application/json' -d '{"type":"note","title":"x"}')"
[[ "$CODE" == "401" ]] || fail "wrong token should 401, got $CODE"
ok "POST with wrong token -> 401"
set +e
adash note balance "x" >/dev/null 2>"$TMP/cli-err.txt"
RC=$?
set -e
[[ $RC -eq 1 ]] && grep -q 'HTTP 401' "$TMP/cli-err.txt" || fail "CLI without token should exit 1 with HTTP 401 (rc=$RC)"
ok "CLI without token -> exit 1, HTTP 401"
ADASH_TOKEN=e2e-secret adash new note "Notes" --id notes >/dev/null || fail "CLI with token"
echo "# Heading" | ADASH_TOKEN=e2e-secret adash note notes - >/dev/null || fail "CLI note with token"
curl -sf "$BASE/api/widgets/notes" | js 'd.data.text.startsWith("# Heading")' >/dev/null || fail "note text"
ok "CLI with ADASH_TOKEN -> writes succeed"
[[ "$(http_code "$BASE/api/widgets/profits")" == "200" ]] || fail "GET without token should 200"
ok "GET without token -> 200 (data survived restart)"
[[ "$(http_code "$BASE/api/preview?url=$FIX/open")" == "401" ]] || fail "preview without token should 401 when auth is on"
[[ "$(http_code -H 'authorization: Bearer e2e-secret' "$BASE/api/preview?url=$FIX/open")" == "200" ]] || fail "preview with token should 200"
# 200 alone proves nothing (/api/preview answers 200 + error on fetch failure): check the body too.
PV="$(curl -s -H 'authorization: Bearer e2e-secret' "$BASE/api/preview?url=$FIX/open")"
echo "$PV" | js 'd.title === "Open Page" && d.frameable === true && !d.error' >/dev/null || fail "preview with token returned: $PV"
ok "auth on: /api/preview needs the token (401 without, 200 with)"
[[ "$(http_code -X POST "$BASE/api/uploads" -H 'content-type: image/png' --data-binary @"$TMP/photo.png")" == "401" ]] || fail "upload without token should 401"
UP2="$(ADASH_TOKEN=e2e-secret adash img "$TMP/photo.png" --json)" || fail "adash img with token"
echo "$UP2" | js "d.upload.url === '$UPURL'" >/dev/null || fail "same bytes should give the same upload url: $UP2"
ok "auth on: upload 401 without token; adash img with token -> same content-addressed url"

log "[8] v1 -> v2 DB migration (real server on a v1-shaped DB)"
stop_server
mkdir -p "$TMP/v1"
node --disable-warning=ExperimentalWarning -e '
  const { DatabaseSync } = require("node:sqlite");
  const db = new DatabaseSync(process.argv[1]);
  db.exec(`CREATE TABLE widgets (id TEXT PRIMARY KEY, type TEXT NOT NULL, title TEXT NOT NULL, x INTEGER NOT NULL, y INTEGER NOT NULL,
    w INTEGER NOT NULL, h INTEGER NOT NULL, config TEXT NOT NULL, data TEXT NOT NULL, created_at TEXT NOT NULL, updated_at TEXT NOT NULL)`);
  const ins = db.prepare("INSERT INTO widgets VALUES (?,?,?,?,?,?,?,?,?,?,?)");
  ins.run("profits", "log", "Daily Profits", 4, 2, 4, 4, JSON.stringify({ unit: "$", showTotal: true, showChart: true }),
    JSON.stringify({ items: [{ id: "aaaa1111", date: "Nov 12", label: "LP", amount: -150 }, { id: "bbbb2222", date: "Nov 13", label: "BTC 50x", amount: 3500 }] }),
    "2026-11-01T00:00:00.000Z", "2026-11-02T00:00:00.000Z");
  ins.run("balance", "stat", "Balance", 0, 0, 3, 2, "{}", JSON.stringify({ value: 12500, delta: -3.5, unit: "$" }), "2026-11-03T00:00:00.000Z", "2026-11-03T00:00:00.000Z");
  ins.run("notes", "note", "Notes", 0, 2, 3, 2, "{}", JSON.stringify({ text: "# Heading\nline" }), "2026-11-04T00:00:00.000Z", "2026-11-04T00:00:00.000Z");
  db.close();
' "$TMP/v1/adash.db" || fail "could not build v1 fixture DB"
ok "v1 fixture DB: 3 widgets in grid units, user_version 0"
start_server ADASH_DB="$TMP/v1/adash.db"
MIG="$(curl -sf "$BASE/api/widgets")" || fail "GET widgets on migrated DB"
echo "$MIG" | js '(() => { const b = Object.fromEntries(d.map(w => [w.id, w]));
  const g = (w) => [w.x, w.y, w.w, w.h, w.z].join(",");
  return d.length === 3 && g(b.profits) === "440,220,426,426,0" && g(b.balance) === "0,0,316,206,1" && g(b.notes) === "0,220,316,206,2"; })()' \
  >/dev/null || fail "migrated coords wrong: $MIG"
ok "coords converted (x*110, y*110, w*110-14, h*110-14), z = rowid order"
echo "$MIG" | js '(() => { const b = Object.fromEntries(d.map(w => [w.id, w]));
  return JSON.stringify(b.profits.data.items.map(i => [i.id, i.date, i.label, i.amount])) === JSON.stringify([["aaaa1111","Nov 12","LP",-150],["bbbb2222","Nov 13","BTC 50x",3500]])
    && b.profits.config.unit === "$" && b.profits.createdAt === "2026-11-01T00:00:00.000Z" && b.profits.updatedAt === "2026-11-02T00:00:00.000Z"
    && b.balance.data.value === 12500 && b.balance.data.delta === -3.5 && b.notes.data.text === "# Heading\nline"; })()' \
  >/dev/null || fail "migrated rows lost data: $MIG"
ok "every row, item, config and timestamp intact"
grep -qF 'total: +3,350 $' <<<"$(adash get profits)" || fail "adash get profits on migrated DB"
ok "adash get profits on the migrated DB -> total: +3,350 \$"
stop_server
UV="$(node --disable-warning=ExperimentalWarning -e '
  const { DatabaseSync } = require("node:sqlite"); const db = new DatabaseSync(process.argv[1]);
  console.log(db.prepare("PRAGMA user_version").get().user_version); db.close();' "$TMP/v1/adash.db")"
[[ "$UV" == "2" ]] || fail "user_version after migration: $UV"
start_server ADASH_DB="$TMP/v1/adash.db"
curl -sf "$BASE/api/widgets/profits" | js '[d.x, d.y, d.w, d.h, d.z].join(",") === "440,220,426,426,0"' >/dev/null || fail "second start converted again"
ok "user_version 2; second start leaves coords alone (idempotent)"

stop_server
lsof -ti "tcp:$PORT" -sTCP:LISTEN >/dev/null 2>&1 && fail "port $PORT still listening"
ok "server stopped, port $PORT free"
