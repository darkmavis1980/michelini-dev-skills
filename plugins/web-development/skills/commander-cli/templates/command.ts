// src/lib/cli/reset-password.ts: what the command does. No commander, no process.exit, no process.argv.
import { changePassword, getUserByEmail } from '../../services/userService.js';
import { randomPassword } from '../password.js';

export const resetPassword = async (email: string): Promise<void> => {
  const user = await getUserByEmail(email);
  if (!user) {
    throw new Error(`No account found for ${email}`);
  }

  // Made here, not passed in: arguments end up in the shell history and in `ps`.
  const password = randomPassword();
  await changePassword(user, password);

  console.log(`New password for ${user.email}: ${password}`);
  console.log('It is not shown again. All their devices were signed out.');
};
