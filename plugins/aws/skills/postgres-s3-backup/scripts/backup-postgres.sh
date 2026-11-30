#!/usr/bin/env bash
# Dumps one PostgreSQL database (custom format, already compressed), checks the dump can be read
# back, uploads it to S3 and checks the uploaded size. Copy it into the project as
# scripts/backup-postgres.sh and run it from cron, PM2 or a systemd timer.
#
#   backup-postgres.sh [--env-file path] [--dry-run]
#
# Config comes from the environment, or from an env file (default: .env next to this script):
#   DB_NAME, DB_USER                    required
#   DB_HOST=localhost DB_PORT=5432      ignored in Docker mode
#   DB_PASSWORD or PGPASSWORD           optional (a ~/.pgpass file also works)
#   PG_DOCKER_CONTAINER                 optional: run pg_dump inside this container (docker exec),
#                                       so the client always matches the server's major version
#   S3_BUCKET                           required
#   S3_PREFIX=postgres-backups          key prefix; the IAM policy and lifecycle rule must match
#   AWS_REGION=eu-west-1  AWS_PROFILE   optional profile; instance roles / env keys also work
#   S3_STORAGE_CLASS=STANDARD_IA        keep lifecycle expiry >= 30 days for STANDARD_IA
#   HEALTHCHECK_URL                     optional: pinged on success, `<url>/fail` on failure
#
# Exits non-zero on any failure, so cron mail or the healthcheck notices.
set -Eeuo pipefail
umask 077

RED='\033[0;31m'; GREEN='\033[0;32m'; NC='\033[0m'
[ -t 1 ] || { RED=''; GREEN=''; NC=''; }
log()   { echo -e "${GREEN}[$(date -u '+%Y-%m-%dT%H:%M:%SZ')] $*${NC}"; }
error() { echo -e "${RED}[$(date -u '+%Y-%m-%dT%H:%M:%SZ')] ERROR: $*${NC}" >&2; }

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ENV_FILE="$SCRIPT_DIR/.env"; DRY=0
while [ $# -gt 0 ]; do
  case $1 in
    --env-file) ENV_FILE=$2; shift 2 ;;
    --dry-run) DRY=1; shift ;;
    *) echo "usage: $0 [--env-file path] [--dry-run]" >&2; exit 2 ;;
  esac
done
if [ -f "$ENV_FILE" ]; then set -a; . "$ENV_FILE"; set +a; fi

: "${DB_NAME:?DB_NAME is not set}" "${DB_USER:?DB_USER is not set}" "${S3_BUCKET:?S3_BUCKET is not set}"
DB_HOST=${DB_HOST:-localhost}; DB_PORT=${DB_PORT:-5432}
S3_PREFIX=${S3_PREFIX:-postgres-backups}; S3_PREFIX=${S3_PREFIX%/}
AWS_REGION=${AWS_REGION:-eu-west-1}; S3_STORAGE_CLASS=${S3_STORAGE_CLASS:-STANDARD_IA}
PG_DOCKER_CONTAINER=${PG_DOCKER_CONTAINER:-}; HEALTHCHECK_URL=${HEALTHCHECK_URL:-}
if [ -n "${DB_PASSWORD:-}" ]; then export PGPASSWORD="$DB_PASSWORD"; fi
AWS=(aws --region "$AWS_REGION"); [ -n "${AWS_PROFILE:-}" ] && AWS+=(--profile "$AWS_PROFILE")

STAMP=$(date -u +%Y%m%dT%H%M%SZ)
FILE="${DB_NAME}_${STAMP}.dump"
KEY="$S3_PREFIX/$FILE"
WORK=$(mktemp -d); DUMP="$WORK/$FILE"; STEP="start"

