# security

Security hardening skills for web apps and the servers that host them.

## Skills

| Skill | What it does |
| --- | --- |
| `security-checklist` | **Start here.** Scans a repo (`scripts/scan.sh`, read-only) for its stack and the protections it has or lacks, adds a manual checklist for what a scan can't decide, and names the skill that fixes each gap. |
| `express-hardening` | Adds helmet as the first middleware, with HSTS limited to the host, and checks `trust proxy`, rate limits, CORS, the listen address and error messages that leak internals. |
| `nextjs-security-headers` | Adds a CSP and the standard headers through `headers()` in `next.config`, keeps SSG/ISR working, explains the static CSP / nonce trade-off, and checks a production build. |
| `nginx-rate-limiting` | Adds a per-visitor `limit_req` rule that doesn't count static files. `scripts/test-limit.sh` proves it in Docker with stand-in backends. Covers the dry-run rollout and HTTP/2 Rapid Reset. |
| `request-smuggling` | Checks whether nginx and the app can disagree about where a request ends. `scripts/test-smuggling.sh` runs the config in front of real Node servers in Docker, sends 22 ambiguous requests per path and an h2c upgrade, and first proves with a broken proxy that it can detect smuggling. Never probes a live site. |
| `nginx-spa-security-headers` | Adds CSP, X-Frame-Options, nosniff, Referrer-Policy and HSTS to SPAs/static sites served by nginx, deriving the CSP from what the build actually loads. Includes scripts to audit a build, `nginx -t` a config in Docker, and check headers on live paths. |
| `deployment-audit` | Audits a live site from the outside with read-only requests (TLS, redirect, headers, exposed `.git` / `.env` / source maps, directory listing, cookies, CORS, protected routes, CDN caching, Cloudflare implications), then reviews the repo's deployment files and writes a dated report. `scripts/probe.sh` does the probing and never prints the content of an exposed file. |
| `bearer-ci-scan` | Adds Bearer SAST to GitHub Actions and suppresses false positives in ways that were tested to work: `skip-path`, a `bearer:disable` comment on its own line above the finding, and `exclude-fingerprint` as a backup. Trailing comments suppress the next line, `.bearer/ignore.json` is read by nothing, and fingerprint indexes shift when findings are added. `scripts/bearer-scan.sh` runs the CI scan locally in Docker; `--audit` shows what each excluded fingerprint hides now and whether a comment covers it too, finds stale ones and flags trailing comments. |
| `totp-two-factor` | Adds optional two-factor login with an authenticator app to an app with its own passwords: QR setup, 10 one-time recovery codes, a limit on attempts per account (in memory or in Postgres), signing out other sessions, and a command for people locked out. `SKILL.md` has the decisions and the rules that are easy to get wrong; `templates/` has TypeScript for Express 5, Kysely and Postgres with no TOTP dependency; `REFERENCE.md` has the endpoints, client behaviour and test list. |
| `google-sign-in` | Adds "Sign in with Google" to an app with its own accounts and session cookie. The Express backend owns the flow. `SKILL.md` has the decisions and the rules that are easy to get wrong (linking by email, 2FA, invites, redirects); `templates/` has TypeScript for Express 5, Kysely and Postgres, plus a React button; `REFERENCE.md` has the endpoints, Google Cloud setup and test list. The user must set `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, `GOOGLE_REDIRECT_URI` and `APP_BASE_URL`. |

## .env guard hook (always on)

A `PreToolUse` hook on Read, Edit, Grep and Bash that stops Claude from reading `.env` files. It is active in every project where the plugin is enabled.

| | |
| --- | --- |
| **Blocked files** | `.env` and `.env.*` (`.env.local`, `.env.production`...) in any folder, and symlinks to them with Read, Edit or Grep |
| **Allowed files** | Names ending in `.sample`, `.example`, `.template`, `.dist`, `.defaults` or `.docker`. Change `SAFE_SUFFIXES` in `scripts/guard-env-files.mjs` if your `.env.docker` holds real secrets |
| **Blocked commands** | Any command that names a protected file and could show its content: `cat .env`, `source .env`, `grep KEY .env`, `git diff .env`, `python3 -c "open('.env')"`, `cp .env other` |
| **Allowed commands** | Ones that don't print it: `ls .env`, `test -f .env`, `cp .env.sample .env`, `echo KEY=x >> .env`, `node --env-file=.env app.js`, `docker compose --env-file .env up` |

It catches mistakes but isn't a security boundary. It doesn't see a recursive search that happens to reach a `.env` file (`grep -r KEY .`), a script or program that prints its own environment, or files read through MCP servers. If `node` is missing, the hook doesn't block.

## Requirements

`node` for the `.env` guard hook. The skills need `bash`, `curl` and `openssl`; Docker for the nginx syntax check and the rate-limit and smuggling tests; `dig` and `python3` (optional) for the deployment audit's CDN detection; Docker and `python3` for the Bearer scan.

## Install

```
/plugin install security@michelini-dev-skills
```
