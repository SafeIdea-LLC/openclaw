"""Bounded, allowlisted diagnostics. Never export arbitrary captured text."""
import argparse
import hashlib
import json
import os
from pathlib import Path
import re
import stat


MAX_HASH_BYTES = 64 * 1024 * 1024
MAX_JSON_BYTES = 8 * 1024 * 1024
MAX_SOURCE_BYTES_PER_TREE = 64 * 1024 * 1024
WINDOW_BYTES = 64 * 1024
LOGS = (
    "image-pull.log", "stage.creation.stderr", "stage.wait.stderr", "stage.log",
    "runtime.creation.stderr", "runtime.wait.stderr", "runtime.log",
    "proof/logs/doctor.log", "proof/logs/inspect.stderr.log", "proof/logs/tls.log",
    "proof/native-continuation.log",
)
JSON_FILES = (
    "qualification.json", "stage.container-state.json", "runtime.container-state.json",
    "stage.cleanup-state.json", "runtime.cleanup-state.json", "cleanup.json",
    "proof/native-continuation-result.json", "proof/logs/after-doctor-inspect.json",
)
IDENTITIES = (
    "execution-inputs.json", "proof/inputs.json", "proof/identity-stage.json",
    "proof/identity-runtime.json", "proof/identity-selected.json", "proof/identity-runtime-final.json",
)
EXITS = (
    "image-pull.exit", "stage.creation.exit", "stage.wait-command.exit", "stage.container.exit",
    "runtime.creation.exit", "runtime.wait-command.exit", "runtime.container.exit",
    "proof/stage.exit", "proof/runtime.exit", "proof/probe.exit", "harness.exit",
)
ERROR_CODES = (
    "ERR_ASSERTION", "ERR_MODULE_NOT_FOUND", "MODULE_NOT_FOUND", "ERR_UNKNOWN_FILE_EXTENSION",
    "ERR_DLOPEN_FAILED", "ERR_REQUIRE_ESM", "ERR_INVALID_ARG_TYPE", "ERR_UNHANDLED_ERROR",
    "EAI_AGAIN", "ENOTFOUND", "ECONNREFUSED", "ECONNRESET", "ETIMEDOUT", "EPIPE",
    "EACCES", "EPERM", "ENOENT", "ENOSPC", "EROFS", "ENOMEM", "EEXIST",
    "E401", "E403", "E404", "E429", "E500", "E502", "E503", "ERESOLVE",
    "EBADENGINE", "EINTEGRITY", "ELIFECYCLE", "CERT_HAS_EXPIRED",
    "DEPTH_ZERO_SELF_SIGNED_CERT", "UNABLE_TO_VERIFY_LEAF_SIGNATURE",
)
KNOWN_MESSAGES = (
    "Gateway selected a different native executable",
    "Gateway native executable differs from staged bytes",
    "Gateway process identity changed", "Native ancestry changed during observation",
    "No live Gateway-descendant native app-server was observed",
    "Installed core/plugin/native bytes changed since stage", "Inputs changed; preserve this attempt",
    "Exact built artifact required", "Native binary escaped packaged installation",
    "Gateway exited during startup", "Gateway connection timeout",
    "Unknown scripted previous response", "Unrecognized provider request",
    "Managed parent must carry admitted inference generation",
    "Current event must identify original child", "Current completion input must carry original child result",
    "First normal result must be present once", "Second normal result must be present once",
    "First parent must actually yield before child release", "Two genuine parent yields required",
    "Fresh user must genuinely yield", "All turns must target original child",
    "Exactly one committed consumption", "One committed native yield output required",
    "Native output must confirm yield", "One original native parent rollout required",
    "Status and followup must retain the same native parent", "Managed route receipts required",
    "Exactly one original child must be recorded by the native parent",
    "Read the original spawned child, not a replacement", "Persisted child lineage must match the native parent",
    "Exactly five persisted child turns required", "All five persisted child turns must be completed",
    "Exactly one persisted completed child turn required", "Followup must complete a distinct native child turn",
    "No extra native child provider turns are permitted",
    "Real successful current-turn padding must exceed projection byte limit",
    "Expected values to be strictly equal", "Expected values to be strictly deep-equal",
    "Cannot read properties of undefined", "Cannot read properties of null",
    "Frozen support bytes changed", "Clean install not qualified", "Wrong stable version",
    "Candidate archive digest mismatch", "Checkout must match candidate commit",
    "Pinned image pull failed", "Missing final unchanged-byte receipt",
    "Behavioral probe did not exit zero", "Missing exact behavioral PASS",
)
TIMEOUT_LABELS = (
    "Gateway ready", "chat.send terminal", "third child running before yield",
    "fourth child running before yield", "fifth child running before yield",
    "third native child provider turn", "second parent yield before fourth child result",
    "fourth child result consumed automatically", "final fourth-result commit",
    "fifth result consumed automatically", "final fifth-result commit",
    "native cancellation of preterminal yield requests", "provider transport tasks settled",
)
CLASSIFICATIONS = (
    ("npm-error", r"(?im)^npm (?:error|ERR!)\b"),
    ("npm-lifecycle-command-failed", r"(?i)command failed|lifecycle script.*failed"),
    ("node-gyp-build-failed", r"(?i)gyp (?:ERR!|error)|node-gyp.*failed"),
    ("config-invalid", r"(?i)invalid config|config(?:uration)? validation failed"),
    ("config-unrecognized-key", r"(?i)unrecognized key|unknown config key"),
    ("plugin-load-failed", r"(?i)plugin.*(?:failed to load|load failed)|failed to load.*plugin"),
    ("authentication-rejected", r"(?i)unauthorized|authentication failed|invalid api key"),
    ("tls-certificate-failed", r"(?i)certificate verify failed|unable to verify.*certificate"),
    ("read-only-filesystem", r"(?i)read-only file system"),
    ("permission-denied", r"(?i)permission denied|operation not permitted"),
    ("resource-exhausted", r"(?i)out of memory|heap out of memory|no space left on device"),
    ("syntax-error", r"\bSyntaxError\b|invalid json|not valid JSON"),
    ("assertion-failed", r"\bAssertionError\b|ERR_ASSERTION"),
    ("model-unavailable", r"(?i)model.*(?:not found|not supported|unavailable|does not exist)|unknown model"),
    ("provider-stream-failed", r"(?i)stream.*(?:disconnect|closed|failed)|connection closed|websocket.*(?:closed|failed)"),
    ("native-runtime-failed", r"(?i)app.server.*(?:failed|exited)|codex.*(?:failed|exited)|thread.*not found"),
    ("tool-unavailable", r"(?i)unknown tool|tool.*(?:not found|unavailable|not allowed)"),
    ("request-invalid", r"(?i)invalid request|invalid_request|unsupported|missing required"),
    ("timeout", r"(?i)timed out|timeout|exceeded [0-9]+s"),
    ("container-create-failed", r"(?i)container creation did not return|docker: error"),
)
NATIVE_FAILURE_SIGNALS = (
    "thread/start", "thread/resume", "turn/start", "initialize",
    "unknown variant", "unknown field", "missing field", "invalid type",
    "Invalid params", "Invalid request", "Method not found",
    "experimentalApi", "experimental api", "requires experimental",
    "approvalPolicy", "sandboxPolicy", "sandbox", "permissions",
    "model", "reasoning", "service_tier", "serviceTier",
    "model_provider", "modelProvider", "apiKey", "auth",
    "dynamicTools", "tool catalog", "hooks", "hook relay",
    "not supported", "unsupported", "failed to spawn", "failed to start",
    "connection refused", "connection closed", "transport",
    "error loading config", "failed to load config", "config.toml",
    "invalid configuration", "failed to deserialize", "failed to parse",
    "No such file or directory", "Permission denied", "not found",
)


