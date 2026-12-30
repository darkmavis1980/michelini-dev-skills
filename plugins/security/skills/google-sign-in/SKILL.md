---
name: google-sign-in
description: Adds "Sign in with Google" to a web app that has its own accounts and session cookie, with the OAuth flow owned by the Express backend (google-auth-library, PKCE, state, nonce). Covers safe linking to existing accounts, invite-only apps, two-factor login, connecting and disconnecting Google in settings, and the Google Cloud setup. Includes tested TypeScript templates (Express 5, Kysely, Postgres, React button) and a test list. Use when the user wants to add Google login, "sign in with Google", "continue with Google", social login or OAuth/OIDC sign-in, link Google to existing users, or wants an existing Google sign-in reviewed. Not for calling Google APIs (Drive, Calendar) for a user, or for apps where Cognito, Auth0, Clerk or a similar service handles login.
---

# Sign in with Google

Goal: people can use Google instead of a password, they get the same session as everyone else, and Google opens no door that the password login keeps closed.

The flow, endpoints, Google Cloud setup, adaptations and test list are in [REFERENCE.md](REFERENCE.md). Read it before writing code.

## First: does this fit?

- **A login service handles accounts** (Cognito, Auth0, Clerk, Supabase): stop, and turn on Google there.
- **The project already has an auth library** (Better Auth, Auth.js, Passport): use its Google provider, and use this skill as the review list.
- **The app needs Google data** (Drive, Calendar): that needs refresh tokens and other scopes, which this skill doesn't cover.

## Decisions to settle with the user

Ask only what the project doesn't already answer. The defaults are what the templates do.

| Decision | Default |
| --- | --- |
| Who may come in | Only existing or invited users. `ALLOW_SIGN_UP` in the service opens it to everyone |
| Accounts with 2FA on | Google is refused; they use password and code. See "Two-factor login" in REFERENCE.md for the alternative |
| Existing account, same email | Connected automatically only when Google is authoritative for the address. Others connect in settings |
| Several apps on one login | Find out which apps accept the session cookie. Google opens all of them, the admin app too |

## Rules that must hold

These are the parts that are easy to get wrong. Keep them whatever the stack.

1. **`sub` is the key, not the email.** Look up by `sub` first. Use the email only to make the first connection.
2. **`email_verified` alone doesn't prove ownership.** Google is authoritative only for `@gmail.com`, or when `hd` is set. For other addresses, ask for the password before connecting.
3. **Never replace an existing `google_sub`.** The same email with another `sub` is another Google account, and maybe another person. Set it only `where google_sub is null`.
4. **Don't connect to an account whose email was never confirmed.** With open registration, someone can register a victim's address first, wait for the victim to use Google, and still know the password.
5. **2FA must hold.** A new way in that skips the code turns 2FA off for whoever controls the Google account.
6. **Invited is not the same as active.** Check the invite's expiry, and use it up in the same `UPDATE`. No invite token has to travel in a URL.
7. **`state`, `nonce` and PKCE, all three,** tied to this browser by a signed, short-lived, `httpOnly` cookie. The library checks the ID token but not the nonce.
8. **The state cookie can't pass as a session,** or a session as state, when both are signed with the same key: give it an audience and no `sub`.
9. **`next` stays inside the app.** Checking for a leading `/` isn't enough: `/\evil.com` leaves too.
10. **Connecting and disconnecting need the password.** A stolen session must not be able to add its own way in, and nobody may remove their only one.
11. **Log messages, never the error object,** when the code exchange fails: it can hold the client secret.

## Workflow

- [ ] 1. Read the project's login, session cookie, user table, invites, 2FA and CSRF check
- [ ] 2. Settle the decisions above
- [ ] 3. Look up the current `google-auth-library` version and docs, then install it
- [ ] 4. Migration and types. Write it, but let the user run it
- [ ] 5. `googleOAuth.ts` and `oauthState.ts` with their tests
- [ ] 6. Service and routes, with a rate limit of their own
- [ ] 7. Check every place that assumes a password: login, change password, delete account, 2FA setup
- [ ] 8. Client: button and messages on the login and invite pages, then the settings section
- [ ] 9. Env vars in every place the project declares them, README, privacy page
- [ ] 10. Give the user the Google Cloud steps, run the test list, and have them try a real account

For a reviewable build, make each step a separate task, for example with the `stepwise-plan` skill.

## Templates

In `${CLAUDE_SKILL_DIR}/templates/`. They use `.js` import specifiers and `AppError(message, status)`; change both to match the project. Reuse the project's own session, password and CSRF code.

| File | Goes to |
| --- | --- |
| [add_google_sign_in.migration.ts](templates/add_google_sign_in.migration.ts) | `migrations/` |
| [googleOAuth.ts](templates/googleOAuth.ts), [oauthState.ts](templates/oauthState.ts) | `src/lib/` |
| [googleSignIn.test.ts](templates/googleSignIn.test.ts) (Vitest) | `tests/lib/` |
| [googleSignInService.ts](templates/googleSignInService.ts) | `src/services/` |
| [googleAuthRoutes.ts](templates/googleAuthRoutes.ts) | `src/routes/` |
| [GoogleSignInButton.tsx](templates/GoogleSignInButton.tsx) (Tailwind) | the client's components |

The service expects these columns on `users`: `password_hash` (nullable), `google_sub`, `token_version`, `totp_enabled_at`, `status`, `invite_token_hash`, `invite_expires_at` and `last_login_at`. Remove the parts for columns the project doesn't have; don't add the columns.

## Tell the user at the end

- **Before deploying:** create the production OAuth client, set the env vars, migrate, then deploy.
- **Losing the Google account** locks out anyone without a password, unless the app has a password reset.
- **Removing someone** in Google doesn't end a session that's already open here.
- **Rolling back** to a server without Google sign-in locks out Google-only users until it's back.
