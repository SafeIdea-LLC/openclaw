import assert from "node:assert/strict";
import { readFileSync, realpathSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { hash, json, verifyPackageIdentity } from "./identity.mjs";

const attempt = realpathSync(process.env.BRANDING_ATTEMPT_ROOT);
const input = json(path.join(attempt, "input.json"));
assert.equal(hash(input.stageReceipt), input.stageReceiptSha256);
verifyPackageIdentity(input.packageRoot, input.stageReceipt);
const support = path.dirname(fileURLToPath(import.meta.url));
for (const [name, expected] of Object.entries(input.supportHashes))
  assert.equal(hash(path.join(support, name)), expected);
assert.equal(hash(path.join(attempt, "branding-package.e2e.test.ts")), input.generatedSpecSha256);
assert.equal(hash(path.join(attempt, "vitest.config.mjs")), input.generatedConfigSha256);
assert.equal(hash(input.browserExecutable), input.browserExecutableSha256);
assert.equal(readFileSync(path.join(attempt, "test.exit"), "utf8").trim(), "0");
const tests = json(path.join(attempt, "vitest.json"));
assert.equal(tests.success, true);
assert.equal(tests.numTotalTests, 1);
assert.equal(tests.numPassedTests, 1);
assert.equal(tests.numFailedTests, 0);
assert.equal(tests.numPendingTests, 0);
const result = json(path.join(attempt, "result.json"));
assert.equal(result.status, "PASS");
assert.equal(result.sourceSha, input.sourceSha);
assert.deepEqual(result.build, input.build);
assert.deepEqual(result.states, [
  "after-initial-default",
  "after-personal-avatar",
  "after-reset-reload",
]);
const artifacts = realpathSync(result.artifactDir);
assert(artifacts.startsWith(path.join(attempt, "artifacts") + path.sep));
const media = {};
for (const stage of result.states) {
  for (const suffix of ["clean.png", "section.png", "annotated.png", "annotations.json"]) {
    const name = `${stage}-${suffix}`;
    assert(readFileSync(path.join(artifacts, name)).length > 0);
    media[name] = hash(path.join(artifacts, name));
  }
}
writeFileSync(
  path.join(attempt, "qualification.json"),
  JSON.stringify(
    {
      status: "PASS",
      sourceSha: input.sourceSha,
      build: input.build,
      archiveSha256: input.archiveSha256,
      artifactDir: artifacts,
      media,
      testExit: 0,
      screenshotReview: "pending",
      beforeComparison: "pending",
      installedPwaChrome: "not captured",
    },
    null,
    2,
  ),
  { flag: "wx" },
);
console.log("BRANDING_PACKAGE_QUALIFIED");
