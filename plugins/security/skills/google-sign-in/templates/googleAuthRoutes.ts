import { Router, type Request, type Response } from 'express';
import { z } from 'zod';
import { buildAuthUrl, exchangeCode, GoogleSignInError, type GoogleFailure } from '../lib/googleOAuth.js';
import {
  createOAuthState,
  OAUTH_COOKIE,
  oauthCookieOptions,
  openOAuthState,
  safeNext,
  sealOAuthState,
  type OAuthState,
} from '../lib/oauthState.js';
import { COOKIE_NAME, cookieOptions, signToken } from '../lib/session.js';
import { findSessionUser, requireUser, type AuthedRequest } from '../middleware/auth.js';
import { csrfProtection } from '../middleware/csrf.js';
import {
  checkMayConnect,
  connectGoogle,
  disconnectGoogle,
  getGoogleStatus,
  signInWithGoogle,
} from '../services/googleSignInService.js';

// Mount before a broader /api/auth router: app.use('/api/auth/google', googleAuthRouter).
// Express 5: errors thrown in async handlers reach the error handler by themselves.
const router = Router();
router.use(csrfProtection); // lets GET through; `state` protects the callback

const SETTINGS_PATH = '/settings';
const passwordSchema = z.object({ password: z.string().min(1).max(200) });

function redirectToApp(res: Response, path: string): void {
  const base = process.env.APP_BASE_URL;
  if (!base) throw new Error('APP_BASE_URL env var is required for Google sign-in');
  res.redirect(base.replace(/\/$/, '') + path);
}

/** Remembers the state in this browser and returns Google's address. */
function begin(res: Response, extra: Pick<OAuthState, 'next' | 'connectUserId'>): string {
  const { saved, codeChallenge } = createOAuthState(extra);
  const url = buildAuthUrl({ state: saved.state, nonce: saved.nonce, codeChallenge });
  res.cookie(OAUTH_COOKIE, sealOAuthState(saved), oauthCookieOptions());
  return url;
}

// A normal link goes here, not a fetch: the browser itself has to travel to Google.
router.get('/start', (req: Request, res: Response) => {
  res.redirect(begin(res, { next: safeNext(req.query.next) }));
});

// Google sends the browser here, so every outcome is a redirect. Nobody would see a JSON error.
router.get('/callback', async (req: Request, res: Response) => {
  const cookie: unknown = req.cookies?.[OAUTH_COOKIE];
  const { maxAge: _maxAge, ...clearOptions } = oauthCookieOptions();
  res.clearCookie(OAUTH_COOKIE, clearOptions); // one try per state, also when it fails

  const saved = openOAuthState(cookie, req.query.state);
  const fail = (reason: GoogleFailure | 'server') =>
    redirectToApp(res, `${saved?.connectUserId ? SETTINGS_PATH : '/login'}?google=${reason}`);

  try {
    if (!saved) return fail('expired');
    if (req.query.error === 'access_denied') return fail('cancelled');
    if (typeof req.query.code !== 'string') return fail('failed');

    const identity = await exchangeCode({
      code: req.query.code,
      codeVerifier: saved.codeVerifier,
      nonce: saved.nonce,
    });

    if (saved.connectUserId) {
      // They may have signed out, or changed account, while at Google.
      const current = await findSessionUser(req);
      if (current?.id !== saved.connectUserId) return fail('expired');
      await connectGoogle(current.id, identity);
      return redirectToApp(res, `${SETTINGS_PATH}?google=connected`);
    }

    const user = await signInWithGoogle(identity);
    res.cookie(COOKIE_NAME, signToken(user.id, user.token_version), cookieOptions());
    return redirectToApp(res, saved.next ?? '/');
  } catch (err) {
    if (err instanceof GoogleSignInError) return fail(err.reason);
    console.error('Google sign-in failed', err);
    return fail('server');
  }
});

router.get('/', requireUser, async (req: Request, res: Response) => {
  res.json(await getGoogleStatus((req as AuthedRequest).user.id));
});

// Answers with the address, and the client goes there with window.location.assign(url).
router.post('/connect', requireUser, async (req: Request, res: Response) => {
  const { id } = (req as AuthedRequest).user;
  const { password } = passwordSchema.parse(req.body);
  await checkMayConnect(id, password);
  res.json({ url: begin(res, { connectUserId: id }) });
});

router.post('/disconnect', requireUser, async (req: Request, res: Response) => {
  const { password } = passwordSchema.parse(req.body);
  await disconnectGoogle((req as AuthedRequest).user.id, password);
  res.sendStatus(204);
});

export default router;
