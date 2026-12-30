---
name: security-checklist
description: General security checklist for a web app or monorepo. Detects the stack (Express, Next.js, Vite/SPA, nginx, Docker, Cloudflare Workers, GitHub Actions), reports which protections are present or missing (helmet, CSP, rate limits, trust proxy, error messages that leak internals, request smuggling risks, open listen addresses, committed .env files, SAST and so on), and points to the skill that fixes each gap. Use when starting or launching a project, or when the user asks "what security are we missing", "security checklist", "did we add everything", "harden this app", or doesn't know which security skill they need.
---

# Security checklist

Goal: a short, true list of what is protected, what is missing and what to do next. This is the starting point; the other skills do the work.

## Workflow

- [ ] 1. Scan the repo
- [ ] 2. Confirm each result in the code
- [ ] 3. Go through the manual checks
- [ ] 4. Report
- [ ] 5. Fix what the user chooses

**1. Scan the repo** (read-only, no network):

```bash
bash "${CLAUDE_SKILL_DIR}/scripts/scan.sh" path/to/repo
```

Each line starts with `OK`, `MISSING` or `CHECK`, and names the skill that fixes it.

**2. Confirm each result in the code.** The scan only matches text. A `MISSING` may be done in another way (another library, a CDN, a managed login), and an `OK` only means that the text exists: check that it is mounted, in the right order, and on every path. Never report a scan line that you haven't checked.

**3. Go through the manual checks** in [CHECKLIST.md](CHECKLIST.md). Skip the sections for parts the project doesn't have.

**4. Report** in the chat, most serious first, in three groups:
- **Missing:** the risk in one plain sentence, and the fix.
- **Can't tell from here:** what the user must look at (server, dashboards, the live nginx file).
- **In place:** one line each.

Say if the repo holds only a sample config: the live file can be different.

**5. Fix what the user chooses.** Don't start before they choose, unless they already asked for the fixes. Use the skill for each gap:

| Gap | Skill |
| --- | --- |
| Express: helmet, trust proxy, API limits, CORS, listen address, error messages, upload errors | `express-hardening` |
| Next.js: CSP and headers on pages | `nextjs-security-headers` |
| SPA or static files from nginx: CSP and headers | `nginx-spa-security-headers` |
| Floods on pages, HTTP/2 Rapid Reset | `nginx-rate-limiting` |
| Proxy and backend that can disagree about where a request ends | `request-smuggling` |
| Code scanning in CI | `bearer-ci-scan` |
| Two-factor login for an app with its own passwords: add or review | `totp-two-factor` |
| Google sign-in for an app with its own accounts: add or review | `google-sign-in` |
| The live site, from the outside | `deployment-audit` |

After several fixes, check that **only one layer sends headers for each URL**. Two CSP headers both apply.
