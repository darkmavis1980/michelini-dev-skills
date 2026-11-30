# api-mcp-worker reference

## Contents

- [Migrating from McpAgent](#migrating-from-mcpagent)
- [Write MCP inside Express](#write-mcp-inside-express)
- [Choosing Worker or Express](#choosing-worker-or-express)
- [Options worth knowing](#options-worth-knowing)

## Migrating from McpAgent

`McpAgent` (from `agents/mcp`) is deprecated and feature-frozen. It runs on MCP SDK v1, which `agents` no longer installs for you. Existing Workers keep working, but they need a Durable Object per session and keep the env-inheritance trap for the `MCP_OBJECT` binding (Cloudflare error 1101 in production when it's missing). A read-only API wrapper has no session state, so the stateless handler is a straight replacement.

1. **Dependencies.** Add `@modelcontextprotocol/server` (v2) and bump `agents`. Remove `@modelcontextprotocol/sdk` once nothing imports it.
2. **Server code.** Move the body of `init()` into `createServer(env: Env): McpServer`:
   - `import { McpServer } from '@modelcontextprotocol/server'`;
   - `this.server` → a local `server`, `this.env` → the `env` argument;
   - `inputSchema: { a: z.string() }` → `inputSchema: z.object({ a: z.string() })`.
3. **Entry point.** Replace `X.serve('/mcp')` / `X.serveSSE('/sse')` with `createMcpHandler(() => createServer(env), { route: '/mcp' })(request, env, ctx)`. Keep the rate-limit check before it.
4. **Wrangler.** Remove the `durable_objects` binding. **Keep the old migration and add a deletion migration** in every environment that had the class. If you only remove the binding, the deploy fails because the class still exists:
   ```jsonc
   "migrations": [
     { "tag": "v1", "new_sqlite_classes": ["ExampleMCP"] },
     { "tag": "v2", "deleted_classes": ["ExampleMCP"] }
   ]
   ```
   This deletes the session storage, which is fine because none of it is needed.
5. **SSE clients.** The new handler only serves `/mcp`. Check the docs, `llms.txt` and any published client config for `/sse` URLs and update them. If outside users depend on `/sse`, announce the change before deploying.
6. **Regenerate types** (`cf-typegen`), run the unit tests, deploy dev, run `scripts/smoke.sh`, then deploy production and run the smoke test again.

## Write MCP inside Express

Use this when the tools **write** (create or edit content) on behalf of a known admin, from an MCP client holding an API key and/or an in-app assistant. Every call must reach the services anyway, so a Worker would only add a network hop and a key-minting problem. Pattern (proven in production):

- **Route:** `POST /api/mcp`, Streamable HTTP in **stateless** mode: a new server and transport per request, `sessionIdGenerator: undefined`. Other methods get `405` with a JSON-RPC error. Pass `req.body` to `handleRequest`, because `express.json()` has already read the stream. On `res.on('close')`, close both the transport and the server.
- **Auth:** API keys only (`Authorization: Bearer <prefix>_…`), checked by middleware before every request. **Never accept the session cookie** on this route: no cookie means no CSRF. Store keys as sha256 digests, show them once, make them revocable and optionally expiring. Nothing under `/api/admin` should accept a key.
- **One tool registry for both consumers.** `createAdminMcpServer(actor)` registers tools from `src/mcp/tools/*.ts`. An in-app assistant connects to the same server over the SDK's in-memory transport, so it needs no key and no HTTP round trip.
- **Tools call services directly.** There's no DB access in `src/mcp/`. Validation, slugs, embeddings and so on stay in the services.
- **Safety defaults:** no delete tools (unpublish instead; deletion stays a person's action), creates default to **draft**, and server `instructions` say "never invent facts".
- **Audit in the tool layer.** Route-level audit middleware sees one HTTP request for many tool calls, so each mutating tool records its own audit entry, with the actor name suffixed `via API key "<name>"` or `via Assistant`.
- **A test pins the exact tool-name list**, so adding or removing a tool is a deliberate change.

Before writing it, check with context7 which MCP SDK generation and Node transport are current, because the SDK v2 Node packaging differs from v1.

## Choosing Worker or Express

| | Public read-only | Authenticated write |
| --- | --- | --- |
| Traffic | anonymous, can arrive in bursts | known admins, low volume |
| Where | Cloudflare Worker | Express route on the origin |
| Reaches data via | public HTTP API | services, in-process |
| Auth | none | API key per admin |
| Abuse control | edge per-IP rate limit | key revocation + app rate limiter |
| Deploy | `wrangler deploy` (own target) | ships with the API |

## Options worth knowing

`createMcpHandler(factory, options)`:

- `route`: exact path (default `/mcp`).
- `allowedHostnames`: Host header policy for custom domains (for example `['mcp.example.com']`).
- `corsOptions` / `allowedOriginHostnames`: only needed if a browser page calls the MCP server directly. Normal MCP clients aren't browsers.
- `legacy`: `"stateless"` (default) also serves 2025-era Streamable HTTP clients. `"reject"` serves only the stateless protocol.
- `authContext`: pass per-request props when the Worker does its own auth (not used for the public read-only server).

Sources: Cloudflare Agents docs, "Creating MCP servers" and "MCP transports" (github.com/cloudflare/agents, `docs/agents/mcp-servers.md`, `mcp-transports.md`).
