# Putting Gharaway PMS on EC2

**Only one copy may run.** Stop the app on your computer before starting it on the server. Two copies
would both send WhatsApp messages and both change Airbnb prices.

Needs: Node 22.13 or newer, a domain name pointing at the server, and ports 80 and 443 open in the
security group. Port 4000 stays closed. If another website already uses ports 80/443 on this server,
add a site to that web server instead of installing Caddy: pass everything to `127.0.0.1:4000`, set
`X-Forwarded-For` and `X-Forwarded-Proto`, and allow 20 MB uploads.

## 1. AWS
1. Create an S3 bucket in the same region. Leave "Block all public access" on.
2. Put the bucket name into `iam-policy.json`, create a role for EC2 with that policy, and attach the
   role to the instance (EC2 > Actions > Security > Modify IAM role). If the instance already has a
   role, add the policy to that role. No AWS keys go into `.env`.

## 2. Copy the data (once, from your computer)
Stop the app on your computer first, then:
```
cd backend; npm run export-db
```
Copy `deploy/out/pms.sqlite` to the server with `scp`, then delete the local copy.

## 3. Install (on the server)
The repository is private, so the server gets its own read-only key:
```
sudo useradd --system --create-home --shell /usr/sbin/nologin gharaway
sudo -u gharaway -H ssh-keygen -t ed25519 -N "" -f /home/gharaway/.ssh/id_ed25519
sudo cat /home/gharaway/.ssh/id_ed25519.pub
```
Add that line on GitHub: repository > Settings > Deploy keys > Add deploy key. Leave "Allow write access" off. Then:
```
sudo mkdir /opt/gharaway-pms && sudo chown gharaway:gharaway /opt/gharaway-pms
sudo -u gharaway -H git clone git@github.com:OWNER/REPOSITORY.git /opt/gharaway-pms
sudo -u gharaway mkdir -p /opt/gharaway-pms/backend/data
sudo install -o gharaway -g gharaway -m 600 pms.sqlite /opt/gharaway-pms/backend/data/pms.sqlite && rm pms.sqlite
sudo -u gharaway sh -c 'cd /opt/gharaway-pms/backend && umask 077 && cp -n .env.example .env'
sudo -u gharaway nano /opt/gharaway-pms/backend/.env      # same values as on your computer, plus S3_BUCKET and AWS_REGION
sudo cp /opt/gharaway-pms/deploy/gharaway-pms.service /etc/systemd/system/
sudo systemctl daemon-reload && sudo systemctl enable gharaway-pms
sudo sh /opt/gharaway-pms/deploy/update.sh                # installs, builds and starts the app
```
Your password moves with the database. To change it: `sudo -u gharaway -H sh -c 'cd /opt/gharaway-pms/backend && npm run set-password'`.

Install Caddy, put `deploy/Caddyfile` (with your domain) at `/etc/caddy/Caddyfile`, then `sudo systemctl reload caddy`.

## 4. Webhooks
- Repull: `https://<domain>/webhooks/repull`, events `reservation.created`, `reservation.updated`, `reservation.cancelled`. Secret goes into `REPULL_WEBHOOK_SECRET`.
- Meta: `https://<domain>/webhooks/whatsapp`, with `WHATSAPP_WEBHOOK_VERIFY_TOKEN` and `WHATSAPP_APP_SECRET` set.
- `sudo systemctl restart gharaway-pms` after changing `.env`.

## 5. Landing page (gharaway.site)
1. At the domain's DNS, add an A record: name `@`, value: the server's IP address. `www` already points to `@`.
2. `update.sh` builds the page into `/opt/gharaway-pms/landing/dist`. The first update after this step was
   added still runs the old script, so run it twice.
3. Add the `gharaway.site` and `www.gharaway.site` blocks from `deploy/Caddyfile` to `/etc/caddy/Caddyfile`,
   then `sudo caddy validate --config /etc/caddy/Caddyfile && sudo systemctl reload caddy`.
4. The Airbnb link for the booking buttons is `LISTING` in `landing/src/site.js`.

## Updating later
After a pull request is merged:
```
sudo sh /opt/gharaway-pms/deploy/update.sh
```

Logs: `journalctl -u gharaway-pms -f`
