#!/usr/bin/env bash
# Tests an nginx config for HTTP request smuggling, in Docker only: the config runs in front of real
# Node HTTP servers, and probe.mjs sends ambiguous requests. Nothing leaves this machine.
#   test-smuggling.sh site.conf --host example.com --path / [--path /api/health]...
#                     [--nginx 1.28.3-alpine] [--node 24-alpine]
#                     [--snippet <file> <path under /etc/nginx>]...
# Exit: 0 nothing smuggled · 1 smuggled, or a path didn't work · 2 usage · 3 the control failed
set -uo pipefail
usage() { sed -n '2,8p' "$0" >&2; exit 2; }
[ $# -ge 1 ] && [ -f "$1" ] || usage
abs() { echo "$(cd "$(dirname "$1")" && pwd)/$(basename "$1")"; }
here=$(cd "$(dirname "$0")" && pwd)
site=$(abs "$1"); shift
host=localhost; nginx=alpine; node=24-alpine; paths=""; mounts=(-v "$site:/etc/nginx/conf.d/default.conf:ro")
while [ $# -gt 0 ]; do
  case $1 in
    --host) [ $# -ge 2 ] || usage; host=$2; shift 2 ;;
    --path) [ $# -ge 2 ] || usage; paths="$paths${paths:+,}\"$2\""; shift 2 ;;
    --nginx) [ $# -ge 2 ] || usage; nginx=$2; shift 2 ;;
    --node) [ $# -ge 2 ] || usage; node=$2; shift 2 ;;
    --snippet) [ $# -ge 3 ] && [ -f "$2" ] || usage; mounts+=(-v "$(abs "$2"):/etc/nginx/$3:ro"); shift 3 ;;
    *) usage ;;
  esac
done
[ -n "$paths" ] || paths='"/"'

# Backends named in upstream blocks or proxy_pass: hostnames resolve to the container itself.
backends=$(grep -vE '^ *#' "$site" | grep -oE '(server +|proxy_pass +https?://)[a-zA-Z0-9_.-]+:[0-9]+' | sed -E 's#^(server +|proxy_pass +https?://)##' | sort -u)
hosts=()
for b in $backends; do
  h=${b%:*}; echo "$h" | grep -qE '^[0-9.]+$|^localhost$' || hosts+=(--add-host "$h:127.0.0.1")
done
ports=$(echo "$backends" | sed 's/.*://' | sort -u | grep -vx 80 | tr '\n' ' ')

cid=""; trap '[ -n "$cid" ] && docker rm -f "$cid" >/dev/null 2>&1' EXIT
cid=$(docker run -d ${hosts[@]+"${hosts[@]}"} "${mounts[@]}" "nginx:$nginx") || exit 2
sleep 1
[ "$(docker inspect -f '{{.State.Running}}' "$cid")" = true ] || { docker logs "$cid" 2>&1 | tail -5 >&2; exit 2; }
echo "# $(docker exec "$cid" nginx -v 2>&1) in front of node:$node"
docker run --rm --network "container:$cid" -v "$here/probe.mjs:/probe.mjs:ro" \
  -e PORTS="$ports" -e HOST_HEADER="$host" -e PATHS="[$paths]" "node:$node" node /probe.mjs
