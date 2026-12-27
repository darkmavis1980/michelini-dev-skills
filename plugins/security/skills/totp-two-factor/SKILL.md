---
name: totp-two-factor
description: Adds optional two-factor login with an authenticator app (TOTP) to a web app that has its own email and password login, covering setup with a QR code, one-time recovery codes, a login attempt limit per account, signing out other sessions, and an operator command for people locked out. Includes tested TypeScript templates (Express 5, Kysely, Postgres, Node crypto) and the edge cases to check. Use when the user wants to add 2FA, MFA, TOTP, an authenticator app, recovery or backup codes, or login rate limiting / brute-force protection, or wants an existing 2FA implementation reviewed. Not for apps where Cognito, Auth0, Clerk or a similar service handles login.
---

# Two-factor login with an authenticator app

Goal: anyone can protect their account with an authenticator app, nobody can guess passwords or codes without limit, and accounts without 2FA log in exactly as before.

Endpoints, client behaviour, adaptations and the full test list are in [REFERENCE.md](REFERENCE.md). Read it before writing code.

## First: does this fit?

- **A login service handles passwords** (Cognito, Auth0, Clerk, Supabase): stop, and use its own MFA.
- **The project already has an auth library** with a 2FA plugin: prefer the plugin, and use this skill as the review list.
- **There's a "forgot password" flow:** it must not get around 2FA. Resetting the password must not turn 2FA off, or sign the user in without a code.

## Decisions to settle with the user

Ask only what the project doesn't already answer. The defaults are what the templates do.

| Decision | Default |
| --- | --- |
| Lost phone | 10 one-time recovery codes. If those are lost too, whoever runs the server uses a command |
| How often | A code at every login, no "trust this device" |
| Limit | Per account: after 5 attempts wait 1 minute, doubling to 15. Not per IP, unless the proxy's address header can be trusted |
| Turning it on | Signs out every other session |
| Who | Optional for each user |
| Server processes | One: `attempts-memory.ts`. Several (PM2 cluster, replicas): `attempts-postgres.ts` |

## Rules that must hold

These are the parts that are easy to get wrong. Keep them whatever the stack.

1. **Count the attempt before checking it.** Counting failures afterwards lets parallel guesses through.
2. **A right password alone is not a success.** With 2FA on, don't reset the attempt count until the code is right too, in login and in every settings route.
3. **Each code works once.** Store the last accepted 30-second step, and accept a code only with a conditional `UPDATE`. Remove a recovery code in the same statement that checks it. Never read, compare, then write.
4. **Setup doesn't turn 2FA on.** Only a correct code from the app does, so nobody locks themselves out with a failed scan.
5. **A session alone can't change 2FA.** Turning it on needs the password. Turning it off, or replacing recovery codes, needs a code.
6. **Wrong proof from someone signed in is 400**, not 401 or 403, if the client signs out on those.
7. **The secret is encrypted, recovery codes are hashed**, each is shown once, and neither is logged. Check that request bodies aren't logged either.
8. **Turning it on ends other sessions**, so the caller needs a new token in the same reply.
9. **2FA columns never leave the server.** Check every query that returns users: `selectAll()`, joins, member lists.

## Workflow

- [ ] 1. Read the project's login, session check, user table, secret encryption and error handling
- [ ] 2. Settle the decisions above
- [ ] 3. Attempt limit, on the existing login. Useful even without 2FA, and can ship first
- [ ] 4. `totp.ts` with its RFC 6238 tests
- [ ] 5. Migration and types. Write it, but let the user run it
- [ ] 6. Sessions that can be ended (`token_version` in the JWT, or deleting rows in a session table)
- [ ] 7. 2FA service and routes, then the login change
- [ ] 8. Client: code step at login, then the settings screen
- [ ] 9. Operator command, README, env samples
- [ ] 10. Run the test list in REFERENCE.md, and have the user try a real authenticator app

For a reviewable build, make each step a separate task, for example with the `stepwise-plan` skill. Steps 5 to 9 go to production together, migration first.

## Templates

In `${CLAUDE_SKILL_DIR}/templates/`. They use `.js` import specifiers and `AppError(message, status)`; change both to match the project. Reuse what the project already has instead of adding a second copy, above all for secret encryption and password hashing.

| File | Goes to |
| --- | --- |
| [totp.ts](templates/totp.ts), [totp.test.ts](templates/totp.test.ts) | `src/lib/`, `tests/lib/` |
| [secret-box.ts](templates/secret-box.ts) | `src/lib/`, only if there's no AES-GCM helper yet |
| [attempts-memory.ts](templates/attempts-memory.ts) or [attempts-postgres.ts](templates/attempts-postgres.ts) | `src/lib/attempts.ts` |
| [add_two_factor.migration.ts](templates/add_two_factor.migration.ts) | `migrations/` |
| [twoFactorService.ts](templates/twoFactorService.ts), [loginService.ts](templates/loginService.ts) | `src/services/` |
| [twoFactorRoutes.ts](templates/twoFactorRoutes.ts) | `src/routes/` |
| [disable-two-factor.ts](templates/disable-two-factor.ts) | `src/cli/` |

`totp.ts` is about 30 lines on Node's `crypto`, checked against the RFC's own values, so it needs no dependency. If the project prefers a library, only `findTotpStep` and `randomBase32` change. The library must return **which step** matched, or rule 3 can't hold.

## Tell the user at the end

- **Before deploying:** back up the database, set `ENCRYPTION_KEY` and keep a copy somewhere safe, then migrate, then deploy server and client together.
- **If `ENCRYPTION_KEY` changes,** app codes stop working. Recovery codes and the command still work.
- **Rolling back** to a server version without 2FA silently makes the password enough again.
- **A limit per account** means someone who knows an email address can keep that account waiting. Open sessions keep working.
- **Someone with the password** can still guess about 96 codes a day, roughly a 10% chance over a year of nonstop trying. A notice about failed attempts helps with that.
