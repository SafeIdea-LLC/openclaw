# Exact-package continuation probe — unexecuted preparation

Adapted from the November 25 large-yield witness. Only helper source was copied;
no installed trees, configuration, raw receipts or production credentials were
copied. This copy lives on a separate qualification-only branch and is not an installable candidate.

## Entry points

The CI runner owns two disposable Linux x64 containers and their recorded IDs.
Use a current Node runtime satisfying the candidate manifest, npm, git, Bash and
OpenSSL. The pinned product checkout must already have its frozen dependencies
installed: its `scripts/tsx.mjs` loader and GatewayClient transport are used. The
Gateway, Codex plugin and native executable themselves come exclusively from
the installed tarball. No live data or credentials are mounted.

Mount these inputs at the same paths in both containers:

- This frozen support directory, read-only, for example `/support`.
- Exact candidate tarball, read-only, for example `/artifact/candidate.tgz`.
- Exact product source with ready dependencies, read-only, for example `/work`.
- One empty task-owned evidence directory, writable, for example `/proof`.

Supply these environment values explicitly, replacing every placeholder with
verified artifact metadata (not guesses):

```bash
CI=true
PROBE_PROOF_ROOT=/proof
PROBE_SOURCE_ROOT=/work
PROBE_PACKAGE_ROOT=/proof/runtime/prefix/lib/node_modules/openclaw
PROBE_ARCHIVE=/artifact/candidate.tgz
PROBE_ARCHIVE_SHA256=<tarball SHA-256>
PROBE_VERSION=2026.12.21-si.1
PROBE_BUILD_ID=<exact embedded build ID>
PROBE_SOURCE_SHA=<exact candidate source commit>
PROBE_NATIVE_VERSION=0.180.0
PROBE_CONFIG_PROFILE=stable
PROBE_MODEL_REF=<public catalog-supported OpenAI model reference>
```

1. In the online, secretless dependency-staging container:
   `bash /support/run.sh stage`
2. Join stage and require both its actual exit and `/proof/stage.exit` to be zero.
3. Start a separate `--network none` runtime container with the same mounts/env:
   `bash /support/run.sh runtime`
4. Join it, retain the actual exit, `runtime.exit`, `probe.exit`, and all evidence.

The wrapper refuses reused attempts and runtime network interfaces other than
loopback. Docker containment is supplied by the caller, not created by this
wrapper. Retain each creation-returned full container ID, validate it before
cleanup, and never infer ownership from a name or discovery query. Do not edit
these scripts while either phase executes. Freeze their hashes before launch;
the input receipt additionally binds all support files and the source client.

The provider is synthetic HTTPS behind a local-only CONNECT proxy. The model
reference selects catalog/tool metadata, not a paid inference call. No production
API key is accepted by this design; the child Gateway receives only a synthetic
key and loopback proxy. Network-disabled execution is still mandatory.

## Preserved proof

The probe retains all five original-child turns; three genuine parent yields;
three persisted native yield acknowledgements; exactly-once result consumption;
one original parent/child lineage; more than 512 KiB successful read-only padding;
and final idle-suspension/resume convergence. Stage writes `identity-stage.json`
once, containing candidate/build identity, core manifest/launcher/dist digests,
selected Codex plugin file digests and native manifest/executable digests. Runtime
compares these against that baseline before Doctor, after plugin selection, and
after a successful behavioral probe. Separate write-once `identity-runtime.json`,
`identity-selected.json` and `identity-runtime-final.json` retain those snapshots;
none replaces the stage baseline. Nested `node_modules` trees and other plugins
are outside this snapshot, except the explicitly checked native packages.

At the first native provider request and each of the three held yields, read-only
Linux `/proc` inspection proves the observed app-server is a descendant of the
spawned Gateway, with stable PID/start-time ancestry. Every terminal app-server
executable must have the staged native path and SHA-256. Intermediate npm Node
launchers are excluded only when another app-server process descends from them.
The recorded version is bound by exact executable bytes to the stage binary's
verified `--version`, not inferred from a plugin manifest. PATH and the normal
managed-binary resolver remain unchanged: selecting a newer standalone executable
fails this exact-candidate witness instead of silently testing different bytes.

Configuration no longer includes retired heartbeat in either profile. Optional
unrelated provider/channel plugins are not enabled. The current source still
exposes the Doctor flags, `dist/entry.js`, plugin runtime inspection, and suspension
RPCs used here.

## Untested assumptions and limitations

No syntax check, fixture, build or runtime execution has been performed on this
adaptation. Select a public candidate-supported model whose catalog enables the
native tool dialect; this selection remains unqualified. Native 0.180 response
and persisted-item shapes, title generation, completion-envelope parsing, plugin
inspection fields, packaged native layout, readable `/proc` ancestry at each
sampling point, and source-client compatibility may
need evidence-led fixture adaptations. Preserve failed attempts; do not weaken
five-turn/yield/receipt assertions to accommodate setup changes.

This is exact patched-package proof only. It does not establish that stock still
fails, validate existing operator state, exercise systemd cutover or recovery,
prove browser-installed PWA behavior, or replace real-provider/live acceptance.
Raw captures contain only synthetic fixture content but remain local evidence;
review/sanitize before any publication. Do not copy them into the product PR.
