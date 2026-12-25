import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { readFileSync, readdirSync, readlinkSync, realpathSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";

const mode = process.argv[2];
assert(["init", "stage", "runtime", "selected", "runtime-final"].includes(mode));
const proof = realpathSync(process.env.PROBE_PROOF_ROOT);
const source = realpathSync(process.env.PROBE_SOURCE_ROOT);
const root = path.resolve(process.env.PROBE_PACKAGE_ROOT);
const runtime = path.join(proof, "runtime");
assert.equal(root, path.join(runtime, "prefix/lib/node_modules/openclaw"));
const archive = realpathSync(process.env.PROBE_ARCHIVE);
const support = path.dirname(fileURLToPath(import.meta.url));
const hash = (file) => createHash("sha256").update(readFileSync(file)).digest("hex");
assert.match(process.env.PROBE_ARCHIVE_SHA256, /^[0-9a-f]{64}$/u);
assert.match(process.env.PROBE_SOURCE_SHA, /^[0-9a-f]{40}$/u);
assert.equal(hash(archive), process.env.PROBE_ARCHIVE_SHA256);
assert(["main", "stable"].includes(process.env.PROBE_CONFIG_PROFILE));
assert.match(process.env.PROBE_MODEL_REF, /^openai\/[A-Za-z0-9._-]+$/u);
const sourceHead = execFileSync("git", ["rev-parse", "HEAD"], {
  cwd: source,
  encoding: "utf8",
}).trim();
assert.equal(sourceHead, process.env.PROBE_SOURCE_SHA);
const inputs = {
  archiveSha256: hash(archive),
  version: process.env.PROBE_VERSION,
  buildId: process.env.PROBE_BUILD_ID,
  sourceHead,
  nativeVersion: process.env.PROBE_NATIVE_VERSION,
  modelRef: process.env.PROBE_MODEL_REF,
  configProfile: process.env.PROBE_CONFIG_PROFILE,
  pluginOrigin: "bundled",
  pluginRoot: path.join(root, "dist/extensions/codex"),
  sourceClientSha256: hash(path.join(source, "src/gateway/client.ts")),
  support: Object.fromEntries(
    readdirSync(support)
      .filter((name) => /\.(mjs|sh|md)$/.test(name))
      .sort()
      .map((name) => [name, hash(path.join(support, name))]),
  ),
};
const receipt = path.join(proof, "inputs.json");
if (mode === "init") {
  writeFileSync(receipt, JSON.stringify(inputs, null, 2) + "\n", { flag: "wx" });
  process.exit(0);
}
assert.deepEqual(
  JSON.parse(readFileSync(receipt, "utf8")),
  inputs,
  "Inputs changed; preserve this attempt",
);
assert.equal(realpathSync(root), root);
const json = (file) => JSON.parse(readFileSync(file, "utf8"));
assert.equal(json(path.join(root, "package.json")).version, inputs.version);
const build = json(path.join(root, "dist/build-info.json"));
assert.equal(build.buildId, inputs.buildId);
assert.equal(build.commit, inputs.sourceHead);
assert.equal(build.version, inputs.version);
const pluginManifest = path.join(inputs.pluginRoot, "package.json");
const plugin = json(pluginManifest);
assert.equal(plugin.openclaw.build.bundledDist, true);
const nativeManifest = createRequire(pluginManifest).resolve("@openai/codex/package.json");
const native = json(nativeManifest);
assert.equal(native.version, inputs.nativeVersion);
assert.equal(native.version, plugin.dependencies["@openai/codex"]);
const platformManifest = createRequire(nativeManifest).resolve(
  "@openai/codex-linux-x64/package.json",
);
const binary = realpathSync(
  path.join(path.dirname(platformManifest), "vendor/x86_64-unknown-linux-musl/bin/codex"),
);
assert(binary.startsWith(root + path.sep));
assert.equal(
  execFileSync(binary, ["--version"], { encoding: "utf8", timeout: 15000 }).trim(),
  `codex-cli ${inputs.nativeVersion}`,
);
if (mode === "selected") {
  const selected = json(path.join(proof, "logs/after-doctor-inspect.json")).plugin;
  assert.equal(selected.origin, "bundled");
  assert.equal(selected.rootDir, inputs.pluginRoot);
  assert.equal(selected.status, "loaded");
  assert(!selected.error);
}
function treeDigests(directory, excluded = new Set()) {
  const files = {};
  function visit(current, prefix = "") {
    for (const entry of readdirSync(current, { withFileTypes: true }).sort((a, b) =>
      a.name.localeCompare(b.name),
    )) {
      const relative = prefix ? `${prefix}/${entry.name}` : entry.name;
      if (entry.name === "node_modules" || excluded.has(relative)) continue;
      const target = path.join(current, entry.name);
      if (entry.isDirectory()) visit(target, relative);
      else if (entry.isFile()) files[relative] = hash(target);
      else if (entry.isSymbolicLink()) files[relative] = { symlink: readlinkSync(target) };
      else throw new Error(`Unexpected installed entry: ${relative}`);
    }
  }
  visit(directory);
  return files;
}
const identity = {
  build,
  archiveSha256: inputs.archiveSha256,
  coreManifestSha256: hash(path.join(root, "package.json")),
  coreLauncherSha256: hash(path.join(root, "openclaw.mjs")),
  coreDist: treeDigests(path.join(root, "dist"), new Set(["extensions"])),
  pluginRoot: inputs.pluginRoot,
  pluginFiles: treeDigests(inputs.pluginRoot),
  native: {
    binary,
    version: native.version,
    sha256: hash(binary),
    packageManifestSha256: hash(nativeManifest),
    platformManifestSha256: hash(platformManifest),
  },
};
const stageReceipt = path.join(proof, "identity-stage.json");
if (mode !== "stage") {
  assert.deepEqual(
    identity,
    json(stageReceipt),
    "Installed core/plugin/native bytes changed since stage",
  );
}
writeFileSync(path.join(proof, `identity-${mode}.json`), JSON.stringify(identity, null, 2) + "\n", {
  flag: "wx",
});
console.log(`PROBE_IDENTITY_VERIFIED ${mode}`);
