import { createHash } from 'node:crypto';
import { sql } from 'kysely';
import { db } from '../database/connection.js';
import type { User } from '../database/types.js';
import { AppError } from '../errors.js';
import { clearAttempts, startAttempt } from '../lib/attempts.js';
import { decryptSecret, encryptSecret, isEncryptionConfigured } from '../lib/secret-box.js';
import { verifyPassword } from '../lib/password.js';
import { findTotpStep, randomBase32 } from '../lib/totp.js';

const ISSUER = 'My App'; // shown in the authenticator app
const RECOVERY_CODE_COUNT = 10;
const ALREADY_ON = 'Two-factor authentication is already on';
const START_AGAIN = 'Start the setup again';
const WRONG_CODE = 'Wrong or already used code';

// The codes are 80 random bits, so a fast hash is enough: they can't be guessed the way passwords can.
const hashRecoveryCode = (code: string): string => createHash('sha256').update(code).digest('hex');

const createRecoveryCodes = () => {
  const codes = Array.from({ length: RECOVERY_CODE_COUNT }, () => randomBase32(16));
  return { codes: codes.map((code) => code.match(/.{4}/g)!.join('-')), hashes: codes.map(hashRecoveryCode) };
};

/** Gives an error the user can act on when the secret can't be read, usually because ENCRYPTION_KEY changed. */
const readSecret = (cipher: string, unreadableMessage: string): string => {
  try {
    return decryptSecret(cipher);
  } catch (error) {
    console.error('Cannot read a two-factor secret. Did ENCRYPTION_KEY change?', error);
    throw new AppError(unreadableMessage, 400);
  }
};

/** Accepts each code once: the update only matches when the code is newer than the last one used. */
const consumeTotpCode = async (userId: string, secret: string, code: string): Promise<boolean> => {
  const step = findTotpStep(secret, code);
  if (step === undefined) return false;
  const { numUpdatedRows } = await db
    .updateTable('users')
    .set({ totp_last_step: step })
    .where('id', '=', userId)
    .where((eb) => eb.or([eb('totp_last_step', 'is', null), eb('totp_last_step', '<', step)]))
    .executeTakeFirstOrThrow();
  return numUpdatedRows > 0n;
};

/** Removes the code in the same statement that checks it, so two requests can't both use it. */
const consumeRecoveryCode = async (userId: string, code: string): Promise<boolean> => {
  const hash = hashRecoveryCode(code);
  const { numUpdatedRows } = await db
    .updateTable('users')
    .set({ recovery_code_hashes: sql<string[]>`array_remove(recovery_code_hashes, ${hash}::text)` })
    .where('id', '=', userId)
    .where(sql<boolean>`${hash}::text = any(recovery_code_hashes)`)
    .executeTakeFirstOrThrow();
  return numUpdatedRows > 0n;
};

/** Checks a code from the authenticator app, or a recovery code. Either works only once. Doesn't count attempts. */
export const verifySecondFactor = async (user: User, input: string): Promise<boolean> => {
  if (!user.totp_enabled_at || !user.totp_secret) return false;
  const code = input.replace(/[\s-]/g, '').toUpperCase();
  if (!/^\d{6}$/.test(code)) return consumeRecoveryCode(user.id, code);
  const secret = readSecret(user.totp_secret, "This code can't be checked right now. Use a recovery code.");
  return consumeTotpCode(user.id, secret, code);
};

/**
 * Runs a password or code check for someone already signed in, under the attempt limit. A wrong answer is 400,
 * not 401: most clients sign the user out on 401.
 */
const requireProof = async (userId: string, check: () => Promise<boolean>, message: string): Promise<void> => {
  await startAttempt(userId);
  if (!(await check())) throw new AppError(message, 400);
  await clearAttempts(userId);
};

export const getTwoFactorStatus = (user: User) => ({
  enabled: user.totp_enabled_at !== null,
  recoveryCodesLeft: user.recovery_code_hashes.length,
});

/** Stores a new secret without turning 2FA on yet: the user first proves that their app works. */
export const startTwoFactorSetup = async (user: User, password: string): Promise<{ secret: string; uri: string }> => {
  if (!isEncryptionConfigured()) {
    throw new AppError('Two-factor authentication is not available: ENCRYPTION_KEY is not set', 400);
  }
  // Before the password check: a right password clears the attempts, which would also reset the limit on codes.
  if (user.totp_enabled_at) throw new AppError(ALREADY_ON, 409);
  await requireProof(user.id, () => verifyPassword(password, user.password_hash), 'Wrong password');

  const secret = randomBase32(32);
  const { numUpdatedRows } = await db
    .updateTable('users')
    .set({ totp_secret: encryptSecret(secret), totp_last_step: null })
    .where('id', '=', user.id)
    .where('totp_enabled_at', 'is', null)
    .executeTakeFirstOrThrow();
  if (numUpdatedRows === 0n) throw new AppError(ALREADY_ON, 409);

  const issuer = encodeURIComponent(ISSUER);
  const label = `${issuer}:${encodeURIComponent(user.email)}`;
  return { secret, uri: `otpauth://totp/${label}?secret=${secret}&issuer=${issuer}` };
};

/** Turns 2FA on and signs out every session. The caller needs a new token for the returned version. */
export const enableTwoFactor = async (
  user: User,
  code: string,
): Promise<{ recoveryCodes: string[]; tokenVersion: number }> => {
  if (user.totp_enabled_at) throw new AppError(ALREADY_ON, 409);
  const cipher = user.totp_secret;
  if (!cipher) throw new AppError(START_AGAIN, 400);
  const secret = readSecret(cipher, START_AGAIN);
  await requireProof(user.id, () => consumeTotpCode(user.id, secret, code.replace(/\s/g, '')), WRONG_CODE);

  const { codes, hashes } = createRecoveryCodes();
  const updated = await db
    .updateTable('users')
    .set((eb) => ({
      totp_enabled_at: new Date(),
      recovery_code_hashes: hashes,
      token_version: eb('token_version', '+', 1),
    }))
    .where('id', '=', user.id)
    .where('totp_enabled_at', 'is', null)
    // Setup may have been started again in another tab, with a different secret.
    .where('totp_secret', '=', cipher)
    .returning('token_version')
    .executeTakeFirst();
  if (!updated) throw new AppError('The setup changed in the meantime. Start again.', 409);
  return { recoveryCodes: codes, tokenVersion: updated.token_version };
};

/** Replaces all recovery codes; the old ones stop working. */
export const replaceRecoveryCodes = async (user: User, code: string): Promise<string[]> => {
  await requireProof(user.id, () => verifySecondFactor(user, code), WRONG_CODE);
  const { codes, hashes } = createRecoveryCodes();
  await db
    .updateTable('users')
    .set({ recovery_code_hashes: hashes })
    .where('id', '=', user.id)
    .where('totp_enabled_at', 'is not', null)
    .execute();
  return codes;
};

const CLEARED = { totp_secret: null, totp_enabled_at: null, totp_last_step: null, recovery_code_hashes: [] };

export const disableTwoFactor = async (user: User, code: string): Promise<void> => {
  await requireProof(user.id, () => verifySecondFactor(user, code), WRONG_CODE);
  await db.updateTable('users').set(CLEARED).where('id', '=', user.id).execute();
};

/** For the operator's command, never for a route: no proof needed. Also signs out every session. */
export const forceDisableTwoFactor = async (userId: string): Promise<void> => {
  await db
    .updateTable('users')
    .set((eb) => ({ ...CLEARED, token_version: eb('token_version', '+', 1) }))
    .where('id', '=', userId)
    .execute();
};
