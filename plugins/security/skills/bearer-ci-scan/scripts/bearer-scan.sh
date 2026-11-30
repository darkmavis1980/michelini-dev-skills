#!/usr/bin/env bash
# Runs Bearer locally in Docker with the same settings as the repo's GitHub workflow, or audits
# the suppressions. Read-only: the repo is mounted read-only; --audit writes only a temporary
# copy, removed afterwards.
#
#   bearer-scan.sh [repo-dir] [--workflow .github/workflows/bearer.yml] [--audit] [--image tag]
#
# Default mode: scan with the workflow's severity, skip-path and exclude-fingerprint, so you see
# what CI will see. Exit 1 if there are findings.
#
# --audit: scan WITHOUT the fingerprint list, twice: once as the code is, and once on a temporary
# copy with every `bearer:disable` comment switched off (same line numbers, so the same
# fingerprints). For each excluded fingerprint it shows the finding it hides right now (rule,
# file:line, code) and whether a comment covers that finding too, or only the fingerprint does.
# It lists stale fingerprints (they hide nothing at all), findings nothing covers, and trailing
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

scan() { # $1 = extra args, $2 = directory (default: the repo); prints JSON
  docker run --rm -v "${2:-$REPO}":/scan:ro -w /scan "$IMAGE" scan /scan --quiet --hide-progress-bar \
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

echo "→ audit: scanning without the fingerprint list, with and without bearer:disable comments"
command -v rsync >/dev/null || { echo "--audit needs rsync" >&2; exit 2; }
COPY=$(mktemp -d); trap 'rm -rf "$COPY"' EXIT
rsync -a --exclude node_modules --exclude .git --exclude dist --exclude .next --exclude build "$REPO"/ "$COPY"/
# Same length and line numbers, so fingerprints stay identical; only the directive stops matching.
grep -rlI 'bearer:disable' "$COPY" 2>/dev/null | while IFS= read -r f; do
  sed -i.bak 's/bearer:disable/bearer-off-for-audit/g' "$f" && rm -f "$f.bak"
done
scan "" > "$COPY/.with-comments.json"
scan "" "$COPY" > "$COPY/.without-comments.json"
EXCLUDE="$EXCLUDE" python3 - "$COPY/.with-comments.json" "$COPY/.without-comments.json" <<'PY'
import sys, json, os
def load(p):
    raw = open(p).read().strip()
    data = json.loads(raw) if raw else {}
    return {f["fingerprint"]: f for fs in data.values() for f in fs}
left, everything = load(sys.argv[1]), load(sys.argv[2])
excluded = [x for x in os.environ.get("EXCLUDE", "").split(",") if x]
def where(f):
    return "%s  %s:%s  %s" % (f["id"], f["filename"], f["line_number"], f["code_extract"].strip()[:90])
stale = 0
for fp in excluded:
    f = everything.get(fp)
    if not f:
        stale += 1
        print("STALE  %s  matches no finding at all: remove it from exclude-fingerprint" % fp)
        continue
    how = "only this fingerprint covers it" if fp in left else "a bearer:disable comment covers it too"
    print("hides  %s  (%s)\n       %s" % (fp, how, where(f)))
open_ = [f for fp, f in left.items() if fp not in excluded]
commented_only = [f for fp, f in everything.items() if fp not in left and fp not in excluded]
print("\n%d fingerprint(s), %d stale; %d finding(s) covered only by a comment; %d finding(s) not covered at all"
      % (len(excluded), stale, len(commented_only), len(open_)))
for f in commented_only:
    print("  comment only  %s  (%s)" % (where(f), f["fingerprint"]))
for f in open_:
    print("  OPEN          %s  (%s)" % (where(f), f["fingerprint"]))
PY

echo "→ trailing bearer:disable comments (JS/TS apply these to the NEXT line, so they rarely do what was meant)"
( cd "$REPO" && grep -rnE '[^[:space:]].*//[[:space:]]*bearer:disable' \
    --include='*.js' --include='*.mjs' --include='*.cjs' --include='*.ts' --include='*.tsx' --include='*.jsx' \
    --exclude-dir=node_modules --exclude-dir=dist --exclude-dir=.next --exclude-dir=build . || echo "  none" )
