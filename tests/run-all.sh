#!/usr/bin/env bash
# Everything: model, DOM, browser.
set -euo pipefail
cd "$(dirname "$0")"
../build.sh >/dev/null
echo "───── model ─────"; ./run-logic.sh
echo; echo "───── dom ─────";   ./run-dom.sh
echo; echo "───── browser ─────"; ./run-browser.sh