HELPERS = (
    "gateway-production-shape-probe.mjs", "verify-inputs.mjs", "verify-gateway-native.mjs",
    "run.sh", "prepare-tls.sh",
)


def classify(value):
    """Outputs only constants, booleans and bounded integers, never text slices."""
    if not isinstance(value, str):
        return {"present": False}
    sample = value[:WINDOW_BYTES] + value[-WINDOW_BYTES:] if len(value) > 2 * WINDOW_BYTES else value
    codes = [code for code in ERROR_CODES if re.search(r"\b" + code + r"\b", sample)][:8]
    messages = [message for message in KNOWN_MESSAGES if message in sample][:6]
    categories = [name for name, pattern in CLASSIFICATIONS if re.search(pattern, sample)][:8]
    timeout = [label for label in TIMEOUT_LABELS if "Timed out: " + label in sample][:3]
    frames = []
    for helper in HELPERS:
        for match in re.finditer(r"/support/" + re.escape(helper) + r":([0-9]{1,5})(?::([0-9]{1,5}))?", sample):
            frame = {"helper": helper, "line": int(match[1])}
            if match[2] is not None:
                frame["column"] = int(match[2])
            if frame not in frames:
                frames.append(frame)
    return {
        "present": bool(value), "categories": categories, "codes": codes,
        "nativeFailureSignals": [signal for signal in NATIVE_FAILURE_SIGNALS if signal.casefold() in sample.casefold()],
        "knownMessages": messages, "timeoutLabels": timeout, "helperFrames": frames[:4],
        "unclassifiedTextWithheld": bool(value) and not (categories or codes or messages or timeout),
        "credentialLikeMaterialWithheld": bool(re.search(
            r"(?i)authorization|bearer\s|api[_-]?key|access[_-]?token|secret|-----BEGIN.*PRIVATE KEY-----", sample)),
    }


