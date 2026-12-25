#!/usr/bin/env bash
# Keep the unpinned npm installation outside both source checkouts.
set -euo pipefail
cd "$(dirname "$0")"
work=$(mktemp -d /tmp/rill-durable-deps-XXXXXXXX)
trap 'rm -rf -- "$work"' EXIT
cp tasks.ts worker.ts trial.test.ts "$work/"
cd "$work"
npm install --prefix "$work" --no-save --no-package-lock --ignore-scripts --no-audit --no-fund \
  @earendil-works/pi-durable @earendil-works/chord @earendil-works/pi-ai @earendil-works/pi-schema
node -p '"Node " + process.version + ", pi-durable " + require("@earendil-works/pi-durable/package.json").version'
du -sh node_modules
node --test trial.test.ts
