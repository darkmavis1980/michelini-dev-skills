---
name: request-smuggling
description: Checks a site behind nginx or a CDN for HTTP request smuggling (HTTP desync, CL.TE, TE.CL, TE.TE, CL.0, h2c upgrade smuggling). Reviews the versions and settings that matter, then sends ambiguous requests through a local Docker copy of the nginx config to a real Node backend, never to the live site. Use when the user asks about "request smuggling", "HTTP desync", "h2c smuggling", or wants to know whether a proxy and its backend can disagree about where a request ends.
---

# HTTP request smuggling

A proxy and the app behind it must agree on where each request ends. If they disagree, an attacker hides a second request inside the first. The hidden one can skip the proxy's rules, or be joined to the next visitor's request.

It needs three things. Removing any one helps:
1. a front server that forwards an ambiguous request;
2. a backend that reads it differently;
3. for harm to **other visitors**, a backend connection that is shared between them.

## Ground rule

**Never send smuggling probes to a live or shared server**, even the user's own: if it is vulnerable, the leftover bytes can hit a real visitor. Test a local copy. On the live site, only read versions and headers.

## Workflow

- [ ] 1. Map the chain
- [ ] 2. Check versions and settings
- [ ] 3. Test the pair locally
- [ ] 4. Report

**1. Map the chain** for every host: CDN → nginx → app, and app → app (a Next.js rewrite to an API is a proxy too). Each hop is a pair that must agree.

**2. Check versions and settings.**

| Look at | Safe | Fix |
| --- | --- | --- |
| nginx version (live `Server` header, `nginx -v`) | 1.21.1 or later: rejects `Content-Length` together with `Transfer-Encoding`, and spaces in header names | Update; distributions may patch older ones |
| Node HTTP parser | Strict (the default) | Remove `insecureHTTPParser: true` and `--insecure-http-parser` |
| Hand-written HTTP parsing or raw `net` proxies | None | Use a maintained server or proxy |
| `Upgrade $http_upgrade` with `Connection "upgrade"` in nginx | Only on a path that serves WebSockets | Remove it elsewhere. On WebSocket paths, forward only `websocket` (below) |
| Shared backend connections (`keepalive` in `upstream`) | Fine when both parsers are strict | Newer nginx turns it on by default, so don't rely on it being off |
| Path to the app | Only through the proxy | Listen on `127.0.0.1`, firewall the port |
| Security rules that exist **only** in the proxy | None | Check sign-in in the app too, so a hidden request gains nothing |

Forward only WebSocket upgrades, so a client can't switch the connection to `h2c` and talk past the proxy:

```nginx
# http context
map $http_upgrade $ws_upgrade    { default ""; ~*^websocket$ websocket; }
map $http_upgrade $ws_connection { default ""; ~*^websocket$ upgrade; }
# in the WebSocket location only
proxy_set_header Upgrade $ws_upgrade;
proxy_set_header Connection $ws_connection;
```

h2c smuggling also needs a backend that accepts h2c. Node's `http` server, so Express and `next start`, doesn't. The rule is still worth fixing, because the backend can change.

**3. Test the pair locally.** Use the live nginx version and the live Node major version:

```bash
bash "${CLAUDE_SKILL_DIR}/scripts/test-smuggling.sh" nginx.conf --host example.com \
  --path / --path /api/health --nginx 1.28.3-alpine --node 24-alpine \
  [--snippet local/headers.conf snippets/headers.conf]
```

- For each path it sends ambiguous requests and compares what the backend handled with what the client got answers for. A request that only the backend saw was smuggled.
- It first runs a control: a proxy that is broken on purpose. If the control isn't caught, the result means nothing, and the script fails.
- It tests the port-80 server block, with Node's `http` server as the backend. Another backend (Python, Go, PHP) needs its own test.

**4. Report** the result per hop, and what wasn't tested. A CDN can't be run locally: say that its handling is the provider's job. The test covers known tricks, so it lowers the risk but doesn't prove that there is none. Keeping nginx and Node up to date is the main defence.
