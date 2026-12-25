#!/usr/bin/env bash
set -euo pipefail
env -i PATH=/usr/local/bin:/usr/bin:/bin CI=true \
  BRANDING_SOURCE_ROOT=/work \
  BRANDING_PACKAGE_ROOT=/proof/runtime/prefix/lib/node_modules/openclaw \
  BRANDING_STAGE_RECEIPT=/proof/identity-stage.json \
  BRANDING_ATTEMPT_ROOT=/proof/branding-attempt-01 \
  PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH="${PINNED_CHROMIUM_EXECUTABLE:?Exact path in prepared browser image}" \
  bash /branding-support/run.sh
