/**
 * Pure formatting helpers shared by the tools. No Worker or MCP imports, so they are
 * unit-testable in plain Node (test/format.spec.ts). A good result is two text blocks:
 * a short human summary, then the raw JSON.
 */

export type TextBlock = { type: 'text'; text: string };
export type ToolResult = { content: TextBlock[]; isError?: boolean };

/** A list/detail row as it arrives from the API: only the fields we format, all optional. */
export interface Row {
  title?: string;
  name?: string;
  slug?: string;
  summary?: string | null;
  category?: string | null;
}

/** A good result: a human summary followed by the raw JSON payload. */
export function ok(summary: string, data: unknown): ToolResult {
  return {
    content: [
      { type: 'text', text: summary },
      { type: 'text', text: JSON.stringify(data, null, 2) },
    ],
  };
}

/** A friendly, non-throwing error, flagged `isError` so clients can tell it apart from a result. */
export function fail(text: string): ToolResult {
  return { content: [{ type: 'text', text }], isError: true };
}

/** URL-encode a user-supplied path segment (slug or id). Never interpolate raw input into a path. */
export function seg(value: string): string {
  return encodeURIComponent(value.trim());
}

/** Display label for a row. */
export function label(r: Row): string {
  return r.title ?? r.name ?? '(untitled)';
}

/** One list row: `• Title [Category] — slug`. */
export function bullet(r: Row): string {
  return `• ${label(r)}${r.category ? ` [${r.category}]` : ''}${r.slug ? ` — ${r.slug}` : ''}`;
}

/** A counted, bulleted index, or the `empty` line when there is nothing to show. */
export function bulletList(rows: Row[], noun: string, empty: string): string {
  return rows.length === 0 ? empty : `${rows.length} ${noun}:\n${rows.map(bullet).join('\n')}`;
}

/** Read one named field off an API envelope, e.g. `{ article: {...} }` → the article. */
export function field<T>(data: unknown, key: string): T | undefined {
  if (data === null || typeof data !== 'object') return undefined;
  return (data as Record<string, unknown>)[key] as T | undefined;
}

/** Remove fields that must never reach an MCP client (personal data, internal ids). */
export function omit<T extends object, K extends keyof T>(obj: T, keys: readonly K[]): Omit<T, K> {
  const copy = { ...obj };
  for (const k of keys) delete copy[k];
  return copy;
}
