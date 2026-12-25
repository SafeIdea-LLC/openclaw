import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import {
  accessSync,
  constants,
  mkdirSync,
  readFileSync,
  readdirSync,
  realpathSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { hash, verifyPackageIdentity } from "./identity.mjs";

assert.equal(process.platform, "linux");
assert.deepEqual(readdirSync("/sys/class/net").sort(), ["lo"], "Use a network-none Linux fixture");
const source = realpathSync(process.env.BRANDING_SOURCE_ROOT);
assert.match(source, /^\/[A-Za-z0-9_./-]+$/);
accessSync(path.join(source, ".artifacts"), constants.W_OK);
const packageRoot = realpathSync(process.env.BRANDING_PACKAGE_ROOT);
const attempt = realpathSync(process.env.BRANDING_ATTEMPT_ROOT);
const stageReceipt = realpathSync(process.env.BRANDING_STAGE_RECEIPT);
assert(!attempt.startsWith(source + path.sep));
assert(!packageRoot.startsWith(source + path.sep));
const stage = verifyPackageIdentity(packageRoot, stageReceipt);
const sourceSha = execFileSync("git", ["rev-parse", "HEAD"], {
  cwd: source,
  encoding: "utf8",
}).trim();
assert.match(sourceSha, /^[0-9a-f]{40}$/);
assert.equal(sourceSha, stage.build.commit);
execFileSync("git", ["diff", "--quiet", "HEAD", "--"], { cwd: source });
const support = path.dirname(fileURLToPath(import.meta.url));
const supportHashes = Object.fromEntries(
  readdirSync(support)
    .sort()
    .map((name) => [name, hash(path.join(support, name))]),
);
for (const directory of ["home", "tmp", "artifacts", "diagnostics"]) {
  mkdirSync(path.join(attempt, directory));
}
symlinkSync(path.join(source, "node_modules"), path.join(attempt, "node_modules"), "dir");
for (const [template, target] of [
  ["branding-package.e2e.template.ts", "branding-package.e2e.test.ts"],
  ["vitest.config.template.mjs", "vitest.config.mjs"],
]) {
  writeFileSync(
    path.join(attempt, target),
    readFileSync(path.join(support, template), "utf8").replaceAll("__SOURCE_ROOT__", source),
    { flag: "wx" },
  );
}
writeFileSync(
  path.join(attempt, "input.json"),
  JSON.stringify(
    {
      source,
      sourceSha,
      packageRoot,
      build: stage.build,
      archiveSha256: stage.archiveSha256,
      stageReceipt,
      stageReceiptSha256: hash(stageReceipt),
      supportHashes,
      generatedSpecSha256: hash(path.join(attempt, "branding-package.e2e.test.ts")),
      generatedConfigSha256: hash(path.join(attempt, "vitest.config.mjs")),
      browserExecutable: realpathSync(process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH),
      browserExecutableSha256: hash(realpathSync(process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH)),
      sourceLockSha256: hash(path.join(source, "pnpm-lock.yaml")),
    },
    null,
    2,
  ),
  { flag: "wx" },
);
console.log("BRANDING_PACKAGE_PREPARED");
