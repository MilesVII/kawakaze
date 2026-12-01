#!/bin/sh
# Backs up the database and the uploaded pictures while the app keeps running. Run as root, e.g. nightly from cron
# (`sudo crontab -e`):
#   15 4 * * * /bin/sh /opt/kawakaze/deploy/backup.sh
#
# Optional settings, from the environment:
#   BACKUP_DIR  where the backups go, default /var/backups/kawakaze
#   KEEP_DAYS   how many days of database snapshots to keep, default 14
#   DATA_DIR    the app's data folder, default DATA_DIR from .env, else data/ in the repo
#
# What it leaves in BACKUP_DIR:
#   db/kawakaze-<UTC time>.db.gz  a consistent snapshot of the database that passed sqlite's integrity check
#   media/                        a mirror of data/media; nothing is ever deleted from it, so older snapshots keep
#                                 their pictures
# Restoring is described in deploy/README.md.
set -eu

ROOT=$(cd "$(dirname "$0")/.." && pwd)
if [ -z "${DATA_DIR:-}" ] && [ -f "$ROOT/.env" ]; then
	DATA_DIR=$(sed -n 's/^DATA_DIR=//p' "$ROOT/.env" | tail -n 1 | tr -d "\"'\r")
fi
DATA_DIR=${DATA_DIR:-data}
case $DATA_DIR in
	/*) ;;
	*) DATA_DIR=$ROOT/$DATA_DIR ;;
esac
BACKUP_DIR=${BACKUP_DIR:-/var/backups/kawakaze}
KEEP_DAYS=${KEEP_DAYS:-14}
DB=$DATA_DIR/kawakaze.db

fail() {
	echo "backup: $*" >&2
	exit 1
}
[ -f "$DB" ] || fail "no database at $DB"
for tool in sqlite3 gzip rsync flock; do
	command -v "$tool" >/dev/null || fail "$tool is not installed"
done
case $KEEP_DAYS in
	''|*[!0-9]*) fail "KEEP_DAYS must be a number of days" ;;
esac
case $BACKUP_DIR in
	*\'*) fail "BACKUP_DIR can't contain a single quote" ;;
esac

# the backups hold sessions and everyone's data: nobody else gets to read them
umask 077
mkdir -p "$BACKUP_DIR/db" "$BACKUP_DIR/media"
chmod 700 "$BACKUP_DIR"

# one run at a time
exec 9>"$BACKUP_DIR/.lock"
flock -n 9 || fail "another backup is still running"

STAMP=$(date -u +%Y-%m-%dT%H%M%SZ)
TMP=$BACKUP_DIR/db/.kawakaze-$STAMP.db
OUT=$BACKUP_DIR/db/kawakaze-$STAMP.db.gz
trap 'rm -f "$TMP" "$TMP-wal" "$TMP-shm" "$TMP.gz"' EXIT

# 1. The database, through sqlite's online backup. The app keeps the database in WAL mode, where the latest writes
#    live in kawakaze.db-wal: a plain cp of kawakaze.db can miss them or catch a half-written page, this can't.
#    Running as root is fine: sqlite gives any -wal or -shm file it creates to the database's owner.
sqlite3 -bail -cmd ".timeout 30000" "$DB" ".backup '$TMP'"
CHECK=$(sqlite3 "$TMP" "pragma integrity_check")
[ "$CHECK" = "ok" ] || fail "the snapshot failed the integrity check: $CHECK"
gzip -q "$TMP"
mv "$TMP.gz" "$OUT"

# 2. The pictures, after the database, so everything the snapshot refers to is already there. They're named by
#    their content and never change, so an incremental copy is enough.
if [ -d "$DATA_DIR/media" ]; then
	rsync -a "$DATA_DIR/media/" "$BACKUP_DIR/media/"
fi

# 3. Snapshots older than KEEP_DAYS; the one just made is never among them
find "$BACKUP_DIR/db" -type f -name 'kawakaze-*.db.gz' -mtime +"$KEEP_DAYS" -delete

echo "backup: $OUT ($(du -h "$OUT" | cut -f1))"
