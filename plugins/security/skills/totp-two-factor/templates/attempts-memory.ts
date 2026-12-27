// Attempt limit per account, for ONE server process. With several (PM2 cluster, replicas), each process would
// count on its own: use attempts-postgres.ts, which has the same two functions.
import { AppError } from '../errors.js';

const FREE_ATTEMPTS = 5;
const MINUTE = 60_000;
const MAX_WAIT = 15 * MINUTE;
const FORGET_AFTER = 24 * 60 * MINUTE;

// Only real accounts are tracked, so this can't grow without limit.
const attemptsByUser = new Map<string, { count: number; last: number; blockedUntil: number }>();

/**
 * Counts an attempt to prove who you are, and refuses it (429) while the account has to wait. Call it BEFORE
 * checking the password or code: counting only failures afterwards lets parallel guesses through.
 */
export const startAttempt = async (userId: string, now = Date.now()): Promise<void> => {
  const previous = attemptsByUser.get(userId);
  if (previous && previous.blockedUntil > now) {
    const minutes = Math.ceil((previous.blockedUntil - now) / MINUTE);
    throw new AppError(`Too many attempts. Try again in ${minutes} ${minutes === 1 ? 'minute' : 'minutes'}.`, 429);
  }
  const count = previous && now - previous.last < FORGET_AFTER ? previous.count + 1 : 1;
  const wait = count < FREE_ATTEMPTS ? 0 : Math.min(MAX_WAIT, MINUTE * 2 ** (count - FREE_ATTEMPTS));
  attemptsByUser.set(userId, { count, last: now, blockedUntil: now + wait });
};

/** Call only after a complete success. */
export const clearAttempts = async (userId: string): Promise<void> => {
  attemptsByUser.delete(userId);
};
