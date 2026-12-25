#!/usr/bin/env python3
"""CI-only container owner for the frozen exact-package continuation probe.

Preparation only: this revision has not been executed. No product code runs on
the host through this wrapper; product/probe execution is inside owned containers.
"""
import argparse
import hashlib
import json
import os
from pathlib import Path
import re
import signal
import shutil
import subprocess
import sys
import time

from diagnostics_v2 import emit_diagnostics


IMAGE = "node@sha256:6d0f2491e51b4048eed896495be5b492622e469ccfd8f232ca01304ad639c40c"
IMAGE_TAG_OBSERVED = "24.24.0-bookworm"
SUPPORT_SHA256 = {
    "README.md": "2faaba7f9b4b5881abeca9490f90be3e8138bad8c83af57ff63957ee4f2663f0",
    "gateway-production-shape-probe.mjs": "5baa1a2c2cd7697ab2118e90f1707bf9dcc01db618311cc238eb1c2cabe6e708",
    "prepare-tls.sh": "0bd13ff21e5d928e912346ffa110f1be1e13e8584ab40d5e1fd761779fec0c98",
    "run.sh": "40135d166758b5ebdff86ade456460680ecfc5aab3cc6debd64a08ae1f5bc1b2",
    "verify-gateway-native.mjs": "e1e873ded7897efa03ae8ca297cede6ab3a26eed0da364bf56664e96ce62e03f",
    "verify-inputs.mjs": "c035518e3be5a7ebce53cf03b512b43a5d4d40482cb5593bf79f6d71d96d4a57"
}
HOST_ENV = {
    "PATH": "/usr/local/bin:/usr/bin:/bin",
    "GIT_CONFIG_NOSYSTEM": "1",
    "GIT_CONFIG_GLOBAL": "/dev/null",
}
CID = re.compile(r"[0-9a-f]{64}")


def require(condition, message):
    if not condition:
        raise RuntimeError(message)


def sha256(file):
    digest = hashlib.sha256()
    with Path(file).open("rb") as stream:
        for chunk in iter(lambda: stream.read(1024 * 1024), b""):
            digest.update(chunk)
    return digest.hexdigest()


def write(path, value):
    with Path(path).open("x", encoding="utf-8") as stream:
        stream.write(value)


def write_json(path, value):
    write(path, json.dumps(value, indent=2) + "\n")


def data_command(args):
    result = subprocess.run(args, env=HOST_ENV, capture_output=True, text=True, check=False)
    require(result.returncode == 0, "Data inspection failed: " + args[0])
    return result.stdout


