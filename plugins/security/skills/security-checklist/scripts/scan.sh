#!/usr/bin/env bash
# Read-only scan of a repo: which stack it uses and which common protections are visible in the code.
#   scan.sh [repo-dir]
# Lines start with OK / MISSING / CHECK. It matches text only, so confirm each result in the code.
set -uo pipefail
cd "${1:-.}" 2>/dev/null || { echo "usage: $0 [repo-dir]" >&2; exit 2; }

# Tracked and new files, without anything git ignores (node_modules, builds, real .env files).
if git rev-parse --is-inside-work-tree >/dev/null 2>&1; then
  FILES=$(git ls-files -co --exclude-standard)
else
  FILES=$(find . \( -name node_modules -o -name dist -o -name .next -o -name .git \) -prune -o -type f -print | sed 's#^\./##')
fi
ok() { echo "OK       $*"; }
missing() { echo "MISSING  $*"; }
check() { echo "CHECK    $*"; }
files() { echo "$FILES" | grep -E "$1"; }
# has <file-regex> <content-regex>: true if a matching file has a matching line that isn't a comment
has() {
  files "$1" | while IFS= read -r f; do
    [ -f "$f" ] && grep -vE '^[[:space:]]*(//|#|\*)' "$f" | grep -qE "$2" && { echo "$f"; break; }
  done | grep -q .
}
# which_files <file-regex> <content-regex>: up to 5 non-test files with a matching line that isn't a comment
which_files() {
  files "$1" | grep -vE "$NOTEST" | while IFS= read -r f; do
    [ -f "$f" ] && grep -vE '^[[:space:]]*(//|#|\*)' "$f" | grep -qE "$2" && echo "$f"
  done | head -5 | tr '\n' ' '
}
under() { [ "$1" = . ] && echo "^" || echo "^$(echo "$1" | sed 's/[.[\*^$()+?{|]/\\&/g')/"; }
dep() { grep -qE "\"$2\"[[:space:]]*:" "$1"; }
SRC='.*\.(ts|tsx|js|mjs|cjs)$'
NOTEST='(^|/)(tests?|__tests__)/|\.(test|spec)\.'

echo "# Security scan: $(pwd)"
found=0
while IFS= read -r pkg; do
  [ -f "$pkg" ] || continue
  dir=$(dirname "$pkg"); in=$(under "$dir")
  if dep "$pkg" express; then
    found=1; echo; echo "## Express: $dir   (skill: express-hardening)"
    if ! dep "$pkg" helmet; then missing "helmet is not installed: no security headers on API responses"
    elif has "$in$SRC" 'helmet(\.[a-zA-Z]+)?\('; then ok "helmet is used"
    else missing "helmet is installed but never called"; fi
    if has "$in$SRC" 'rateLimit\(|RateLimiter'; then ok "a rate limiter is used"; else missing "no rate limiter found"; fi
    if has "$in$SRC" "trust proxy['\"], *true"; then check "trust proxy is true: visitors can forge their address"
    elif has "$in$SRC" 'trust proxy'; then ok "trust proxy is set (must equal the real number of proxies)"
    else check "trust proxy is not set: needed behind nginx or a CDN"; fi
    has "$in$SRC" 'origin: *true' && check "CORS with origin: true allows every site"
    has "$in$SRC" "\.listen\([^,]+, *(['\"](127\.0\.0\.1|localhost)|[A-Za-z_.]*(HOST|host))|\.listen\(\{.*host" || check "listen() seems to use every network interface: use 127.0.0.1 behind a local proxy, or firewall the port"
    # One-line matches only: a response object spread over several lines needs a manual look.
    stack=$(which_files "$in$SRC" '(json|send|end)\(.*\.stack\b')
    [ -n "$stack" ] && missing "stack traces sent in responses: $stack"
    leak=$(which_files "$in$SRC" '(json|send|end)\(.*\b(e|err|error)\.message\b')
    if [ -n "$leak" ]; then check "error messages sent in responses: 5xx must be generic, with details only in the log: $leak"
    else check "no error message seen in responses: confirm that a global error handler hides 5xx details"; fi
    if dep "$pkg" multer; then
      if has "$in$SRC" 'MulterError|LIMIT_FILE_SIZE'; then ok "upload limit errors are handled"
      else check "multer errors carry no status: a file that is too large becomes a 500 instead of a 413"; fi
    fi
  fi
  if dep "$pkg" next; then
    found=1; echo; echo "## Next.js: $dir   (skill: nextjs-security-headers)"
    if has "$in(src/)?(next\.config|proxy|middleware)\.(ts|js|mjs|cjs)$" 'Content-Security-Policy'; then ok "a CSP is set"
    else missing "no CSP in next.config, proxy or middleware (nginx may set it)"; fi
    if has "${in}next\.config\." 'poweredByHeader: *false'; then ok "X-Powered-By is off"; else missing "poweredByHeader: false"; fi
  elif dep "$pkg" vite; then
    found=1; echo; echo "## Vite app: $dir   (skill: nginx-spa-security-headers)"
    if has '\.conf$' 'Content-Security-Policy'; then ok "an nginx file sets a CSP (check that it covers this app)"
    else missing "no nginx config sets a CSP (another host may set it)"; fi
  fi
