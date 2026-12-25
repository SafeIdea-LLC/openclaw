# Actual-package branding probe — source-only preparation

Copied into the qualification-only branch and formatted. Nothing here has been behaviorally executed or captured yet. The frozen continuation helpers remain unchanged. Revision 3 of the CI runner owns image preparation and the network-none phase.

## What it proves if successful

One focused actual-product path, using the exact already-installed candidate:

1. Unauthenticated package Gateway serves configured name/colors, stable `/`
   manifest identity, and real decoded 32/180/192/512 PNGs with the configured
   orange fixture's center pixel, not merely a plausible-size stock image.
2. Canonical pairing opens the package-served UI. Its entry JS bytes equal the
   installed `dist/control-ui` file. No Vite UI server or mocked Gateway.
3. Real Settings → Appearance → Browser tab icon changes from Default to Agent
   avatar and back to Default. Reload must retain branded tab/Home Screen
   previews and Apple link, while the manifest is unchanged.
   The personal Apple raster must contain the green agent fixture and match all
   three rendered Home Screen preview sources.
4. Three after-state frames retain clean PNGs, same-frame section crops,
   measured annotation JSON and annotated copies. The browser uses 1440×1000,
   DPR 1, English, UTC, dark Claw theme, reduced motion, blocked service workers,
   and the canonical Chromium rasterization flags. Fixture images are generated
   solid-color PNGs, not user data.

The narrow HTTP matrix deliberately omits cache/revision/mount/error branches
already covered by the retained unit tests. This is package/root-mount proof,
not a substitute for that coverage.

## Canonical owners and executable entry

`prepare.mjs` writes generated spec/config to a fresh evidence directory, not
the source checkout. Imports resolve into the pinned prepared source. The
configuration adapts only the canonical `ui-e2e-serial-standalone` project,
redirects its caches, and requires exactly one non-skipped passing test.

The spec reuses `createControlUiE2eSuite`, `createOpenClawTestInstance`,
`pairFixture`, `assertServedUi`, `takeControlUiScreenshotFrame`, and
`rasterizeProofAnnotations`. The fixture uses installed `cwd` and explicit
`entrypoint: ["openclaw.mjs"]`, disabling source-build fallback. Source helpers
seed a synthetic config/owner/workspace; actual Gateway, CLI commands and served
UI come from the installed package. The source commit must equal the package's
embedded commit. Test-minimal Gateway switches are removed; no providers/models
are configured or invoked. Unused plugins, discovery, updates and cron are off.

## Integration with package qualification

Use a **new network-none container phase**, after the immutable package-stage
receipt exists. Do not modify/reuse a running helper. Reuse the immutable archive
identity and installed `/proof/runtime/prefix`, not a rebuild or another npm
install. Mount:

- pinned prepared source and dependencies at `/work`, read-only;
- fresh task-owned writable scratch at `/work/.artifacts` only (see below);
- this frozen helper directory at `/branding-support`, read-only;
- the existing task-owned package proof at `/proof`, writable;
- prepared Chromium at its recorded path, read-only if mounted separately.

The container needs Node compatible with the package, source dev dependencies,
Chromium **and its matching Linux shared libraries**. The existing Node-only
package-probe image does not establish browser readiness. Prepare them in an
online secretless image stage using the pinned source's Playwright installer;
record the final image digest/browser package version. Do not install anything
in the network-none phase. Use the runner's existing synthetic UID/GID account,
capability/resource/cleanup policy, no host state/socket/network/PID namespace,
and no credentials. If existing mount allowlists are extended, explicitly add
these exact inputs and the bounded scratch exception; do not relax to arbitrary mounts.

`ci-invocation.fragment.sh` is the exact inner phase command. Supply
`PINNED_CHROMIUM_EXECUTABLE` from the prepared image, not a guessed path. The
runner starts it only in that verified network-none container and preserves its
creation-returned full 64-hex ID. Cleanup uses only that recorded ID; no names,
discovery, prune, or volume deletion. No new Docker orchestration is implemented
here. A new phase must have its own timeout, wait/exit receipts and cleanup.

`run.sh` scrubs the environment, allocates a new attempt, redirects home/temp/
cache paths, and invokes the repository Vitest wrapper. Source code stays
read-only. The canonical compiled-worker owner hardcodes its output parent to
`/work/.artifacts/vitest-workers`; it has no environment override. Give
`/work/.artifacts` a fresh task-owned writable bind mount (retain it on failure)
or container-only tmpfs with the fixture UID/GID. Never expose the host checkout's
existing `.artifacts` as writable. `prepare.mjs` checks writability; the outer
container inspector must prove this exact mount's ownership and all other source
paths remain read-only. The generated spec lives outside source and has a node_modules link
to the read-only prepared dependency tree. External-spec discovery and absolute
imports through the canonical config are **untested integration assumptions**;
failure to collect is a failure, never a pass/skip.

`identity.mjs` compares installed launcher, manifest, build identity and full
core-dist inventory with the existing write-once `identity-stage.json` before
and after. Its inventory uses the original stage exclusions (other extensions
and nested node_modules); the outer package qualifier still owns plugin/native/
dependency identity. No Codex-version or provider-behavior claim is made here.
The source lock, helper sources, generated spec/config and Chromium executable
digest are retained, and helper/browser/stage digests are rechecked at finish.

## Success, inspection and delivery

Require all of: container exit 0, `harness.exit` 0, `test.exit` 0, exactly one
passing test in `vitest.json`, and `qualification.json` status PASS. `result.json`
alone is insufficient: it is written before fixture/browser cleanup settles.
Retain failed attempts, logs, generated inputs, diagnostics and actual exits.

Upload explicitly selected receipts plus `artifacts/**` PNG/annotation/manifest
files with an always-run artifact step. Do not upload the installed prefix,
home, caches, state DB, pairing credentials, or uninspected diagnostic dumps.
The evidence uses synthetic state, but logs/diagnostics can still contain its
pairing token; inspect before broader publication.

PASS is behavioral/package evidence, **not screenshot review or PR completion**.
Inspect full-size and PR-size frames, deliver sanitized images in the originating
chat, then upload/embed and verify rendering in the PR under the media gate.
No media is currently generated or delivered by this source preparation.

The `after-*` stages are all this candidate; initial/reset images are not a
before-revision comparison. Separately capture stock current-main Control UI
with matching viewport/DPR/theme/fixture/interaction state and identify its SHA.
Stock cannot accept appIdentity: do not pretend it ran this branded scenario,
or rewrite DOM to manufacture a before result. A labeled pre-fix diagnostic
build is useful for the exact reset regression but is not a stock release.

Page screenshots and in-product previews do not capture browser tabs, install
dialogs, iOS Home Screen or OS launcher behavior. Actual PWA install/update and
native-platform evidence remain separate; mobile browser emulation does not
close those gaps.
