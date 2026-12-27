// Rename to the project's format, for example migrations/YYYYMMDDhhmmss_add_two_factor.ts. The user runs it.
// Every column has a default or is nullable, so the server that's already running keeps working.
import { sql, type Kysely } from 'kysely';

export async function up(db: Kysely<unknown>): Promise<void> {
  await db.schema
    .alterTable('users')
    .addColumn('totp_secret', 'text') // encrypted; set when setup starts
    .addColumn('totp_enabled_at', 'timestamptz') // 2FA is on only once this is set
    .addColumn('totp_last_step', 'integer') // last accepted 30-second step, so a code can't be used twice
    .addColumn('recovery_code_hashes', sql`text[]`, (col) => col.notNull().defaultTo(sql`'{}'`))
    .addColumn('token_version', 'integer', (col) => col.notNull().defaultTo(0)) // raise it to sign out everywhere
    .execute();
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await db.schema
    .alterTable('users')
    .dropColumn('totp_secret')
    .dropColumn('totp_enabled_at')
    .dropColumn('totp_last_step')
    .dropColumn('recovery_code_hashes')
    .dropColumn('token_version')
    .execute();
}
