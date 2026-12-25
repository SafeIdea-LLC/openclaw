## 2026.12.21-si.1

Candidate based on OpenClaw v2026.12.20, commit
23b5b23cd946fc0ee2bdef0a5aed6b47a86b4ddd. The next-patch prerelease label
identifies this fork build; it does not imply upstream v2026.12.21 content.

Carries the pending-completion tool-catalog and native yield-output receipt
repairs, together with gateway-wide PWA identity. Existing upstream continuation
and personal-icon behavior remain upstream-owned. The package explicitly bundles
the patched Codex plugin and verifies its native runtime after clean installation.

This is an unqualified candidate until exact-artifact checks complete. Source
checks, packaged continuation behavior, retained-state admission, browser/PWA
upgrade behavior, and live same-child continuation acceptance are separate gates.
No release publication, installation, service restart, or rollback is authorized
by producing this artifact. Use a separately qualified, exact-artifact operator
handoff; the previous release-template installer is not included or supported.
