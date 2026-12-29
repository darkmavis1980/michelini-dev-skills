---
name: nextjs-security-headers
description: Adds security headers (Content-Security-Policy, X-Frame-Options, nosniff, Referrer-Policy, HSTS) to a Next.js App Router site through headers() in next.config, and helps choose between a static CSP and per-request nonces without losing SSG/ISR by accident. Use when a Next.js site has no CSP or clickjacking protection, when the user asks for security headers or a CSP in Next.js, or when helmet covers the API but not the pages.
---

# Next.js security headers

Goal: every page and file Next.js serves has the standard headers, with a CSP built from what the pages really load, and with static rendering intact.

## Workflow

- [ ] 1. Choose the CSP type
- [ ] 2. Find what the pages load
- [ ] 3. Write the config
- [ ] 4. Verify against a production build
- [ ] 5. Hand over

**1. Choose the CSP type.** Check the current Next.js CSP guide first, because this area changes.

| | Static CSP in `next.config` | Nonce per request |
| --- | --- | --- |
| `script-src` | needs `'unsafe-inline'` (Next puts inline scripts in each page) | strict |
| Rendering | SSG and ISR keep working | **every page renders dynamically** |
| Good for | content sites that don't render untrusted HTML | apps with sensitive data or untrusted HTML |

Default to the static CSP for a content site, and tell the user about the trade-off. It still blocks framing, foreign scripts, foreign form targets and `<base>` tricks. Next's hash-based option (`experimental.sri`) is experimental: offer it, don't assume it.

**2. Find what the pages load.**
- Code: search for `<img`, `<iframe`, `next/script`, `fetch(`, `createObjectURL`, `new Worker`. `next/font` serves fonts from the site itself, so it needs no font host.
- Content: images in CMS or Markdown content aren't in the code. If the site is live and belongs to the user, read the pages from its sitemap a few at a time and list the hosts in `src` and `srcset`.
- Allow exact hosts, not `https:`. Tell the user that images from any other host will stop showing.

**3. Write the config** from [templates/next.config.ts](templates/next.config.ts). Merge it into the existing config and keep a comment on each exception.

**4. Verify against a production build** (`next build`, then `next start` on a spare port). If a `.next` folder exists, move it away first and put it back after. Check the home page, a dynamic page, a 404, a file in `public/`, and an `/api/` path:

```bash
bash "${CLAUDE_SKILL_DIR}/../nginx-spa-security-headers/scripts/check-headers.sh" http://localhost:3950 / /login /no/such/page /images/x.jpg @/api/health
```

The `@` path only reports. Next must not add a CSP to it when another backend answers `/api/`.

**5. Hand over.** A header check can't prove that the pages still work. Ask the user to open the site with the browser console open and try login, uploads, embeds and maps. If there is doubt, ship `Content-Security-Policy-Report-Only` first.

## Gotchas

- **`headers()` is baked in at build time.** Env vars read there have their build-time value. A changed host needs a new build.
- **Leave out proxied `/api/` paths** (`source: '/((?!api/).*)'`): Express/helmet sends its own set. If the API is Next's own route handlers, use `'/(.*)'`.
- **`upgrade-insecure-requests`** can break a production build opened over plain HTTP (local Docker, a LAN address). HSTS does the job on the live site.
- Development needs `'unsafe-eval'` and `ws:`. Never ship them.
- `poweredByHeader: false` removes `X-Powered-By`.
- If nginx is in front, don't add the same headers there too.