ping_health() { [ -n "$HEALTHCHECK_URL" ] && curl -fsS -m 10 --retry 3 -o /dev/null "$1" || true; }
on_error() { error "step \"$STEP\" failed: no complete backup was made in this run."; ping_health "$HEALTHCHECK_URL/fail"; }
trap on_error ERR
trap 'rm -rf "$WORK"' EXIT
step() { STEP=$1; log "$1"; }

step "check tools"
command -v aws >/dev/null || { error "AWS CLI v2 not found"; exit 1; }
if [ -n "$PG_DOCKER_CONTAINER" ]; then
  command -v docker >/dev/null || { error "docker not found (PG_DOCKER_CONTAINER is set)"; exit 1; }
  docker inspect -f '{{.State.Running}}' "$PG_DOCKER_CONTAINER" 2>/dev/null | grep -q true \
    || { error "container $PG_DOCKER_CONTAINER is not running"; exit 1; }
else
  command -v pg_dump >/dev/null && command -v pg_restore >/dev/null \
    || { error "pg_dump/pg_restore not found: install the PostgreSQL client matching the server's major version, or set PG_DOCKER_CONTAINER"; exit 1; }
fi

# One run at a time: a slow dump must not overlap the next scheduled one.
if command -v flock >/dev/null; then
  exec 9>"/tmp/backup-postgres-${DB_NAME}.lock"
  flock -n 9 || { error "another backup of $DB_NAME is still running"; exit 1; }
fi

if [ $DRY = 1 ]; then
  log "dry run: would dump $DB_NAME ($([ -n "$PG_DOCKER_CONTAINER" ] && echo "container $PG_DOCKER_CONTAINER" || echo "$DB_HOST:$DB_PORT")) to s3://$S3_BUCKET/$KEY ($S3_STORAGE_CLASS)"
  exit 0
fi

# -Fc is compressed and restorable with pg_restore (selective restore, --clean, -j). --no-owner and
# --no-privileges let it restore into a database with different role names.
DUMP_ARGS=(-U "$DB_USER" -d "$DB_NAME" -Fc --no-owner --no-privileges)
step "dump $DB_NAME"
if [ -n "$PG_DOCKER_CONTAINER" ]; then
  # `-e PGPASSWORD` with no value copies it from this environment, so it is not on the command line.
  docker exec -e PGPASSWORD "$PG_DOCKER_CONTAINER" pg_dump "${DUMP_ARGS[@]}" > "$DUMP"
else
  pg_dump -h "$DB_HOST" -p "$DB_PORT" --no-password "${DUMP_ARGS[@]}" -f "$DUMP"
fi
SIZE=$(wc -c < "$DUMP" | tr -d ' ')
[ "$SIZE" -gt 0 ] || { error "dump is empty"; false; }
log "  $(du -h "$DUMP" | cut -f1) ($SIZE bytes)"

step "check the dump reads back (pg_restore --list)"
if [ -n "$PG_DOCKER_CONTAINER" ]; then
  ENTRIES=$(docker exec -i "$PG_DOCKER_CONTAINER" pg_restore --list < "$DUMP" | grep -vc '^;')
else
  ENTRIES=$(pg_restore --list "$DUMP" | grep -vc '^;')
fi
[ "$ENTRIES" -gt 0 ] || { error "dump has no restorable entries"; false; }
log "  $ENTRIES table-of-contents entries"

step "upload to s3://$S3_BUCKET/$KEY"
"${AWS[@]}" s3 cp "$DUMP" "s3://$S3_BUCKET/$KEY" --only-show-errors \
  --storage-class "$S3_STORAGE_CLASS" --metadata "database=$DB_NAME,created=$STAMP"

step "check uploaded size"
REMOTE=$("${AWS[@]}" s3api head-object --bucket "$S3_BUCKET" --key "$KEY" --query ContentLength --output text)
[ "$REMOTE" = "$SIZE" ] || { error "uploaded size $REMOTE != local size $SIZE"; false; }

log "done: s3://$S3_BUCKET/$KEY"
ping_health "$HEALTHCHECK_URL"
