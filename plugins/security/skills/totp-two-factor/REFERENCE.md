# Two-factor login: details

## Login

One endpoint. When a code is needed it says so, and the client sends the email and password again with the code. There's no half-signed-in token to store, expire or steal.

```mermaid
sequenceDiagram
    participant B as Browser
    participant S as Server
    B->>S: POST /auth/login (email, password)
    alt Account is waiting after too many attempts
        S-->>B: 429, try again in N minutes
    else Wrong password
        S-->>B: 401
    else No 2FA
        S-->>B: token
    else 2FA is on
        S-->>B: twoFactorRequired: true
        B->>S: POST /auth/login (email, password, code)
        S-->>B: token (or 401 for a wrong code)
    end
```

A login with 2FA is two requests, so it uses two of the five attempts. That's on purpose (rule 2). A wrong password gets the same answer whether 2FA is on or off.

The route:

```ts
const result = await login(loginSchema.parse(req.body));
if ('twoFactorRequired' in result) {
  res.json(result);
  return;
}
res.json({ token: await signAccessToken({ sub: result.user.id, version: result.user.token_version }) });
```

## Settings endpoints

All need a session.

| Endpoint | Body | Reply | Errors |
| --- | --- | --- | --- |
| `GET /auth/2fa` | | `{ enabled, recoveryCodesLeft }` | |
| `POST /auth/2fa/setup` | `password` | `{ secret, uri }` | 400 wrong password or no `ENCRYPTION_KEY`, 409 already on |
| `POST /auth/2fa/enable` | `code` | `{ token, recoveryCodes }` | 400 wrong code or no setup, 409 already on or setup changed |
| `POST /auth/2fa/recovery-codes` | `code` | `{ recoveryCodes }` | 400 |
| `POST /auth/2fa/disable` | `code` | 204 | 400 |

`code` is an app code or a recovery code, except in `enable`, which takes only an app code. Any check can also answer 429.

## Ending sessions

- **JWT:** put `token_version` in the token and compare it with the user's row on every request. A missing version counts as 0, the column's default, so tokens from before the deploy keep working until 2FA is turned on:

  ```ts
  version: typeof payload.version === 'number' ? payload.version : 0,
  ```

  This needs a user lookup per request. If the auth middleware doesn't do one yet, say so to the user, because it's a cost on every request.
- **Session table:** no `token_version`. In `enableTwoFactor` and `forceDisableTwoFactor`, delete the user's sessions in the same transaction. Keep the caller's in the first case.
- A **password change** should also raise the version, if the app has one.

## Adapting

- **Attempt limit in Postgres:** the table is in a comment at the top of `attempts-postgres.ts`; add it to the migration. Call the functions outside any transaction that can roll back.
- **Hiding which accounts exist:** the templates answer unknown emails faster, and only real accounts get a 429. That's fine when registration already reveals existing emails. If it doesn't, compare the password with a fixed dummy hash for unknown emails, and count attempts by a hash of the email address. That table can then grow, so clean it up.
- **MySQL or SQLite:** no `text[]`. Use a `recovery_codes(user_id, code_hash)` table; using a code is a `DELETE` that must affect one row.
- **Cookie sessions:** the new routes need the project's CSRF protection.
- **Lower-entropy recovery codes** than the 80 bits here: hash them with bcrypt or argon2 instead of SHA-256.

## Client

**Login**
- Show the code step only after `twoFactorRequired`. Keep the email and password in component state, never in storage.
- Code field: `autoComplete="one-time-code"`, focused, no `inputMode="numeric"` or length limit, because recovery codes have letters.
- After a wrong code, clear and focus the field, and stay on the step. "Back" returns to the password with the email kept.
- In React, give the two forms different `key`s, or the browser reuses the fields and `autoFocus` doesn't run.

**Settings**
- Steps: password, scan and confirm with a code, save the recovery codes. Then an overview with the number of codes left, "New recovery codes" and "Turn off". Warn at 2 codes left.
- Draw the QR code in the browser from `uri` (`qrcode.react` in React). Never send it to an online QR service: it contains the secret. Show the key as text too, for people who can't scan.
- **Store the new token as soon as `enable` answers**, before anything else can send a request. A request sent just before with the old token will come back 401 or 403, so ignore those when the token has changed since:

  ```ts
  const sent = error.config?.headers.Authorization;
  const current = tokenStorage.get();
  const usedReplacedToken = Boolean(sent && current) && sent !== `Bearer ${current}`;
  ```

- Keep the secret and codes only in component state. React Query's `useMutation` keeps its input and result in its cache, so call these endpoints directly.
- Copying can fail (no clipboard on plain HTTP), so the codes must also be selectable.

## Test list

Use a throwaway database. Generate codes in the script with a separate small TOTP function, not the one under test. Start early in a 30-second step, and use the previous step's code to turn 2FA on, so that the current one is still unused.

**Codes**
- [ ] RFC 6238 values; one step of drift accepted, two refused
- [ ] The same app code twice, and 4 times at once: one login
- [ ] The same recovery code twice, and 4 times at once: one login. Lower case and without dashes also works
- [ ] The code used to turn 2FA on is spent

**Limit**
- [ ] 20 wrong codes at once: 5 checked, 15 refused
- [ ] Repeating the password step reaches the limit too, and a right code then has to wait
- [ ] With 2FA on, `setup` with the right password doesn't reset the count
- [ ] Login and settings share one count; a complete login resets it

**Sessions and setup**
- [ ] Setup alone: login doesn't ask for a code
- [ ] Turning on: old tokens refused, the new one works, tokens from before the deploy worked until then
- [ ] Logins racing with turning on leave no working session
- [ ] A session without a password or code can't turn it on or off, or replace codes
- [ ] A mistyped code in settings doesn't sign the user out

**Leaks**
- [ ] The database holds no readable secret or code, and the server log has none
- [ ] No response has a hash, a secret or a 2FA column, including lists of other users

**Recovery**
- [ ] With a changed `ENCRYPTION_KEY`: a clear message for app codes, recovery codes still work
- [ ] The command turns it off and signs out; unknown email and unreachable database exit 1 with a message

**By hand**
- [ ] Scan the QR code with a real authenticator app and log in
