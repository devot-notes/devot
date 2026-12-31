#!/usr/bin/env bash
# Run from the checkout. All generated projects are private temporary directories.
set -euo pipefail
cd "$(dirname "$0")/../.."
lab=experiments/notes-qa
export NSH_TSC="$PWD/node_modules/.bin/tsc"
unset DEVOT_FIND_CONTROL DEVOT_TABLE_CONTROL DEVOT_SHELF_CONTROL
version=$(nsh --version)
if [[ "$version" != 'nsh 0.12.0 (7b4d3a7)' ]]; then
  echo "Expected NSH 0.12.0 (7b4d3a7), got $version" >&2
  exit 1
fi
[[ -x "$NSH_TSC" && -f "$lab/interop/node_modules/ywasm/package.json" ]] || {
  echo 'Install the locked workspace and interop test dependencies first.' >&2
  exit 1
}

pnpm exec tsc -p "$lab/tsconfig.controls.json"
kit=$(node "$lab/prepare.mjs" find)
echo "Generated synthetic app in $kit"
(cd "$kit" && nsh check --tsc "$NSH_TSC")
# replay runs the full NSH suite and consumes its actual save checkpoints.
node "$lab/replay.mjs" "$kit"
(cd "$kit" && nsh build --offline --release)
node "$lab/write-verify.mjs" "$kit"
node "$lab/format-verify.mjs" "$kit"
node "$lab/verify.mjs" "$kit"
DEVOT_READING_CONTROL="$kit" pnpm exec vitest run --config "$lab/reading.config.mjs"
python3 -B "$lab/save-guards.py" "$kit"
python3 -B "$lab/material-policy.py" "$kit"
driver=$(python3 -B "$lab/native-modes.py" "$kit")
echo "Native comparison driver (type check only) in $driver"
(cd "$driver" && nsh check --tsc "$NSH_TSC")

report=$(node "$lab/proof.mjs" "$kit")
echo "$report"
DEVOT_FIND_CONTROL="$kit" DEVOT_SHELF_CONTROL="$(tail -1 <<<"$report")" \
  pnpm exec vitest run --config "$lab/service.config.mjs"
table=$(node "$lab/prepare.mjs" table)
echo "Table control in $table"
node "$lab/replay.mjs" "$table"
DEVOT_TABLE_CONTROL="$table" pnpm exec vitest run --config "$lab/service.config.mjs"

batch=$(node "$lab/prepare.mjs" find)
echo "Multi-edit control in $batch"
node "$lab/batch-verify.mjs" "$batch"
node "$lab/batch-replay.mjs" "$batch"
echo 'Synthetic Notes QA passed.'
