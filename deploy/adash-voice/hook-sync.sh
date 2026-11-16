#!/bin/sh
# adash-voice-hook-sync: botun kutuda yazdığı webhook adresini host'a kopyalar (timer, dakikada bir).
# Adres gizlidir: yalnız root:home 0640 dosyada durur, loglanmaz.
set -eu
SRC=/home/bot/.adash-voice-hook
DST=/etc/adash-voice.hook
TMP=$(mktemp)
trap 'rm -f "$TMP"' EXIT
lxc exec bot -- sh -c "test -s $SRC && head -n 1 $SRC" >"$TMP" 2>/dev/null || exit 0
grep -Eq '^http://127\.0\.0\.1:8800/hooks/wh_[A-Za-z0-9_-]+/whsec_[A-Za-z0-9_-]+$' "$TMP" || { echo "hook file has unexpected format"; exit 0; }
cmp -s "$TMP" "$DST" 2>/dev/null && exit 0
install -m 640 -o root -g home "$TMP" "$DST"
echo "hook address updated"
