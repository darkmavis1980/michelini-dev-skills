/**
 * Access to the app's public HTTP API. `apiGet` / `apiPost` never throw: network failures,
 * non-2xx responses and invalid JSON all become `{ ok: false, text }`, so each tool returns a
 * readable message instead of crashing. Kept out of index.ts so the error mapping is
 * unit-testable by stubbing global `fetch` (test/api.spec.ts).
 */

/** Shown in error messages, e.g. "Could not reach the Example API". */
export const API_NAME = 'Example';

export type ApiResult = { ok: true; data: unknown } | { ok: false; text: string };

/** GET `${env.API_BASE_URL}/api${path}`. */
export function apiGet(env: Env, path: string): Promise<ApiResult> {
  return call(env, path, { headers: { Accept: 'application/json' } });
}

/** POST a JSON body to `${env.API_BASE_URL}/api${path}` (for read-only calculations, not writes). */
export function apiPost(env: Env, path: string, body: unknown): Promise<ApiResult> {
  return call(env, path, {
    method: 'POST',
    headers: { Accept: 'application/json', 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
}

async function call(env: Env, path: string, init: RequestInit): Promise<ApiResult> {
  let res: Response;
  try {
    res = await fetch(`${env.API_BASE_URL}/api${path}`, init);
  } catch (err) {
    return {
      ok: false,
      text: `Could not reach the ${API_NAME} API: ${err instanceof Error ? err.message : 'network error'}`,
    };
  }
  if (res.status === 404) return { ok: false, text: 'Not found. Check the id or slug and try again.' };
  if (!res.ok) return { ok: false, text: `${API_NAME} API error ${res.status}: ${await errorText(res)}` };
  try {
    return { ok: true, data: await res.json() };
  } catch {
    return { ok: false, text: `The ${API_NAME} API returned a response that was not valid JSON.` };
  }
}

/** Prefer the API's own `{ error }` message (AppError convention); fall back to the raw body, truncated. */
async function errorText(res: Response): Promise<string> {
  const raw = (await res.text()).slice(0, 300);
  try {
    const parsed = JSON.parse(raw) as { error?: unknown };
    if (typeof parsed.error === 'string') return parsed.error;
  } catch {
    // not JSON: use the raw text
  }
  return raw;
}
