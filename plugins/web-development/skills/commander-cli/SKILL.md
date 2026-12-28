---
name: commander-cli
description: House structure for command-line tools built with commander in TypeScript projects — an admin CLI inside a server workspace (apps/server/bin/cli launcher + bin/cli.ts wiring + one function per command in src/lib/cli/), and CLIs published to npm. Covers npm script aliases, running it in Docker, exit codes, closing the database, type checking bin/, option parsing and what to test. Use this whenever the user wants to add a CLI, an admin, operator or rescue command (reset a password, turn off 2FA, create the first user), "a script I can run on the server", turn loose process.argv scripts into one CLI, use commander / commander.js, add a subcommand to an existing bin/cli, or publish a command-line tool to npm.
---

# Commander CLI

First see what the repo has: `bin/`, `src/bin/`, `src/cli/`, scripts that read `process.argv`, and `commander` in a `package.json`. **If there is already a CLI, add a command to it in its own style.** Don't start a second one, and don't move files unless the user asks.

Then pick the shape:

| Shape | When | Files |
| --- | --- | --- |
| **Server CLI** (default) | Commands that work on an app's data, run by whoever runs the server | `bin/cli`, `bin/cli.ts`, `src/lib/cli/*.ts` |
| **Compiled server CLI** | The production image has only `dist/`, or no `tsx` | `src/bin/<app>.ts`, `src/bin/commands/*.ts` |
| **npm package** | A tool that people install | `src/bin/<tool>.ts`, compiled to `lib/bin/` |

## Server CLI

```
apps/server/
  bin/cli                      # sh launcher, executable: loads .env, starts tsx
  bin/cli.ts                   # commander only: names, arguments, help, errors
  src/lib/cli/<command>.ts     # one exported async function per command
  tsconfig.cli.json            # type-checks bin/ too
```

1. Look up the current commander version (context7), then `npm install commander@^<exact version> -w apps/server` from the repo root. Version 15 is ESM-only and needs Node 22.12+. A CommonJS server can still import it, with `"module": "node20"` or `"nodenext"` in its `tsconfig.json` (`node16` fails to compile).
2. Copy the templates:

   | Template | Goes to |
   | --- | --- |
   | [templates/cli](templates/cli) | `bin/cli` (`chmod +x`) |
   | [templates/cli.ts](templates/cli.ts) | `bin/cli.ts` |
   | [templates/command.ts](templates/command.ts) | example for `src/lib/cli/<command>.ts` |
   | [templates/tsconfig.cli.json](templates/tsconfig.cli.json) | `tsconfig.cli.json` |

   In a CommonJS server, drop the `.js` endings and `with { type: 'json' }`.
3. `commander` and `tsx` go in `dependencies`, not `devDependencies`, if the CLI runs in production.
4. Make the type check cover `bin/`. The normal `tsc` doesn't, because `rootDir` is `src`: `"typecheck": "tsc --noEmit && tsc -p tsconfig.cli.json"`.
5. Add npm aliases. The trailing `--` is needed, or npm takes options such as `--help` for itself:

   ```jsonc
   // apps/server/package.json
   "cli": "bin/cli"
   // root package.json
   "cli": "npm run cli --workspace=apps/server --",
   "password:reset": "npm run cli --workspace=apps/server -- reset-password"
   ```
6. Docker: check that the image has `bin/`. A Dockerfile that copies folders one by one needs a line for it. Then: `docker compose exec server bin/cli reset-password you@example.com` (use the path from the container's working directory). Node prints `.env not found. Continuing without it.` there, which is fine: Compose sets the variables.
7. Document each command in the README, with and without Docker.

## Rules

**`cli.ts` only wires.** The work is in a plain async function that takes typed arguments. It calls the existing services, so the CLI and the API follow the same rules, and it can be tested without commander.

**Throw, don't exit.** A command throws an `Error` with a message the user can act on. One `catch` at the end prints it and sets `process.exitCode = 1`. `process.exit()` inside an action skips the cleanup and can cut off output that is still being written.

**Always `parseAsync()`** when any action is async. With `parse()` a failure becomes an unhandled rejection.

**Close what keeps the process alive** in one `finally`: database pool, Redis, queues. If a command hangs after its last line, something is still open. Don't hide it with `process.exit(0)`.

**Declare arguments, don't check them.** `.argument('<email>', 'description')` gives the usage error, the help and exit code 1. Use `<x>` for required and `[x]` for optional. Option values are strings: parse numbers with a function that throws `InvalidArgumentError`, and use `new Option(...).choices([...])` for a fixed list.

**Secrets never go in arguments.** They end up in the shell history and in `ps`. Generate the value and print it once, or ask for it.

**Say what changed.** Print the result and its side effects ("all their devices were signed out"). If there was nothing to do, say so and exit 0. If a command deletes data, name what will go and require `--yes`.

**Names:** kebab-case verbs, `reset-password`, not `password`. Keep existing names when you move a script into the CLI, or keep an npm alias for the old one.

**Leave out unless asked:** seed commands, and migrations. Deploys call the migration scripts directly, so moving them can break a deploy.

**`.env` points at a real database.** Never run a command that writes against it to try it out. Use a throwaway database with every `DB_*` variable set in the shell: those win over `.env`.

## Compiled server CLI

Put the entry in `src/bin/<app>.ts` with `#!/usr/bin/env node`, and the commands in `src/bin/commands/`. `tsc` then checks and builds it with the rest, and Docker runs `node dist/bin/<app>.js <command>` with no extra `COPY`. No launcher and no `tsconfig.cli.json`. For local use: `"cli": "node --env-file-if-exists=.env --import tsx src/bin/<app>.ts"`. The rules above still apply.

## npm package

- `"bin": { "my-tool": "lib/bin/my-tool.js" }`, `"files": ["lib"]`, and `"prepack": "npm run build"`. The entry is `src/bin/my-tool.ts` and starts with `#!/usr/bin/env node`, which `tsc` keeps.
- **Ship compiled JavaScript, not a `tsx` shebang.** `npx tsx` makes every start slower, and downloads `tsx` when it isn't found. npm makes the Windows launcher itself, so no `.cmd` file is needed.
- Read the version from `package.json` at run time: `readFileSync(new URL('../../package.json', import.meta.url))`.
- Only `commander` and what the tool uses at run time go in `dependencies`.
- Before publishing: `npm pack`, install the `.tgz` in an empty folder, and run it there.

## Check before finishing

Run these, and report the results:

- [ ] `--help` lists every command with a description, and works with the database down
- [ ] Missing argument, unknown command, extra argument: a clear error, exit code 1
- [ ] Each command, against a throwaway database: success exits 0, "not found" exits 1
- [ ] The process ends by itself, right after the last line
- [ ] It works from another folder (`cd / && /path/to/apps/server/bin/cli --help`) and through the npm aliases, `--help` included
- [ ] In the production image, if there is one: build it and run a command in it
- [ ] The type check fails when you put a type error in the entry file (then take it out)
