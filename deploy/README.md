# Deploying Kawakaze on Ubuntu

Assumes Ubuntu 24.04, a domain pointing at the VPS, and the repo at `/opt/kawakaze`.

1. Node 24 and nginx:
   ```
   curl -fsSL https://deb.nodesource.com/setup_24.x | sudo bash -
   sudo apt install -y nodejs nginx certbot python3-certbot-nginx sqlite3 rsync
   ```
2. User and code:
   ```
   sudo useradd --system --home /opt/kawakaze --shell /usr/sbin/nologin kawakaze
   sudo git clone <repo> /opt/kawakaze && cd /opt/kawakaze
   npm ci && npm run build
   sudo mkdir -p data && sudo chown -R kawakaze:kawakaze data
   ```
3. Config: `cp .env.example .env`, then set `PUBLIC_URL=https://your.domain`, `SECRET`, OAuth and Turnstile keys.
   Remove `SERVE_STATIC` and `DEV_LOGIN`. OAuth callbacks are `https://your.domain/auth/github/callback` and
   `https://your.domain/auth/google/callback`.
4. Service: `sudo cp deploy/kawakaze.socket deploy/kawakaze.service /etc/systemd/system/`, then
   `sudo systemctl daemon-reload && sudo systemctl enable --now kawakaze.socket kawakaze`.
   Logs: `journalctl -u kawakaze -f`. The socket unit holds port 8787 and hands it to the app, so the port stays
   open while the app restarts and requests made during an update wait instead of failing with 502. To change the
   port, edit `ListenStream` in the socket unit and `proxy_pass` in the nginx config.
5. nginx: copy `deploy/nginx.conf` to `/etc/nginx/sites-available/kawakaze`, replace the domain, link it into
   `sites-enabled`, check with `sudo nginx -t && sudo systemctl reload nginx`, then run
   `sudo certbot --nginx -d your.domain`: it adds the HTTPS block, the certificate and the redirect to the config
   on its own. The sample is plain HTTP on purpose, since nginx refuses to start with certificate paths that
   don't exist yet. nginx needs read access to `/opt/kawakaze/web` and `/opt/kawakaze/data/media`.
6. Admin: sign in once on the site, then
   `sudo -u kawakaze npm run cli -- admin <username>`. Invites: `npm run cli -- invite 5 friends` or the admin page.

## Updating

```
cd /opt/kawakaze && sh deploy/update.sh
```
That pulls, rebuilds and restarts the service, which is required: the app reads `index.html` once at startup.
Migrations run on startup. If `deploy/nginx.conf` changed, copy it over again before the reload.

Installs from before the socket unit need a one-time switch, since the running app holds port 8787 itself:
```
sudo cp deploy/kawakaze.socket deploy/kawakaze.service /etc/systemd/system/ && sudo systemctl daemon-reload
sudo systemctl stop kawakaze && sudo systemctl enable --now kawakaze.socket && sudo systemctl start kawakaze
```
`journalctl -u kawakaze` should then say `listening on the systemd socket`.

## Backups

`deploy/backup.sh` takes a consistent snapshot of the database while the app runs, checks it with sqlite's integrity
check, gzips it into `/var/backups/kawakaze/db/` and mirrors `data/media/` into `/var/backups/kawakaze/media/`.
Snapshots older than 14 days are deleted; pictures in the mirror are kept, so older snapshots still have theirs.
Run it nightly from root's crontab (`sudo crontab -e`):
```
15 4 * * * /bin/sh /opt/kawakaze/deploy/backup.sh
```
`BACKUP_DIR` and `KEEP_DAYS` in the environment change where backups go and how long they're kept, e.g.
`15 4 * * * KEEP_DAYS=30 /bin/sh /opt/kawakaze/deploy/backup.sh`. Cron mails the output (one line per run, or the
error). These backups live on the same server: copy `/var/backups/kawakaze` somewhere else too, for example with
`rsync -a` from another machine or the VPS provider's snapshots.

Restoring a snapshot:
```
sudo systemctl stop kawakaze
cd /opt/kawakaze/data
sudo mkdir -p before-restore && sudo mv kawakaze.db* before-restore/
sudo sh -c 'gunzip -c /var/backups/kawakaze/db/kawakaze-<time>.db.gz > kawakaze.db'
sudo rsync -a /var/backups/kawakaze/media/ media/
sudo chown -R kawakaze:kawakaze kawakaze.db media
sudo systemctl start kawakaze
```
Anything written after the snapshot is lost; `before-restore/` keeps the replaced database until you delete it.
