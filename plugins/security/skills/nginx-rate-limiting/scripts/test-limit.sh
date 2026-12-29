#!/usr/bin/env bash
# Tests limit_req rules in Docker: runs the site config with stand-in backends that answer 200, then
# sends a burst to each path from inside the container.
#   test-limit.sh site.conf --host example.com --limited /page [--free /static/a.js]...
#                 [--snippet <file> <path under /etc/nginx>]... [--requests 400]
# Exit 1 if a --limited path is never blocked (429/503), or a --free path is blocked at all.
set -uo pipefail
usage() { sed -n '2,6p' "$0" >&2; exit 2; }
[ $# -ge 1 ] && [ -f "$1" ] || usage
abs() { echo "$(cd "$(dirname "$1")" && pwd)/$(basename "$1")"; }
site=$(abs "$1"); shift
host=localhost; n=400; paths=(); mounts=(-v "$site:/etc/nginx/conf.d/default.conf:ro")
while [ $# -gt 0 ]; do
  case $1 in
    --host) [ $# -ge 2 ] || usage; host=$2; shift 2 ;;
    --requests) [ $# -ge 2 ] || usage; n=$2; shift 2 ;;
    --limited|--free) [ $# -ge 2 ] || usage; paths+=("${1#--} $2"); shift 2 ;;
    --snippet) [ $# -ge 3 ] && [ -f "$2" ] || usage; mounts+=(-v "$(abs "$2"):/etc/nginx/$3:ro"); shift 3 ;;
    *) usage ;;
  esac
done
[ ${#paths[@]} -gt 0 ] || usage

tmp=$(mktemp -d); cid=""
trap '[ -n "$cid" ] && docker rm -f "$cid" >/dev/null 2>&1; rm -rf "$tmp"' EXIT

# Backends named in upstream blocks or proxy_pass: hostnames resolve to the container, ports get a stub.
backends=$(grep -vE '^ *#' "$site" | grep -oE '(server +|proxy_pass +https?://)[a-zA-Z0-9_.-]+:[0-9]+' | sed -E 's#^(server +|proxy_pass +https?://)##' | sort -u)
hosts=(); listen=""
for b in $backends; do
  h=${b%:*}; echo "$h" | grep -qE '^[0-9.]+$|^localhost$' || hosts+=(--add-host "$h:127.0.0.1")
done
for p in $(echo "$backends" | sed 's/.*://' | sort -u); do
  [ "$p" = 80 ] || listen="$listen listen $p;"
done
if [ -n "$listen" ]; then
  echo "server {$listen location / { return 200 ok; } }" > "$tmp/stub.conf"
  mounts+=(-v "$tmp/stub.conf:/etc/nginx/conf.d/zz-stub.conf:ro")
fi

cid=$(docker run -d ${hosts[@]+"${hosts[@]}"} "${mounts[@]}" nginx:alpine) || exit 1
for _ in 1 2 3 4 5 6 7 8 9 10; do
  docker exec "$cid" curl -s -o /dev/null http://127.0.0.1/ 2>/dev/null && up=1 && break
  sleep 0.5
done
[ -n "${up:-}" ] || { echo "nginx did not start:" >&2; docker logs "$cid" 2>&1 | tail -5 >&2; exit 1; }

fail=0; first=1
for entry in "${paths[@]}"; do
  kind=${entry%% *}; path=${entry#* }
  # Let the burst allowance from the previous limited path refill.
  if [ "$kind" = limited ]; then [ $first = 1 ] || sleep 11; first=0; fi
  codes=$(docker exec "$cid" curl -s --path-as-is --parallel --parallel-max 50 -o /dev/null -w '%{http_code}\n' \
    -H "Host: $host" "http://127.0.0.1$path?n=[1-$n]" | sort | uniq -c | awk '{printf "%s×%s ", $2, $1}')
  blocked=$(echo "$codes" | grep -cE '(429|503)×')
  verdict=ok
  { [ "$kind" = limited ] && [ "$blocked" = 0 ]; } && verdict="FAIL: never blocked"
  { [ "$kind" = free ] && [ "$blocked" != 0 ]; } && verdict="FAIL: blocked"
  echo "$codes" | grep -q '200×' || verdict="FAIL: no 200 at all (wrong --host, or a redirect-only block?)"
  [ "$verdict" = ok ] || fail=1
  printf '%-8s %-36s %-24s %s\n' "$kind" "$path" "$codes" "$verdict"
done
exit $fail
