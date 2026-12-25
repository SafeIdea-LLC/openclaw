#!/usr/bin/env bash
set -euo pipefail
umask 077
probe_phase=${1:?Usage: run.sh stage or runtime}
[[ $# == 1 && ( "$probe_phase" == stage || "$probe_phase" == runtime ) ]]
: "${PROBE_PROOF_ROOT:?Fresh task-owned evidence directory}"
: "${PROBE_SOURCE_ROOT:?Pinned source checkout with ready dependencies}"
: "${PROBE_PACKAGE_ROOT:?Installed package below PROBE_PROOF_ROOT/runtime}"
: "${PROBE_ARCHIVE:?Exact candidate tarball}"
: "${PROBE_ARCHIVE_SHA256:?Expected tarball SHA256}"
: "${PROBE_VERSION:?Expected package version}"
: "${PROBE_BUILD_ID:?Expected embedded build ID}"
: "${PROBE_SOURCE_SHA:?Expected source SHA}"
: "${PROBE_NATIVE_VERSION:?Expected bundled Codex version}"
: "${PROBE_MODEL_REF:?Public catalog-supported synthetic OpenAI model reference}"
: "${PROBE_CONFIG_PROFILE:?stable or main}"
[[ ${CI:-} == true || ${CI:-} == 1 ]] || { echo 'CI fixture only; not an operator Gateway command.' >&2; exit 1; }
probe_support=$(cd -- "$(dirname -- "$0")" && pwd)
export HOME="$PROBE_PROOF_ROOT/runtime/home"
export NPM_CONFIG_CACHE="$PROBE_PROOF_ROOT/runtime/npm-cache"
export OPENCLAW_STATE_DIR="$PROBE_PROOF_ROOT/runtime/lab-home/state"
export OPENCLAW_CONFIG_PATH="$OPENCLAW_STATE_DIR/openclaw.json"
export OPENCLAW_NO_AUTO_UPDATE=1
record_phase_exit() {
  phase_exit=$?
  trap - EXIT
  printf '%s\n' "$phase_exit" > "$PROBE_PROOF_ROOT/$probe_phase.exit"
  echo "PROBE_PHASE_FINISHED phase=$probe_phase exit=$phase_exit"
  exit "$phase_exit"
}
if [[ "$probe_phase" == stage ]]; then
  mkdir -p "$PROBE_PROOF_ROOT"
  mkdir "$PROBE_PROOF_ROOT/runtime"
  mkdir -p "$HOME" "$NPM_CONFIG_CACHE" "$PROBE_PROOF_ROOT/logs"
  trap record_phase_exit EXIT
  node "$probe_support/verify-inputs.mjs" init
  npm install --global --prefix "$PROBE_PROOF_ROOT/runtime/prefix" "$PROBE_ARCHIVE" --no-fund --no-audit
  node "$probe_support/verify-inputs.mjs" stage
  printf '%s\n' 'STAGE_PASSED' > "$PROBE_PROOF_ROOT/stage.ok"
  echo PROBE_STAGE_FINISHED
else
  [[ $(cat "$PROBE_PROOF_ROOT/stage.ok") == STAGE_PASSED ]]
  [[ $(cat "$PROBE_PROOF_ROOT/stage.exit") == 0 ]]
  [[ ! -e "$PROBE_PROOF_ROOT/runtime.started" ]] || { echo 'Use a fresh attempt; runtime already attempted.' >&2; exit 1; }
  node --input-type=module -e 'import assert from "node:assert/strict"; import fs from "node:fs"; assert.deepEqual(fs.readdirSync("/sys/class/net").sort(), ["lo"], "Runtime requires a network-none Linux container");'
  date -u +%FT%TZ > "$PROBE_PROOF_ROOT/runtime.started"
  trap record_phase_exit EXIT
  node "$probe_support/verify-inputs.mjs" runtime
  mkdir -p "$OPENCLAW_STATE_DIR"
  printf '%s\n' '{"gateway":{"mode":"local"},"plugins":{"slots":{"memory":"none"},"entries":{"codex":{"enabled":true}}}}' > "$OPENCLAW_CONFIG_PATH"
  node "$PROBE_PACKAGE_ROOT/openclaw.mjs" doctor --fix --non-interactive --no-workspace-suggestions > "$PROBE_PROOF_ROOT/logs/doctor.log" 2>&1
  node "$PROBE_PACKAGE_ROOT/openclaw.mjs" plugins inspect codex --runtime --json > "$PROBE_PROOF_ROOT/logs/after-doctor-inspect.json" 2> "$PROBE_PROOF_ROOT/logs/inspect.stderr.log"
  node "$probe_support/verify-inputs.mjs" selected
  touch "$PROBE_PROOF_ROOT/runtime/qualification.ok"
  bash "$probe_support/prepare-tls.sh" > "$PROBE_PROOF_ROOT/logs/tls.log" 2>&1
  set +e
  node --import "$PROBE_SOURCE_ROOT/scripts/tsx.mjs" "$probe_support/gateway-production-shape-probe.mjs"
  probe_exit=$?
  set -e
  printf '%s\n' "$probe_exit" > "$PROBE_PROOF_ROOT/probe.exit"
  echo "PROBE_RUNTIME_FINISHED exit=$probe_exit"
  if [[ "$probe_exit" == 0 ]]; then
    node "$probe_support/verify-inputs.mjs" runtime-final
  fi
  exit "$probe_exit"
fi
