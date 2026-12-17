#!/usr/bin/env bash
# Rasterise web/public/icons/icon.svg into the PWA / apple-touch-icon PNGs.
# Dev-time only (output PNGs are committed); needs rsvg-convert (brew install librsvg) or ImageMagick.
set -euo pipefail
cd "$(dirname "$0")/../web/public"
src=icons/icon.svg
render() { # size out
  if command -v rsvg-convert >/dev/null; then rsvg-convert -w "$1" -h "$1" "$src" -o "$2"
  else magick -background none -density 384 "$src" -resize "$1x$1" "$2"; fi
}
render 180 apple-touch-icon.png
render 192 icons/icon-192.png
render 512 icons/icon-512.png
# The art already sits inside the maskable safe zone on a full-bleed background.
cp icons/icon-512.png icons/maskable-512.png
render 32 icons/favicon-32.png
ls -l apple-touch-icon.png icons/*.png
