#!/usr/bin/env bash
# Live smoke test for an MCP server over Streamable HTTP. Read-only: it sends initialize,
# tools/list and (optionally) one tools/call, and prints what came back.
#
#   smoke.sh <mcp-url> [--call <tool> '<json-args>'] [--expect-tools "a,b,c"]
#
#   smoke.sh http://localhost:8787/mcp
#   smoke.sh https://mcp.example.com/mcp --call get_article '{"slug":"getting-started"}'
#   smoke.sh https://mcp.example.com/mcp --expect-tools "search_example,list_articles,get_article"
#
# Exits non-zero if the server does not answer, a call returns a JSON-RPC error, the called tool
# reports isError, or an expected tool is missing. Needs bash, curl and python3.
set -euo pipefail
usage() { echo "usage: $0 <mcp-url> [--call <tool> '<json-args>'] [--expect-tools a,b,c]" >&2; exit 2; }
[ $# -ge 1 ] || usage
URL=$1; shift; CALL_TOOL=""; CALL_ARGS="{}"; EXPECT=""
while [ $# -gt 0 ]; do
  case $1 in
    --call) CALL_TOOL=$2; CALL_ARGS=${3:-'{}'}; shift 3 ;;
    --expect-tools) EXPECT=$2; shift 2 ;;
    *) usage ;;
  esac
done

PROTO="2025-06-18"
# Send one JSON-RPC request; print the JSON result whether the server answered with JSON or SSE.
rpc() {
  local body=$1 raw code
  raw=$(curl -sS -w '\n%{http_code}' -X POST "$URL" \
    -H 'Content-Type: application/json' \
    -H 'Accept: application/json, text/event-stream' \
    -H "MCP-Protocol-Version: $PROTO" \
    --data "$body") || { echo "✗ could not reach $URL" >&2; exit 1; }
  code=${raw##*$'\n'}; raw=${raw%$'\n'*}
  if [ "${code:0:1}" != 2 ]; then echo "✗ HTTP $code: ${raw:0:300}" >&2; exit 1; fi
  # SSE answers put the JSON on `data:` lines; plain JSON answers are the body itself.
  printf '%s' "$raw" | python3 -c '
import sys, json
text = sys.stdin.read()
lines = [l[5:].strip() for l in text.splitlines() if l.startswith("data:")]
msg = json.loads(lines[-1] if lines else text)
if "error" in msg:
    print("✗ JSON-RPC error: " + json.dumps(msg["error"]), file=sys.stderr); sys.exit(1)
print(json.dumps(msg["result"]))'
}

echo "→ initialize $URL"
init=$(rpc "{\"jsonrpc\":\"2.0\",\"id\":1,\"method\":\"initialize\",\"params\":{\"protocolVersion\":\"$PROTO\",\"capabilities\":{},\"clientInfo\":{\"name\":\"smoke\",\"version\":\"0\"}}}")
printf '%s' "$init" | python3 -c 'import sys,json; r=json.load(sys.stdin); s=r.get("serverInfo",{}); print("  server:", s.get("name"), s.get("version"), "| protocol:", r.get("protocolVersion"))'

echo "→ tools/list"
tools=$(rpc '{"jsonrpc":"2.0","id":2,"method":"tools/list","params":{}}')
printf '%s' "$tools" | EXPECT="$EXPECT" python3 -c '
import sys, json, os
tools = json.load(sys.stdin)["tools"]
names = [t["name"] for t in tools]
for t in tools:
    ro = (t.get("annotations") or {}).get("readOnlyHint")
    print("  • " + t["name"] + ("" if ro else "   (no readOnlyHint)"))
want = [n for n in os.environ.get("EXPECT", "").split(",") if n]
missing = [n for n in want if n not in names]
if missing:
    print("✗ missing tools: " + ", ".join(missing), file=sys.stderr); sys.exit(1)
print(f"  {len(names)} tool(s)")'

if [ -n "$CALL_TOOL" ]; then
  echo "→ tools/call $CALL_TOOL $CALL_ARGS"
  res=$(rpc "{\"jsonrpc\":\"2.0\",\"id\":3,\"method\":\"tools/call\",\"params\":{\"name\":\"$CALL_TOOL\",\"arguments\":$CALL_ARGS}}")
  printf '%s' "$res" | python3 -c '
import sys, json
r = json.load(sys.stdin)
first = next((c["text"] for c in r.get("content", []) if c.get("type") == "text"), "")
print("  " + first[:600].replace("\n", "\n  "))
if r.get("isError"):
    print("✗ tool returned isError", file=sys.stderr); sys.exit(1)'
fi
echo "✓ done"