def capture(root, relative, want_json=False):
    """Read only a fixed file; refuse symlinks/special files and bound all reads."""
    path = root / relative
    receipt = {"file": relative, "status": "missing"}
    try:
        current = root
        for part in Path(relative).parts:
            current = current / part
            if current.is_symlink():
                receipt["status"] = "symlink-refused"
                return receipt, None
        descriptor = os.open(path, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK)
        with os.fdopen(descriptor, "rb") as stream:
            info = os.fstat(stream.fileno())
            if not stat.S_ISREG(info.st_mode):
                receipt["status"] = "nonregular-refused"
                return receipt, None
            receipt["bytes"] = info.st_size
            if info.st_size > MAX_HASH_BYTES:
                receipt["status"] = "capture-size-limit"
                return receipt, None
            digest = hashlib.sha256()
            scanned = 0
            for block in iter(lambda: stream.read(1024 * 1024), b""):
                scanned += len(block)
                if scanned > MAX_HASH_BYTES:
                    receipt["status"] = "capture-growth-limit"
                    return receipt, None
                digest.update(block)
            receipt.update(status="captured", sha256=digest.hexdigest())
            stream.seek(0)
            if want_json:
                if info.st_size > MAX_JSON_BYTES:
                    receipt["jsonStatus"] = "json-size-limit"
                    return receipt, None
                raw = stream.read(MAX_JSON_BYTES + 1)
                if len(raw) > MAX_JSON_BYTES:
                    receipt["jsonStatus"] = "json-growth-limit"
                    return receipt, None
                try:
                    value = json.loads(raw)
                    receipt["jsonStatus"] = "parsed"
                    return receipt, value
                except (ValueError, RecursionError):
                    receipt["jsonStatus"] = "malformed-json"
                    return receipt, None
            head = stream.read(WINDOW_BYTES)
            if info.st_size > WINDOW_BYTES:
                stream.seek(max(WINDOW_BYTES, info.st_size - WINDOW_BYTES))
                head += b"\n" + stream.read(WINDOW_BYTES)
            receipt["sampleTruncated"] = info.st_size > 2 * WINDOW_BYTES
            return receipt, head.decode("utf-8", errors="replace")
    except FileNotFoundError:
        return receipt, None
    except (OSError, ValueError):
        receipt["status"] = "unreadable"
        return receipt, None


