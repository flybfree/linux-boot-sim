#!/bin/sh
# Assemble index.html from the part files in src/.
# index.html is generated — never hand-edit it, edit src/ and re-run this.
set -e
DIR=$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)
SRC=${SRC:-$DIR/src}
OUT=${OUT:-$DIR/index.html}
[ -d "$SRC" ] || { echo "no such src: $SRC" >&2; exit 1; }
for f in b1_head.html b2_body.html b3_data_fw.js b4_data_kernel.js b5_data_user.js \
         b6_data_profiles.js b6b_data_chain.js b7_render.js b8_ui.js b9_term.js b10_scen.js; do
  [ -f "$SRC/$f" ] || { echo "missing part: $f" >&2; exit 1; }
done
{
  cat "$SRC/b1_head.html"
  cat "$SRC/b2_body.html"
  echo '<script>'
  cat "$SRC/b3_data_fw.js"
  cat "$SRC/b4_data_kernel.js"
  cat "$SRC/b5_data_user.js"
  cat "$SRC/b6_data_profiles.js"
  cat "$SRC/b6b_data_chain.js"
  cat "$SRC/b7_render.js"
  cat "$SRC/b8_ui.js"
  cat "$SRC/b9_term.js"
  cat "$SRC/b10_scen.js"
  echo '</script>'
  echo '</body>'
  echo '</html>'
} > "$OUT"
printf '%s  %s\n' "$(md5sum "$OUT" | cut -d' ' -f1)" "$OUT"
ls -l "$OUT" | awk '{printf "%d bytes\n", $5}'
