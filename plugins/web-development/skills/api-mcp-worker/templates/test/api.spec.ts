import { describe, it, expect, vi, afterEach } from 'vitest';
import { apiGet, apiPost, API_NAME } from '../src/api';

const env = { API_BASE_URL: 'https://api.test' } as unknown as Env;

function stubFetch(impl: (url: string, init?: RequestInit) => Promise<Response> | Response) {
  const spy = vi.fn(impl);
  vi.stubGlobal('fetch', spy);
  return spy;
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('apiGet', () => {
  it('requests `${API_BASE_URL}/api${path}` asking for JSON', async () => {
    const spy = stubFetch(() => new Response('{}', { status: 200 }));
    await apiGet(env, '/articles');
    expect(spy).toHaveBeenCalledWith('https://api.test/api/articles', { headers: { Accept: 'application/json' } });
  });

  it('returns the parsed JSON on 200', async () => {
    stubFetch(() => new Response(JSON.stringify({ articles: [1, 2] }), { status: 200 }));
    expect(await apiGet(env, '/articles')).toEqual({ ok: true, data: { articles: [1, 2] } });
  });

  it('maps 404 to a friendly not-found message', async () => {
    stubFetch(() => new Response('nope', { status: 404 }));
    const r = await apiGet(env, '/articles/missing');
    expect(r.ok).toBe(false);
  });

  it('uses the API `{ error }` message when there is one', async () => {
    stubFetch(() => new Response(JSON.stringify({ error: 'Invalid tariff' }), { status: 400 }));
    expect(await apiGet(env, '/x')).toEqual({ ok: false, text: `${API_NAME} API error 400: Invalid tariff` });
  });

  it('truncates a non-JSON error body to 300 characters', async () => {
    stubFetch(() => new Response('x'.repeat(500), { status: 500 }));
    const r = await apiGet(env, '/search');
    if (r.ok) throw new Error('expected failure');
    expect(r.text).toBe(`${API_NAME} API error 500: ${'x'.repeat(300)}`);
  });

  it('maps an invalid-JSON 200 body to a friendly parse error', async () => {
    stubFetch(() => new Response('not json', { status: 200 }));
    expect((await apiGet(env, '/articles')).ok).toBe(false);
  });

  it('maps a network failure to a message with the error text', async () => {
    stubFetch(() => Promise.reject(new Error('connection refused')));
    const r = await apiGet(env, '/articles');
    if (r.ok) throw new Error('expected failure');
    expect(r.text).toContain('connection refused');
  });
});

describe('apiPost', () => {
  it('sends a JSON body', async () => {
    const spy = stubFetch(() => new Response('{"total":1}', { status: 200 }));
    await apiPost(env, '/calc', { kwh: 10 });
    const [, init] = spy.mock.calls[0]!;
    expect(init?.method).toBe('POST');
    expect(init?.body).toBe('{"kwh":10}');
  });
});
