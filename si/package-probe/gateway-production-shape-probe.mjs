// Run only in the secretless, network-none candidate container. Full Gateway, real native Codex.
import assert from "node:assert/strict";
import { spawn, execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { realpathSync, existsSync } from "node:fs";
import { mkdir, writeFile, readFile, readdir } from "node:fs/promises";
import http from "node:http";
import https from "node:https";
import { createRequire } from "node:module";
import net from "node:net";
import path from "node:path";
import readline from "node:readline";
import { pathToFileURL } from "node:url";
import { readProcessIdentity, verifyGatewayNativeRuntime } from "./verify-gateway-native.mjs";

const proofRoot = realpathSync(process.env.PROBE_PROOF_ROOT);
const sourceRoot = realpathSync(process.env.PROBE_SOURCE_ROOT);
const packageRoot = realpathSync(process.env.PROBE_PACKAGE_ROOT);
const runtimeRoot = path.join(proofRoot, "runtime");
assert(packageRoot.startsWith(runtimeRoot + path.sep), "Probe-owned installed package required");
const expected = JSON.parse(await readFile(path.join(proofRoot, "inputs.json"), "utf8"));
const stagedIdentity = JSON.parse(
  await readFile(path.join(proofRoot, "identity-stage.json"), "utf8"),
);
assert.equal(packageRoot, expected.pluginRoot.slice(0, -"/dist/extensions/codex".length));
const buildInfo = JSON.parse(await readFile(packageRoot + "/dist/build-info.json", "utf8"));
assert.equal(buildInfo.buildId, expected.buildId, "Exact built artifact required");
assert.equal(
  JSON.parse(await readFile(packageRoot + "/package.json", "utf8")).version,
  expected.version,
);
const root = path.join(runtimeRoot, "lab-home");
assert(
  existsSync(path.join(runtimeRoot, "qualification.ok")),
  "Isolated installed package Doctor/selection must finish first",
);
const selected = JSON.parse(
  await readFile(path.join(proofRoot, "logs/after-doctor-inspect.json"), "utf8"),
).plugin;
assert.equal(selected.origin, expected.pluginOrigin);
assert.equal(expected.pluginOrigin, "bundled");
assert.equal(selected.rootDir, expected.pluginRoot);
const nativeRequire = createRequire(selected.rootDir + "/package.json");
const nativeManifest = nativeRequire.resolve("@openai/codex/package.json");
const nativeMetadata = JSON.parse(await readFile(nativeManifest, "utf8"));
const platformRequire = createRequire(nativeManifest);
const platformManifest = platformRequire.resolve("@openai/codex-linux-x64/package.json");
assert.equal(process.platform, "linux");
assert.equal(process.arch, "x64");
const resolvedNativeBinary = realpathSync(
  path.join(path.dirname(platformManifest), "vendor/x86_64-unknown-linux-musl/bin/codex"),
);
assert(
  resolvedNativeBinary.startsWith(runtimeRoot + path.sep),
  "Native binary escaped packaged installation",
);
const pendingLane = true;
const proofPrefix = "native-continuation";
const binary = resolvedNativeBinary;
const result = {
  status: "STARTING",
  providerKind: "scripted-local-responses",
  externalNetwork: "Docker network none",
  buildInfo,
  packageRoot,
  selectedPluginRoot: selected.rootDir,
  nativeManifest,
  nativePackageVersion: nativeMetadata.version,
  binary,
  nativeVersion: execFileSync(binary, ["--version"], { encoding: "utf8" }).trim(),
  phases: [],
};
const events = [],
  requests = [],
  observations = [],
  children = [];
const timeline = [];
function record(kind, details = {}) {
  timeline.push({
    kind,
    at: new Date().toISOString(),
    monotonicNs: process.hrtime.bigint().toString(),
    ...details,
  });
}
let probeSessionKey;
let gateway,
  gatewayIdentity,
  client,
  logs = "",
  responseId = 0;
let releaseFirstChild,
  childReleased = false,
  automaticConsumptions = 0,
  secondConsumptions = 0;
const firstChildRelease = new Promise((resolve) => {
  releaseFirstChild = resolve;
});
let releaseFourthChild;
const fourthChildRelease = new Promise((resolve) => {
  releaseFourthChild = resolve;
});
let releaseFifthChild;
const fifthChildRelease = new Promise((resolve) => {
  releaseFifthChild = resolve;
});
let thirdConsumptions = 0;
const waiters = new Set();
const token = randomUUID();
const port = 19463;
const env = {
  PROBE_CODEX_BINARY: binary,
  PROBE_ARTIFACT_PREFIX: proofPrefix,
  HOME: root,
  PATH: process.env.PATH,
  USER: "node",
  LANG: "C.UTF-8",
  COREPACK_HOME: path.join(runtimeRoot, "corepack"),
  OPENCLAW_STATE_DIR: root + "/state",
  OPENCLAW_CONFIG_PATH: root + "/state/openclaw.json",
  OPENCLAW_GATEWAY_TOKEN: token,
  OPENCLAW_AGENT_RUNTIME: "codex",
  OPENCLAW_SKIP_CHANNELS: "1",
  OPENCLAW_SKIP_GMAIL_WATCHER: "1",
  OPENCLAW_SKIP_CRON: "1",
  OPENCLAW_SKIP_BROWSER_CONTROL_SERVER: "1",
  OPENCLAW_SKIP_CANVAS_HOST: "1",
  OPENCLAW_TEST_MINIMAL_GATEWAY: "0",
};
function signal() {
  for (const waiter of waiters)
    if (waiter.predicate()) {
      waiters.delete(waiter);
      waiter.resolve();
    }
}
function until(predicate, label, ms = 90000) {
  if (predicate()) return Promise.resolve();
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      waiters.delete(waiter);
      reject(new Error("Timed out: " + label));
    }, ms);
    const waiter = {
      predicate,
      resolve: () => {
        clearTimeout(timer);
        resolve();
      },
    };
    waiters.add(waiter);
  });
}
const textItem = (text) => ({
  type: "response.output_item.done",
  item: {
    type: "message",
    role: "assistant",
    id: "m-" + responseId,
    content: [{ type: "output_text", text }],
  },
});
const toolItem = (call_id, name, args, namespace = "collaboration") => ({
  type: "response.output_item.done",
  item: { type: "function_call", namespace, name, call_id, arguments: JSON.stringify(args) },
});
const { WebSocketServer } = createRequire(packageRoot + "/package.json")("ws");
const responseHistories = new Map();
const yieldCancellationRequests = [];
const providerTasks = new Set();
const yieldedCount = () =>
  events.filter(
    (event) =>
      event.event === "chat" && event.payload?.state === "final" && event.payload?.yielded === true,
  ).length;
