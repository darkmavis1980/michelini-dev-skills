// Rename to the project's format, for example migrations/YYYYMMDDhhmmss_add_google_sign_in.ts. The user runs it.
// The server that's already running keeps working against this schema.
import { sql, type Kysely } from 'kysely';

export async function up(db: Kysely<unknown>): Promise<void> {
  // Google's `sub`: stable, unique and never reused, unlike the email address.
  // Postgres allows many nulls in a unique column, so accounts without Google are fine.
  await db.schema.alterTable('users').addColumn('google_sub', 'text', (col) => col.unique()).execute();

  // Accounts that only use Google have no password. No effect if the column is nullable already.
  await sql`alter table users alter column password_hash drop not null`.execute(db);
}

export async function down(db: Kysely<unknown>): Promise<void> {
  // password_hash stays nullable: making it required again would fail on, or delete, Google-only accounts.
  await db.schema.alterTable('users').dropColumn('google_sub').execute();
}
