---
name: postgres-s3-backup
description: Sets up scheduled PostgreSQL backups to a private S3 bucket for a small app's server (VPS with PM2, or Docker Compose): a backup script that dumps in custom format, checks the dump reads back, uploads it and checks the uploaded size; a write-only IAM policy so the server can't delete its own backups; a lifecycle rule for retention; cron/PM2 scheduling with a healthcheck ping; and a check script that alerts on stale backups and test-restores the newest one into a throwaway Docker container. Use when the user wants database backups, "back up Postgres to S3", to schedule pg_dump, to check that backups work or restore, or to replace an old backup_postgres.sh.
---

# PostgreSQL backups to S3

Goal: a fresh, **restorable** dump lands in S3 every day. A server that's been broken into can't delete it, and somebody finds out the day it stops working.

A backup counts only once it has been restored. Step 6 isn't optional.

## Workflow

- [ ] 1. Bucket and retention
- [ ] 2. Write-only IAM user
- [ ] 3. Install the script on the server
- [ ] 4. Run it once by hand
- [ ] 5. Schedule it, with a healthcheck
- [ ] 6. Test-restore, and keep checking

**1. Bucket and retention.** Use a dedicated bucket, or a `postgres-backups/<app>/` prefix in an existing private one. Set it up with the `s3-private-bucket` skill's script and pass this skill's lifecycle rules (replace `__PREFIX__` first):

```bash
sed 's|__PREFIX__|postgres-backups/app|g' "${CLAUDE_SKILL_DIR}/templates/lifecycle.json" > /tmp/backup-lifecycle.json
bash "${CLAUDE_SKILL_DIR}/../s3-private-bucket/scripts/setup-bucket.sh" <bucket> --region eu-west-1 \
  --profile <admin> --lifecycle /tmp/backup-lifecycle.json      # --dry-run first; no --origin
```

That gives you public access blocked, versioning, encryption, a TLS-only policy and **35-day expiry**. `STANDARD_IA` bills a minimum of 30 days, so don't expire sooner. If the bucket already has lifecycle rules, merge them: `put-bucket-lifecycle-configuration` replaces all rules. Pick the bucket region next to the server, but use a different provider or account than the server if you can.

**2. Write-only IAM user.** Create one IAM user (or instance role) just for backups and attach [templates/iam-policy.json](templates/iam-policy.json), with `__BUCKET__` and `__PREFIX__` replaced. It allows put, get and abort-multipart on the prefix only: **no delete and no list**. An attacker on the server can add files but can't wipe the history. Versioning also covers overwrites, and the lifecycle rule, not the server, does the deleting. Don't reuse the app's S3 or SES keys.

**3. Install on the server.** Copy [scripts/backup-postgres.sh](scripts/backup-postgres.sh) into the repo as `scripts/backup-postgres.sh` (executable). Copy [templates/backup.env.sample](templates/backup.env.sample) to `scripts/.env` on the server only: `chmod 600`, gitignored, never in the image.

- **Host Postgres:** the host needs `pg_dump`/`pg_restore` with the **same or newer major version** than the server (`postgresql-client-17` for Postgres 17). An older client refuses to dump.
- **Postgres in Docker:** set `PG_DOCKER_CONTAINER=<container>`. The script runs `pg_dump` inside the container, so the versions always match and the host needs no client. Use the real container name (`docker ps`). Compose names include the project prefix.

**4. Run it once by hand** as the user that will run the schedule:

```bash
scripts/backup-postgres.sh --dry-run     # shows the target key, checks the tools
scripts/backup-postgres.sh               # dump → pg_restore --list → upload → size check
```

Each step logs, and on failure it names the step that failed and exits non-zero. Keys look like `postgres-backups/app/app_20261130T030000Z.dump` (UTC). This step writes to S3, so the user runs it or approves it.

**5. Schedule it.** Pick one:

```cron
# crontab -e (as the deploy user): 03:00 UTC daily
0 3 * * * /srv/app/scripts/backup-postgres.sh >> /var/log/app-backup.log 2>&1
```

```js
// ecosystem.config.js (PM2): a one-shot app that PM2 starts on a schedule
{ name: 'app-backup', script: 'scripts/backup-postgres.sh', interpreter: 'bash',
  cron_restart: '0 3 * * *', autorestart: false }
```

Set `HEALTHCHECK_URL` (for example a healthchecks.io check with a 1-day period and a few hours' grace). The script pings it on success and pings `/fail` on failure, so a stopped cron, a full disk or expired keys all raise an alert. Without it, a broken backup is silent.

**6. Test-restore.** From a laptop or CI, with an admin profile that can list and read the prefix:

```bash
bash "${CLAUDE_SKILL_DIR}/scripts/check-backups.sh" <bucket> postgres-backups/app --profile <admin> \
  --restore --pg-image pgvector/pgvector:pg17 --query "select count(*) from users"
```

It fails if the newest backup is older than `--max-age-hours` (default 26) or under 1 KB. With `--restore`, it downloads the newest dump, restores it into a throwaway container (removed afterwards) and prints the table count plus your sanity query. `--pg-image` must match the server's major version **and include its extensions** (pgvector, PostGIS). Plain `postgres:17` fails on a dump that uses `vector`. Run it after setup, then monthly, or from a scheduled CI job.

## Restoring for real

Never restore over the live database without the user. The procedure (stop the app, restore into a new database, check it, switch over) is in [REFERENCE.md](REFERENCE.md).

## Replacing an old backup_postgres.sh

Older copies of the script in these projects have problems this version fixes:
- they call `error` before defining it;
- they gzip a `-Fc` dump that's already compressed, and name it `.sql`;
- they check the upload only with `s3 ls`;
- they never test that the dump reads back;
- they assume the keys may delete.

To switch over:
1. Keep the old S3 prefix, or move it along with the lifecycle rule.
2. Replace the script and the cron entry.
3. Narrow the IAM policy to the template's.
4. Run step 6.
