#!/usr/bin/env bash
# Checks the backups in S3: that the newest one is recent enough and, with --restore, that it
# really restores. The restore goes into a throwaway Docker container that is removed afterwards.
# Nothing in S3 or in any real database is changed.
#
#   check-backups.sh <bucket> <prefix> [--region eu-west-1] [--profile admin]
#                    [--max-age-hours 26] [--restore] [--pg-image postgres:17] [--query "SQL"]
#
#   check-backups.sh my-backups postgres-backups/app --restore --pg-image pgvector/pgvector:pg17 \
#     --query "select count(*) from users"
#
# Use an identity that can list and read the prefix (an admin profile). The backup job's own
# keys can only write, by design. --pg-image must have the same major version as the source
# server, plus any extensions the dump needs (pgvector, PostGIS...).
set -euo pipefail
usage() { echo "usage: $0 <bucket> <prefix> [--region r] [--profile p] [--max-age-hours n] [--restore] [--pg-image img] [--query sql]" >&2; exit 2; }
[ $# -ge 2 ] || usage
BUCKET=$1; PREFIX=${2%/}; shift 2
REGION=eu-west-1; PROFILE=(); MAX_AGE=26; RESTORE=0; IMAGE=postgres:17; QUERY=""
while [ $# -gt 0 ]; do
  case $1 in
    --region) REGION=$2; shift 2 ;; --profile) PROFILE=(--profile "$2"); shift 2 ;;
    --max-age-hours) MAX_AGE=$2; shift 2 ;; --restore) RESTORE=1; shift ;;
    --pg-image) IMAGE=$2; shift 2 ;; --query) QUERY=$2; shift 2 ;; *) usage ;;
  esac
done
aws_() { aws ${PROFILE[@]+"${PROFILE[@]}"} --region "$REGION" "$@"; }
FAIL=0

echo "→ newest backup under s3://$BUCKET/$PREFIX/"
LATEST=$(aws_ s3api list-objects-v2 --bucket "$BUCKET" --prefix "$PREFIX/" \
  --query 'sort_by(Contents, &LastModified)[-1].[Key,LastModified,Size]' --output text 2>/dev/null || true)
if [ -z "$LATEST" ] || [ "$LATEST" = "None" ]; then echo "✗ no backups found"; exit 1; fi
read -r KEY MODIFIED SIZE <<<"$LATEST"
COUNT=$(aws_ s3api list-objects-v2 --bucket "$BUCKET" --prefix "$PREFIX/" --query 'length(Contents)' --output text)
AGE_H=$(python3 -c "import sys,datetime as d; t=d.datetime.fromisoformat(sys.argv[1].replace('Z','+00:00')); print(int((d.datetime.now(d.timezone.utc)-t).total_seconds()//3600))" "$MODIFIED")
echo "  $KEY  ($SIZE bytes, ${AGE_H}h old, $COUNT backup(s) kept)"
if [ "$AGE_H" -gt "$MAX_AGE" ]; then echo "✗ newest backup is older than ${MAX_AGE}h: the schedule is not running or failing"; FAIL=1; else echo "✓ fresh enough"; fi
if [ "$SIZE" -lt 1024 ]; then echo "✗ newest backup is under 1 KB: probably an empty or broken dump"; FAIL=1; fi

if [ $RESTORE = 1 ]; then
  command -v docker >/dev/null || { echo "✗ --restore needs docker"; exit 1; }
  WORK=$(mktemp -d); NAME="restore-check-$$"
  trap 'docker rm -f "$NAME" >/dev/null 2>&1 || true; rm -rf "$WORK"' EXIT
  echo "→ download"
  aws_ s3 cp "s3://$BUCKET/$KEY" "$WORK/backup.dump" --only-show-errors
  echo "→ restore into a throwaway $IMAGE container"
  docker run -d --name "$NAME" -e POSTGRES_PASSWORD=check -e POSTGRES_DB=restore_check "$IMAGE" >/dev/null
  for _ in $(seq 1 60); do docker exec "$NAME" pg_isready -U postgres -d restore_check >/dev/null 2>&1 && break; sleep 1; done
  # The official image restarts once during init; wait until a real query works.
  for _ in $(seq 1 30); do docker exec "$NAME" psql -U postgres -d restore_check -tAc 'select 1' >/dev/null 2>&1 && break; sleep 1; done
  if docker exec -i "$NAME" pg_restore -U postgres -d restore_check --no-owner --no-privileges --exit-on-error < "$WORK/backup.dump"; then
    TABLES=$(docker exec "$NAME" psql -U postgres -d restore_check -tAc "select count(*) from information_schema.tables where table_schema not in ('pg_catalog','information_schema')")
    echo "✓ restored: $TABLES table(s)"
    if [ -n "$QUERY" ]; then echo "  $QUERY → $(docker exec "$NAME" psql -U postgres -d restore_check -tAc "$QUERY")"; fi
  else
    echo "✗ pg_restore failed: check the image's major version and extensions"; FAIL=1
  fi
fi

[ $FAIL = 0 ] && echo "✓ backups OK" || { echo "✗ backup check failed"; exit 1; }