def source_message_catalog(source_root):
    """Index literal prefixes in pinned source as locations, never execute source."""
    if source_root is None:
        return []
    root = Path(source_root).resolve()
    catalog = []
    for directory in ("extensions/codex", "src"):
        scanned = 0
        for path in sorted((root / directory).rglob("*.ts")):
            relative = path.relative_to(root).as_posix()
            if path.is_symlink() or not path.resolve().is_relative_to(root):
                continue
            if ".test." in relative or ".test-support." in relative:
                continue
            size = path.stat().st_size
            if size > 1024 * 1024 or scanned + size > MAX_SOURCE_BYTES_PER_TREE:
                continue
            scanned += size
            for number, line in enumerate(path.read_text().splitlines(), 1):
                for match in re.finditer(r"[\"'`]([^\"'`\\]{24,240})", line):
                    literal = match[1].split("${", 1)[0].strip()
                    if len(literal) >= 24 and " " in literal:
                        catalog.append((literal, relative, number))
    return catalog


def source_message_matches(value, catalog):
    """Return only pinned source locations; captured strings never leave the runner."""
    if not isinstance(value, str):
        return []
    sample = value[:WINDOW_BYTES] + value[-WINDOW_BYTES:]
    matches = []
    seen = set()
    for literal, path, line in sorted(catalog, key=lambda item: -len(item[0])):
        if literal in sample and (path, line) not in seen:
            matches.append({"source": path, "line": line})
            seen.add((path, line))
            if len(matches) == 8:
                break
    return matches


def failure_progress(result, catalog=()):
    """Project failure context without exporting terminal messages or tool output."""
    phases = result.get("phases")
    phases = phases if isinstance(phases, list) else []
    terminals = []
    for phase in phases[:32]:
        terminal = phase.get("terminal") if isinstance(phase, dict) else None
        if not isinstance(terminal, dict):
            continue
        state = terminal.get("state")
        kind = terminal.get("errorKind")
        detail = terminal.get("errorDetail")
        detail = detail if isinstance(detail, dict) else {}
        terminals.append({
            "state": state if isinstance(state, str) and state in {"final", "error", "aborted"} else "UNAVAILABLE",
            "errorKind": kind if isinstance(kind, str) and kind in {"refusal", "timeout", "rate_limit", "context_length", "unknown"} else "UNAVAILABLE",
            "yielded": terminal.get("yielded") is True,
            "error": classify(terminal.get("errorMessage")),
            "sourceMessageMatches": source_message_matches(terminal.get("errorMessage"), catalog),
            "providerDetail": {key: classify(detail.get(key)) for key in (
                "providerErrorCode", "providerErrorType", "providerErrorMessagePreview")},
        })
    counts = {}
    for key in ("children", "observations", "timeline"):
        value = result.get(key)
        counts[key] = min(len(value), 100000) if isinstance(value, list) else None
    for key in ("parentYields", "automaticConsumptions", "secondConsumptions", "thirdConsumptions"):
        value = result.get(key)
        counts[key] = value if type(value) is int and 0 <= value <= 100000 else None
    return {"terminals": terminals, "counts": counts}


