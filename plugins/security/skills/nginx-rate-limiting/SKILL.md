---
name: nginx-rate-limiting
description: Adds a per-visitor request limit (limit_req) to a site behind nginx without blocking normal page loads, tests it in Docker, and rolls it out with a dry run. Also answers whether the site is exposed to the HTTP/2 Rapid Reset attack (CVE-2023-44487). Use when the user asks for nginx rate limiting, flood or DoS protection, "limit_req", "too many requests", or "are we protected against HTTP/2 rapid reset".
---

# nginx rate limiting

Goal: slow down one noisy address before it reaches the app, and never block a normal visitor. This doesn't stop a large attack from many addresses: that needs a CDN or DDoS service in front. Say so.

## Workflow

- [ ] 1. Map what is limited already
- [ ] 2. Check whose address nginx sees
- [ ] 3. Choose the numbers
- [ ] 4. Add the rule
- [ ] 5. Test in Docker
- [ ] 6. Roll out with a dry run

**1. Map what is limited already.** List each `location` that reaches an app, and any limit the app has (for example `express-rate-limit` on `/api/`). Usually the pages are the gap. Don't put a second limit on a path without a reason.

**2. Check whose address nginx sees.** The key is `$binary_remote_addr`. Behind Cloudflare or another proxy this is the proxy's address, so many visitors share one limit. Set up `real_ip` first (see `REFERENCE.md` in `nginx-spa-security-headers`).

**3. Choose the numbers.** One page view sends many requests, because frameworks such as Next.js prefetch the links on a page. Don't count cheap static files. For pages, `rate=10r/s` with `burst=100 nodelay` is a reasonable start. Offices and mobile networks share one address, so stay generous.

**4. Add the rule** from [templates/limit-req.conf](templates/limit-req.conf). The `map` and `limit_req_zone` go outside every `server` block. The `limit_req` lines go in the location.
- Match `$uri` in the `map`, not `$request_uri`. `$uri` is decoded with `..` resolved, so `/static/../page` still counts as a page.
- Keep `nodelay`: without it, nginx queues the burst and pages feel slow.
- `limit_req_status 429`: the default is 503, which looks like an outage.

**5. Test in Docker.** The script starts nginx with stand-in backends and sends bursts from inside the container:

```bash
bash "${CLAUDE_SKILL_DIR}/scripts/test-limit.sh" nginx.conf --host example.com \
  --limited /news --free /_next/static/a.js --free /api/health \
  [--snippet local/headers.conf snippets/headers.conf]
```

It fails if a `--limited` path is never blocked, or if a `--free` path is. It tests the port-80 server block, so give it a config whose port 80 serves the site and doesn't only redirect.

**6. Roll out with a dry run.** The user does this on the server:
1. Back up the live file **outside** `sites-enabled/`, because nginx may load every file in there.
2. Add the rule, plus `limit_req_dry_run on;`, to the **HTTPS** server block. Certbot often moves the real site there.
3. `sudo nginx -t && sudo systemctl reload nginx`.
4. After a few days, look for `limiting requests, dry run` in the error log. Real visitors or search engines there mean the numbers are too low.
5. Remove the dry-run line and reload.

## HTTP/2 Rapid Reset

A client opens many HTTP/2 streams and cancels each at once, so the server does work for nothing. Check before answering:

```bash
echo | openssl s_client -alpn h2,http/1.1 -connect example.com:443 -servername example.com 2>/dev/null | grep ALPN
```

- **`http/1.1`:** HTTP/2 is off on that host, so this attack can't start.
- **`h2` from a CDN:** the CDN takes the attack. Also check that the origin can't be reached directly.
- **`h2` from nginx:** nginx 1.25.3 and later detect misbehaving HTTP/2 clients. Linux distributions may patch older versions, so check their security notes. Keep the defaults of `keepalive_requests` (1000) and `http2_max_concurrent_streams` (128).

Check every host: subdomains can sit behind different servers. Security headers have no effect on this attack.
