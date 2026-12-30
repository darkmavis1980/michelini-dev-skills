import { CodeChallengeMethod, OAuth2Client } from 'google-auth-library';

/** Reasons a sign-in stops. They end up in the URL of the login page, so they must not hold details. */
export type GoogleFailure =
  | 'cancelled' // the user pressed Cancel at Google
  | 'expired' // took too long, or the state doesn't match this browser
  | 'failed' // Google refused the code, or its answer didn't check out
  | 'no-account' // nobody was invited or registered with this address
  | 'connect-first' // the account exists, but Google can't prove who owns the address
  | 'use-password' // two-factor login is on
  | 'already-used'; // connecting: this Google account, or this user, is connected already

export class GoogleSignInError extends Error {
  constructor(readonly reason: GoogleFailure) {
    super(`Google sign-in stopped: ${reason}`);
  }
}

export interface GoogleIdentity {
  sub: string;
  email: string;
  name: string | undefined;
  /** Google hosts this mailbox, so whoever signed in owns the address today. See `isAuthoritative`. */
  emailIsAuthoritative: boolean;
}

function requireEnv(name: string): string {
  const value = process.env[name];
  if (!value) throw new Error(`${name} env var is required for Google sign-in`);
  return value;
}

function createClient(): OAuth2Client {
  return new OAuth2Client({
    clientId: requireEnv('GOOGLE_CLIENT_ID'),
    clientSecret: requireEnv('GOOGLE_CLIENT_SECRET'),
    redirectUri: requireEnv('GOOGLE_REDIRECT_URI'),
  });
}

export function buildAuthUrl(input: { state: string; nonce: string; codeChallenge: string }): string {
  return createClient().generateAuthUrl({
    access_type: 'online', // no refresh token: we only need to know who this is
    scope: ['openid', 'email', 'profile'],
    state: input.state,
    nonce: input.nonce,
    code_challenge: input.codeChallenge,
    code_challenge_method: CodeChallengeMethod.S256,
    prompt: 'select_account', // on a shared computer, don't silently pick whoever is signed in to Google
  });
}

/**
 * `email_verified` alone isn't enough: for an address at another provider, Google checked it once, when the
 * Google account was made, and the mailbox may have a new owner since.
 * https://developers.google.com/identity/gsi/web/guides/verify-google-id-token
 */
export function isAuthoritative(claims: {
  email?: string | undefined;
  email_verified?: boolean | undefined;
  hd?: string | undefined;
}): boolean {
  if (claims.email_verified !== true || !claims.email) return false;
  return claims.email.toLowerCase().endsWith('@gmail.com') || Boolean(claims.hd);
}

/** Swaps the code for an ID token and checks it. The library checks signature, audience, issuer and expiry. */
export async function exchangeCode(input: {
  code: string;
  codeVerifier: string;
  nonce: string;
}): Promise<GoogleIdentity> {
  const client = createClient(); // outside the try: a missing env var is our mistake, not a failed sign-in
  let claims;
  try {
    const { tokens } = await client.getToken({ code: input.code, codeVerifier: input.codeVerifier });
    if (!tokens.id_token) throw new Error('no id_token in the answer');
    const ticket = await client.verifyIdToken({
      idToken: tokens.id_token,
      audience: requireEnv('GOOGLE_CLIENT_ID'),
    });
    claims = ticket.getPayload();
  } catch (err) {
    // Only the message: the full error object holds the request, with the client secret and the code.
    console.error('Google sign-in: code exchange failed:', err instanceof Error ? err.message : 'unknown error');
    throw new GoogleSignInError('failed');
  }

  // The library doesn't check the nonce.
  if (!claims || claims.nonce !== input.nonce) throw new GoogleSignInError('failed');
  if (!claims.sub || !claims.email || claims.email_verified !== true) throw new GoogleSignInError('failed');

  return {
    sub: claims.sub,
    email: claims.email.trim().toLowerCase(),
    name: claims.name,
    emailIsAuthoritative: isAuthoritative(claims),
  };
}