def summarize(root, source_root=None):
    catalog = source_message_catalog(source_root)
    root = Path(root).resolve()
    receipts, logs, objects, exits = [], {}, {}, {}
    for relative in LOGS:
        receipt, raw = capture(root, relative)
        receipts.append(receipt)
        logs[relative] = {"captureStatus": receipt["status"], "diagnostic": classify(raw)}
        if relative == "proof/native-continuation.log" and raw:
            error_lines = "\n".join(line for line in raw.splitlines() if re.search(r"(?i)error|failed|unsupported", line))
            logs[relative]["sourceMessageMatches"] = source_message_matches(error_lines, catalog)
        # The probe prints this compact final object even if its large persisted
        # result exceeds our JSON budget. Arbitrary fields are never exported.
        if relative == "runtime.log" and raw:
            for line in reversed(raw.splitlines()):
                if len(line) > 2 * WINDOW_BYTES or not line.startswith('{"status":'):
                    continue
                try:
                    value = json.loads(line)
                    if isinstance(value, dict) and "nativeVersion" in value:
                        objects["consoleProbeResult"] = value
                        break
                except (ValueError, RecursionError):
                    pass
    for relative in JSON_FILES:
        receipt, value = capture(root, relative, want_json=True)
        receipts.append(receipt)
        objects[relative] = value
    for relative in IDENTITIES:
        receipt, _ = capture(root, relative)
        receipts.append(receipt)
    for relative in EXITS:
        receipt, raw = capture(root, relative)
        receipts.append(receipt)
        value = raw.strip() if isinstance(raw, str) else ""
        exits[relative] = int(value) if re.fullmatch(r"-?[0-9]{1,3}", value) and -255 <= int(value) <= 255 else None

    result = objects.get("proof/native-continuation-result.json")
    if not isinstance(result, dict):
        result = objects.get("consoleProbeResult", {})
    if not isinstance(result, dict):
        result = {}
    outcome = objects.get("qualification.json")
    outcome = outcome if isinstance(outcome, dict) else {}
    selected = objects.get("proof/logs/after-doctor-inspect.json")
    selected = selected.get("plugin", {}) if isinstance(selected, dict) else {}
    selected = selected if isinstance(selected, dict) else {}
    states = {}
    for relative in JSON_FILES[1:5]:
        state = objects.get(relative)
        if isinstance(state, dict):
            states[relative] = {
                "exitCode": state.get("ExitCode") if type(state.get("ExitCode")) is int and 0 <= state["ExitCode"] <= 255 else None,
                "oomKilled": state.get("OOMKilled") is True,
                "running": state.get("Running") is True,
                "error": classify(state.get("Error")),
            }
    present = {receipt["file"] for receipt in receipts if receipt["status"] == "captured"}
    milestones = {
        "stageIdentityRecorded": "proof/identity-stage.json" in present,
        "runtimeIdentityRecorded": "proof/identity-runtime.json" in present,
        "doctorStarted": "proof/logs/doctor.log" in present,
        "doctorReturnedZero": "proof/logs/after-doctor-inspect.json" in present,
        "pluginSelectionVerified": "proof/identity-selected.json" in present,
        "tlsSetupStarted": "proof/logs/tls.log" in present,
        "probeExitRecorded": exits["proof/probe.exit"] is not None,
        "finalIdentityVerified": "proof/identity-runtime-final.json" in present,
    }
    status = result.get("status")
    statuses = {"STARTING", "FAIL", "PASS_PRODUCTION_SHAPE_FIVE_TURN"}
    harness_status = outcome.get("status")
    harness_status = harness_status if isinstance(harness_status, str) and harness_status in {"PASS", "FAIL", "PREPARING"} else "UNAVAILABLE"
    plugin_status = selected.get("status")
    plugin_status = plugin_status if isinstance(plugin_status, str) and plugin_status in {"loaded", "error", "disabled"} else "UNAVAILABLE"
    boundary = "unclassified-harness-or-preflight"
    if harness_status == "PASS":
        boundary = "none"
    elif outcome.get("cleanupPending") is True:
        boundary = "container-cleanup"
    elif exits["image-pull.exit"] not in (None, 0):
        boundary = "image-pull"
    elif exits["stage.creation.exit"] not in (None, 0):
        boundary = "stage-container-creation"
    elif exits["stage.container.exit"] not in (None, 0) or exits["proof/stage.exit"] not in (None, 0):
        boundary = "npm-stage-install-or-stage-identity"
    elif exits["runtime.creation.exit"] not in (None, 0):
        boundary = "runtime-container-creation"
    elif milestones["runtimeIdentityRecorded"]:
        if not milestones["doctorStarted"]:
            boundary = "before-doctor"
        elif not milestones["doctorReturnedZero"]:
            boundary = "doctor"
        elif not milestones["pluginSelectionVerified"]:
            boundary = "plugin-inspection-or-selected-identity"
        elif not milestones["probeExitRecorded"]:
            boundary = "tls-or-probe-startup"
        elif exits["proof/probe.exit"] != 0:
            boundary = "packaged-continuation-probe"
        elif not milestones["finalIdentityVerified"]:
            boundary = "final-installed-byte-comparison"
    return {
        "schemaVersion": 2,
        "sanitization": "Only fixed labels/codes/helper frames, booleans, numeric exits, byte counts and capture digests. Arbitrary text, auth material, transcripts and request bodies withheld.",
        "limits": {"captureHashBytes": MAX_HASH_BYTES, "jsonParseBytes": MAX_JSON_BYTES,
                   "logWindowBytes": 2 * WINDOW_BYTES, "summaryBytes": 65536},
        "harness": {"status": harness_status,
                    "error": classify(outcome.get("error")), "cleanupPending": outcome.get("cleanupPending") is True},
        "failureBoundary": boundary,
        "phaseMilestones": milestones,
        "exits": exits, "containerStates": states,
        "probe": {"status": status if isinstance(status, str) and status in statuses else "UNAVAILABLE",
                  "error": classify(result.get("error")), "providerError": classify(result.get("providerError")),
                  "providerSocketError": classify(result.get("providerSocketError"))},
        "failureProgress": failure_progress(result, catalog),
        "pluginInspection": {"status": plugin_status,
                             "error": classify(selected.get("error"))},
        "logDiagnostics": logs, "captureChecksums": receipts,
    }


