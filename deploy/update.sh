#!/bin/sh
# Update the server to the newest main. Run as: sudo sh /opt/gharaway-pms/deploy/update.sh
set -eu
cd /opt/gharaway-pms
run() { sudo -u gharaway -H sh -c "$1"; }

run "git fetch origin main && git checkout -q main && git merge --ff-only origin/main"
run "cd backend && npm ci"
run "cd frontend && npm ci && npm run build"
run "cd landing && npm ci && npm run build"
systemctl restart gharaway-pms
sleep 4
curl -fsS http://127.0.0.1:4000/health && echo " running $(run 'git log -1 --format=%h\ %s')"
