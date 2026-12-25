import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync, readdirSync, readlinkSync, realpathSync } from "node:fs";
import path from "node:path";

export const hash = (file) => createHash("sha256").update(readFileSync(file)).digest("hex");
export const json = (file) => JSON.parse(readFileSync(file, "utf8"));

export function verifyPackageIdentity(packageRoot, receiptPath) {
  const root = realpathSync(packageRoot);
  const stage = json(receiptPath);
  assert.equal(stage.pluginRoot, path.join(root, "dist/extensions/codex"));
  assert.equal(hash(path.join(root, "openclaw.mjs")), stage.coreLauncherSha256);
  assert.equal(hash(path.join(root, "package.json")), stage.coreManifestSha256);
  assert.deepEqual(json(path.join(root, "dist/build-info.json")), stage.build);
  const files = {};
  function visit(directory, prefix = "") {
    for (const entry of readdirSync(directory, { withFileTypes: true })) {
      const relative = prefix ? `${prefix}/${entry.name}` : entry.name;
      if (entry.name === "node_modules" || relative === "extensions") continue;
      const target = path.join(directory, entry.name);
      if (entry.isDirectory()) visit(target, relative);
      else if (entry.isFile()) files[relative] = hash(target);
      else if (entry.isSymbolicLink()) files[relative] = { symlink: readlinkSync(target) };
      else throw new Error(`Unexpected core-dist entry: ${relative}`);
    }
  }
  visit(path.join(root, "dist"));
  assert(Object.keys(files).some((name) => name.startsWith("control-ui/assets/")));
  assert.deepEqual(
    files,
    stage.coreDist,
    "Installed core/UI bytes differ from immutable package stage",
  );
  return stage;
}
