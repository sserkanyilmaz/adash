#!/usr/bin/env bash
# Checks that the tree is fit to publish: no owner hostnames, LAN addresses, personal names,
# home paths, secret-looking strings or Turkish letters (the project is English-only). Scans every
# tracked file plus untracked files that are not git-ignored (what a commit of the current tree
# would publish). Binary files are skipped.
# Exit 0 = clean, 1 = hits (listed as file:line:text).
#
#   bash scripts/check-public.sh
set -euo pipefail
cd "$(dirname "$0")/.."

# git grep's -E has no \b on every platform, so word boundaries are spelled out.
B='(^|[^[:alnum:]_])'
E='([^[:alnum:]_]|$)'
PATTERNS=(
  'dash\.home'
  "\\.home$E"                                  # *.home LAN names
  'tail[0-9a-f]{6}'                            # tailnet names (tailXXXXXX.ts.net)
  '\.ts\.net'
  # Concrete LAN / tailnet host addresses. CIDR ranges (192.168.0.0/16 in firewall.sh) are not
  # hosts, so an address followed by "/" is not matched; no allow-list needed for them.
  '192\.168\.[0-9]+\.[0-9]+([^/0-9]|$)'
  '100\.(6[4-9]|[7-9][0-9]|1[01][0-9]|12[0-7])\.[0-9]+\.[0-9]+([^/0-9]|$)'
  'serkan'
  'mainserkan'
  'bot'
  "${B}server$E"
  'komodo'
  'hyperqwen'
  '/Users/'
  '/home/home'
  'whsec_'
  'BEGIN .*PRIVATE KEY'
  '0x[a-f0-9]{64}'
)

ARGS=()
for p in "${PATTERNS[@]}"; do ARGS+=(-e "$p"); done

# Excluded paths:
# - pnpm-lock.yaml: generated; package integrity hashes are not secrets.
# - this script: it has to spell out the patterns it looks for.
hits=$(git grep --untracked -I -n -i -E "${ARGS[@]}" -- . ':!pnpm-lock.yaml' ':!scripts/check-public.sh' || true)

# Allow-list (file + exact text), each needed on purpose:
# - LICENSE copyright line and package.json "repository": the project's public GitHub handle.
hits=$(printf '%s\n' "$hits" | grep -v -E \
  -e '^LICENSE:[0-9]+:Copyright \(c\) 2026 sserkanyilmaz$' \
  -e '^package\.json:[0-9]+:  "repository": "github:sserkanyilmaz/adash",$' \
  | sed '/^$/d' || true)

# English-only tree: Turkish-specific letters in any text file are leftovers of the old Turkish UI.
TR_ARGS=()
for ch in ğ Ğ ş Ş ı İ ç Ç ö Ö ü Ü; do TR_ARGS+=(-e "$ch"); done
tr_hits=$(git grep --untracked -I -n -F "${TR_ARGS[@]}" -- . ':!pnpm-lock.yaml' ':!scripts/check-public.sh' || true)
# Allow-list (file + exact line text, line number ignored), each needed on purpose:
# - server/validate.ts: slugify's transliteration table (Turkish letters -> ASCII ids).
# - server/app.test.ts: the test that proves that transliteration.
TR_ALLOWED=(
  "server/validate.ts:  ç: 'c', Ç: 'c', ğ: 'g', Ğ: 'g', ı: 'i', I: 'i', İ: 'i', ö: 'o', Ö: 'o', ş: 's', Ş: 's', ü: 'u', Ü: 'u',"
  "server/validate.ts:    .replace(/[çÇğĞıIİöÖşŞüÜ]/g, (ch) => TR_MAP[ch] ?? ch)"
  "server/app.test.ts:    expect(slugify('Günlük Kârlar')).toBe('gunluk-karlar');"
  "server/app.test.ts:    expect(slugify('İşçi Ödemeleri — ĞÜŞ')).toBe('isci-odemeleri-gus');"
)
tr_hits=$(printf '%s\n' "$tr_hits" | sed '/^$/d' | while IFS= read -r line; do
  key="${line%%:*}:${line#*:*:}"
  ok=0
  for a in "${TR_ALLOWED[@]}"; do [ "$key" = "$a" ] && ok=1 && break; done
  [ "$ok" = 1 ] || printf '%s\n' "$line"
done)
[ -n "$tr_hits" ] && hits=$(printf '%s\n%s\n' "$hits" | sed '/^$/d'; printf '%s\n' "$tr_hits" | sed 's/^/turkish: /')

if [ -n "$hits" ]; then
  echo "check-public: $(printf '%s\n' "$hits" | wc -l | tr -d ' ') hit(s):" >&2
  printf '%s\n' "$hits" >&2
  exit 1
fi
echo "check-public: clean ($(git ls-files -co --exclude-standard | wc -l | tr -d ' ') files scanned)"
