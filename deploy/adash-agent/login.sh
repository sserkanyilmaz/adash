#!/bin/sh
# One-time logins for the agent's own Claude Code and Codex accounts (its HOME, not yours).
# Run on the agent machine:  sudo sh /opt/adash-agent/deploy/login.sh claude|codex|status
# Runs the CLI as the adash-agent user in the same sandbox as the service.
set -eu
STATE=/var/lib/adash-agent
NPM=/home/ubuntu/.npm-global
run() {
  systemd-run --quiet --pty --wait --collect \
    -p User=adash-agent -p Group=adash-agent \
    -p ProtectHome=tmpfs -p BindReadOnlyPaths=$NPM \
    -p Environment=HOME=$STATE/home -p Environment=PATH=$NPM/bin:/usr/local/bin:/usr/bin:/bin \
    -p WorkingDirectory=$STATE/work "$@"
}
case "${1:-}" in
  claude) run $NPM/bin/claude auth login ;;
  codex) run $NPM/bin/codex login --device-auth ;;
  status)
    run $NPM/bin/claude auth status || true
    run $NPM/bin/codex login status || true
    ;;
  *) echo "usage: $0 claude|codex|status" >&2; exit 2 ;;
esac
