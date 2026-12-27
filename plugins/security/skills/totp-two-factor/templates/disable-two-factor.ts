// For someone who lost both their phone and their recovery codes. Run by whoever runs the server, after checking
// who is asking:  node --env-file=.env --import tsx src/cli/disable-two-factor.ts someone@example.com
import { db } from '../database/connection.js';
import { forceDisableTwoFactor } from '../services/twoFactorService.js';
import { getUserByEmail } from '../services/userService.js';

const run = async (email: string | undefined): Promise<void> => {
  if (!email) throw new Error('Usage: disable-two-factor <email>');
  const user = await getUserByEmail(email);
  if (!user) throw new Error(`No account found for ${email}`);
  if (!user.totp_enabled_at) {
    console.log(`Two-factor authentication is already off for ${user.email}. Nothing was changed.`);
    return;
  }
  await forceDisableTwoFactor(user.id);
  console.log(`Two-factor authentication is now off for ${user.email}, and all their devices were signed out.`);
};

run(process.argv[2])
  .catch((error: unknown) => {
    // A refused database connection is an AggregateError with an empty message, so print the whole error then.
    console.error(error instanceof Error && error.message ? error.message : error);
    process.exitCode = 1;
  })
  .finally(() => db.destroy());
