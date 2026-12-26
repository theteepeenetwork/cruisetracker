#!/usr/bin/env bash
# Run once on the server. Adds a scheduled job that checks GitHub every 15 minutes and updates the
# tracker when there is something new. Run it again to change nothing; run with "remove" to undo.
set -euo pipefail

DIR="$(cd "$(dirname "$0")/.." && pwd)"
JOB="*/15 * * * * $DIR/scripts/auto-update.sh >> $DIR/auto-update.log 2>&1 # cruisetracker-auto-update"

# If this user can run Docker directly, the job is theirs. Otherwise it goes in root's schedule.
if docker ps >/dev/null 2>&1; then CRON=(crontab); WHO="$(id -un)"; else CRON=(sudo crontab); WHO="root"; fi

CURRENT="$("${CRON[@]}" -l 2>/dev/null | grep -v 'cruisetracker-auto-update' || true)"
if [ "${1:-}" = "remove" ]; then
  printf '%s\n' "$CURRENT" | "${CRON[@]}" -
  echo "Automatic updates removed."
  exit 0
fi
printf '%s\n%s\n' "$CURRENT" "$JOB" | sed '/^$/d' | "${CRON[@]}" -
chmod +x "$DIR/scripts/auto-update.sh"
echo "Automatic updates are on (in $WHO's schedule): GitHub is checked every 15 minutes."
echo "Log: $DIR/auto-update.log"
