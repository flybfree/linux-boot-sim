#!/usr/bin/env bash
# Logic tests: the boot model, headlessly, with no DOM at all.
#
# logic.js is not a module — it is concatenated after the data parts and run as
# one script, so it reaches PHASES, LANES, buildBoot, memRegions, unitGraph and
# procTree as plain globals, exactly as the browser does.
set -euo pipefail
cd "$(dirname "$0")"

SRC=${SRC:-$(CDPATH= cd -- ../src && pwd)}
[ -d "$SRC" ] || { echo "no such src: $SRC (set SRC=)" >&2; exit 1; }

cat "$SRC/b3_data_fw.js" "$SRC/b4_data_kernel.js" "$SRC/b5_data_user.js" \
    "$SRC/b6_data_profiles.js" "$SRC/b6b_data_chain.js" logic.js > .logic-run.js
node .logic-run.js
