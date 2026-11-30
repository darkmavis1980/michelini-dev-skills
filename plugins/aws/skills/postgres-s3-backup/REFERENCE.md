# postgres-s3-backup reference

## Restoring for real

Only with the user, and never by overwriting the live database first.

1. **Pick the dump.** `aws s3 ls s3://<bucket>/<prefix>/` (admin profile). For a point before a bad change, pick the last dump before it. Versioning also keeps older copies of any key for 7 days.
2. **Download:** `aws s3 cp s3://<bucket>/<prefix>/<file>.dump .`
3. **Restore into a new database** next to the live one:
   ```bash
   createdb -h <host> -U <admin> app_restore
   psql -h <host> -U <admin> -d app_restore -c 'create extension if not exists vector'   # extensions the dump needs
   pg_restore -h <host> -U <admin> -d app_restore --no-owner --no-privileges --exit-on-error -j 4 <file>.dump
   ```
   In Docker: `docker exec -i <container> pg_restore -U <user> -d app_restore --no-owner --no-privileges --exit-on-error < <file>.dump`.
4. **Check it:** row counts on the main tables, the newest timestamps, and the migrations table (it must match the code that will run against it).
5. **Switch over:** stop the app, then `ALTER DATABASE app RENAME TO app_broken; ALTER DATABASE app_restore RENAME TO app;` and grant the app role its privileges again (`--no-owner` dropped them). Start the app and keep `app_broken` until the user says to drop it.

To restore a single table, use `pg_restore --list` to make a list file, edit it, then pass it with `-L list.txt`.

## Why these choices

| Choice | Reason |
| --- | --- |
| `pg_dump -Fc` | Compressed, and supports selective restore, `--clean` and parallel `-j` at restore time. Plain SQL needs a separate gzip and allows none of that. |
| `--no-owner --no-privileges` | The dump restores into a database whose roles have different names (QA, a laptop, a new server). |
| `pg_restore --list` before upload | Catches a truncated or empty dump before it replaces a good one in the history. |
| Size check with `head-object` | Proves the object S3 stored is the whole file, not just that a key exists. |
| No delete or list in IAM | The server can't destroy history or see older backups. Lifecycle does the deleting. |
| `STANDARD_IA` + 35-day expiry | Cheaper storage for rarely read objects. IA bills at least 30 days, so expiring sooner costs the same. |
| `flock` | A slow dump never overlaps the next scheduled run (Linux; skipped where `flock` is missing). |
| UTC timestamps in keys | Keys sort in time order and DST never makes two runs collide. |

## Databases with several schemas or very large tables

- The script dumps one database. For several, run it once per database with a different env file (`--env-file`).
- For dumps over a few GB, consider `-Fd -j 4` (a directory format, dumped in parallel) and `tar` it before upload. Larger than that, use WAL archiving or managed snapshots instead of logical dumps.
