#!/usr/bin/env bash
# Brings the site's data up to date with a clone of this repository and builds the site:  data/update.sh <clone> <state folder> <data folder>
# The state folder holds commit, packs.json, published.json and raw/ (see checks.py and publish.mjs). Publishing is a separate step: data/publish.mjs
set -euo pipefail
repo=$(cd "$1" && pwd); state=$(cd "$2" && pwd); mkdir -p "$3"; export NBN_DATA=$(cd "$3" && pwd)
cd "$(dirname "$0")/.."
python=${PYTHON:-python3}; workers=${WORKERS:-4}
"$python" data/checks.py "$repo" "$state"
"$python" data/suburbs.py "$repo/results" "$NBN_DATA" "$workers"
node data/files.mjs "$state" "$NBN_DATA" "$workers"
node data/areas.mjs "$NBN_DATA"
"$python" data/past.py "$state" "$NBN_DATA" "$workers"
node data/totals.mjs "$NBN_DATA"
node data/check.mjs "$state" "$NBN_DATA"
node scripts/facts.mjs
node scripts/build.mjs
