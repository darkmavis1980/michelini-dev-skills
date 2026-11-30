import { McpServer } from '@modelcontextprotocol/server';
import { createMcpHandler } from 'agents/mcp/server';
import { z } from 'zod';
import { apiGet } from './api';
import { ok, fail, seg, label, bulletList, field, type ToolResult, type Row } from './format';

/**
 * Read-only MCP server for the app's PUBLIC API, run as a stateless Cloudflare Worker.
 * Every tool is a thin wrapper over one existing public endpoint on `API_BASE_URL`: no
 * database, no auth, no writes. Visibility rules (published, not expired, public) stay in the
 * API's services, so the Worker inherits them.
 *
 * Stateless: `createMcpHandler` builds a fresh server per request. No Durable Object, no
 * sessions. Tool names and inputs are a public contract: renaming one breaks clients.
 */

const SERVER_NAME = 'Example';
const SERVER_VERSION = '0.1.0';

export function createServer(env: Env): McpServer {
  const server = new McpServer({ name: SERVER_NAME, version: SERVER_VERSION });

  /** Run one API call; on success hand the body to `render`, otherwise return a friendly error. */
  const respond = async (path: string, render: (data: unknown) => ToolResult): Promise<ToolResult> => {
    const r = await apiGet(env, path);
    return r.ok ? render(r.data) : fail(r.text);
  };

  /** Register a "get one item by slug" tool. Most detail tools share this shape. */
  const getBySlug = <T extends Row>(cfg: {
    name: string;
    title: string;
    description: string;
    path: string; // 'articles' → GET /api/articles/:slug
    key: string; // response envelope field, e.g. 'article'
    noun: string; // for the not-found message and the input hint
    example?: string;
    format: (row: T) => string;
  }): void => {
    const hint = `The ${cfg.noun} slug${cfg.example ? `, e.g. "${cfg.example}"` : ''}`;
    server.registerTool(
      cfg.name,
      {
        title: cfg.title,
        description: cfg.description,
        inputSchema: z.object({ slug: z.string().min(1).max(200).describe(hint) }),
        annotations: { readOnlyHint: true, openWorldHint: false },
      },
      async ({ slug }) =>
        respond(`/${cfg.path}/${seg(slug)}`, (data) => {
          const row = field<T>(data, cfg.key);
          return row ? ok(cfg.format(row), data) : fail(`No ${cfg.noun} found for slug "${slug}".`);
        }),
    );
  };

  // -- search: the entry point. Its description says which get_* tool reads each result type.
  server.registerTool(
    'search_example',
    {
      title: 'Search Example content',
      description:
        'Search everything the Example site publishes. Returns matches with a title, type, slug ' +
        'and snippet. To read a full result, call the matching get_* tool with the slug ' +
        '(type "article" → get_article).',
      inputSchema: z.object({ query: z.string().min(2).max(200).describe('What to search for, in natural language') }),
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    async ({ query }) =>
      respond(`/search?q=${encodeURIComponent(query)}`, (data) => {
        const results = field<(Row & { type?: string; snippet?: string })[]>(data, 'results') ?? [];
        if (results.length === 0) return fail(`Nothing closely matches "${query}". Try different wording.`);
        const lines = results.map((h) => `• [${h.type ?? '?'}] ${label(h)} (slug: ${h.slug ?? '?'})\n  ${h.snippet ?? ''}`);
        return ok(`${results.length} result(s) for "${query}":\n${lines.join('\n')}`, results);
      }),
  );

  // -- list: an index, so a client can find slugs without searching.
  server.registerTool(
    'list_articles',
    {
      title: 'List articles',
      description: 'List all published articles with title, slug and category. Read one with get_article.',
      inputSchema: z.object({}),
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    async () =>
      respond('/articles', (data) =>
        ok(bulletList(field<Row[]>(data, 'articles') ?? [], 'article(s)', 'No articles published yet.'), data),
      ),
  );

  // -- get: one detail tool per content type.
  getBySlug<Row & { body?: string }>({
    name: 'get_article',
    title: 'Get an article',
    description: 'Fetch the full Markdown body of a published article by its slug. Get slugs from search_example or list_articles.',
    path: 'articles',
    key: 'article',
    noun: 'article',
    example: 'getting-started',
    format: (a) => `${label(a)}${a.category ? ` [${a.category}]` : ''}\n\n${a.body ?? a.summary ?? ''}`,
  });

  return server;
}

export default {
  async fetch(request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
    // Per-IP limit at the edge, so abusive clients never reach the origin. Fail open if the
    // binding is missing (e.g. a named environment that forgot to repeat `ratelimits`).
    const ip = request.headers.get('cf-connecting-ip') ?? 'unknown';
    try {
      const { success } = await env.MCP_RATE_LIMITER.limit({ key: ip });
      if (!success) return new Response('Rate limit exceeded. Try again in a moment.', { status: 429 });
    } catch {
      // rate limiter not configured: fail open
    }

    if (new URL(request.url).pathname !== '/mcp') return new Response('Not found', { status: 404 });
    return createMcpHandler(() => createServer(env), { route: '/mcp' })(request, env, ctx);
  },
} satisfies ExportedHandler<Env>;
