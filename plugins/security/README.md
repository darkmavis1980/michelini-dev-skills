# security

Security hardening skills for web apps and the servers that host them.

## Skills

| Skill | What it does |
| --- | --- |
| `nginx-spa-security-headers` | Adds CSP, X-Frame-Options, nosniff, Referrer-Policy and HSTS to SPAs/static sites served by nginx, deriving the CSP from what the build actually loads. Includes scripts to audit a build, `nginx -t` a config in Docker, and check headers on live paths. |
| `deployment-audit` | Audits a live site from the outside with read-only requests (TLS, redirect, headers, exposed `.git` / `.env` / source maps, directory listing, cookies, CORS, protected routes, CDN caching, Cloudflare implications), then reviews the repo's deployment files and writes a dated report. `scripts/probe.sh` does the probing and never prints the content of an exposed file. |
| `bearer-ci-scan` | Adds Bearer SAST to GitHub Actions and suppresses false positives in ways that were tested to work: `skip-path`, a `bearer:disable` comment on its own line above the finding, and `exclude-fingerprint` as a backup. Trailing comments suppress the next line, `.bearer/ignore.json` is read by nothing, and fingerprint indexes shift when findings are added. `scripts/bearer-scan.sh` runs the CI scan locally in Docker; `--audit` shows what each excluded fingerprint hides now and whether a comment covers it too, finds stale ones and flags trailing comments. |

Requires `bash`, `curl` and `openssl`; Docker for the nginx syntax check; `dig` and `python3` (optional) for the deployment audit's CDN detection; Docker and `python3` for the Bearer scan.

## Install

```
/plugin install security@michelini-dev-skills
```