class PhaseFailure(Exception):
    def __init__(self, phase, code):
        self.code = code
        super().__init__(f"{phase} container exited {code}; preserve its evidence")


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--source", required=True)
    parser.add_argument("--archive", required=True)
    parser.add_argument("--identity", required=True)
    parser.add_argument("--support", required=True)
    parser.add_argument("--branding-support", required=True)
    parser.add_argument("--evidence", required=True, help="New directory outside the source checkout")
    args = parser.parse_args()
    require(os.environ.get("GITHUB_ACTIONS") == "true" and os.environ.get("RUNNER_OS") == "Linux",
            "Only a disposable Linux GitHub runner is supported")
    source, archive, identity_file, support = [Path(value).resolve(strict=True) for value in
                                             (args.source, args.archive, args.identity, args.support)]
    branding_support = Path(args.branding_support).resolve(strict=True)
    evidence = Path(args.evidence).resolve()
    require(not evidence.is_relative_to(source), "Evidence must be outside source")
    for value in (source, archive, identity_file, support, branding_support, evidence):
        require("," not in str(value) and "\n" not in str(value), "Unsupported mount path")
    evidence.mkdir(mode=0o700, parents=False, exist_ok=False)
    proof = evidence / "proof"
    proof.mkdir(mode=0o700)
    docker_config = evidence / "empty-docker-config"
    docker_config.mkdir(mode=0o700)
    require(os.getuid() > 0 and os.getgid() > 0, "Use the ordinary non-root hosted runner account")
    # Numeric hosted-runner UIDs need not exist in the official image. Supply
    # only a synthetic fixture account, never the host's passwd/group files.
    write(evidence / "fixture-passwd", f"root:x:0:0:root:/root:/bin/bash\nnode:x:{os.getuid()}:{os.getgid()}:Probe:/proof/runtime/home:/bin/bash\n")
    write(evidence / "fixture-group", f"root:x:0:\nnode:x:{os.getgid()}:\n")
    docker = ["docker", "--config", str(docker_config)]
    owned = []
    outcome = {"status": "PREPARING", "image": IMAGE, "observedTag": IMAGE_TAG_OBSERVED}
    code = 1

    def docker_run(arguments, **kwargs):
        return subprocess.run(docker + arguments, env=HOST_ENV, check=False, **kwargs)

    def inspect(container):
        require(CID.fullmatch(container), "Invalid owned container ID")
        result = docker_run(["inspect", container], capture_output=True, text=True)
        require(result.returncode == 0, "Unable to inspect owned container")
        return json.loads(result.stdout)[0]

    def phase(name, network, seconds, environment, browser_image=None):
        extra_mounts = []
        if browser_image:
            extra_mounts = [
                "--shm-size", "1g",
                "--mount", f"type=bind,src={branding_support},dst=/branding-support,readonly",
                "--mount", f"type=bind,src={evidence / 'branding-source-scratch'},dst=/work/.artifacts",
            ]
        command = [
            "run", "--detach", "--init", "--platform", "linux/amd64",
            "--read-only", "--network", network, "--cap-drop", "ALL",
            "--security-opt", "no-new-privileges", "--user", f"{os.getuid()}:{os.getgid()}",
            "--pids-limit", "768", "--memory", "5g", "--memory-swap", "5g", "--cpus", "2",
            "--tmpfs", "/tmp:rw,nosuid,nodev,mode=1777,size=536870912",
            "--mount", f"type=bind,src={source},dst=/work,readonly",
            "--mount", f"type=bind,src={archive},dst=/artifact/candidate.tgz,readonly",
            "--mount", f"type=bind,src={support},dst=/support,readonly",
            "--mount", f"type=bind,src={evidence / 'fixture-passwd'},dst=/etc/passwd,readonly",
            "--mount", f"type=bind,src={evidence / 'fixture-group'},dst=/etc/group,readonly",
            "--mount", f"type=bind,src={proof},dst=/proof",
            *extra_mounts,
            "--workdir", "/work", "--entrypoint", "/usr/bin/env", browser_image or IMAGE,
            "-i", "PATH=/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin",
            "CI=true", "LANG=C.UTF-8",
            *[f"{key}={value}" for key, value in environment.items()],
            *(["/bin/bash", "-c", 'export PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH="$(cat /browser-executable-path)"; exec bash /branding-support/run.sh']
              if browser_image else ["/bin/bash", "/support/run.sh", name]),
        ]
        created = docker_run(command, capture_output=True, text=True)
        write(evidence / f"{name}.creation.stdout", created.stdout)
        write(evidence / f"{name}.creation.stderr", created.stderr)
        write(evidence / f"{name}.creation.exit", str(created.returncode) + "\n")
        container = created.stdout.strip()
        require(created.returncode == 0 and CID.fullmatch(container),
                "Container creation did not return a successful full ID; no discovery cleanup is allowed")
        owned.append((name, container))
        write(evidence / f"{name}.container-id", container + "\n")
        state = inspect(container)
        require(state["HostConfig"]["NetworkMode"] == network, "Unexpected container network")
        require(state["HostConfig"]["ReadonlyRootfs"] is True, "Container root must be read-only")
        mounts = {mount["Destination"]: mount for mount in state["Mounts"]}
        required_mounts = {"/work", "/artifact/candidate.tgz", "/support", "/proof", "/etc/passwd", "/etc/group"}
        if browser_image:
            required_mounts |= {"/branding-support", "/work/.artifacts"}
            require(mounts["/branding-support"]["RW"] is False and
                    mounts["/work/.artifacts"]["RW"] is True and
                    Path(mounts["/work/.artifacts"]["Source"]) == evidence / "branding-source-scratch",
                    "Unexpected branding input/scratch ownership")
        require(required_mounts <= set(mounts) <= required_mounts | {"/tmp"} and
                len(mounts) == len(state["Mounts"]),
                "Unexpected container mount; no credentials/socket mounts are permitted")
        require(set(state["HostConfig"]["Tmpfs"]) == {"/tmp"}, "Expected only a disposable /tmp tmpfs")
        for target in ("/work", "/artifact/candidate.tgz", "/support", "/etc/passwd", "/etc/group"):
            require(mounts[target]["RW"] is False, "Input mount must be read-only")
        write_json(evidence / f"{name}.container-inputs.json", {
            "containerId": container, "imageId": state["Image"],
            "network": network, "readOnlyRoot": True,
            "mounts": [{key: mount.get(key) for key in ("Type", "Source", "Destination", "RW")}
                       for mount in state["Mounts"]],
            "entrypoint": state["Config"]["Entrypoint"], "command": state["Config"]["Cmd"],
        })
        started = time.monotonic()
        with (evidence / f"{name}.wait.stdout").open("x") as output, \
                (evidence / f"{name}.wait.stderr").open("x") as errors:
            waiter = subprocess.Popen(docker + ["wait", container], env=HOST_ENV,
                                      stdout=output, stderr=errors, text=True)
            try:
                while True:
                    try:
                        wait_exit = waiter.wait(timeout=30)
                        break
                    except subprocess.TimeoutExpired:
                        elapsed = int(time.monotonic() - started)
                        print(f"PROBE_CONTAINER_WAIT phase={name} elapsed_seconds={elapsed}", flush=True)
                        require(elapsed < seconds, f"{name} exceeded {seconds}s; owned container retained for cleanup")
            finally:
                if waiter.poll() is None:
                    waiter.terminate()
                    try:
                        waiter.wait(timeout=15)
                    except subprocess.TimeoutExpired:
                        waiter.kill()
                        waiter.wait(timeout=15)
                write(evidence / f"{name}.wait-command.exit", str(waiter.returncode) + "\n")
        require(wait_exit == 0, "docker wait command failed; container exit is unconfirmed")
        actual_text = (evidence / f"{name}.wait.stdout").read_text().strip()
        require(re.fullmatch(r"[0-9]{1,3}", actual_text), "Missing container exit")
        actual = int(actual_text)
        require(0 <= actual <= 255, "Invalid container exit")
        write(evidence / f"{name}.container.exit", str(actual) + "\n")
        stopped = inspect(container)
        write_json(evidence / f"{name}.container-state.json", stopped["State"])
        require(stopped["State"]["Running"] is False and stopped["State"]["ExitCode"] == actual,
                "Container state disagrees with docker wait")
        with (evidence / f"{name}.log").open("x") as log:
            logged = docker_run(["logs", container], stdout=log, stderr=subprocess.STDOUT)
        require(logged.returncode == 0, "Unable to retain container logs")
        print(f"PROBE_CONTAINER_FINISHED phase={name} exit={actual}", flush=True)
        if actual:
            raise PhaseFailure(name, actual)
        inner_exit = proof / "branding-attempt-01/harness.exit" if browser_image else proof / f"{name}.exit"
        require(inner_exit.read_text().strip() == "0", "Inner phase exit differs")

    try:
        require((source / ".git").is_dir(), "Use a standalone CI checkout, not an absolute-path worktree")
        require((source / "node_modules").is_dir(), "Frozen source-client dependencies must be prepared")
        require((source / "node_modules").resolve().is_relative_to(source), "Dependencies escaped source mount")
        require(not any((source / name).exists() for name in (".env", ".env.local", ".env.production")),
                "Do not mount local environment files")
        config = data_command(["git", "-C", str(source), "config", "--local", "--list"]).lower()
        require("extraheader=" not in config and "credential." not in config and
                not re.search(r"https?://[^/\s]+@", config), "Checkout retains authentication configuration")
        require(set(path.name for path in support.iterdir()) == set(SUPPORT_SHA256), "Unexpected support files")
        require({name: sha256(support / name) for name in SUPPORT_SHA256} == SUPPORT_SHA256,
                "Frozen support bytes changed; review a new harness revision")
        metadata = json.loads(identity_file.read_text())
        require(metadata["qualification"]["cleanInstallAndNativeLauncher"] == "passed", "Clean install not qualified")
        require(metadata["build"]["version"] == "2026.12.21-si.1", "Wrong stable version")
        require(re.fullmatch(r"[0-9a-f]{40}", metadata["sourceSha"]), "Invalid source commit")
        require(metadata["build"]["commit"] == metadata["sourceSha"], "Build/source mismatch")
        require(data_command(["git", "-C", str(source), "rev-parse", "HEAD"]).strip() == metadata["sourceSha"],
                "Checkout must match candidate commit")
        require(sha256(archive) == metadata["archiveSha256"], "Candidate archive digest mismatch")
        native = re.fullmatch(r"codex-cli ([0-9]+\.[0-9]+\.[0-9]+)", metadata["nativeVersion"])
        require(native, "Unsupported native version receipt")
        build_id = metadata["build"]["buildId"]
        require(isinstance(build_id, str) and 0 < len(build_id) <= 256 and
                not any(character in build_id for character in "\0\r\n"), "Invalid build ID")
        catalog = json.loads((source / "extensions/openai/openclaw.plugin.json").read_text())
        def models(value):
            if isinstance(value, dict):
                if value.get("id") == "gpt-4.1" and "contextWindow" in value:
                    yield value
                for child in value.values():
                    yield from models(child)
            elif isinstance(value, list):
                for child in value:
                    yield from models(child)
        model = list(models(catalog))
        require(len(model) == 1, "Pinned source must contain the selected public model")
        environment = {
            "PROBE_PROOF_ROOT": "/proof", "PROBE_SOURCE_ROOT": "/work",
            "PROBE_PACKAGE_ROOT": "/proof/runtime/prefix/lib/node_modules/openclaw",
            "PROBE_ARCHIVE": "/artifact/candidate.tgz", "PROBE_ARCHIVE_SHA256": metadata["archiveSha256"],
            "PROBE_VERSION": metadata["build"]["version"], "PROBE_BUILD_ID": build_id,
            "PROBE_SOURCE_SHA": metadata["sourceSha"], "PROBE_NATIVE_VERSION": native.group(1),
            "PROBE_CONFIG_PROFILE": "stable", "PROBE_MODEL_REF": "openai/gpt-4.1",
        }
        write_json(evidence / "execution-inputs.json", {
            "image": IMAGE, "identitySha256": sha256(identity_file), "candidate": metadata,
            "supportSha256": SUPPORT_SHA256, "runnerSha256": sha256(__file__),
            "diagnosticsHelperSha256": sha256(Path(__file__).with_name("diagnostics_v2.py")),
            "sourceLockSha256": sha256(source / "pnpm-lock.yaml"),
            "selectedModel": model[0], "environment": environment,
        })
        with (evidence / "image-pull.log").open("x") as log:
            pulled = docker_run(["pull", "--platform", "linux/amd64", IMAGE], stdout=log, stderr=subprocess.STDOUT)
        write(evidence / "image-pull.exit", str(pulled.returncode) + "\n")
        require(pulled.returncode == 0, "Pinned image pull failed")
        phase("stage", "bridge", 1200, environment)
        phase("runtime", "none", 900, environment)
        require((proof / "probe.exit").read_text().strip() == "0", "Behavioral probe did not exit zero")
        result = json.loads((proof / "native-continuation-result.json").read_text())
        require(result["status"] == "PASS_PRODUCTION_SHAPE_FIVE_TURN", "Missing exact behavioral PASS")
        require((proof / "identity-runtime-final.json").is_file(), "Missing final unchanged-byte receipt")
        outcome.update(status="PASS", archiveSha256=metadata["archiveSha256"],
                       sourceSha=metadata["sourceSha"], buildId=build_id,
                       probeStatus=result["status"], supportSha256=SUPPORT_SHA256,
                       nativeRuntimeReceipts={key: result[key] for key in (
                           "gatewayNativeRuntime", "gatewayNativeAtFirstYield",
                           "gatewayNativeAtSecondYield", "gatewayNativeAtThirdYield")},
                       scope="Fresh installed exact-package synthetic continuation only")
        browser_context = evidence / "browser-image-context"
        browser_context.mkdir()
        playwright_candidates = list((source / "node_modules/.pnpm").glob("playwright-core@*/node_modules/playwright-core"))
        require(len(playwright_candidates) == 1, "Expected one pinned Playwright core package")
        playwright_package = playwright_candidates[0].resolve(strict=True)
        require(playwright_package.is_relative_to(source), "Playwright input escaped source")
        shutil.copytree(playwright_package, browser_context / "playwright-core", symlinks=False)
        write(browser_context / "Dockerfile", f"""FROM {IMAGE}
ENV PLAYWRIGHT_BROWSERS_PATH=/ms-playwright
COPY playwright-core /playwright-core
RUN node /playwright-core/cli.js install --with-deps chromium
RUN node -e 'process.stdout.write(require("/playwright-core").chromium.executablePath())' > /browser-executable-path
""")
        with (evidence / "browser-image-build.log").open("x") as log:
            built = docker_run(["build", "--platform", "linux/amd64", "--iidfile",
                                str(evidence / "browser-image-id"), str(browser_context)],
                               stdout=log, stderr=subprocess.STDOUT, timeout=1200)
        write(evidence / "browser-image-build.exit", str(built.returncode) + "\n")
        require(built.returncode == 0, "Pinned Playwright image preparation failed")
        browser_image = (evidence / "browser-image-id").read_text().strip()
        require(re.fullmatch(r"sha256:[0-9a-f]{64}", browser_image), "Missing immutable browser image ID")
        browser_metadata = {
            "baseImage": IMAGE, "imageId": browser_image,
            "playwrightVersion": json.loads((playwright_package / "package.json").read_text())["version"],
            "dockerfileSha256": sha256(browser_context / "Dockerfile"),
            "supportSha256": {file.name: sha256(file) for file in sorted(branding_support.iterdir())},
        }
        write_json(evidence / "browser-image-inputs.json", browser_metadata)
        (evidence / "branding-source-scratch").mkdir(mode=0o700)
        phase("branding", "none", 1200, {
            "BRANDING_SOURCE_ROOT": "/work",
            "BRANDING_PACKAGE_ROOT": "/proof/runtime/prefix/lib/node_modules/openclaw",
            "BRANDING_STAGE_RECEIPT": "/proof/identity-stage.json",
            "BRANDING_ATTEMPT_ROOT": "/proof/branding-attempt-01",
        }, browser_image)
        branding = json.loads((proof / "branding-attempt-01/qualification.json").read_text())
        require(branding["status"] == "PASS" and branding["sourceSha"] == metadata["sourceSha"] and
                branding["archiveSha256"] == metadata["archiveSha256"], "Missing exact-package branding PASS")
        require((proof / "branding-attempt-01/test.exit").read_text().strip() == "0", "Browser test did not exit zero")
        outcome.update(branding=branding, browser=browser_metadata)
        code = 0
    except PhaseFailure as error:
        outcome.update(status="FAIL", error=str(error))
        code = error.code
    except (Exception, KeyboardInterrupt) as error:
        outcome.update(status="FAIL", error=str(error))
        code = 130 if isinstance(error, KeyboardInterrupt) else 1
    finally:
        cleanup = []
        for name, container in reversed(owned):
            require(CID.fullmatch(container), "Owned ID corrupted; refuse cleanup")
            stopped = docker_run(["stop", "--time", "10", container], capture_output=True, text=True)
            cleanup_state = docker_run(["inspect", container], capture_output=True, text=True)
            if cleanup_state.returncode == 0:
                write_json(evidence / f"{name}.cleanup-state.json", json.loads(cleanup_state.stdout)[0]["State"])
            if not (evidence / f"{name}.log").exists():
                with (evidence / f"{name}.log").open("x") as log:
                    docker_run(["logs", container], stdout=log, stderr=subprocess.STDOUT)
            removed = docker_run(["rm", container], capture_output=True, text=True) if stopped.returncode == 0 else None
            cleanup.append({"phase": name, "containerId": container, "stopExit": stopped.returncode,
                            "removeExit": removed.returncode if removed else None})
            if stopped.returncode != 0 or removed is None or removed.returncode != 0:
                outcome.update(status="FAIL", cleanupPending=True)
                code = code or 1
        write_json(evidence / "cleanup.json", cleanup)
        write_json(evidence / "qualification.json", outcome)
        write(evidence / "harness.exit", str(code) + "\n")
        emit_diagnostics(evidence, evidence / "diagnostics-local")
        print(f"PACKAGE_PROBE_CI_FINISHED status={outcome['status']} exit={code}", flush=True)
    return code


if __name__ == "__main__":
    signal.signal(signal.SIGTERM, lambda *_: (_ for _ in ()).throw(KeyboardInterrupt()))
    sys.exit(main())
