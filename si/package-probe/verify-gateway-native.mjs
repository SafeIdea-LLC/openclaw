import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { createReadStream } from "node:fs";
import { readFile, readdir, realpath } from "node:fs/promises";

export async function readProcessIdentity(pid) {
  assert(Number.isSafeInteger(pid) && pid > 0);
  const stat = await readFile(`/proc/${pid}/stat`, "utf8");
  const fields = stat
    .slice(stat.lastIndexOf(")") + 2)
    .trim()
    .split(/\s+/u);
  assert(fields.length >= 20, "Incomplete process identity");
  return { pid, parentPid: Number(fields[1]), startTicks: fields[19] };
}

async function hashExecutable(pid) {
  const hash = createHash("sha256");
  for await (const chunk of createReadStream(`/proc/${pid}/exe`)) hash.update(chunk);
  return hash.digest("hex");
}

export async function verifyGatewayNativeRuntime(gatewayIdentity, expected) {
  assert.equal(process.platform, "linux");
  assert.equal(
    (await readProcessIdentity(gatewayIdentity.pid)).startTicks,
    gatewayIdentity.startTicks,
    "Gateway process identity changed",
  );
  const processes = new Map();
  for (const name of await readdir("/proc")) {
    if (!/^[1-9][0-9]*$/u.test(name)) continue;
    try {
      const identity = await readProcessIdentity(Number(name));
      processes.set(identity.pid, identity);
    } catch (error) {
      if (!["ENOENT", "ESRCH"].includes(error.code)) throw error;
    }
  }
  function ancestry(identity) {
    const chain = [identity];
    const visited = new Set([identity.pid]);
    while (identity.parentPid !== gatewayIdentity.pid) {
      identity = processes.get(identity.parentPid);
      if (!identity || visited.has(identity.pid)) return null;
      visited.add(identity.pid);
      chain.push(identity);
    }
    return chain;
  }
  const candidates = [];
  for (const identity of processes.values()) {
    if (identity.pid === gatewayIdentity.pid) continue;
    const chain = ancestry(identity);
    if (!chain) continue;
    let argv;
    try {
      argv = (await readFile(`/proc/${identity.pid}/cmdline`))
        .toString()
        .split("\0")
        .filter(Boolean);
    } catch (error) {
      if (["ENOENT", "ESRCH"].includes(error.code)) continue;
      throw error;
    }
    if (!argv.includes("app-server")) continue;
    candidates.push({ identity, chain });
  }
  // Official npm launchers retain app-server in their Node argv while waiting
  // for the native child. Verify every terminal app-server in the ancestry,
  // not an intermediary launcher. Never select solely by expected filename.
  const leaves = candidates.filter(
    (candidate) =>
      !candidates.some(
        (other) =>
          other.identity.pid !== candidate.identity.pid &&
          other.chain.some((ancestor) => ancestor.pid === candidate.identity.pid),
      ),
  );
  const receipts = [];
  for (const { identity, chain } of leaves) {
    const executable = await realpath(`/proc/${identity.pid}/exe`);
    assert.equal(executable, expected.binary, "Gateway selected a different native executable");
    const sha256 = await hashExecutable(identity.pid);
    assert.equal(sha256, expected.sha256, "Gateway native executable differs from staged bytes");
    for (const prior of chain) {
      assert.deepEqual(
        await readProcessIdentity(prior.pid),
        prior,
        "Native ancestry changed during observation",
      );
    }
    assert.equal(
      (await readProcessIdentity(gatewayIdentity.pid)).startTicks,
      gatewayIdentity.startTicks,
    );
    assert.equal(await realpath(`/proc/${identity.pid}/exe`), executable);
    receipts.push({
      pid: identity.pid,
      startTicks: identity.startTicks,
      gatewayPid: gatewayIdentity.pid,
      gatewayStartTicks: gatewayIdentity.startTicks,
      executable,
      sha256,
      version: expected.version,
      versionEvidence: "Exact executable bytes match the stage binary whose --version was verified",
      ancestorPids: chain.map((item) => item.pid),
      intermediaryAppServerPids: chain
        .slice(1)
        .filter((ancestor) =>
          candidates.some((candidate) => candidate.identity.pid === ancestor.pid),
        )
        .map((ancestor) => ancestor.pid),
    });
  }
  assert(receipts.length > 0, "No live Gateway-descendant native app-server was observed");
  return receipts;
}
