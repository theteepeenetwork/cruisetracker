#!/usr/bin/env bash
# Brings this server's copy up to date with GitHub and restarts the tracker, only when something
# has changed. Run by cron (see install-auto-update.sh); safe to run by hand at any time.
set -euo pipefail

DIR="$(cd "$(dirname "$0")/.." && pwd)"
cd "$DIR"

# One run at a time: a slow build must not overlap the next tick.
exec 9>"/tmp/cruisetracker-update.lock"
flock -n 9 || exit 0

say() { echo "$(date '+%Y-%m-%d %H:%M:%S') $*"; }

# Git always runs as the folder's owner, so files never end up owned by root when cron runs as root.
OWNER="$(stat -c %U "$DIR")"
as_owner() { if [ "$(id -un)" = "$OWNER" ]; then "$@"; else sudo -u "$OWNER" "$@"; fi; }

BRANCH="$(as_owner git rev-parse --abbrev-ref HEAD)"
as_owner git fetch --quiet origin "$BRANCH"
LOCAL="$(as_owner git rev-parse HEAD)"
REMOTE="$(as_owner git rev-parse "origin/$BRANCH")"
[ "$LOCAL" = "$REMOTE" ] && exit 0

say "Update found on $BRANCH: ${LOCAL:0:7} -> ${REMOTE:0:7}"
# Fast-forward only: if someone has edited files here, stop and say so instead of overwriting them.
if ! as_owner git merge --quiet --ff-only "origin/$BRANCH"; then
  say "Could not update: this folder has local changes or has diverged from GitHub. Nothing was changed."
  exit 1
fi

# Build first. If the build fails the old version keeps running, and the code is put back so the
# next tick tries again instead of thinking it is up to date.
if docker compose build --quiet; then
  docker compose up -d
  docker image prune -f --filter "label=app=cruisetracker" >/dev/null   # only this app's old builds
  say "Updated and restarted at ${REMOTE:0:7}"
else
  as_owner git reset --quiet --keep "$LOCAL"
  say "Build failed at ${REMOTE:0:7}. Still running ${LOCAL:0:7}; will retry."
  exit 1
fi