def success_evidence(root):
    """Project successful proof into bounded typed data, never transcript fields."""
    root = Path(root).resolve()
    def checked(condition):
        if not condition:
            raise ValueError("typed proof validation failed")
    def read_object(relative):
        receipt, value = capture(root, relative, want_json=True)
        checked(receipt.get("jsonStatus") == "parsed" and isinstance(value, dict))
        return value
    def integer(value, lower=0, upper=2**31 - 1):
        checked(type(value) is int and lower <= value <= upper)
        return value
    def text(value, pattern):
        checked(isinstance(value, str) and re.fullmatch(pattern, value) is not None)
        return value
    def identifier_hash(value):
        checked(isinstance(value, str) and 0 < len(value) <= 256)
        return hashlib.sha256(value.encode()).hexdigest()
    outcome = read_object("qualification.json")
    checked(outcome.get("status") == "PASS")
    result = read_object("proof/native-continuation-result.json")
    checked(result.get("status") == "PASS_PRODUCTION_SHAPE_FIVE_TURN")
    checked(not result.get("error") and not result.get("providerError") and not result.get("providerSocketError"))
    stage = read_object("proof/identity-stage.json")
    for relative in ("proof/identity-runtime.json", "proof/identity-selected.json", "proof/identity-runtime-final.json"):
        checked(read_object(relative) == stage)
    for relative in ("stage.wait-command.exit", "stage.container.exit", "runtime.wait-command.exit",
                     "runtime.container.exit", "proof/stage.exit", "proof/runtime.exit", "proof/probe.exit", "harness.exit"):
        _, raw = capture(root, relative)
        checked(isinstance(raw, str) and raw.strip() == "0")
    build = stage["build"]
    archive_sha = text(stage["archiveSha256"], r"[0-9a-f]{64}")
    source_sha = text(build["commit"], r"[0-9a-f]{40}")
    build_id = text(build["buildId"], r"[A-Za-z0-9._-]{1,96}")
    checked(build["version"] == "2026.12.21-si.1")
    checked(outcome["archiveSha256"] == archive_sha and outcome["sourceSha"] == source_sha and outcome["buildId"] == build_id)
    native = stage["native"]
    binary = text(native["binary"], r"/proof/runtime/prefix/lib/node_modules/openclaw/[A-Za-z0-9_./@+-]{1,480}")
    checked(".." not in Path(binary).parts)
    native_sha = text(native["sha256"], r"[0-9a-f]{64}")
    native_version = text(native["version"], r"[0-9]+\.[0-9]+\.[0-9]+")
    phases = (
        ("first-native-request", "gatewayNativeRuntime"),
        ("first-yield", "gatewayNativeAtFirstYield"),
        ("second-yield", "gatewayNativeAtSecondYield"),
        ("third-yield", "gatewayNativeAtThirdYield"),
    )
    native_receipts = []
    gateway_generations = set()
    for phase, key in phases:
        records = result[key]
        checked(isinstance(records, list) and 1 <= len(records) <= 16)
        for record in records:
            checked(isinstance(record, dict))
            checked(record["executable"] == binary and record["sha256"] == native_sha and record["version"] == native_version)
            pid = integer(record["pid"], 1)
            gateway_pid = integer(record["gatewayPid"], 1)
            ticks = text(record["startTicks"], r"[0-9]{1,24}")
            gateway_ticks = text(record["gatewayStartTicks"], r"[0-9]{1,24}")
            ancestors = record["ancestorPids"]
            intermediates = record["intermediaryAppServerPids"]
            checked(isinstance(ancestors, list) and 1 <= len(ancestors) <= 32)
            checked(isinstance(intermediates, list) and len(intermediates) <= 31)
            ancestors = [integer(value, 1) for value in ancestors]
            intermediates = [integer(value, 1) for value in intermediates]
            checked(ancestors[0] == pid and len(set(ancestors)) == len(ancestors))
            checked(set(intermediates) <= set(ancestors[1:]))
            gateway_generations.add((gateway_pid, gateway_ticks))
            native_receipts.append({
                "phase": phase, "pid": pid, "startTicks": ticks,
                "gatewayPid": gateway_pid, "gatewayStartTicks": gateway_ticks,
                "ancestorPids": ancestors, "intermediaryAppServerPids": intermediates,
                "executable": binary, "sha256": native_sha, "version": native_version,
                "executableEqualsStage": True, "digestEqualsStage": True,
                "versionBoundToVerifiedStageExecutableBytes": True,
            })
    checked(len(gateway_generations) == 1)
    turns = result["completedChildTurnIds"]
    checked(isinstance(turns, list) and len(turns) == 5)
    turn_hashes = [identifier_hash(value) for value in turns]
    checked(len(set(turn_hashes)) == 5)
    child = result["nativeChild"]["thread"]
    parent = result["nativeParent"]["thread"]
    checked(child["parentThreadId"] == parent["id"])
    child_turns = child["turns"]
    checked(isinstance(child_turns, list) and len(child_turns) == 5)
    checked(all(turn["status"] == "completed" for turn in child_turns))
    checked({identifier_hash(turn["id"]) for turn in child_turns} == set(turn_hashes))
    checked(isinstance(result["children"], list) and len(result["children"]) == 5)
    checked(all(turn["threadId"] == child["id"] for turn in result["children"]))
    checked(integer(result["parentYields"]) == 3)
    checked([integer(result["automaticConsumptions"]), integer(result["secondConsumptions"]), integer(result["thirdConsumptions"])] == [1, 1, 1])
    acknowledgements = result["recordedYieldAcknowledgements"]
    checked(isinstance(acknowledgements, list) and len(acknowledgements) == 3)
    expected_calls = ("probe-yield", "probe-yield-four", "probe-yield-five")
    checked([entry["callId"] for entry in acknowledgements] == list(expected_calls))
    checked(all(entry["status"] == "yielded" and integer(entry["occurrences"]) == 1 for entry in acknowledgements))
    large = result["largeYieldProof"]
    checked(integer(large["paddedCalls"]) == 9 and integer(large["successfulPaddingOutputs"]) == 9 and large["rejectionObserved"] is False)
    argument_bytes = integer(large["argumentBytes"], 512 * 1024 + 1, MAX_HASH_BYTES)
    idle = result["activeWorkConvergence"]
    checked(idle["status"] == "ready" and integer(idle["activeCount"]) == 0 and idle["blockers"] == [])
    checked(result["activeWorkResume"]["ok"] is True)
    return {
        "schemaVersion": 2, "status": "PASS_EXACT_PACKAGE_CONTINUATION",
        "candidate": {"archiveSha256": archive_sha, "sourceSha": source_sha, "buildId": build_id, "version": "2026.12.21-si.1"},
        "stageNative": {"binary": binary, "sha256": native_sha, "version": native_version},
        "nativeRuntimeReceipts": native_receipts,
        "behavior": {
            "parentIdentitySha256": identifier_hash(parent["id"]), "originalChildIdentitySha256": identifier_hash(child["id"]),
            "persistedLineageMatches": True, "completedChildTurnIdentitySha256": turn_hashes,
            "distinctCompletedChildTurns": 5, "originalChildProviderTurns": 5,
            "genuineParentYields": 3, "onceOnlyConsumptions": [1, 1, 1],
            "persistedYieldAcknowledgements": [{"callId": call, "status": "yielded", "occurrences": 1} for call in expected_calls],
            "largeYield": {"paddedCalls": 9, "successfulPaddingOutputs": 9, "argumentBytes": argument_bytes, "rejectionObserved": False},
            "idleConvergence": {"status": "ready", "activeCount": 0, "blockerCount": 0, "resumed": True},
        },
        "scope": "Fresh exact installed package; synthetic provider; not stock comparison, live-model acceptance or retained-state upgrade proof",
    }


