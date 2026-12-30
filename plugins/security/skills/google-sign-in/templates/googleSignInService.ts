import { db } from '../database/connection.js';
import type { User } from '../database/types.js';
import { AppError } from '../errors.js';
import { GoogleSignInError, type GoogleIdentity } from '../lib/googleOAuth.js';
import { verifyPassword } from '../lib/password.js';

/** Invite-only apps keep this false: Google proves who someone is, not that they may come in. */
const ALLOW_SIGN_UP = false;

const findBySub = (sub: string): Promise<User | undefined> =>
  db.selectFrom('users').selectAll().where('google_sub', '=', sub).executeTakeFirst();

/** Google replaces the password, not the second factor. Delete this check if the app has no 2FA. */
function refuseTwoFactor(user: User): void {
  if (user.totp_enabled_at) throw new GoogleSignInError('use-password');
}

/**
 * Finds the user for a Google identity: by `sub` first, and by email only to make the first connection.
 * Throws GoogleSignInError when this person may not come in.
 */
export async function signInWithGoogle(identity: GoogleIdentity): Promise<User> {
  const user = (await findBySub(identity.sub)) ?? (await connectByEmail(identity)) ?? (await signUp(identity));
  refuseTwoFactor(user);
  return db
    .updateTable('users')
    .set({ last_login_at: new Date() })
    .where('id', '=', user.id)
    .returningAll()
    .executeTakeFirstOrThrow();
}

async function connectByEmail(identity: GoogleIdentity): Promise<User | undefined> {
  const user = await db.selectFrom('users').selectAll().where('email', '=', identity.email).executeTakeFirst();
  if (!user) return undefined;
  // Connected to another Google account: the address changed hands. Never replace the connection.
  if (user.google_sub !== null) throw new GoogleSignInError('connect-first');
  // If people can register without confirming their address, also refuse accounts that never confirmed it:
  // someone else may have made this one, and still knows its password.
  if (!identity.emailIsAuthoritative) throw new GoogleSignInError('connect-first');
  refuseTwoFactor(user);

  // Invites, for apps that store them on the user row. Google proved the address, so no token is needed.
  const invited = user.status === 'invited';
  if (invited && (!user.invite_expires_at || user.invite_expires_at.getTime() < Date.now())) {
    throw new GoogleSignInError('no-account');
  }

  const connected = await db
    .updateTable('users')
    .set({
      google_sub: identity.sub,
      ...(invited ? { status: 'active' as const, invite_token_hash: null, invite_expires_at: null } : {}),
    })
    .where('id', '=', user.id)
    // Repeated here, because another request may have changed the row since we read it.
    .where('google_sub', 'is', null)
    .where('status', '=', user.status)
    .returningAll()
    .executeTakeFirst();
  if (connected) return connected;

  // Two callbacks at once, for example a double click: fine if the other one made the same connection.
  const winner = await findBySub(identity.sub);
  if (!winner) throw new GoogleSignInError('failed');
  return winner;
}

async function signUp(identity: GoogleIdentity): Promise<User> {
  if (!ALLOW_SIGN_UP) throw new GoogleSignInError('no-account');
  const created = await db
    .insertInto('users')
    .values({ email: identity.email, password_hash: null, google_sub: identity.sub, status: 'active' })
    .onConflict((oc) => oc.doNothing())
    .returningAll()
    .executeTakeFirst();
  const user = created ?? (await findBySub(identity.sub));
  if (!user) throw new GoogleSignInError('failed');
  return user;
}

async function getUser(userId: string): Promise<User> {
  const user = await db.selectFrom('users').selectAll().where('id', '=', userId).executeTakeFirst();
  if (!user) throw new AppError('Unauthorized', 401);
  return user;
}

/** 400 and not 401 for a wrong password: 401 means "no session", and clients sign out on it. */
async function requirePassword(user: User, password: string): Promise<void> {
  // If the app limits login attempts per account, count this one too, before the check.
  if (!user.password_hash || !(await verifyPassword(password, user.password_hash))) {
    throw new AppError('Wrong password', 400);
  }
}

export async function getGoogleStatus(userId: string): Promise<{ connected: boolean; hasPassword: boolean }> {
  const user = await getUser(userId);
  return { connected: user.google_sub !== null, hasPassword: user.password_hash !== null };
}

/** Before going to Google. The password is needed so that a stolen session can't add its own way in. */
export async function checkMayConnect(userId: string, password: string): Promise<void> {
  const user = await getUser(userId);
  if (user.google_sub !== null) throw new AppError('Google is already connected', 409);
  if (user.totp_enabled_at) throw new AppError('Google sign-in is not available with two-factor login on', 409);
  await requirePassword(user, password);
}

/** After coming back. The addresses may differ: the user proved both accounts. */
export async function connectGoogle(userId: string, identity: GoogleIdentity): Promise<void> {
  const owner = await findBySub(identity.sub);
  if (owner?.id === userId) return;
  if (owner) throw new GoogleSignInError('already-used');
  const { numUpdatedRows } = await db
    .updateTable('users')
    .set({ google_sub: identity.sub })
    .where('id', '=', userId)
    .where('google_sub', 'is', null)
    .executeTakeFirstOrThrow();
  if (numUpdatedRows === 0n) throw new GoogleSignInError('already-used');
}

/** Needs the password, which also proves that there is another way in. */
export async function disconnectGoogle(userId: string, password: string): Promise<void> {
  const user = await getUser(userId);
  if (!user.password_hash) throw new AppError('Set a password first, or you could not sign in again', 409);
  await requirePassword(user, password);
  await db.updateTable('users').set({ google_sub: null }).where('id', '=', userId).execute();
}
