import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join, resolve } from "node:path";

const [rootArg, archiveArg, evidenceArg] = process.argv.slice(2);
assert.ok(rootArg && archiveArg && evidenceArg, "Expected install root, tarball, evidence path");
const root = resolve(rootArg);
const archive = resolve(archiveArg);
const expectedCommit = process.env.SI_SOURCE_SHA;
assert.match(expectedCommit ?? "", /^[0-9a-f]{40}$/u);
const readJson = (file) => JSON.parse(readFileSync(file, "utf8"));
const core = readJson(join(root, "package.json"));
assert.equal(core.version, "2026.12.21-si.1");
const build = readJson(join(root, "dist/build-info.json"));
assert.equal(build.version, core.version);
assert.equal(build.commit, expectedCommit);
assert.ok(typeof build.buildId === "string" && build.buildId.length > 0);
const pluginPath = join(root, "dist/extensions/codex/package.json");
const plugin = readJson(pluginPath);
assert.equal(plugin.openclaw.build.bundledDist, true);
const require = createRequire(pluginPath);
const nativePath = require.resolve("@openai/codex/package.json");
const native = readJson(nativePath);
assert.equal(native.version, plugin.dependencies["@openai/codex"]);
const launcher = join(dirname(nativePath), "bin/codex.js");
const nativeVersion = execFileSync(process.execPath, [launcher, "--version"], {
  encoding: "utf8",
}).trim();
assert.equal(nativeVersion, `codex-cli ${native.version}`);
const sha256 = (file) => createHash("sha256").update(readFileSync(file)).digest("hex");
const generatedFiles = [
  "docs/.generated/config-baseline.counts.json",
  "docs/.generated/config-baseline.sha256",
  "CHANGELOG/2026.12.21-si.1.md",
];
const evidence = {
  sourceSha: expectedCommit,
  baseTag: "v2026.12.20",
  baseSha: "23b5b23cd946fc0ee2bdef0a5aed6b47a86b4ddd",
  build,
  archiveSha256: sha256(archive),
  nativeVersion,
  generatedInputSha256: Object.fromEntries(generatedFiles.map((file) => [file, sha256(file)])),
  qualification: {
    cleanInstallAndNativeLauncher: "passed",
    packagedContinuation: "not-run",
    stockVersusPatchedContinuation: "not-run",
    retainedStateUpgrade: "not-run",
    browserInstalledPwa: "not-run",
    liveSameChildContinuation: "not-run",
  },
};
writeFileSync(evidenceArg, `${JSON.stringify(evidence, null, 2)}\n`);
console.log(`Installed candidate verified: ${build.buildId}; ${nativeVersion}`);
