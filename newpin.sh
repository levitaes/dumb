#!/bin/sh
# newpin.sh - generate a one-time pairing PIN for dumb-website.
# the next device that enters it on /pin gets a 90-day session;
# the PIN is consumed on first success and expires after 30 minutes.
# usage (from anywhere):  ssh yourbox /path/to/repo/newpin.sh
DIR="$(cd "$(dirname "$0")" && pwd)"
PIN=$(od -An -N2 -tu2 /dev/urandom | tr -d ' ')
PIN=$(printf "%04d" "$((PIN % 10000))")
EXPIRES=$(( $(date +%s) + 1800 ))
printf '{"pin":"%s","expires":%d}\n' "$PIN" "$EXPIRES" > "$DIR/data/pairpin.json"
echo "pairing pin: $PIN"
echo "valid 30 minutes · one device · open https://dumb.levitaes.net/pin"
