# Sign in with Google: details

## The flow

```mermaid
sequenceDiagram
    participant B as Browser
    participant S as Server
    participant G as Google
    B->>S: GET /api/auth/google/start (a link)
    S-->>B: state cookie, redirect to Google
    B->>G: choose an account
    G-->>B: redirect to /callback with code and state
    B->>S: GET /api/auth/google/callback
    S->>G: code + PKCE verifier + client secret
    G-->>S: ID token
    Note over S: check token and nonce, find the user
    S-->>B: normal session cookie, redirect to the app
```

The client has no auth logic. After the redirect the app loads again and reads the session as it always does.

## Endpoints

Under `/api/auth/google`.

| Endpoint | Session | Does |
| --- | --- | --- |
| `GET /start?next=/path` | no | Redirects to Google |
| `GET /callback` | no | Always redirects: to `next`, to `/login?google=<reason>`, or to `/settings?google=<reason>` when connecting |
| `GET /` | yes | `{ connected, hasPassword }` |
| `POST /connect` `{ password }` | yes | `{ url }`; 400 wrong password, 409 already connected or 2FA on |
| `POST /disconnect` `{ password }` | yes | 204; 400 wrong password, 409 no password set |

Messages for `?google=`. Show only texts for known reasons, never the value itself.

| Reason | Say |
| --- | --- |
| `cancelled` | Nothing, or "Sign-in was cancelled." |
| `expired` | That took too long. Try again. |
| `failed`, `server` | Could not sign you in with Google. Try again. |
| `no-account` | There's no account for this address. In an invite-only app: ask for an invite. |
| `connect-first` | Sign in with your password, then connect Google in Settings. |
| `use-password` | Two-factor login is on. Sign in with your password and code. |
| `already-used` | This Google account is connected to another account. |
| `connected` | Google is connected. |

## Who gets in

| Google identity | Result |
| --- | --- |
| Known `sub` | That user, even if the email has changed |
| Same email, authoritative, not connected yet | Connected and signed in |
| Same email, open invite | Connected, activated and signed in |
| Same email, expired invite | `no-account` |
| Same email, Google not authoritative | `connect-first`. Invited: set a password through the invite link first |
| Same email, connected to another `sub` | `connect-first`. The operator has to look at it |
| Unknown | `no-account`, or a new user with `ALLOW_SIGN_UP` |
| Any of these with 2FA on | `use-password` |

## Google Cloud setup

For the user to do, at [console.cloud.google.com](https://console.cloud.google.com). Menu names change, so describe the goal too.

1. Create or choose a project, and fill in the consent screen: app name, support email, links to the privacy page and terms. Audience "External".
2. Scopes: only `openid`, `email` and `profile`.
3. Create an OAuth client of type "Web application". Use separate clients for development and production.
4. Add the authorized redirect URI. It must match `GOOGLE_REDIRECT_URI` exactly: scheme, case and trailing slash.
5. While the app is in "Testing", only listed test users can sign in. Publish it before launch.

| Env var | Example |
| --- | --- |
| `GOOGLE_CLIENT_ID` | `….apps.googleusercontent.com` |
| `GOOGLE_CLIENT_SECRET` | secret, server only |
| `GOOGLE_REDIRECT_URI` | `https://app.example.com/api/auth/google/callback` |
| `APP_BASE_URL` | `https://app.example.com` |

**The redirect URI must be on the host where the browser opened `/start`,** or the state cookie doesn't come back and every sign-in ends in `expired`. In development that's the Vite or Next address with its `/api` proxy, not the API's own port. `localhost` and `127.0.0.1` are different hosts.

## Adapting

- **Two-factor login.** The default refuses Google while 2FA is on. Check that this can't lock anyone out: it's safe when setting up 2FA needs a password. The alternative is to ask for the code after Google. That needs a half-signed-in state: a short-lived signed cookie with its own audience, one endpoint that accepts it, and the same attempt limit as login. Google-only users can't turn on 2FA if its setup asks for a password.
- **Several apps on subdomains.** Register one redirect URI. All apps link to `/start` on that host with `?app=admin`. Put the app's name in the signed state, and look the return address up in a fixed list on the server. Never accept an address from the request.
- **Invites in their own table.** Look the invite up by email, and mark it used with `where redeemed_at is null` in the same transaction that creates the user.
- **Session cookie with `SameSite=Strict`:** it isn't sent on the first page after Google, so people seem signed out until they reload. Use `Lax`.
- **Bearer tokens instead of a cookie:** never put the token in the redirect URL. Redirect with a one-time code that the client swaps for the token.
- **Rate limit:** a sign-in is two requests. Don't share the strict limit of the password route, and answer with a redirect, not JSON.
- **Content Security Policy:** a link to `/start` needs no change. A form that posts to it needs `https://accounts.google.com` in `form-action`.
- **Only one company:** check that the `hd` claim equals the domain. The end of the email address, or the `hd` parameter in the request, isn't enough.
- **MySQL or SQLite:** no `returningAll()` on updates in MySQL; check the number of updated rows and read again.

## Client

- The button is a link. `fetch` can't follow the redirect to Google.
- To connect: `POST /connect`, then `window.location.assign(url)`.
- Remove `?google=` from the address after reading it, and show errors with `role="alert"`.
- Keep Google's "G" as it is and the text as "Sign in with Google", "Sign up with Google" or "Continue with Google". See the [branding guidelines](https://developers.google.com/identity/branding-guidelines).
- In settings, hide "Disconnect" when `hasPassword` is false, and say why.

## Privacy page

Name Google as a service that takes part in signing in, and say what is stored: the account's Google identifier, next to the email address. The templates don't store the name, picture or any token.

## Test list

Replace `getToken` and `verifyIdToken` on `OAuth2Client.prototype`, and use a throwaway database.

**Who gets in**
- [ ] Every row of the "Who gets in" table, checking the cookie and the database row too
- [ ] Refused sign-ins set no session cookie and change no row
- [ ] Four first sign-ins at once: one connection, no server error

**The round trip**
- [ ] No cookie, wrong state, expired state: `expired`. Wrong nonce: `failed`
- [ ] The state cookie is gone after any callback, also a failed one
- [ ] A state cookie sent as the session, and the other way round: refused
- [ ] `next` with `//evil.com`, `/\evil.com` and `/..//evil.com` ends at `/`

**Settings**
- [ ] Connect needs a session and the password
- [ ] Signing out, or in as someone else, while at Google: not connected
- [ ] A Google account that belongs to another user: `already-used`
- [ ] Disconnect without a password set: 409

**Everything else**
- [ ] Password login works as before, and a Google-only user gets the normal "wrong email or password"
- [ ] The log has no code, token or client secret

**By hand**
- [ ] A real Google account, in development and in production; also press Cancel