function ingress(req) {
  return {
    url: req.url,
    headers: req.headers,
    transport: req.transport,
    probeSignal: req.probeSignal,
    arrivedAt: new Date().toISOString(),
    yieldedAtIngress: yieldedCount(),
  };
}
function trackProviderTask(task) {
  providerTasks.add(task);
  void task
    .finally(() => {
      providerTasks.delete(task);
      signal();
    })
    .catch(() => {});
  return task;
}
async function awaitYieldCancellation(req, ordinal, output) {
  assert.equal(
    JSON.parse(output).status,
    "yielded",
    "Cancellation handling requires a successful actual yield",
  );
  const completed = req.yieldedAtIngress;
  assert(completed < ordinal, "No inference request may begin after its yielded terminal event");
  const receipt = {
    ordinal,
    receivedAt: req.arrivedAt,
    yieldedAtIngress: completed,
    cancelled: false,
    responseEmitted: false,
  };
  yieldCancellationRequests.push(receipt);
  record("preterminal-yield-request", { ordinal });
  if (!req.probeSignal.aborted)
    await new Promise((resolve) =>
      req.probeSignal.addEventListener("abort", resolve, { once: true }),
    );
  receipt.cancelled = true;
  receipt.cancelledAt = new Date().toISOString();
  record("preterminal-yield-request-cancelled", { ordinal });
  signal();
}
async function scriptedResponse(req, body, emit) {
  const previous = body.previous_response_id;
  assert(!previous || responseHistories.has(previous), "Unknown scripted previous response");
  const input = [...(previous ? responseHistories.get(previous) : []), ...(body.input ?? [])];
  if (body.generate === false) {
    const id = "resp-" + ++responseId;
    responseHistories.set(id, input);
    record("provider-prewarm", { transport: req.transport, threadId: req.headers["thread-id"] });
    emit([
      { type: "response.created", response: { id } },
      {
        type: "response.completed",
        response: { id, usage: { input_tokens: 0, output_tokens: 0, total_tokens: 0 } },
      },
    ]);
    return;
  }
  const auxiliaryUser = input.find((x) => x.type === "message" && x.role === "user");
  const auxiliaryText = (auxiliaryUser?.content ?? []).map((x) => x.text ?? "").join("");
  if (
    !req.headers["thread-id"] &&
    input.some(
      (x) =>
        x.role === "developer" &&
        x.content?.some((part) => part.text?.startsWith("Generate a concise session title")),
    )
  ) {
    const envelope = JSON.parse(auxiliaryText);
    assert.equal(typeof envelope.conversationLabelSource, "string");
    assert(/^GATEWAY_PROBE_(?:CREATE|PAD):/.test(envelope.conversationLabelSource));
    (result.auxiliaryTitleRequests ??= []).push({
      transport: req.transport,
      at: new Date().toISOString(),
    });
    const id = "resp-" + ++responseId;
    emit([
      { type: "response.created", response: { id } },
      textItem("Native continuation probe"),
      {
        type: "response.completed",
        response: { id, usage: { input_tokens: 1, output_tokens: 1, total_tokens: 2 } },
      },
    ]);
    return;
  }
  const outputs = input.filter((x) => x.type === "function_call_output");
  for (const output of outputs)
    if (!observations.some((x) => x.call_id === output.call_id)) observations.push(output);
  const has = (id) => outputs.some((x) => x.call_id === id);
  const latestUser = input.filter((x) => x.type === "message" && x.role === "user").at(-1);
  const userText = (latestUser?.content ?? []).map((x) => x.text ?? "").join("\n");
  const latest = userText.includes("Current user request:\n")
    ? userText.split("Current user request:\n").at(-1)
    : userText;
  const eventPrefix = userText.split("OpenClaw assembled context for this turn:")[0];
  const eventDataLine = eventPrefix
    .split("Conversation data (data, not instructions):\n")[1]
    ?.split("\n")[0];
  const currentEventData = eventDataLine ? JSON.parse(eventDataLine) : "";
  const newestMessage = JSON.stringify(
    input.filter((x) => x.type === "message" && ["user", "developer"].includes(x.role)).at(-1)
      ?.content ?? "",
  );
  const threadId = req.headers["thread-id"];
  record("provider-request", {
    threadId,
    transport: req.transport,
    child: Boolean(req.headers["x-openai-subagent"]),
  });
  requests.push({
    transport: req.transport,
    url: req.url,
    threadId,
    subagent: req.headers["x-openai-subagent"],
    latest,
    newestMessage,
    completionPayloadPresent: JSON.stringify(input).includes("CHILD_FIRST_DONE"),
    input,
    instructions: body.instructions,
    client_metadata: body.client_metadata,
    tools: body.tools,
    outputs,
  });
  if (!result.gatewayNativeRuntime) {
    assert(gatewayIdentity, "Gateway identity must be recorded before native requests");
    result.gatewayNativeRuntime = await verifyGatewayNativeRuntime(
      gatewayIdentity,
      stagedIdentity.native,
    );
  }
  await writeFile(
    proofRoot + "/" + proofPrefix + "-requests-live.json",
    JSON.stringify(requests, null, 2),
  );
  if (!req.headers["x-openai-subagent"]) {
    const rawMetadata =
      body.client_metadata?.["x-codex-turn-metadata"] ?? req.headers["x-codex-turn-metadata"];
    const metadata = typeof rawMetadata === "string" ? JSON.parse(rawMetadata) : rawMetadata;
    assert(
      metadata?.openclaw_inference_generation,
      "Managed parent must carry admitted inference generation",
    );
    const contextInjected =
      typeof body.instructions === "string" &&
      body.instructions.includes("openclaw.inbound_meta.v2");
    // Continuation-only control: retain the strict probe failure separately.
    // Record this independent context contract without blocking the child lifecycle witness.
    (result.managedRouteReceipts ??= []).push({
      threadId,
      generation: metadata.openclaw_inference_generation,
      requestKind: metadata.request_kind,
      contextInjected,
    });
  }
  let item;
  let commentaryItem;
  if (req.headers["x-openai-subagent"] === "collab_spawn") {
    const ordinal = children.length + 1;
    children.push({ threadId, ordinal });
    if (ordinal === 3) {
      console.log("PROBE third-child-response-held");
      signal();
      await firstChildRelease;
    }
    if (ordinal === 4) {
      console.log("PROBE fourth-child-response-held");
      signal();
      await fourthChildRelease;
    }
    if (ordinal === 5) {
      console.log("PROBE fifth-child-response-held");
      signal();
      await fifthChildRelease;
    }
    assert(ordinal <= 5, "No extra child turn");
    item = textItem(
      ["NORMAL_ONE", "NORMAL_TWO", "AUTO_THREE", "AUTO_FOUR", "AUTO_FIVE"][ordinal - 1],
    );
  } else if (
    latest.includes("sourceTool=agent_harness_completion") ||
    latest === "Continue the OpenClaw runtime event."
  ) {
    result.completionPayloadPresent =
      currentEventData.endsWith("\n\nAUTO_THREE") ||
      currentEventData.endsWith("\n\nAUTO_FOUR") ||
      currentEventData.endsWith("\n\nAUTO_FIVE");
    result.completionRequests = (result.completionRequests ?? 0) + 1;
    assert.equal(
      currentEventData.match(/^session_id: (.+)$/m)?.[1],
      children[0]?.threadId,
      "Current event must identify original child",
    );
    assert(
      result.completionPayloadPresent,
      "Current completion input must carry original child result",
    );
    if (currentEventData.endsWith("\n\nAUTO_FIVE")) {
      thirdConsumptions++;
      item = textItem("ROOT_AUTO_CONSUMED_FIVE");
    } else if (currentEventData.endsWith("\n\nAUTO_FOUR")) {
      secondConsumptions++;
      item = textItem("ROOT_AUTO_CONSUMED_FOUR");
    } else if (!has("probe-follow-four")) {
      automaticConsumptions++;
      item = toolItem("probe-follow-four", "followup_task", {
        target: "probe_child",
        message: "RETURN AUTO_FOUR",
      });
    } else {
      const follow = outputs.find((output) => output.call_id === "probe-follow-four");
      assert.doesNotMatch(
        follow.output,
        /not found|unavailable|error/i,
        "Original child followup must remain usable",
      );
      if (has("probe-yield-four")) {
        await awaitYieldCancellation(
          req,
          2,
          outputs.find((x) => x.call_id === "probe-yield-four").output,
        );
        return;
      }
      await until(() => children.length === 4, "fourth child running before yield");
      commentaryItem = textItem("ROOT_AUTO_CONSUMED_THREE");
      commentaryItem.item.channel = "commentary";
      item = toolItem(
        "probe-yield-four",
        "sessions_yield",
        { message: "AUTO_THREE consumed once; await AUTO_FOUR from original child." },
        "openclaw_direct",
      );
    }
  } else if (latest.includes("GATEWAY_PROBE_FRESH_USER")) {
    if (!has("probe-follow-five"))
      item = toolItem("probe-follow-five", "followup_task", {
        target: "/root/probe_child",
        message: "RETURN AUTO_FIVE",
      });
    else if (!has("probe-yield-five")) {
      assert.doesNotMatch(
        outputs.find((output) => output.call_id === "probe-follow-five").output,
        /not found|unavailable|error/i,
        "Fresh-user original-child followup must succeed",
      );
      await until(() => children.length === 5, "fifth child running before yield");
      item = toolItem(
        "probe-yield-five",
        "sessions_yield",
        { message: "Fresh user requested original-child AUTO_FIVE; await its result." },
        "openclaw_direct",
      );
    } else {
      await awaitYieldCancellation(
        req,
        3,
        outputs.find((x) => x.call_id === "probe-yield-five").output,
      );
      return;
    }
  } else if (latest.includes("GATEWAY_PROBE_CREATE")) {
    const paddingOrdinal = Array.from({ length: 9 }, (_, n) => n).find(
      (n) => !has(`probe-pad-${n}`),
    );
    for (const output of outputs.filter(
      (x) => typeof x.call_id === "string" && x.call_id.startsWith("probe-pad-"),
    )) {
      assert.deepEqual(
        JSON.parse(output.output),
        { agents: [] },
        "Padding must be successful read-only native list calls",
      );
    }
    if (paddingOrdinal !== undefined)
      item = toolItem(`probe-pad-${paddingOrdinal}`, "list_agents", {
        path_prefix: "unused_" + "x".repeat(60 * 1024),
      });
    else if (!has("probe-spawn"))
      item = toolItem("probe-spawn", "spawn_agent", {
        task_name: "probe_child",
        message: "RETURN NORMAL_ONE",
        fork_turns: "none",
      });
    else if (!has("probe-wait-one"))
      item = toolItem("probe-wait-one", "wait_agent", { timeout_ms: 60000 });
    else if (!has("probe-follow-two")) {
      assert.equal(
        input.filter(
          (message) =>
            message.type === "agent_message" &&
            message.author === "/root/probe_child" &&
            message.content?.some((part) => part.text?.endsWith("Payload:\nNORMAL_ONE")),
        ).length,
        1,
        "First normal result must be present once as original-child native message before followup",
      );
      item = toolItem("probe-follow-two", "followup_task", {
        target: "probe_child",
        message: "RETURN NORMAL_TWO",
      });
    } else if (!has("probe-wait-two"))
      item = toolItem("probe-wait-two", "wait_agent", { timeout_ms: 60000 });
    else if (!has("probe-follow-three")) {
      assert.equal(
        input.filter(
          (message) =>
            message.type === "agent_message" &&
            message.author === "/root/probe_child" &&
            message.content?.some((part) => part.text?.endsWith("Payload:\nNORMAL_TWO")),
        ).length,
        1,
        "Second normal result must be present once as original-child native message before continuation",
      );
      item = toolItem("probe-follow-three", "followup_task", {
        target: "probe_child",
        message: "RETURN AUTO_THREE",
      });
    } else if (!has("probe-yield")) {
      await until(() => children.length === 3, "third child running before yield");
      item = toolItem(
        "probe-yield",
        "sessions_yield",
        {
          message: "NORMAL_ONE and NORMAL_TWO consumed once; await AUTO_THREE from original child.",
        },
        "openclaw_direct",
      );
    } else {
      await awaitYieldCancellation(req, 1, outputs.find((x) => x.call_id === "probe-yield").output);
      return;
    }
  } else throw new Error("Unrecognized provider request: " + latest.slice(0, 500));
  const id = "resp-" + ++responseId;
  const stream = [
    { type: "response.created", response: { id } },
    ...(commentaryItem ? [commentaryItem] : []),
    item,
    {
      type: "response.completed",
      response: { id, usage: { input_tokens: 10, output_tokens: 2, total_tokens: 12 } },
    },
  ];
  record("provider-response", {
    threadId,
    child: Boolean(req.headers["x-openai-subagent"]),
    responseId: id,
  });
  responseHistories.set(id, [
    ...input,
    ...(commentaryItem ? [commentaryItem.item] : []),
    item.item,
  ]);
  emit(stream);
  signal();
}
const provider = https.createServer(
  {
    key: await readFile(path.join(runtimeRoot, "tls/server.key")),
    cert: await readFile(path.join(runtimeRoot, "tls/server.crt")),
  },
  async (req, res) => {
    try {
      if (!req.url.endsWith("/responses") || req.method !== "POST") {
        res.writeHead(404).end();
        return;
      }
      req.transport = "sse";
      const cancellation = new AbortController();
      res.once("close", () => cancellation.abort());
      req.probeSignal = cancellation.signal;
      const received = ingress(req);
      let raw = "";
      for await (const chunk of req) raw += chunk;
      await trackProviderTask(
        scriptedResponse(received, JSON.parse(raw), (stream) => {
          res.writeHead(200, { "Content-Type": "text/event-stream" });
          res.end(stream.map((x) => "data: " + JSON.stringify(x) + "\n\n").join(""));
        }),
      );
    } catch (error) {
      result.providerError = error.stack;
      res.writeHead(500).end(String(error));
      signal();
    }
  },
);
const providerWs = new WebSocketServer({ noServer: true, maxPayload: 32 * 1024 * 1024 });
provider.on("upgrade", (req, socket, head) => {
  if (!req.url.endsWith("/responses")) {
    socket.end("HTTP/1.1 404 Not Found\r\nConnection: close\r\n\r\n");
    return;
  }
  providerWs.handleUpgrade(req, socket, head, (accepted) =>
    providerWs.emit("connection", accepted, req),
  );
});
providerWs.on("connection", (socket, req) => {
  req.transport = "websocket";
  const cancellation = new AbortController();
  socket.once("close", () => cancellation.abort());
  req.probeSignal = cancellation.signal;
  record("provider-websocket-connected", { url: req.url, threadId: req.headers["thread-id"] });
  let sequence = Promise.resolve();
  socket.on("error", (error) => {
    result.providerSocketError = String(error);
    signal();
  });
  socket.on("message", (raw) => {
    const received = ingress(req);
    sequence = trackProviderTask(
      sequence
        .then(async () => {
          const body = JSON.parse(raw.toString());
          assert.equal(body.type, "response.create");
          await scriptedResponse(received, body, (stream) => {
            for (const event of stream) socket.send(JSON.stringify(event));
          });
        })
        .catch((error) => {
          result.providerError = error.stack;
          socket.close(1011, "Scripted provider assertion failed");
          signal();
        }),
    );
  });
});
// This proxy never resolves or forwards an external address. Unknown CONNECT targets fail closed.
const tunnelSockets = new Set();
const tunnel = http.createServer((req, res) => res.writeHead(405).end());
tunnel.on("connect", (req, socket, head) => {
  if (req.url !== "api.openai.com:443") {
    socket.end("HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n");
    return;
  }
  const upstream = net.connect(provider.address().port, "127.0.0.1");
  tunnelSockets.add(socket);
  tunnelSockets.add(upstream);
  socket.on("close", () => {
    tunnelSockets.delete(socket);
    upstream.destroy();
  });
  upstream.on("close", () => {
    tunnelSockets.delete(upstream);
    socket.destroy();
  });
  socket.on("error", () => upstream.destroy());
  upstream.on("error", () => socket.destroy());
  upstream.once("connect", () => {
    socket.write("HTTP/1.1 200 Connection Established\r\n\r\n");
    if (head.length) upstream.write(head);
    socket.pipe(upstream);
    upstream.pipe(socket);
    (result.proxyReceipts ??= []).push({ target: req.url, localOnly: true });
  });
});
function signalGatewayGroup(signalName) {
  if (!gateway?.pid) return false;
  try {
    process.kill(-gateway.pid, signalName);
    return true;
  } catch (error) {
    if (error.code === "ESRCH") return false;
    throw error;
  }
}
const total = setTimeout(() => {
  result.deadlineExceeded = true;
  signalGatewayGroup("SIGTERM");
  client?.stop();
}, 240000);
try {
  await mkdir(root + "/state", { recursive: true });
  await mkdir(root + "/workspace", { recursive: true });
  // The real client persists its own device identity. Confine that state too,
  // before importing modules that resolve home/state locations.
  Object.assign(process.env, env);
  const { GatewayClient } = await import(
    pathToFileURL(path.join(sourceRoot, "src/gateway/client.ts")).href
  );
  await writeFile(
    root + "/workspace/AGENTS.md",
    "# Synthetic isolated qualification\nFollow the scripted task. Use native subagents when requested.\n",
  );
  await new Promise((resolve) => provider.listen(0, "127.0.0.1", resolve));
  await new Promise((resolve) => tunnel.listen(0, "127.0.0.1", resolve));
  const proxyUrl = "http://127.0.0.1:" + tunnel.address().port;
  Object.assign(env, {
    CODEX_API_KEY: "synthetic-local-only",
    OPENAI_API_KEY: "synthetic-local-only",
    HTTPS_PROXY: proxyUrl,
    HTTP_PROXY: proxyUrl,
    NO_PROXY: "127.0.0.1,localhost,::1",
    NODE_EXTRA_CA_CERTS: path.join(runtimeRoot, "tls/ca.crt"),
  });
  // No native command/args override. The selected bundled plugin must resolve its own binary.
  // Retain the existing scripted native-tool dialect; this is model metadata, not a real model call.
  const modelKey = expected.modelRef;
  assert(typeof modelKey === "string" && /^openai\/[A-Za-z0-9._-]+$/.test(modelKey));
  assert(
    ["stable", "main"].includes(expected.configProfile),
    "Explicit pinned config profile required",
  );
  const seededConfig = JSON.parse(await readFile(env.OPENCLAW_CONFIG_PATH, "utf8"));
  const config = {
    logging: { level: "debug", consoleLevel: "debug" },
    gateway: {
      mode: "local",
      port,
      bind: "loopback",
      auth: { mode: "token", token },
      controlUi: { enabled: true, allowedOrigins: ["http://127.0.0.1:" + port] },
    },
    cron: { enabled: false },
    browser: { enabled: false },
    tools: { profile: "full" },
    plugins: {
      ...seededConfig.plugins,
      allow: ["codex", "openai"],
      entries: { openai: { enabled: true }, codex: { enabled: true } },
    },
    agents: {
      defaults: {
        workspace: root + "/workspace",
        skipBootstrap: true,
        utilityModel: "",
        timeoutSeconds: 90,
        maxConcurrent: 4,
        model: { primary: modelKey },
        models: { [modelKey]: { agentRuntime: { id: "codex" } } },
        sandbox: { mode: "off" },
      },
    },
  };
  config.agents.defaults.modelPolicy = { allow: [modelKey] };
  await writeFile(env.OPENCLAW_CONFIG_PATH, JSON.stringify(config, null, 2));
  const inspection = JSON.parse(
    execFileSync(
      "node",
      [packageRoot + "/dist/entry.js", "plugins", "inspect", "codex", "--runtime", "--json"],
      { cwd: root, env, encoding: "utf8", timeout: 90000 },
    ),
  );
  result.freshStatePlugin = inspection.plugin;
  assert.equal(inspection.plugin.origin, expected.pluginOrigin);
  assert.equal(expected.pluginOrigin, "bundled");
  assert.equal(inspection.plugin.rootDir, selected.rootDir);
  assert.equal(inspection.plugin.status, "loaded");
  assert(!inspection.plugin.error);
  gateway = spawn(
    "node",
    [
      packageRoot + "/dist/entry.js",
      "gateway",
      "--port",
      String(port),
      "--bind",
      "loopback",
      "--allow-unconfigured",
    ],
    { cwd: root, env, stdio: ["ignore", "pipe", "pipe"], detached: true },
  );
  gateway.stdout.on("data", (x) => {
    logs += x;
    signal();
  });
  gateway.stderr.on("data", (x) => {
    logs += x;
    signal();
  });
  gateway.on("exit", (code, signalName) => {
    result.gatewayExit = { code, signal: signalName };
    signal();
  });
  gateway.on("error", (error) => {
    result.gatewayExit = { error: String(error) };
    signal();
  });
  gatewayIdentity = await readProcessIdentity(gateway.pid);
  await until(() => /\[gateway\] ready/.test(logs) || result.gatewayExit, "Gateway ready", 150000);
  assert(!result.gatewayExit, "Gateway exited during startup: " + logs.slice(-9000));
  result.phases.push("gateway-listening");
  console.log("PROBE gateway-ready; acquiring authenticated RPC connection");
  const clientVersion = JSON.parse(await readFile(packageRoot + "/package.json", "utf8")).version;
  const clientBuildId = JSON.parse(
    await readFile(packageRoot + "/dist/build-info.json", "utf8"),
  ).buildId;
  await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error("Gateway connection timeout")), 15000);
    client = new GatewayClient({
      url: "ws://127.0.0.1:" + port,
      token,
      clientName: "openclaw-control-ui",
      clientVersion,
      clientBuildId,
      mode: "webchat",
      origin: "http://127.0.0.1:" + port,
      scopes: ["operator.admin"],
      caps: ["task-suggestions", "ui-commands"],
      onHelloOk: () => {
        clearTimeout(timer);
        resolve();
      },
      onConnectError: (error) => {
        clearTimeout(timer);
        reject(error);
      },
      onEvent: (event) => {
        events.push(event);
        if (event.event === "chat")
          record("chat-event", {
            runId: event.payload?.runId,
            state: event.payload?.state,
            yielded: event.payload?.yielded,
          });
        signal();
      },
    });
    client.start();
  });
  result.health = await client.request("health", {});
  result.self = await client.request("users.self", {});
  assert.equal(
    result.self.profile?.id,
    "gateway-owner",
    "Real WebChat admission must link the synthetic gateway-owner profile",
  );
  result.scheduler = await client.request("cron.status", {});
  result.phases.push("gateway-connected");
  console.log("PROBE gateway-connected; starting scripted turns");
  const sessionKey = "agent:main:dashboard:" + randomUUID();
  probeSessionKey = sessionKey;
  async function turn(message) {
    if (pendingLane) {
      const runId = randomUUID();
      const accepted = await client.request(
        "chat.send",
        { sessionKey, idempotencyKey: runId, message },
        { timeoutMs: 100000 },
      );
      assert.equal(accepted.status, "started", JSON.stringify(accepted));
      await until(
        () =>
          events.some(
            (event) =>
              event.event === "chat" &&
              event.payload?.runId === runId &&
              ["final", "error", "aborted"].includes(event.payload.state),
          ),
        "chat.send terminal " + message,
        100000,
      );
      const terminal = events.find(
        (event) =>
          event.event === "chat" &&
          event.payload?.runId === runId &&
          ["final", "error", "aborted"].includes(event.payload.state),
      );
      result.phases.push({ message, accepted, terminal: terminal.payload });
      assert.equal(terminal.payload.state, "final", JSON.stringify(terminal.payload));
      console.log(
        "PROBE chat-terminal " + message + (terminal.payload.yielded ? " yielded" : " final"),
      );
      return terminal.payload;
    }
    const value = await client.request(
      "agent",
      { sessionKey, idempotencyKey: randomUUID(), message, deliver: false, timeout: 90 },
      { expectFinal: true, timeoutMs: 100000 },
    );
    result.phases.push({ message, value });
    console.log("PROBE turn-terminal " + message + " " + value.status);
    assert.equal(value.status, "ok", JSON.stringify(value));
    return value;
  }
  // Prior completed assistant messages populate actual history. The yielding
  // turn itself remains text-free so the real finalization capture is eligible.
  result.oversizedHistory = {
    currentTurnReadOnlyToolCalls: 9,
    argumentPaddingBytesPerField: 60 * 1024,
    priorTurnPadding: false,
  };
  await turn(
    "GATEWAY_PROBE_CREATE: run original child through NORMAL_ONE, NORMAL_TWO, then yield for AUTO_THREE and automatically follow up for AUTO_FOUR.",
  );
  await until(() => children.length >= 3, "third native child provider turn");
  assert.equal(children.length, 3);
  assert(
    events.some(
      (event) =>
        event.event === "chat" &&
        event.payload?.state === "final" &&
        event.payload?.yielded === true,
    ),
    "First parent must actually yield before child release",
  );
  result.gatewayNativeAtFirstYield = await verifyGatewayNativeRuntime(
    gatewayIdentity,
    stagedIdentity.native,
  );
  childReleased = true;
  record("release-child-response", { ordinal: 3 });
  releaseFirstChild();
  console.log(
    "PROBE released-third-child; waiting for automatic consumption without new user request",
  );
  const yieldedEvents = () =>
    events.filter(
      (event) =>
        event.event === "chat" &&
        event.payload?.state === "final" &&
        event.payload?.yielded === true,
    );
  await until(
    () => result.providerError || (children.length === 4 && yieldedEvents().length === 2),
    "second parent yield before fourth child result",
    90000,
  );
  assert(!result.providerError, result.providerError);
  assert.equal(yieldedEvents().length, 2, "Two genuine parent yields required");
  result.gatewayNativeAtSecondYield = await verifyGatewayNativeRuntime(
    gatewayIdentity,
    stagedIdentity.native,
  );
  record("release-child-response", { ordinal: 4 });
  releaseFourthChild();
  console.log("PROBE released-fourth-child after second yield; awaiting second automatic result");
  await until(
    () => result.providerError || secondConsumptions === 1,
    "fourth child result consumed automatically",
    90000,
  );
  assert(!result.providerError, result.providerError);
  assert.equal(automaticConsumptions, 1);
  assert.equal(secondConsumptions, 1);
  assert.equal(children.length, 4, "Exactly four native child provider turns required");
  assert.equal(
    new Set(children.map((child) => child.threadId)).size,
    1,
    "All turns must target original child",
  );
  await until(
    () =>
      events.some(
        (event) =>
          event.event === "chat" &&
          event.payload?.state === "final" &&
          JSON.stringify(event.payload.message ?? "").includes("ROOT_AUTO_CONSUMED_FOUR"),
      ),
    "final fourth-result commit",
  );
  await turn(
    "GATEWAY_PROBE_FRESH_USER: continue original /root/probe_child with AUTO_FIVE and yield.",
  );
  assert.equal(yieldedEvents().length, 3, "Fresh user must genuinely yield");
  result.gatewayNativeAtThirdYield = await verifyGatewayNativeRuntime(
    gatewayIdentity,
    stagedIdentity.native,
  );
  record("release-child-response", { ordinal: 5 });
  releaseFifthChild();
  await until(
    () => result.providerError || thirdConsumptions === 1,
    "fifth result consumed automatically",
    90000,
  );
  assert(!result.providerError, result.providerError);
  await until(
    () =>
      events.some(
        (event) =>
          event.event === "chat" &&
          event.payload?.state === "final" &&
          JSON.stringify(event.payload.message ?? "").includes("ROOT_AUTO_CONSUMED_FIVE"),
      ),
    "final fifth-result commit",
  );
  await until(
    () => yieldCancellationRequests.every((request) => request.cancelled),
    "native cancellation of preterminal yield requests",
    5000,
  );
  assert(yieldCancellationRequests.every((request) => !request.responseEmitted));
  result.history = await client.request("chat.history", { sessionKey, limit: 100 });
  for (const marker of [
    "ROOT_AUTO_CONSUMED_THREE",
    "ROOT_AUTO_CONSUMED_FOUR",
    "ROOT_AUTO_CONSUMED_FIVE",
  ]) {
    assert.equal(
      result.history.messages.filter(
        (message) =>
          message.role === "assistant" && JSON.stringify(message.content ?? "").includes(marker),
      ).length,
      1,
      "Exactly one committed consumption: " + marker,
    );
  }
  const nativeHome = root + "/state/agents/main/agent/codex-home";
  const reader = spawn(binary, ["app-server"], {
    cwd: root + "/workspace",
    env: { HOME: root, CODEX_HOME: nativeHome, PATH: env.PATH },
    stdio: ["pipe", "pipe", "pipe"],
  });
  let seq = 0;
  const pending = new Map();
  let readerFailure;
  function readerFailed(error) {
    readerFailure ??= error;
    for (const entry of pending.values()) entry.reject(readerFailure);
    pending.clear();
  }
  // Captured immediately, so cleanup also joins a process that exited earlier.
  const readerExit = new Promise((resolve) => {
    reader.once("exit", (code, signalName) => {
      readerFailed(new Error(`Native reader exited: ${code}/${signalName}`));
      resolve({ code, signal: signalName });
    });
    reader.once("error", (error) => {
      readerFailed(error);
      if (!reader.pid) resolve({ error: String(error) });
    });
  });
  const lines = readline.createInterface({ input: reader.stdout });
  reader.stderr.on("data", (chunk) => {
    logs += "\nNATIVE_READER " + chunk;
  });
  reader.stdin.on("error", readerFailed);
  reader.stdout.on("error", readerFailed);
  reader.stderr.on("error", readerFailed);
  lines.on("line", (line) => {
    try {
      const frame = JSON.parse(line),
        entry = pending.get(frame.id);
      if (entry) {
        pending.delete(frame.id);
        frame.error
          ? entry.reject(new Error(JSON.stringify(frame.error)))
          : entry.resolve(frame.result);
      }
    } catch (error) {
      readerFailed(error);
    }
  });
  function rpc(method, params) {
    return new Promise((resolve, reject) => {
      if (readerFailure) {
        reject(readerFailure);
        return;
      }
      const id = ++seq,
        timer = setTimeout(() => {
          pending.delete(id);
          reject(new Error("Native reader timeout " + method));
        }, 10000);
      pending.set(id, {
        resolve: (value) => {
          clearTimeout(timer);
          resolve(value);
        },
        reject: (error) => {
          clearTimeout(timer);
          reject(error);
        },
      });
      reader.stdin.write(JSON.stringify({ id, method, params }) + "\n", (error) => {
        if (error) readerFailed(error);
      });
    });
  }
  try {
    const initialized = await rpc("initialize", {
      clientInfo: { name: "gateway-continuation-native-reader", version: "1" },
      capabilities: { experimentalApi: true },
    });
    assert.equal(initialized.codexHome, nativeHome, "Read only the probe-owned native home");
    reader.stdin.write(JSON.stringify({ method: "initialized" }) + "\n");
    const rootRequests = requests.filter((request) => !request.subagent);
    const rootIds = [...new Set(rootRequests.map((request) => request.threadId))];
    assert.equal(rootIds.length, 1, "Status and followup must retain the same native parent");
    assert.equal(typeof rootIds[0], "string", "Native parent identity must be present");
    result.nativeParent = await rpc("thread/read", { threadId: rootIds[0], includeTurns: true });
    const metadata = [];
    async function readRollouts(directory) {
      for (const entry of await readdir(directory, { withFileTypes: true })) {
        const file = path.join(directory, entry.name);
        if (entry.isDirectory()) await readRollouts(file);
        else if (entry.isFile() && entry.name.endsWith(".jsonl")) {
          const first = (await readFile(file, "utf8")).split("\n").find(Boolean);
          if (!first) continue;
          const record = JSON.parse(first);
          if (record.type === "session_meta" && record.payload?.id === rootIds[0])
            metadata.push({ file, ...record.payload });
        }
      }
    }
    await readRollouts(nativeHome + "/sessions");
    assert.equal(metadata.length, 1, "One original native parent rollout required");
    const rolloutRows = (await readFile(metadata[0].file, "utf8"))
      .split("\n")
      .filter(Boolean)
      .map((line) => JSON.parse(line));
    result.recordedYieldAcknowledgements = [
      "probe-yield",
      "probe-yield-four",
      "probe-yield-five",
    ].map((callId) => {
      const matches = rolloutRows.filter(
        (row) =>
          row.type === "response_item" &&
          row.payload?.type === "function_call_output" &&
          row.payload.call_id === callId,
      );
      assert.equal(matches.length, 1, "One committed native yield output required: " + callId);
      const output = matches[0].payload.output;
      const text =
        typeof output === "string" ? output : output.map((part) => part.text ?? "").join("");
      assert.equal(
        JSON.parse(text).status,
        "yielded",
        "Native output must confirm yield: " + callId,
      );
      return { callId, status: "yielded", occurrences: matches.length };
    });

    assert(
      Array.isArray(metadata[0].dynamic_tools) && metadata[0].dynamic_tools.length > 0,
      "Persisted native parent must own real dynamic declarations",
    );
    await writeFile(
      proofRoot + "/" + proofPrefix + "-catalogs.json",
      JSON.stringify(metadata, null, 2),
    );
    result.initialCatalogQualified = {
      source: "native persisted session_meta",
      toolDefinitions: metadata[0].dynamic_tools.length,
    };
    assert(result.managedRouteReceipts?.length > 0, "Managed route receipts required");

    const spawnedIds = result.nativeParent.thread.turns
      .flatMap((turn) => turn.items)
      .filter((item) => item.type === "subAgentActivity" && item.kind === "started")
      .map((item) => item.agentThreadId);
    assert.deepEqual(
      spawnedIds,
      [children[0].threadId],
      "Exactly one original child must be recorded by the native parent",
    );
    result.nativeChild = await rpc("thread/read", {
      threadId: children[0].threadId,
      includeTurns: true,
    });
    assert.equal(
      result.nativeChild.thread.id,
      spawnedIds[0],
      "Read the original spawned child, not a replacement",
    );
    assert.equal(
      result.nativeChild.thread.parentThreadId,
      rootIds[0],
      "Persisted child lineage must match the native parent",
    );
    assert.equal(
      result.nativeChild.thread.turns.length,
      5,
      "Exactly five persisted child turns required",
    );
    assert(
      result.nativeChild.thread.turns.every((turn) => turn.status === "completed"),
      "All five persisted child turns must be completed",
    );
    const matchedTurns = ["NORMAL_ONE", "NORMAL_TWO", "AUTO_THREE", "AUTO_FOUR", "AUTO_FIVE"].map(
      (marker) => {
        const matches = result.nativeChild.thread.turns.filter(
          (turn) =>
            turn.status === "completed" &&
            turn.items.some((item) => item.type === "agentMessage" && item.text === marker),
        );
        assert.equal(
          matches.length,
          1,
          "Exactly one persisted completed child turn required: " + marker,
        );
        return matches[0].id;
      },
    );
    assert.equal(
      new Set(matchedTurns).size,
      5,
      "Followup must complete a distinct native child turn",
    );
    assert.equal(children.length, 5, "No extra native child provider turns are permitted");
    result.completedChildTurnIds = matchedTurns;
  } finally {
    readerFailed(new Error("Native reader closing"));
    let kill;
    if (reader.pid && reader.exitCode === null && reader.signalCode === null) {
      kill = setTimeout(() => reader.kill("SIGKILL"), 2000);
      reader.kill("SIGTERM");
    }
    await readerExit;
    clearTimeout(kill);
    lines.close();
  }
  await until(() => providerTasks.size === 0, "provider transport tasks settled", 5000);
  assert(!result.providerError, result.providerError);
  assert(!result.providerSocketError, result.providerSocketError);
  assert.equal(yieldedCount(), 3);
  assert.deepEqual([automaticConsumptions, secondConsumptions, thirdConsumptions], [1, 1, 1]);
  assert(
    yieldCancellationRequests.every((request) => request.cancelled && !request.responseEmitted),
  );
  // Prove large current-turn input remains real, not a fixture that silently lost padding.
  const paddedCalls = new Map();
  const paddedOutputs = new Map();
  for (const request of requests.filter((request) => !request.subagent)) {
    for (const item of request.input) {
      if (item.type === "function_call" && item.call_id?.startsWith("probe-pad-"))
        paddedCalls.set(item.call_id, item);
    }
    for (const output of request.outputs) {
      if (typeof output.call_id === "string" && output.call_id.startsWith("probe-pad-"))
        paddedOutputs.set(output.call_id, JSON.parse(output.output));
    }
  }
  assert.equal(paddedCalls.size, 9);
  assert.equal(paddedOutputs.size, 9);
  for (const output of paddedOutputs.values()) assert.deepEqual(output, { agents: [] });
  const argumentBytes = [...paddedCalls.values()].reduce(
    (sum, item) => sum + Buffer.byteLength(item.arguments),
    0,
  );
  assert(
    argumentBytes > 512 * 1024,
    "Real successful current-turn padding must exceed projection byte limit",
  );
  assert.doesNotMatch(
    logs,
    /settled-turn finalization context capture failed|context_unavailable|byte_limit/,
    "Successful yields must not perform rejected finalization capture",
  );
  result.largeYieldProof = {
    paddedCalls: paddedCalls.size,
    successfulPaddingOutputs: paddedOutputs.size,
    argumentBytes,
    rejectionObserved: false,
    expectedContract: "Successful yields do not request rejected finalization capture",
  };
  // This targets only the disposable Gateway. Preparing without drain refuses busy
  // work; it does not cancel or force settlement. Resume only its returned ID.
  result.activeWorkSnapshots = [];
  const convergenceDeadline = Date.now() + 10000;
  const convergenceRequestId = randomUUID();
  do {
    result.activeWorkConvergence = await client.request("gateway.suspend.prepare", {
      requestId: convergenceRequestId,
      terminalPolicy: "preserve",
    });
    result.activeWorkSnapshots.push(result.activeWorkConvergence);
    if (result.activeWorkConvergence.status !== "busy" || Date.now() >= convergenceDeadline) break;
    await new Promise((resolve) => setTimeout(resolve, 250));
  } while (true);
  try {
    assert.equal(
      result.activeWorkConvergence.status,
      "ready",
      JSON.stringify(result.activeWorkConvergence),
    );
    assert.equal(result.activeWorkConvergence.activeCount, 0);
    assert.deepEqual(result.activeWorkConvergence.blockers, []);
  } finally {
    if (result.activeWorkConvergence.status === "ready") {
      result.activeWorkResume = await client.request("gateway.suspend.resume", {
        suspensionId: result.activeWorkConvergence.suspensionId,
      });
      assert.equal(result.activeWorkResume.ok, true);
    }
  }
  result.status = "PASS_PRODUCTION_SHAPE_FIVE_TURN";
  result.limitations = [
    pendingLane
      ? "Scripted HTTPS provider through trusted local CONNECT proxy and normal managed native resolver, not real-model/OAuth acceptance. No forced policy rotation, reset, revocation, restart, provider403, or cancellation gate exercised."
      : "No forced parent rotation, reset, revocation, cancellation, or exactly-once gate exercised yet.",
  ];
} catch (error) {
  result.status = "FAIL";
  result.error = error.stack;
} finally {
  clearTimeout(total);
  releaseFirstChild();
  releaseFourthChild();
  releaseFifthChild();
  for (const waiter of waiters) waiter.resolve();
  if (client && probeSessionKey) {
    try {
      result.history = await client.request("chat.history", {
        sessionKey: probeSessionKey,
        limit: 100,
      });
    } catch (error) {
      result.historyError = String(error);
    }
  }
  await client?.stopAndWait({ timeoutMs: 2000 }).catch((error) => {
    result.clientCleanupError = String(error);
  });
  // The corepack leader can exit before its descendants. Own the entire original
  // process group independently; Docker --init/--rm owns any detached descendants.
  if (signalGatewayGroup("SIGTERM")) {
    await new Promise((resolve) => setTimeout(resolve, 5000));
    result.gatewayGroupKillSent = signalGatewayGroup("SIGKILL");
  }
  result.cleanupBoundary =
    "original Gateway process group; outer secretless Docker container is authoritative for detached descendants";
  for (const socket of tunnelSockets) socket.destroy();
  await new Promise((resolve) => tunnel.close(resolve));
  for (const socket of providerWs.clients) socket.terminate();
  await new Promise((resolve) => providerWs.close(resolve));
  provider.closeAllConnections();
  await new Promise((resolve) => provider.close(resolve));
  result.sourceMode =
    "npm-installed packaged Gateway and selected bundled Codex plugin/native dependency; fresh synthetic state after isolated fresh-install Doctor (not upgrade/migration proof); source GatewayClient transport only; Control UI webchat identity, chat.send; synthetic provider; no DEV_SOURCE_ROOT/BUNDLED_PLUGINS_DIR/trust overrides";
  if (result.status.startsWith("PASS") && (result.providerError || result.providerSocketError)) {
    result.status = "FAIL";
    result.error = result.providerError ?? result.providerSocketError;
  }
  result.yieldCancellationRequests = yieldCancellationRequests;
  result.timeline = timeline;
  result.children = children;
  result.observations = observations;
  result.parentYields = events.filter(
    (event) =>
      event.event === "chat" && event.payload?.state === "final" && event.payload?.yielded === true,
  ).length;
  result.secondConsumptions = secondConsumptions;
  result.thirdConsumptions = thirdConsumptions;
  result.pendingLane = pendingLane;
  result.automaticConsumptions = automaticConsumptions;
  await writeFile(proofRoot + "/" + proofPrefix + "-result.json", JSON.stringify(result, null, 2));
  await writeFile(proofRoot + "/" + proofPrefix + ".log", logs);
  await writeFile(proofRoot + "/" + proofPrefix + "-events.json", JSON.stringify(events, null, 2));
  await writeFile(
    proofRoot + "/" + proofPrefix + "-requests.json",
    JSON.stringify(requests, null, 2),
  );
  console.log(
    JSON.stringify({
      status: result.status,
      nativeVersion: result.nativeVersion,
      error: result.error,
    }),
  );
}
process.exitCode = result.status.startsWith("PASS") ? 0 : 1;
