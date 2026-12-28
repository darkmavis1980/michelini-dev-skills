import { Command } from 'commander';
import packageJson from '../package.json' with { type: 'json' };
import { db } from '../src/database/connection.js';
import { resetPassword } from '../src/lib/cli/reset-password.js';

const program = new Command('cli')
  .description('Admin commands, for whoever runs the server')
  .version(packageJson.version)
  .showHelpAfterError();

program
  .command('reset-password')
  .description('set a random password and show it once; signs out all their devices')
  .argument('<email>', 'email address of the account')
  .action((email: string) => resetPassword(email));

program
  .parseAsync()
  .catch((error: unknown) => {
    // A refused database connection is an AggregateError with an empty message, so print the whole error then.
    console.error(error instanceof Error && error.message ? error.message : error);
    process.exitCode = 1;
  })
  // Close everything that keeps the process alive: database pool, Redis, queues.
  .finally(() => db.destroy());
