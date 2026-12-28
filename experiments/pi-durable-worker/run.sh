#!/usr/bin/env bash
# Install the unpinned experiment dependencies outside the production
# package.json and run the experiment tests.
set -euo pipefail
cd "$(dirname "$0")/../.."

npm install --prefix "$(pwd)/experiments/pi-durable-worker" \
  --no-save --no-package-lock --ignore-scripts --no-audit --no-fund \
  @earendil-works/pi-durable @earendil-works/chord @earendil-works/pi-ai @earendil-works/pi-schema >/dev/null
node -p '"Node " + process.version + ", pi-durable " +
  require("./experiments/pi-durable-worker/node_modules/@earendil-works/pi-durable/package.json").version'
du -sh experiments/pi-durable-worker/node_modules

case ${1:-} in
  --live)
    node --test experiments/pi-durable-worker/tests/live.test.ts
    ;;
  --measure)
    node experiments/pi-durable-worker/tests/measure.ts
    ;;
  *)
    node --test experiments/pi-durable-worker/tests/route-a.test.ts \
      experiments/pi-durable-worker/tests/route-b.test.ts
    ;;
esac
