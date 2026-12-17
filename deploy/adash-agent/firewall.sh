#!/bin/sh
# Egress filter for the adash-agent user: no LAN / tailnet / link-local address except the adash
# server's one port. Internet stays open (model APIs). Run as root: firewall.sh up|down. Idempotent.
# ADASH_HOST / ADASH_PORT = the adash server (ADASH_URL must point straight at it, not at a proxy).
set -eu
USER_NAME="${AGENT_USER:-adash-agent}"
ADASH_HOST="${ADASH_HOST:?set ADASH_HOST to the adash server IP}"
ADASH_PORT="${ADASH_PORT:-4321}"
CHAIN=ADASH_AGENT_OUT

down() {
  for ipt in iptables ip6tables; do
    while $ipt -D OUTPUT -m owner --uid-owner "$USER_NAME" -j $CHAIN 2>/dev/null; do :; done
    $ipt -F $CHAIN 2>/dev/null || true
    $ipt -X $CHAIN 2>/dev/null || true
  done
}

up() {
  down
  iptables -N $CHAIN
  iptables -A $CHAIN -o lo -j ACCEPT
  iptables -A $CHAIN -d "$ADASH_HOST" -p tcp --dport "$ADASH_PORT" -j ACCEPT
  for net in 10.0.0.0/8 172.16.0.0/12 192.168.0.0/16 100.64.0.0/10 169.254.0.0/16; do
    iptables -A $CHAIN -d "$net" -j REJECT
  done
  iptables -I OUTPUT 1 -m owner --uid-owner "$USER_NAME" -j $CHAIN
  ip6tables -N $CHAIN
  ip6tables -A $CHAIN -o lo -j ACCEPT
  for net in fc00::/7 fe80::/10 fd7a:115c:a1e0::/48; do
    ip6tables -A $CHAIN -d "$net" -j REJECT
  done
  ip6tables -I OUTPUT 1 -m owner --uid-owner "$USER_NAME" -j $CHAIN
}

case "${1:-}" in
  up) up ;;
  down) down ;;
  *) echo "usage: $0 up|down" >&2; exit 2 ;;
esac
