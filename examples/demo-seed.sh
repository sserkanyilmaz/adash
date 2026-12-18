#!/usr/bin/env bash
# Fills a "Demo" board with one of every widget type plus live JS cards, one widget at a time
# (DELAY seconds apart) so you can watch or record the board filling up.
#
#   ADASH_URL=http://localhost:4321 [ADASH_TOKEN=...] bash examples/demo-seed.sh
#   DELAY=0 bash examples/demo-seed.sh       # no pauses
#   BOARD=showcase bash examples/demo-seed.sh
#
# The board BOARD (default "demo") is deleted first, with every widget on it.
set -euo pipefail
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
EX="$ROOT/examples"
BOARD="${BOARD:-demo}"
DELAY="${DELAY:-0.7}"
a() { node "$ROOT/cli/adash.mjs" "$@" >/dev/null; }
step() { a "$@" --board "$BOARD"; sleep "$DELAY"; }
pause() { sleep "$DELAY"; }

# Fresh board.
node "$ROOT/cli/adash.mjs" board rm "$BOARD" --force >/dev/null 2>&1 || true
a board new "Demo" --id "$BOARD"
pause

# Row 1: plans, money, numbers, the cube.
step frame "This week" --color blue --x 0 --y 0 --w 720 --h 520 --id week
step new todo "To do" --id todo --x 32 --y 64 --w 320 --h 424
for t in "Renew passport" "Book train to Florence" "Water the plants" "Finish blog post draft" "Return library books"; do
  a todo todo "$t"; pause
done
ids=$(node "$ROOT/cli/adash.mjs" get todo --json | node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>console.log(JSON.parse(s).data.items.slice(2,4).map(i=>i.id).join(" ")))')
for id in $ids; do a done todo "$id"; pause; done
step sticky "Dentist on Thursday, 3 pm" --color yellow --id dentist --x 384 --y 64 --w 300 --h 200
step sticky "Call mom this weekend" --color pink --id callmom --x 384 --y 288 --w 300 --h 200

step new stat "Savings" --id savings --unit '$' --x 760 --y 0 --w 300 --h 200
a set savings 12480 --delta 4.2 --label "this month"; pause
step new log "Side income" --id income --x 760 --y 224 --w 300 --h 296
a add income "Logo design" 450 --date "2 December"; pause
a add income "Domain renewal" -18 --date "5 December"; pause
a add income "Sold old camera" 220 --date "9 December"; pause
a add income "Freelance fix" 300 --date "14 December"; pause

step new chart "Blog visitors" --kind bar --id visitors --x 1100 --y 0 --w 520 --h 300
for p in Mon:120 Tue:180 Wed:150 Thu:240 Fri:310 Sat:200 Sun:170; do a add visitors "${p%%:*}" "${p##*:}"; done
pause
step new custom "Clock" --id clock --js "$EX/cards/analog-clock.js" --x 1100 --y 324 --w 250 --h 196
step link https://github.com/anthropics/claude-code --title "Claude Code" --id cclink --x 1374 --y 324 --w 246 --h 196
step new custom "Rubik's cube" --id rubik --js "$EX/cards/rubik.js" --x 1660 --y 0 --w 520 --h 520

# Row 2: media, lists, live data.
step img "$EX/assets/coast.jpg" --caption "Last summer by the sea" --id photo --x 0 --y 560 --w 520 --h 352
step embed https://open.spotify.com/playlist/37i9dQZF1DWWQRwui0ExPn --title "Focus music" --id music --x 544 --y 560 --w 400 --h 352
step new table "Reading list" --columns Book,Author,Status --id reading --x 968 --y 560 --w 652 --h 220
a add reading --cell Book="The Pragmatic Programmer" --cell Author="Hunt & Thomas" --cell Status=Reading; pause
a add reading --cell Book="Thinking, Fast and Slow" --cell Author="Kahneman" --cell Status=Done; pause
a add reading --cell Book="Project Hail Mary" --cell Author="Andy Weir" --cell Status=Next; pause
step new note "Ideas" --id ideas --x 968 --y 804 --w 652 --h 108
a note ideas "Weekend hike route · try the new ramen place · an app that tracks plant watering"; pause
step new custom "Rome" --id weather --js "$EX/cards/weather.js" --x 1660 --y 560 --w 250 --h 352
step new custom "Bitcoin" --id btc --js "$EX/cards/btc.js" --x 1934 --y 560 --w 246 --h 352

# Row 3: a trip, video, a line chart, habits.
step frame "Trip to Japan" --color green --x 0 --y 960 --w 700 --h 360 --id japan
step sticky "Activate the JR rail pass at Narita" --color green --id railpass --x 32 --y 1024 --w 300 --h 264
step new note "Route" --id route --x 360 --y 1024 --w 308 --h 264
printf -- '- **Tokyo** 4 nights\n- **Kyoto** 3 nights\n- **Osaka** 2 nights\n\nFlight: 14 April, 09:40\n' | node "$ROOT/cli/adash.mjs" note route - >/dev/null; pause
step embed "https://www.youtube.com/watch?v=jNQXAC9IVRw" --title "The first YouTube video" --id lofi --x 744 --y 960 --w 520 --h 360
step new chart "Running (km)" --kind line --id running --x 1308 --y 960 --w 400 --h 360
for p in W1:12 W2:15 W3:11 W4:18 W5:21 W6:19 W7:24; do a add running "${p%%:*}" "${p##*:}"; done
pause
step new custom "Habits" --id habits --js "$EX/cards/habits.js" --x 1752 --y 960 --w 428 --h 360
a api PATCH /api/widgets/habits '{"data":{"state":{"done":{"Run0":true,"Run2":true,"Run4":true,"Read0":true,"Read1":true,"Read2":true,"Read3":true,"No sugar1":true,"No sugar2":true}}}}'; pause

# Row 4: simulations written as live JS cards.
step new custom "Game of Life" --id life --js "$EX/cards/life.js" --x 0 --y 1360 --w 520 --h 360
step new custom "Flocking" --id boids --js "$EX/cards/boids.js" --x 544 --y 1360 --w 560 --h 360
step new custom "Sorting" --id sorting --js "$EX/cards/sorting.js" --x 1128 --y 1360 --w 520 --h 360
step new custom "Snake" --id snake --js "$EX/cards/snake.js" --x 1672 --y 1360 --w 508 --h 360

# A web page on the side.
step web https://en.wikipedia.org/wiki/Infinite_canvas --title "Wikipedia" --id wiki --x 2220 --y 0 --w 420 --h 1720

echo "done: board \"$BOARD\" ($(node "$ROOT/cli/adash.mjs" ls --board "$BOARD" --json | node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>console.log(JSON.parse(s).length))') widgets)"
