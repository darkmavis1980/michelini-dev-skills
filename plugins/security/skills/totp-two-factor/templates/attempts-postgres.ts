// Attempt limit per account, shared by all server processes. Same two functions as attempts-memory.ts.
//
//   CREATE TABLE auth_attempts (
//     user_id       uuid PRIMARY KEY REFERENCES users (id) ON DELETE CASCADE,
//     count         integer NOT NULL,
//     last_at       timestamptz NOT NULL,
//     blocked_until timestamptz NOT NULL
//   );
//
// Don't call these inside a transaction that can roll back: the failed attempt would be forgotten.
import { sql } from 'kysely';
import { db } from '../database/connection.js';
import { AppError } from '../errors.js';

/** Counts an attempt, or refuses it (429) while the account has to wait. Call it BEFORE checking anything. */
export const startAttempt = async (userId: string): Promise<void> => {
  // One statement, so parallel requests queue on the row and each sees the count of the one before.
  // From the 5th attempt: wait 1, 2, 4, 8, then 15 minutes. Forgotten after a day without attempts.
  const { rows } = await sql`
    INSERT INTO auth_attempts AS a (user_id, count, last_at, blocked_until)
    VALUES (${userId}, 1, now(), now())
    ON CONFLICT (user_id) DO UPDATE SET
      count = CASE WHEN a.last_at > now() - interval '1 day' THEN a.count + 1 ELSE 1 END,
      last_at = now(),
      blocked_until = now() + CASE
        WHEN a.last_at > now() - interval '1 day' AND a.count + 1 >= 5
        THEN least(interval '15 minutes', interval '1 minute' * power(2, least(a.count + 1 - 5, 10)))
        ELSE interval '0'
      END
    WHERE a.blocked_until <= now()
    RETURNING count
  `.execute(db);
  if (rows.length > 0) return;

  const blocked = await sql<{ minutes: number }>`
    SELECT greatest(1, ceil(extract(epoch FROM blocked_until - now()) / 60))::int AS minutes
    FROM auth_attempts WHERE user_id = ${userId}
  `.execute(db);
  const minutes = blocked.rows[0]?.minutes ?? 1;
  throw new AppError(`Too many attempts. Try again in ${minutes} ${minutes === 1 ? 'minute' : 'minutes'}.`, 429);
};

/** Call only after a complete success. */
export const clearAttempts = async (userId: string): Promise<void> => {
  await sql`DELETE FROM auth_attempts WHERE user_id = ${userId}`.execute(db);
};
