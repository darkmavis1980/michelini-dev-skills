#!/usr/bin/env bash
# Runs Bearer locally in Docker with the same settings as the repo's GitHub workflow, or audits
# the suppressions. Read-only: the repo is mounted read-only and nothing is written.
#
#   bearer-scan.sh [repo-dir] [--workflow .github/workflows/bearer.yml] [--audit] [--image tag]
#
# Default mode: scan with the workflow's severity, skip-path and exclude-fingerprint, so you see
# what CI will see. Exit 1 if there are findings.
#
# --audit: scan WITHOUT the fingerprint list and report, for each excluded fingerprint, which
# finding it hides right now (rule, file:line, code), so you can check it is still the one the
# comment says. It also lists stale fingerprints (they hide nothing, so remove them) and trailing
# `// bearer:disable` comments (in JS/TS these apply to the NEXT line, not their own).
#
# Needs docker and python3.
set -euo pipefail
REPO=.; WF=""; AUDIT=0; IMAGE="bearer/bearer:v2.1.3"
while [ $# -gt 0 ]; do
  case $1 in
    --workflow) WF=$2; shift 2 ;; --audit) AUDIT=1; shift ;; --image) IMAGE=$2; shift 2 ;;
    -*) echo "usage: $0 [repo-dir] [--workflow path] [--audit] [--image tag]" >&2; exit 2 ;;
    *) REPO=$1; shift ;;
  esac
done
REPO=$(cd "$REPO" && pwd); WF=${WF:-$REPO/.github/workflows/bearer.yml}

# Read `with:` inputs of the bearer-action step (single-line values, quoted or not).
input() { [ -f "$WF" ] && sed -n "s/^[[:space:]]*$1:[[:space:]]*['\"]\{0,1\}\([^'\"#]*\)['\"]\{0,1\}.*/\1/p" "$WF" | head -1 | tr -d ' ' || true; }
SEVERITY=$(input severity); SEVERITY=${SEVERITY:-critical,high}
SKIP=$(input skip-path); EXCLUDE=$(input exclude-fingerprint)
SKIP_ALL="${SKIP:+$SKIP,}**/node_modules/**,**/dist/**,**/.next/**,**/build/**"
[ -f "$WF" ] && echo "workflow: ${WF#$REPO/}" || echo "no workflow at ${WF#$REPO/}: using defaults"
echo "severity: $SEVERITY | skip-path: ${SKIP:-none} | excluded fingerprints: $( [ -n "$EXCLUDE" ] && echo "$EXCLUDE" | tr ',' '\n' | grep -c . || echo 0)"

scan() { # $1 = extra args; prints JSON
  docker run --rm -v "$REPO":/scan:ro -w /scan "$IMAGE" scan /scan --quiet --hide-progress-bar \
    --severity "$SEVERITY" --skip-path "$SKIP_ALL" --format json --exit-code 0 $1 2>/dev/null
}

if [ $AUDIT = 0 ]; then
  ARGS=""; [ -n "$EXCLUDE" ] && ARGS="--exclude-fingerprint $EXCLUDE"
  scan "$ARGS" | python3 -c '
import sys, json
raw = sys.stdin.read().strip()
data = json.loads(raw) if raw else {}
rows = [(sev, f) for sev, fs in data.items() for f in fs]
for sev, f in rows:
    print("%-8s %s\n         %s:%s  %s\n         fingerprint %s" % (sev.upper(), f["id"], f["filename"], f["line_number"], f["code_extract"].strip()[:100], f["fingerprint"]))
print(f"\n{len(rows)} finding(s) CI would report")
sys.exit(1 if rows else 0)'
  exit $?
fi

echo "→ audit: scanning without the fingerprint list"
scan "" | EXCLUDE="$EXCLUDE" python3 -c '
import sys, json, os
raw = sys.stdin.read().strip()
data = json.loads(raw) if raw else {}
by_fp = {f["fingerprint"]: f for fs in data.values() for f in fs}
excluded = [x for x in os.environ.get("EXCLUDE", "").split(",") if x]
stale = []
for fp in excluded:
    f = by_fp.get(fp)
    if not f:
        stale.append(fp); continue
    print("hides  %s\n       %s  %s:%s  %s" % (fp, f["id"], f["filename"], f["line_number"], f["code_extract"].strip()[:100]))
for fp in stale:
    print(f"STALE  {fp}  matches no current finding: remove it from exclude-fingerprint")
rest = [f for fp, f in by_fp.items() if fp not in excluded]
print(f"\n{len(excluded) - len(stale)} fingerprint(s) in use, {len(stale)} stale, {len(rest)} finding(s) not covered by the list")
for f in rest:
    print("  open  %s  %s:%s  (%s)" % (f["id"], f["filename"], f["line_number"], f["fingerprint"]))'

echo "→ trailing bearer:disable comments (JS/TS apply these to the NEXT line, so they rarely do what was meant)"
( cd "$REPO" && grep -rnE '[^[:space:]].*//[[:space:]]*bearer:disable' \
    --include='*.js' --include='*.mjs' --include='*.cjs' --include='*.ts' --include='*.tsx' --include='*.jsx' \
    --exclude-dir=node_modules --exclude-dir=dist --exclude-dir=.next --exclude-dir=build . || echo "  none" )
