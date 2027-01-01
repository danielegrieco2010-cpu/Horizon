#!/usr/bin/env bash
# Which edition to build: 08 or 20 (the Italian hour it must be ready by).
# Usage: edition.sh "<cron that fired, empty for a manual run>" <editions per day: 1 or 2> <Italian hour now>
set -euo pipefail
cron=$1 per_day=${2:-2} now=$((10#$3))
hour=${cron:+$(cut -d' ' -f2 <<<"$cron")}
case ${hour:-manual} in
  5|6) slot=08 ;;
  17|18) slot=20 ;;
  manual) if ((now < 14)); then slot=08; else slot=20; fi ;;
  *) echo "unknown schedule: $cron" >&2; exit 1 ;;
esac
skip=false
# A manual run is always honoured; a single edition a day is the morning one.
if [[ -n $cron && $per_day == 1 && $slot != 08 ]]; then skip=true; fi
# A scheduled evening run delayed past midnight still belongs to the day before.
back=0
if [[ -n $cron && $slot == 20 ]] && ((now < 17)); then back=1; fi
echo "slot=$slot"
echo "back=$back"
echo "done=$skip"
