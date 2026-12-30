import { OAuth2Client } from 'google-auth-library';
import jwt from 'jsonwebtoken';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { buildAuthUrl, exchangeCode, isAuthoritative } from '../../src/lib/googleOAuth.js';
import { createOAuthState, openOAuthState, safeNext, sealOAuthState } from '../../src/lib/oauthState.js';

beforeEach(() => {
  vi.stubEnv('JWT_SECRET', 'test-secret-test-secret-test-secret');
  vi.stubEnv('GOOGLE_CLIENT_ID', 'client-id');
  vi.stubEnv('GOOGLE_CLIENT_SECRET', 'client-secret');
  vi.stubEnv('GOOGLE_REDIRECT_URI', 'http://localhost:5173/api/auth/google/callback');
  vi.spyOn(console, 'error').mockImplementation(() => {});
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe('isAuthoritative', () => {
  it.each([
    [{ email: 'a@gmail.com', email_verified: true }, true],
    [{ email: 'a@company.com', email_verified: true, hd: 'company.com' }, true],
    [{ email: 'a@outlook.com', email_verified: true }, false],
    [{ email: 'a@gmail.com', email_verified: false }, false],
    [{ email: 'a@gmail.com.evil.com', email_verified: true }, false],
    [{ email: 'a@notgmail.com', email_verified: true }, false],
    [{}, false],
  ])('%j is %s', (claims, expected) => {
    expect(isAuthoritative(claims)).toBe(expected);
  });
});

describe('safeNext', () => {
  it.each(['/', '/charges?add=1', '/a/b#c'])('keeps %s', (next) => {
    expect(safeNext(next)).toBe(next);
  });
  it.each(['//evil.com', '/\\evil.com', '/\t/evil.com', '/..//evil.com', '/.//evil.com', 'https://evil.com', 'evil', '', undefined, ['/a']])(
    'refuses %j',
    (next) => {
      expect(safeNext(next)).toBeUndefined();
    },
  );
});

describe('state cookie', () => {
  it('opens only with the state it was made with', () => {
    const { saved } = createOAuthState({ next: '/x' });
    const cookie = sealOAuthState(saved);
    expect(openOAuthState(cookie, saved.state)).toMatchObject(saved);
    expect(openOAuthState(cookie, 'other')).toBeUndefined();
    expect(openOAuthState(cookie, undefined)).toBeUndefined();
    expect(openOAuthState(undefined, saved.state)).toBeUndefined();
  });

  it('expires', () => {
    vi.useFakeTimers();
    const { saved } = createOAuthState();
    const cookie = sealOAuthState(saved);
    vi.advanceTimersByTime(11 * 60 * 1000);
    expect(openOAuthState(cookie, saved.state)).toBeUndefined();
  });

  it("can't be swapped with a session token", () => {
    const session = jwt.sign({ sub: 'user', state: 's' }, process.env.JWT_SECRET!, { algorithm: 'HS256' });
    expect(openOAuthState(session, 's')).toBeUndefined();
    const { saved } = createOAuthState({ connectUserId: 'user' });
    expect(jwt.decode(sealOAuthState(saved))).not.toHaveProperty('sub');
  });
});

describe('buildAuthUrl', () => {
  it('sends state, nonce and the challenge, never the verifier', () => {
    const { saved, codeChallenge } = createOAuthState();
    const url = new URL(buildAuthUrl({ state: saved.state, nonce: saved.nonce, codeChallenge }));
    expect(url.searchParams.get('state')).toBe(saved.state);
    expect(url.searchParams.get('nonce')).toBe(saved.nonce);
    expect(url.searchParams.get('code_challenge')).toBe(codeChallenge);
    expect(url.searchParams.get('code_challenge_method')).toBe('S256');
    expect(url.href).not.toContain(saved.codeVerifier);
  });
});

describe('exchangeCode', () => {
  const claims = { sub: '1', email: 'Jo@Gmail.com', email_verified: true, nonce: 'n', name: 'Jo' };
  const input = { code: 'c', codeVerifier: 'v', nonce: 'n' };

  function googleAnswers(payload: object): void {
    vi.spyOn(OAuth2Client.prototype, 'getToken').mockImplementation(async () => ({ tokens: { id_token: 't' }, res: null }));
    vi.spyOn(OAuth2Client.prototype, 'verifyIdToken').mockImplementation(async () => ({ getPayload: () => payload }) as never);
  }

  it('returns the identity with a lower-case email', async () => {
    googleAnswers(claims);
    expect(await exchangeCode(input)).toEqual({ sub: '1', email: 'jo@gmail.com', name: 'Jo', emailIsAuthoritative: true });
  });

  it.each([{ nonce: 'other' }, { nonce: undefined }, { email_verified: false }, { email: undefined }])(
    'refuses %j',
    async (change) => {
      googleAnswers({ ...claims, ...change });
      await expect(exchangeCode(input)).rejects.toMatchObject({ reason: 'failed' });
    },
  );
});
