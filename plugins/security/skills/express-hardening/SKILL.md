---
name: express-hardening
description: Hardens an Express API with helmet (security headers), a correct trust proxy setting, per-visitor rate limits, a safe listen address and tight CORS, and says which defaults to change and why. Use when an Express server has no helmet, when the user asks to "add helmet", "secure my Express app", "add rate limiting to the API", or when a review flags missing headers or X-Powered-By on an API.
---

# Express hardening

Goal: every API response carries the standard security headers, and one visitor can't flood the API. Change only what is missing.

## Workflow

- [ ] 1. Look at the app
- [ ] 2. Add helmet
- [ ] 3. Check the proxy setting and rate limits
- [ ] 4. Check the listen address, CORS and body limits
- [ ] 5. Verify
- [ ] 6. Say what isn't covered

**1. Look at the app.** Find where `express()` is created, the order of `app.use(...)`, and what the app sends: JSON only, or HTML and files too. Find what is in front of it (nginx, a CDN, a framework proxy) and whether that layer already sets headers.

**2. Add helmet.** Look up the current version and its Node requirement in the docs (helmet 9 needs Node 22+), and compare with the Node version in CI, Docker **and** on the server. Helmet ships its own types.

```ts
import helmet from 'helmet';

// First middleware, so errors and early responses get the headers too.
// HSTS covers only the host that answered: helmet's default `includeSubDomains` would force HTTPS
// on every subdomain for a year.
app.use(helmet({ strictTransportSecurity: { includeSubDomains: false } }));
```

- Keep `includeSubDomains` only when **every** subdomain serves HTTPS and the user agrees.
- **JSON-only API:** the default CSP is fine as it is.
- **Express also serves HTML:** the default CSP blocks inline scripts and other hosts. Build the CSP from what the pages load (see `nginx-spa-security-headers` for the method).
- **Other sites load images or files from this API:** the default `Cross-Origin-Resource-Policy: same-origin` blocks them. Set `crossOriginResourcePolicy: { policy: 'cross-origin' }` on those routes only.
- helmet also removes `X-Powered-By`.

**3. Check the proxy setting and rate limits.**
- `trust proxy` must equal the real number of proxies: `app.set('trust proxy', 1)` for nginx alone. Without it, all visitors share nginx's address and one limit. `true` trusts any `X-Forwarded-For`, so a visitor can forge an address and escape the limit.
- With a CDN in front of nginx, restore the visitor's address in nginx (`real_ip`) and keep the value at 1.
- Use the repo's rate limiter if it has one, otherwise `express-rate-limit`. Put a general limit on `/api`, and a much stricter one on login, password reset, uploads, and anything that costs money (AI calls, email).
- The default store is in memory: each process counts separately, and a restart resets it. Several processes (PM2 cluster) need a shared store.

**4. Check the listen address, CORS and body limits.**
- Behind a proxy on the same machine, listen on `127.0.0.1`: `app.listen(port, '127.0.0.1')`. In Docker the app must listen on all interfaces, so make the host an env var, and don't publish the port.
- CORS: an explicit list of origins. Never reflect any origin together with `credentials: true`.
- Keep the small default `express.json()` limit. Raise it per route, not globally.
- Error handler: log 5xx errors, but answer with a generic message, because the real one can hold database or provider details. Keep 4xx messages. Check library errors that carry no status: multer's "File too large" must become a 413, not a generic 500.

**5. Verify.** Run the repo's type check, lint and tests. Then look at real headers. If starting the app has side effects (migrations, jobs), don't start it: use a throwaway app with the same helmet options and say so.

```bash
curl -sI http://localhost:3001/api/health   # CSP, nosniff, HSTS present; no X-Powered-By
curl -sI http://localhost:3001/api/nope     # error responses have them too
```

**6. Say what isn't covered.** Helmet protects only what Express sends. Pages from Next.js or nginx need their own headers: `nextjs-security-headers`, `nginx-spa-security-headers`. Helmet doesn't stop floods: `nginx-rate-limiting`.

## Gotchas

- **One layer per URL.** If nginx or Next.js adds a CSP to `/api/` as well, the browser applies both and the stricter wins in confusing ways.
- Browsers ignore HSTS over plain HTTP, so local development isn't affected.
- New dependency: the server needs an install step before the restart.
