import { createHash, randomBytes } from 'node:crypto';
import type { CookieOptions } from 'express';
import jwt from 'jsonwebtoken';

// What we must remember while the browser is at Google, in a short-lived signed cookie.
export const OAUTH_COOKIE = 'oauth_state';
const TTL_SECONDS = 10 * 60;
const ALGORITHM = 'HS256';
// Signed with the same key as sessions, so mark it. Never add a `sub` here: session checks look for one.
const AUDIENCE = 'google-oauth-state';

export interface OAuthState {
  state: string;
  nonce: string;
  codeVerifier: string;
  /** Where to go after signing in: a path in our own app. */
  next?: string | undefined;
  /** Set when someone signed in is connecting Google to their account. */
  connectUserId?: string | undefined;
}

function secret(): string {
  const value = process.env.JWT_SECRET;
  if (!value) throw new Error('JWT_SECRET env var is required');
  return value;
}

export function createOAuthState(extra: Pick<OAuthState, 'next' | 'connectUserId'> = {}): {
  saved: OAuthState;
  codeChallenge: string;
} {
  const random = () => randomBytes(32).toString('base64url');
  const saved: OAuthState = { ...extra, state: random(), nonce: random(), codeVerifier: random() };
  return { saved, codeChallenge: createHash('sha256').update(saved.codeVerifier).digest('base64url') };
}

export function sealOAuthState(saved: OAuthState): string {
  return jwt.sign(saved, secret(), { algorithm: ALGORITHM, audience: AUDIENCE, expiresIn: TTL_SECONDS });
}

/** The saved state, or undefined when it's missing, expired, forged, or from another browser. */
export function openOAuthState(cookie: unknown, stateFromGoogle: unknown): OAuthState | undefined {
  if (typeof cookie !== 'string' || typeof stateFromGoogle !== 'string') return undefined;
  try {
    const saved = jwt.verify(cookie, secret(), { algorithms: [ALGORITHM], audience: AUDIENCE }) as OAuthState;
    return saved.state === stateFromGoogle ? saved : undefined;
  } catch {
    return undefined;
  }
}

/** No `domain`: other subdomains have no use for it. `lax`, because `strict` cookies aren't sent on the way back. */
export function oauthCookieOptions(): CookieOptions {
  return {
    httpOnly: true,
    secure: process.env.NODE_ENV === 'production',
    sameSite: 'lax',
    path: '/api/auth/google',
    maxAge: TTL_SECONDS * 1000,
  };
}

/** Only paths in our own app, so that a link can't send people to another site after they sign in. */
export function safeNext(next: unknown): string | undefined {
  if (typeof next !== 'string' || !next.startsWith('/')) return undefined;
  const base = 'http://app.invalid';
  try {
    // The parser sees what a browser sees: `//evil.com`, `/\evil.com` and tabs inside all leave the origin.
    const url = new URL(next, base);
    if (url.origin !== base) return undefined;
    const path = url.pathname + url.search + url.hash;
    return path.startsWith('//') ? undefined : path; // `/..//evil.com` becomes `//evil.com`
  } catch {
    return undefined;
  }
}