done < <(files '(^|/)package\.json$')

while IFS= read -r conf; do
  [ -f "$conf" ] && grep -qE '^[[:space:]]*server[[:space:]]*\{' "$conf" || continue
  found=1; echo; echo "## nginx: $conf   (the live file can be different)"
  body=$(grep -vE '^[[:space:]]*#' "$conf")
  if echo "$body" | grep -qE 'limit_req +zone'; then ok "limit_req is used"
  elif echo "$body" | grep -q proxy_pass; then missing "no request limit (skill: nginx-rate-limiting)"; fi
  if echo "$body" | grep -qiE 'proxy_set_header +Connection +"?upgrade'; then
    check "every request is forwarded as an upgrade: keep this only for WebSocket paths (skill: request-smuggling)"
  fi
  if echo "$body" | grep -qE 'server_tokens +off'; then ok "server_tokens off"; else missing "server_tokens off: the nginx version is public"; fi
  if echo "$body" | grep -qE '^[[:space:]]*(root|alias) '; then
    if echo "$body" | grep -qE 'Content-Security-Policy|include .*header'; then ok "static files have a headers include or a CSP"
    else missing "static files have no CSP (skill: nginx-spa-security-headers)"; fi
  fi
done < <(files '\.conf$')

echo; echo "## Repo"
lenient=$(which_files '(^|/)(package\.json|Dockerfile[^/]*|[^/]*\.(ts|js|mjs|cjs|sh|ya?ml|service))$' 'insecureHTTPParser: *true|--insecure-http-parser')
[ -n "$lenient" ] && missing "strict HTTP parsing is switched off, which allows request smuggling (skill: request-smuggling): $lenient"
envs=$(files '(^|/)\.env(\.[^/]*)?$' | grep -vE '\.(sample|example|template|dist)$')
if [ -n "$envs" ]; then
  echo "$envs" | while IFS= read -r e; do check "$e is not ignored by git: make sure it holds no real secret"; done
else ok "no real .env file in git"; fi
if files '(^|/)(package-lock\.json|pnpm-lock\.yaml|yarn\.lock|bun\.lockb?)$' >/dev/null; then ok "a lockfile exists"
elif files '(^|/)package\.json$' >/dev/null; then missing "no lockfile"; fi
if has '^\.github/workflows/' 'bearer|codeql|semgrep|snyk'; then ok "code scanning runs in GitHub Actions"; else missing "no code scanning in GitHub Actions (skill: bearer-ci-scan)"; fi
if files '^\.github/dependabot\.yml$|(^|/)renovate\.json5?$' >/dev/null; then ok "automatic dependency updates"; else check "no Dependabot or Renovate: who updates dependencies?"; fi
raw=$(files "$SRC" | grep -vE "$NOTEST" | while IFS= read -r f; do [ -f "$f" ] && grep -l 'dangerouslySetInnerHTML=' "$f"; done | head -5 | tr '\n' ' ')
[ -n "$raw" ] && check "dangerouslySetInnerHTML in: $raw"
pub=$(files '(^|/)(\.env[^/]*|[^/]*\.sample\.[a-z]+)$' | while IFS= read -r f; do [ -f "$f" ] && grep -oE '(NEXT_PUBLIC|VITE)_[A-Z0-9_]*(SECRET|PASSWORD|PRIVATE)[A-Z0-9_]*' "$f"; done | sort -u | tr '\n' ' ')
[ -n "$pub" ] && missing "secret-looking variables that reach the browser: $pub"

[ $found = 0 ] && { echo; echo "No Express, Next.js, Vite or nginx found: use CHECKLIST.md by hand."; }
echo; echo "Next: confirm each line in the code, then go through CHECKLIST.md."