def emit_diagnostics(evidence, output_dir, source_root=None):
    output = Path(output_dir)
    output.mkdir(parents=True, exist_ok=True)
    success = None
    success_payload = None
    collector_exit = 0
    try:
        summary = summarize(evidence, source_root)
        if summary["harness"]["status"] == "PASS":
            try:
                success = success_evidence(evidence)
                success_payload = (json.dumps(success, indent=2) + "\n").encode()
                if len(success_payload) > 65536:
                    raise ValueError("success proof size limit")
                summary["successEvidence"] = "success-evidence.json"
            except (Exception, KeyboardInterrupt):
                success = None
                success_payload = None
                summary["successEvidence"] = "unavailable: typed proof validation failed; arbitrary values withheld"
                collector_exit = 1
        else:
            summary["successEvidence"] = "not emitted: harness not passed"
        encoded = (json.dumps(summary, indent=2) + "\n").encode()
        if len(encoded) > 65536:
            raise ValueError("summary limit")
    except (Exception, KeyboardInterrupt):
        # Never print exception text: parser failures can embed captured input.
        encoded = b'{"schemaVersion":2,"diagnosticCollection":"failed; arbitrary exception text withheld"}\n'
        collector_exit = 1
    summary_path = output / "diagnostic-summary.json"
    with summary_path.open("xb") as stream:
        stream.write(encoded)
    digest = hashlib.sha256(encoded).hexdigest()
    with (output / "diagnostic-summary.json.sha256").open("x") as stream:
        stream.write(digest + "  diagnostic-summary.json\n")
    if success is not None and success_payload is not None:
        with (output / "success-evidence.json").open("xb") as stream:
            stream.write(success_payload)
        with (output / "success-evidence.json.sha256").open("x") as stream:
            stream.write(hashlib.sha256(success_payload).hexdigest() + "  success-evidence.json\n")
    print("PACKAGE_PROBE_DIAGNOSTICS_WRITTEN sha256=" + digest, flush=True)
    return collector_exit


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--evidence", required=True)
    parser.add_argument("--output-dir", required=True)
    parser.add_argument("--source-root")
    arguments = parser.parse_args()
    raise SystemExit(emit_diagnostics(arguments.evidence, arguments.output_dir, arguments.source_root))
