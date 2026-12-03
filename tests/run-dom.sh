#!/usr/bin/env bash
# DOM tests: jsdom renders the real index.html and we poke it.
set -euo pipefail
cd "$(dirname "$0")"
export NODE_PATH=${NODE_PATH:-/tmp/opencode/node_modules}
node dom.js
