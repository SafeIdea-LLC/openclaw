#!/usr/bin/env bash
set -euo pipefail
umask 077
: "${BRANDING_SOURCE_ROOT:?Pinned prepared source checkout}"
: "${BRANDING_PACKAGE_ROOT:?Exact installed candidate root}"
: "${BRANDING_STAGE_RECEIPT:?Immutable identity-stage.json from package qualification}"
: "${BRANDING_ATTEMPT_ROOT:?New absolute evidence directory}"
: "${PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH:?Prepared pinned Chromium executable}"
[[ ${CI:-} == true || ${CI:-} == 1 ]]
[[ "$BRANDING_ATTEMPT_ROOT" == /* ]]
probe_support=$(cd -- "$(dirname -- "$0")" && pwd)
mkdir "$BRANDING_ATTEMPT_ROOT"
record_exit() {
  probe_exit=$?
  trap - EXIT
  printf '%s\n' "$probe_exit" > "$BRANDING_ATTEMPT_ROOT/harness.exit"
  echo "BRANDING_PACKAGE_FINISHED exit=$probe_exit"
  exit "$probe_exit"
}
trap record_exit EXIT
probe_env=(env -i
  PATH=/usr/local/bin:/usr/bin:/bin CI=true LANG=C.UTF-8 TZ=UTC
  "HOME=$BRANDING_ATTEMPT_ROOT/home" "TMPDIR=$BRANDING_ATTEMPT_ROOT/tmp"
  "BRANDING_SOURCE_ROOT=$BRANDING_SOURCE_ROOT"
  "BRANDING_PACKAGE_ROOT=$BRANDING_PACKAGE_ROOT"
  "BRANDING_STAGE_RECEIPT=$BRANDING_STAGE_RECEIPT"
  "BRANDING_ATTEMPT_ROOT=$BRANDING_ATTEMPT_ROOT"
  "PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH=$PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH"
  "OPENCLAW_UI_E2E_ARTIFACT_DIR=$BRANDING_ATTEMPT_ROOT/artifacts"
  "OPENCLAW_UI_E2E_DIAGNOSTIC_DIR=$BRANDING_ATTEMPT_ROOT/diagnostics"
  "OPENCLAW_VITEST_FS_MODULE_CACHE_PATH=$BRANDING_ATTEMPT_ROOT/fs-module-cache"
)
"${probe_env[@]}" node "$probe_support/prepare.mjs"
cd -- "$BRANDING_SOURCE_ROOT"
set +e
"${probe_env[@]}" node scripts/run-vitest.mjs run \
  --config "$BRANDING_ATTEMPT_ROOT/vitest.config.mjs" --configLoader runner \
  --maxWorkers=1 "$BRANDING_ATTEMPT_ROOT/branding-package.e2e.test.ts" \
  > "$BRANDING_ATTEMPT_ROOT/test.log" 2>&1
probe_test_exit=$?
set -e
printf '%s\n' "$probe_test_exit" > "$BRANDING_ATTEMPT_ROOT/test.exit"
echo "BRANDING_PACKAGE_TEST_FINISHED exit=$probe_test_exit"
[[ "$probe_test_exit" == 0 ]]
"${probe_env[@]}" node "$probe_support/finish.mjs"
