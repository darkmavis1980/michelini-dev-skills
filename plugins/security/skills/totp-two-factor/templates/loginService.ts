import type { User } from '../database/types.js';
import { AppError } from '../errors.js';
import { clearAttempts, startAttempt } from '../lib/attempts.js';
import { verifyPassword } from '../lib/password.js';
import { verifySecondFactor } from './twoFactorService.js';
import { getUserByEmail } from './userService.js';

const WRONG_LOGIN = 'Invalid email or password';

/**
 * One endpoint, no half-signed-in state: when a code is needed, the client sends the email and password again
 * together with the code. The route turns the user into a session, or answers `{ twoFactorRequired: true }`.
 */
export const login = async (input: {
  email: string;
  password: string;
  code?: string | undefined;
}): Promise<{ twoFactorRequired: true } | { user: User }> => {
  const user = await getUserByEmail(input.email);
  if (!user) throw new AppError(WRONG_LOGIN, 401);

  await startAttempt(user.id);
  if (!(await verifyPassword(input.password, user.password_hash))) throw new AppError(WRONG_LOGIN, 401);

  if (user.totp_enabled_at) {
    // Not a success yet, so the attempt stays counted. Otherwise anyone with the password could reset the limit.
    if (!input.code) return { twoFactorRequired: true };
    if (!(await verifySecondFactor(user, input.code))) throw new AppError('Wrong or already used code', 401);
  }

  await clearAttempts(user.id);
  return { user };
};
