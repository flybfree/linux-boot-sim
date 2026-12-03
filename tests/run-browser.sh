#!/usr/bin/env bash
# Browser tests: real Chromium, real layout, screenshots.
set -euo pipefail
cd "$(dirname "$0")"
export NODE_PATH=${NODE_PATH:-/tmp/opencode/node_modules}
export LD_LIBRARY_PATH=${LD_LIBRARY_PATH:-/tmp/opencode/root/usr/lib/x86_64-linux-gnu}
node browser.js
