---
name: api-mcp-worker
description: Exposes an app's public HTTP API to AI assistants as a read-only MCP server running as a stateless Cloudflare Worker (createMcpHandler + MCP SDK v2, no Durable Object), with per-IP rate limiting at the edge, friendly non-throwing tool errors, a dev/production wrangler setup, unit tests and a live smoke-test script. Also covers migrating an existing McpAgent Worker to the stateless handler, and putting an authenticated write MCP server inside Express. Use when the user wants to "add an MCP server", "expose the API as MCP tools", "let Claude/ChatGPT query the site", create apps/mcp-server, fix or deploy an MCP Worker, or move off the deprecated McpAgent.
---

# Public API as an MCP Worker

Goal: an assistant can search and read the site's public content through MCP tools, without the MCP traffic ever touching the origin server's process or database directly.

The shape (from two production projects):

```
MCP client ──► Cloudflare Worker (/mcp) ──► public HTTP API ──► services ──► DB
               per-IP rate limit            same endpoints the website uses
```

- **Read-only and unauthenticated.** It exposes only what the public API already serves.
- **API only, never the database.** Each tool wraps one existing public endpoint, so visibility rules (published, not expired, not private) stay in the services that own them.
- **Stateless.** `createMcpHandler` from `agents/mcp/server` builds a fresh `McpServer` per request. There's no Durable Object and no session. `McpAgent` is **deprecated**: don't use it for new servers ([REFERENCE.md](REFERENCE.md#migrating-from-mcpagent) covers migrating).

For an **authenticated write** surface (an admin creating content from Claude Code or an in-app assistant), use a different shape: an Express route that uses API keys. See [REFERENCE.md](REFERENCE.md#write-mcp-inside-express).

## Workflow

- [ ] 1. Design the tool contract
- [ ] 2. Scaffold `apps/mcp-server`
- [ ] 3. Write the tools
- [ ] 4. Make any small API changes, and ship them first
- [ ] 5. Test: unit, then live smoke test
- [ ] 6. Deploy dev, then production
- [ ] 7. Document it

**1. Design the tool contract.** List the public endpoints. Map them to tools in this order:
- one `search_<site>` tool as the entry point, if the API has search. Its description says which `get_*` tool reads each result type;
- `list_*` tools that return an index with slugs or ids;
- `get_*` tools that take one slug or id;
- calculation tools for read-only `POST` endpoints (a price or cost calculator, for example).

Name tools in `snake_case` with a verb first. Write each description for a model that has never seen the site: say what it returns and where to get valid inputs ("Get slugs from list_articles"). Tool names, inputs and the URL become a **public contract**: renaming one breaks clients. Leave out any endpoint that returns personal data. If one must be wrapped, strip those fields with `omit()` before returning.

**2. Scaffold.** Copy [templates/](templates/) to `apps/mcp-server/` (it's a workspace member under `apps/*`, no React or DB dependencies). Rename `example` / `Example` everywhere: package name, Worker names in `wrangler.jsonc`, `SERVER_NAME`, `API_NAME`, the `search_example` tool. Look up current versions with context7 and pin the exact latest patch, then:

```bash
npm install                                        # from the repo root
npm --workspace apps/mcp-server run cf-typegen     # writes worker-configuration.d.ts (Env)
cp apps/mcp-server/dev.vars.example apps/mcp-server/.dev.vars   # gitignore .dev.vars
```

Set `API_BASE_URL` in both the top-level `vars` (dev) and `env.production.vars`. Pick a `namespace_id` for the rate limiter that no other Worker on the account uses.

**3. Write the tools** in `src/index.ts`, following the template's patterns:
- `respond(path, render)` turns one API call into a result. `apiGet` never throws: network errors, non-2xx responses and bad JSON become a `fail()` text with `isError: true`, so the assistant reads a message instead of a crashed tool.
- `getBySlug({...})` registers a detail tool in a few lines.
- A good result is **two text blocks**: a short human summary, then the raw JSON.
- `inputSchema` is a `z.object({...})` with `.min/.max/.describe` on every field. Pass every path segment through `seg()` (URL-encodes it, so `../admin` can't change the path) and every query value through `encodeURIComponent`/`URLSearchParams`.
- Set `annotations: { readOnlyHint: true, openWorldHint: false }` on every tool.
- Keep formatting helpers in `src/format.ts` and HTTP in `src/api.ts`: both are pure, so they unit-test in plain Node.

**4. API changes.** Often one small additive change makes the tools work better, for example adding `slug` to search results so a hit can be followed with `get_*`. Make it in the API, and **deploy the API before the Worker relies on it**. Write that ordering in the plan and the Worker README.

**5. Test.**

```bash
npm --workspace apps/mcp-server run typecheck
npm --workspace apps/mcp-server test                 # api.ts error mapping + format.ts
npm --workspace apps/mcp-server run dev              # wrangler dev on :8787
bash "${CLAUDE_SKILL_DIR}/scripts/smoke.sh" http://localhost:8787/mcp \
  --expect-tools "search_x,list_x,get_x" --call get_x '{"slug":"a-real-slug"}'
```

[scripts/smoke.sh](scripts/smoke.sh) sends `initialize`, `tools/list` and one `tools/call` over Streamable HTTP. It's read-only. It fails on HTTP errors, JSON-RPC errors, a missing tool or `isError`. For interactive checks, run `npm run inspect` (MCP Inspector).

**6. Deploy.** `npm run deploy` (dev Worker) → smoke test the dev URL → `npm run deploy:prod` → smoke test production. Attach custom domains (`mcp-dev.` / `mcp.`) in `routes` or the dashboard. Deploying is outward-facing: confirm with the user first.

**7. Document.** Write a README in `apps/mcp-server` (endpoint, tools, dev, deploy, traps), add a line to the root `CLAUDE.md` repo layout, and record an ADR saying why it's a separate Worker rather than an Express route (isolation from the live box, edge rate limiting, visibility reuse). If the site publishes `llms.txt` or a help page, list the MCP URL there.

## Traps

- **Named environments inherit no bindings.** `env.production` needs its own `vars`, `ratelimits` and any other binding. If one is missing, production either fails or runs without that binding (the rate limiter fails open and nothing warns you).
- **The rate limiter `namespace_id` isn't a dashboard resource.** It's any integer that's unique within the account. Use top-level `ratelimits`, not the old `unsafe.bindings` form.
- **`createMcpHandler` doesn't serve the legacy SSE transport** (`/sse`). Clients configured with an `/sse` URL must switch to `/mcp`.
- **The MCP SDK has two generations.** `@modelcontextprotocol/server` (v2) goes with `createMcpHandler`. `@modelcontextprotocol/sdk` (v1) goes only with the deprecated `McpAgent` or a Node server. Don't mix imports from both in one server.
- **Rerun `cf-typegen`** after every `wrangler.jsonc` change, or `Env` drifts from the config.
- **Dev hits production by default.** Top-level `API_BASE_URL` points at the live public API. Use `.dev.vars` to point at `localhost:3001`.
